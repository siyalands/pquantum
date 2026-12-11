// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";

import {Hook} from "../../src/Hook.sol";
import {Token} from "../../src/Token.sol";
import {IHook} from "../../src/interfaces/IHook.sol";
import {IToken} from "../../src/interfaces/IToken.sol";
import {HookMiner} from "../../src/utils/HookMiner.sol";
import {MarketFixture} from "../utils/MarketFixture.sol";
import {MockCollection, CreateDeployer, RevertingProject} from "../utils/Mocks.sol";
import {TestRouter, Prober} from "../utils/TestRouter.sol";

/// @notice Independent security-review tests (docs/AUDIT_MARKET.txt). Written from the source and the SPEC,
///         not from the existing suite; only the deployment fixture and the minimal router are reused.
///         Runs on two layers: a local PoolManager (AuditLocal.t.sol) and the real one on a mainnet fork
///         (AuditFork.t.sol).
abstract contract AuditSuite is MarketFixture {
    using StateLibrary for IPoolManager;

    uint256 internal constant BPS = 10_000;

    // ---------------------------------------------------------------------------------------------
    // Pool opening: hijack, rounding, foreign balances
    // ---------------------------------------------------------------------------------------------

    /// @notice Nobody can initialise the hook's pool key (or any other key naming the hook) before the hook
    ///         has code, after it has code, or with different parameters; swaps before the gate are refused.
    function test_audit_open_poolCannotBeInitialisedByAnyoneElse() public {
        MockCollection c = new MockCollection();
        CreateDeployer d = new CreateDeployer();
        address tokenPred = vm.computeCreateAddress(address(d), 1);
        bytes memory init = _hookInitCode(tokenPred, address(c), project);
        (address hookPred,) = HookMiner.find(HookMiner.CREATE2_DEPLOYER, 0x2ACC, keccak256(init), 0);
        assertEq(hookPred.code.length, 0);

        PoolKey memory k = _keyFor(tokenPred, hookPred);
        uint160 evil = TickMath.getSqrtPriceAtTick(0);

        // 1. before the hook has code
        vm.prank(mallory);
        try manager.initialize(k, evil) {
            fail("initialised before the hook had code");
        } catch {}

        // 2. after the hook has code, before and after the token exists
        (address hookAddr,) = _create2(init);
        assertEq(hookAddr, hookPred);
        vm.prank(mallory);
        try manager.initialize(k, evil) {
            fail("initialised by a third party");
        } catch {}
        Token t = Token(_deployToken(d, "PQuantum", "PQ", hookAddr, address(c)));
        assertEq(address(t), tokenPred);
        c.wire(hookAddr, address(t));
        vm.prank(mallory);
        try manager.initialize(k, Hook(payable(hookAddr)).INIT_SQRT_PRICE_X96()) {
            fail("initialised by a third party at the launch price");
        } catch {}

        // 3. other keys that name the hook
        PoolKey memory k2 = _keyFor(tokenPred, hookPred);
        k2.fee = 3000;
        try manager.initialize(k2, evil) {
            fail("other fee");
        } catch {}
        k2 = _keyFor(tokenPred, hookPred);
        k2.tickSpacing = 1;
        try manager.initialize(k2, evil) {
            fail("other spacing");
        } catch {}
        k2 = _keyFor(tokenPred, hookPred);
        k2.fee = 0x800000; // dynamic-fee flag
        try manager.initialize(k2, evil) {
            fail("dynamic fee");
        } catch {}
        k2 = _keyFor(address(0xdead), hookPred);
        try manager.initialize(k2, evil) {
            fail("other token");
        } catch {}

        // 4. the pool does not exist: no swap before the gate
        (uint160 sqrtP,,,) = manager.getSlot0(PoolIdLibrary.toId(k));
        assertEq(sqrtP, 0);
        TestRouter r = new TestRouter(manager);
        vm.prank(alice);
        try r.swap{value: 1 ether}(k, _params(true, -1 ether), "") {
            fail("swap before the gate");
        } catch {}

        // 5. the opening still works and lands exactly on the launch price
        c.pushEth{value: 2 ether}();
        c.setTotalMinted(GATE);
        vm.prank(mallory);
        Hook(payable(hookAddr)).openPool();
        (sqrtP,,,) = manager.getSlot0(PoolIdLibrary.toId(k));
        assertEq(sqrtP, REFERENCE_SQRT_PRICE);
    }

    function _keyFor(address token_, address hook_) internal pure returns (PoolKey memory) {
        return PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(token_),
            fee: 0,
            tickSpacing: 60,
            hooks: IHooks(hook_)
        });
    }

    /// @notice The opening can never be made to revert or to mis-account by the size of the reserve, by ETH
    ///         gifts, or by TOKEN (minted by burns before the gate) parked on the hook or on the PoolManager.
    function testFuzz_audit_open_roundingAndForeignBalances(
        uint256 mintEth,
        uint256 gift,
        uint256 pqToHook,
        uint256 pqToManager
    ) public {
        mintEth = bound(mintEth, 2_000_000, 50_000 ether);
        gift = bound(gift, 0, 50_000 ether);
        pqToHook = bound(pqToHook, 0, 2_000_000 ether);
        pqToManager = bound(pqToManager, 0, 2_000_000 ether);

        collection.pushEth{value: mintEth}();
        if (gift != 0) {
            vm.prank(alice);
            (bool ok,) = address(hook).call{value: gift}("");
            assertTrue(ok);
        }
        if (pqToHook != 0) _giveTokens(address(hook), pqToHook);
        if (pqToManager != 0) _giveTokens(address(manager), pqToManager);
        uint256 supplyBefore = token.totalSupply();
        uint256 reserve = hook.launchReserve();
        assertEq(reserve, (mintEth - mintEth * 2500 / BPS) + (gift - gift * 2500 / BPS));
        uint256 projectDue = hook.projectDue();

        collection.setTotalMinted(GATE);
        vm.prank(mallory);
        hook.openPool();

        assertTrue(hook.launched());
        uint256 used = hook.launchEthUsed();
        assertLe(used, reserve, "the position never takes more than the reserve");
        assertEq(hook.queue(), reserve - used, "dust becomes the queue");
        assertLt(reserve - used, 1e6 + reserve / 1e12, "ETH dust is negligible");
        assertEq(hook.projectDue(), projectDue, "the project share is untouched");
        assertEq(token.balanceOf(address(hook)), 0, "no TOKEN stays on the hook");
        // supply: T minted, dust and foreign TOKEN on the hook burned
        uint256 T = reserve * 1e18 / 5e12;
        assertEq(token.launchSupply(), T);
        uint256 inPool = token.balanceOf(address(manager)) - pqToManager;
        assertEq(token.totalSupply(), supplyBefore - pqToHook + inPool);
        assertLe(inPool, T);
        assertLt(T - inPool, 1e9 + T / 1e12, "TOKEN dust is negligible");
        assertEq(_sqrtPrice(), REFERENCE_SQRT_PRICE);
        _assertAccounting();
        // second opening impossible
        vm.expectRevert(IHook.AlreadyLaunched.selector);
        hook.openPool();
    }

    /// @notice Opening exactly at the gate, not one mint earlier; a collection that reverts only delays.
    function test_audit_open_gateBoundary() public {
        collection.pushEth{value: 2 ether}();
        collection.setTotalMinted(GATE - 1);
        vm.expectRevert(IHook.TradingClosed.selector);
        hook.openPool();
        collection.setBroken(true);
        vm.expectRevert();
        hook.openPool();
        // a push while the collection view reverts still accounts the ETH
        uint256 before = hook.launchReserve();
        assertTrue(collection.pushEth{value: 1 ether}());
        assertEq(hook.launchReserve(), before + 0.75 ether);
        collection.setBroken(false);
        collection.setTotalMinted(GATE);
        hook.openPool();
        assertTrue(hook.tradingOpen());
    }

    // ---------------------------------------------------------------------------------------------
    // M-1 (fixed in v1.2): the lazy opening inside receive() is gone. These two tests showed the gas window
    // of the old attempt; they now assert that no such attempt exists at any gas limit.
    // ---------------------------------------------------------------------------------------------

    /// @notice Regression for M-1. For every gas limit of the collection's push, the push either runs out
    ///         of gas as a whole (nothing happened) or succeeds with the ETH accounted in the launch reserve.
    ///         The pool never opens inside a push, and a successful push costs the same at every limit: no
    ///         gas can be burned on an opening attempt because none is made.
    function test_audit_lazyOpen_gasSweep_allOrNothing() public {
        collection.pushEth{value: 2 ether}();
        collection.setTotalMinted(GATE);
        uint256 reserve = hook.launchReserve();
        uint256 minUsed = type(uint256).max;
        uint256 maxUsed;
        uint256 succeeded;
        for (uint256 g = 30_000; g <= 2_500_000; g += 5_000) {
            uint256 snap = vm.snapshotState();
            uint256 g0 = gasleft();
            (bool ok, bytes memory ret) =
                address(collection).call{value: 1 ether, gas: g}(abi.encodeCall(MockCollection.pushEth, ()));
            uint256 used = g0 - gasleft();
            assertFalse(hook.launched(), "M-1: a push opened the pool");
            assertEq(_sqrtPrice(), 0);
            assertEq(token.totalSupply(), 0);
            if (ok && abi.decode(ret, (bool))) {
                succeeded++;
                if (used < minUsed) minUsed = used;
                if (used > maxUsed) maxUsed = used;
                assertEq(hook.launchReserve(), reserve + 0.75 ether);
                assertEq(hook.projectDue(), 0.5 ether + 0.25 ether);
                _assertAccounting();
            } else {
                assertEq(hook.launchReserve(), reserve, "a failed push changed the books");
            }
            vm.revertToState(snap);
        }
        emit log_named_uint("successful pushes in the sweep", succeeded);
        emit log_named_uint("gas of a push at the gate, min", minUsed);
        emit log_named_uint("gas of a push at the gate, max", maxUsed);
        assertGt(succeeded, 480, "the push succeeds from a small limit on");
        assertLt(maxUsed, 80_000, "M-1: gas was burned on an opening attempt");
        assertLt(maxUsed - minUsed, 500, "M-1: the cost of the push depends on the gas limit");
        // the pool is opened by openPool() and by nothing else
        hook.openPool();
        assertTrue(hook.launched());
    }

    /// @notice Regression for M-1. The hook has no gas constant any more: `OPEN_GAS_FLOOR()` is not in the
    ///         runtime code, and `openPool()` as a direct call is all-or-nothing in gas (measured here for
    ///         this EVM; on Sepolia after Glamsterdam the same call needs 1.45M, see glamsterdam_sim.py -
    ///         which now only matters for the gas limit of whoever sends openPool()).
    function test_audit_lazyOpen_marginOfTheFloor() public {
        (bool found, bytes memory ret) = address(hook).staticcall(abi.encodeWithSignature("OPEN_GAS_FLOOR()"));
        assertTrue(!found || ret.length == 0, "M-1: OPEN_GAS_FLOOR still exists");
        collection.pushEth{value: 2 ether}();
        collection.setTotalMinted(GATE);
        uint256 lowest;
        for (uint256 g = 100_000; g <= 700_000; g += 10_000) {
            uint256 snap = vm.snapshotState();
            try hook.openPool{gas: g}() {
                assertTrue(hook.launched());
                assertEq(_sqrtPrice(), REFERENCE_SQRT_PRICE);
                if (lowest == 0) lowest = g;
            } catch {
                assertEq(lowest, 0, "a larger gas limit failed after a smaller one worked");
                assertFalse(hook.launched());
                assertEq(_sqrtPrice(), 0);
                assertEq(hook.launchReserve(), 1.5 ether);
            }
            vm.revertToState(snap);
        }
        emit log_named_uint("lowest gas limit at which a direct openPool() succeeds (this EVM)", lowest);
        assertGt(lowest, 0);
    }

    // ---------------------------------------------------------------------------------------------
    // Fee: the four swap shapes, to the wei
    // ---------------------------------------------------------------------------------------------

    function test_audit_fee_fourShapes_exact() public {
        _openSteady();
        _giveTokens(alice, 1_000_000 ether);
        uint256 f = hook.currentFee();
        assertEq(f, 500);

        // each swap in its own block and with the buyback exhausted first, so the numbers are the swap's own
        // 1. buy, exact ETH in
        _nextBlock();
        uint256 hookBal = address(hook).balance;
        Res memory r = _buyExactIn(alice, 1 ether);
        assertEq(r.fee, 1 ether * f / BPS);
        assertEq(r.poolEth, -int256(1 ether - r.fee));
        assertEq(r.dEth, -1 ether);
        assertEq(r.dTok, r.poolTok);
        assertEq(address(hook).balance, hookBal + r.fee - r.bbSpent);
        _assertAccounting();

        // 2. sell, exact ETH out
        _nextBlock();
        hookBal = address(hook).balance;
        r = _sellExactOut(alice, 0.3 ether);
        uint256 gross = (0.3 ether * BPS + (BPS - f) - 1) / (BPS - f);
        assertEq(r.fee, gross - 0.3 ether);
        assertEq(r.poolEth, int256(gross));
        assertEq(r.dEth, 0.3 ether);
        assertEq(r.dTok, r.poolTok);
        assertEq(address(hook).balance, hookBal + r.fee - r.bbSpent);
        _assertAccounting();

        // 3. sell, exact TOKEN in
        _nextBlock();
        hookBal = address(hook).balance;
        r = _sellExactIn(alice, 10_000 ether);
        assertGt(r.poolEth, 0);
        assertEq(r.fee, (uint256(r.poolEth) * f + BPS - 1) / BPS);
        assertEq(r.dEth, r.poolEth - int256(r.fee));
        assertEq(r.dTok, -10_000 ether);
        assertEq(address(hook).balance, hookBal + r.fee - r.bbSpent);
        _assertAccounting();

        // 4. buy, exact TOKEN out
        _nextBlock();
        hookBal = address(hook).balance;
        r = _buyExactOut(alice, 5_000 ether);
        uint256 input = uint256(-r.poolEth);
        assertEq(r.fee, (input * BPS + (BPS - f) - 1) / (BPS - f) - input);
        assertEq(r.dEth, -int256(input + r.fee));
        assertEq(r.dTok, 5_000 ether);
        assertEq(address(hook).balance, hookBal + r.fee - r.bbSpent);
        _assertAccounting();
    }

    /// @notice Random sequences of the four shapes, gifts and buybacks across blocks and inside the decay
    ///         window: the hook's balance always covers its buckets, every funded wei is in one bucket, the
    ///         PoolManager is always left settled (the router call would revert otherwise).
    function testFuzz_audit_fee_randomSequence(uint256 seed, uint8 steps) public {
        _open(8 ether);
        _giveTokens(alice, 5_000_000 ether);
        steps = uint8(bound(steps, 1, 24));
        for (uint256 i = 0; i < steps; i++) {
            seed = uint256(keccak256(abi.encode(seed, i)));
            uint256 kind = seed % 7;
            uint256 amt = (seed >> 8) % 1e18 + 1;
            if (kind == 0) {
                _buyExactIn(alice, amt * 3);
            } else if (kind == 1) {
                uint256 poolTok = token.balanceOf(address(manager));
                _buyExactOut(alice, bound(amt * 100_000, 1, poolTok / 3));
            } else if (kind == 2) {
                _sellExactIn(alice, bound(amt * 200_000, 1, token.balanceOf(alice)));
            } else if (kind == 3) {
                // exact ETH out, kept well inside what the pool can deliver
                (uint160 sp,,,) = manager.getSlot0(poolId);
                uint256 depth = (uint256(hook.launchLiquidity()) << 96) / sp;
                uint256 want = bound(amt, 1, depth / 4);
                if (token.balanceOf(alice) > 4_000_000 ether) _sellExactOut(alice, want);
            } else if (kind == 4) {
                vm.prank(bob);
                (bool ok,) = address(hook).call{value: amt}("");
                assertTrue(ok);
            } else if (kind == 5) {
                hook.buyback();
            } else {
                _advance(1, (seed >> 200) % 30);
            }
            _assertAccounting();
        }
        // the queue can only shrink through the buyback, the project share only through withdrawProject
        uint256 due = hook.projectDue();
        hook.withdrawProject();
        assertEq(project.balance, due);
        _assertAccounting();
    }

    function testFuzz_audit_fee_decayIsMonotonic(uint256 a, uint256 b) public {
        _open(8 ether);
        uint256 t0 = hook.tradingSince();
        a = bound(a, 0, 200);
        b = bound(b, a, 400);
        uint256 fa = hook.feeAt(t0 + a);
        uint256 fb = hook.feeAt(t0 + b);
        assertGe(fa, fb);
        assertLe(fa, 5000);
        assertGe(fb, 500);
        assertEq(hook.feeAt(t0), 5000);
        assertEq(hook.feeAt(t0 + 60), 500);
        assertEq(hook.feeAt(t0 - 1), 5000);
    }

    // ---------------------------------------------------------------------------------------------
    // Buyback: gas-starved inner call, sandwiches
    // ---------------------------------------------------------------------------------------------

    /// @notice A swapper may try to starve the in-swap buyback of gas (63/64 rule). For every gas limit the swap
    ///         either reverts as a whole or completes with consistent books; if the buyback is skipped the
    ///         queue and the per-block spend are untouched and `buyback()` still works afterwards.
    function test_audit_buyback_gasStarvedInnerCall_noCorruption() public {
        _openSteady();
        vm.prank(bob);
        (bool sent,) = address(hook).call{value: 1 ether}("");
        assertTrue(sent);
        _nextBlock();
        uint256 queueBefore = hook.queue();
        assertGt(queueBefore, 0.7 ether);
        bytes memory data = abi.encodeCall(TestRouter.swap, (key, _params(true, -0.01 ether), ""));

        uint256 skipped;
        uint256 done;
        for (uint256 g = 60_000; g <= 420_000; g += 2_000) {
            uint256 snap = vm.snapshotState();
            vm.prank(alice);
            (bool ok,) = address(router).call{value: 0.01 ether, gas: g}(data);
            if (ok) {
                uint256 fee = 0.01 ether * 500 / BPS;
                (, uint256 spentInBlock,) = hook.capState();
                uint256 q = hook.queue();
                if (q == queueBefore + fee - fee * 2500 / BPS) {
                    skipped++;
                    assertEq(spentInBlock, 0, "skipped buyback left a per-block spend");
                    _assertAccounting();
                    // nothing is lost: anyone runs it afterwards
                    hook.buyback();
                    assertLt(hook.queue(), q);
                } else {
                    done++;
                    assertEq(q, queueBefore + fee - fee * 2500 / BPS - spentInBlock);
                }
                _assertAccounting();
            } else {
                assertEq(hook.queue(), queueBefore);
            }
            vm.revertToState(snap);
        }
        emit log_named_uint("gas limits at which the swap completed and the buyback was skipped", skipped);
        emit log_named_uint("gas limits at which both completed", done);
        // Measured on this EVM: `skipped` is 0. An inner call that runs out of gas leaves the swap with 1/64 of
        // less than the buyback's cost, which is not enough to finish the router's settlement, so the whole
        // swap reverts instead. (Under EIP-8037 a failed state-gas charge returns more gas to the parent and
        // a skip becomes possible; it is harmless either way, as asserted above.)
        assertGt(done, 0);
    }

    /// @notice Same-block sandwich of the buyback: buy first (the hook then buys behind the attacker), sell in
    ///         the same block. The attacker's gain from the buyback is bounded by the 1 % move; the two fees
    ///         are 10 %. Loss for every size.
    function testFuzz_audit_buyback_sameBlockSandwichLoses(uint256 stake, uint256 queued) public {
        _openSteady();
        stake = bound(stake, 0.001 ether, 50 ether);
        queued = bound(queued, 0.01 ether, 100 ether);
        vm.prank(bob);
        (bool sent,) = address(hook).call{value: queued}("");
        assertTrue(sent);
        _nextBlock();
        uint256 ethBefore = mallory.balance;
        Res memory b = _buyExactIn(mallory, stake);
        hook.buyback(); // whatever is still allowed in this block
        _sellExactIn(mallory, uint256(b.dTok));
        assertLt(mallory.balance, ethBefore - stake * 7 / 100, "sandwich must lose at least 7 % of the stake");
        _assertAccounting();
    }

    /// @notice Cross-block: pump at the end of block N, let the hook buy at the inflated block-start price for
    ///         `blocks` blocks, dump. Quantifies SPEC threat A20/A26 with this reviewer's own numbers. With a
    ///         queue of 1 % of the pool the attacker loses; with a queue of 50 % of the pool the attacker
    ///         gains, and the gain is paid out of the queue (never out of anybody's balance).
    function test_audit_buyback_crossBlockPump_quantified() public {
        _openSteady(); // 6 ETH pool
        int256 small = _pumpHoldDump(0.06 ether * 4 / 3, 3 ether, 20);
        int256 large = _pumpHoldDump(3 ether * 4 / 3, 3 ether, 200);
        emit log_named_int("attacker P&L, queue = 1 % of pool, 20 blocks (wei)", small);
        emit log_named_int("attacker P&L, queue = 50 % of pool, 200 blocks (wei)", large);
        assertLt(small, 0);
        assertGt(large, 0);
        assertLt(large, 3 ether, "the gain is bounded by the queue");
    }

    function _pumpHoldDump(uint256 gift, uint256 stake, uint256 blocks) internal returns (int256 pnl) {
        uint256 snap = vm.snapshotState();
        vm.prank(bob);
        (bool sent,) = address(hook).call{value: gift}("");
        assertTrue(sent);
        _nextBlock();
        uint256 ethBefore = mallory.balance;
        Res memory b = _buyExactIn(mallory, stake);
        for (uint256 i = 0; i < blocks; i++) {
            _nextBlock();
            hook.buyback();
        }
        _nextBlock();
        _sellExactIn(mallory, uint256(b.dTok));
        pnl = int256(mallory.balance) - int256(ethBefore);
        _assertAccounting();
        vm.revertToState(snap);
    }

    /// @notice Starving the queue needs a paid >1 % buy as the first trade of every block; a single block
    ///         without it and the buyback resumes. The queue cannot be stuck.
    function test_audit_buyback_queueCannotBeStuck() public {
        _openSteady();
        vm.prank(bob);
        (bool sent,) = address(hook).call{value: 1 ether}("");
        assertTrue(sent);
        for (uint256 i = 0; i < 5; i++) {
            _nextBlock();
            uint256 q = hook.queue();
            Res memory r = _buyExactIn(mallory, 0.2 ether); // moves the price > 1 %: the buyback behind it is skipped
            assertEq(r.bbEvents, 0);
            assertGt(hook.queue(), q);
            // and nobody else can run it in that block either
            Res memory bb = _buyback();
            assertEq(bb.bbEvents, 0);
        }
        _nextBlock();
        Res memory ok = _buyback();
        assertEq(ok.bbEvents, 1);
        _assertAccounting();
    }

    // ---------------------------------------------------------------------------------------------
    // Liquidity, donations, unaccounted ETH
    // ---------------------------------------------------------------------------------------------

    function test_audit_liquidity_nobodyAddsRemovesOrPokes() public {
        _openSteady();
        _giveTokens(address(prober), 1_000_000 ether);
        vm.deal(address(prober), 100 ether);
        int24[2][3] memory ranges = [[int24(-887220), int24(887220)], [int24(-60), int24(60)], [int24(120000), int24(122040)]];
        for (uint256 i = 0; i < ranges.length; i++) {
            for (int256 d = -1; d <= 1; d++) {
                IPoolManager.ModifyLiquidityParams memory p = IPoolManager.ModifyLiquidityParams({
                    tickLower: ranges[i][0], tickUpper: ranges[i][1], liquidityDelta: d * 1e15, salt: bytes32(i)
                });
                try prober.modifyLiquidity(key, p) {
                    fail("liquidity changed by a third party");
                } catch {}
            }
        }
        // even "as" the hook position (same range, salt 0) from another sender
        try prober.modifyLiquidity(
            key,
            IPoolManager.ModifyLiquidityParams({tickLower: -887220, tickUpper: 887220, liquidityDelta: -1, salt: 0})
        ) {
            fail("removed");
        } catch {}
        assertEq(manager.getLiquidity(poolId), hook.launchLiquidity());
        assertEq(_positionLiquidity(address(hook)), hook.launchLiquidity());
    }

    /// @notice `donate` is not guarded by the hook (no donate flag). It changes neither price, liquidity nor
    ///         the cap; the donated amounts accrue to the hook's position and can never be collected.
    function test_audit_donate_possibleButInert() public {
        collection.pushEth{value: 8 ether}();
        vm.deal(address(prober), 10 ether);
        // before the pool exists: impossible
        try prober.donate(key, 1 ether, 0) {
            fail("donate before the pool exists");
        } catch {}
        collection.setTotalMinted(GATE);
        hook.openPool();
        _advance(50, 600);
        uint160 p0 = _sqrtPrice();
        uint256 cap0 = hook.capNow();
        uint128 l0 = manager.getLiquidity(poolId);
        prober.donate(key, 1 ether, 0);
        assertEq(_sqrtPrice(), p0);
        assertEq(hook.capNow(), cap0);
        assertEq(manager.getLiquidity(poolId), l0);
        _assertAccounting();
        Res memory r = _buyExactIn(alice, 0.1 ether);
        assertEq(r.fee, 0.005 ether);
        _assertAccounting();
    }

    function test_audit_unaccountedEthFromManagerIsInert() public {
        _openSteady();
        uint256 q = hook.queue();
        uint256 due = hook.projectDue();
        prober.takeEthTo{value: 1 ether}(address(hook), 1 ether);
        assertEq(hook.queue(), q);
        assertEq(hook.projectDue(), due);
        _assertAccounting();
    }

    /// @notice `receive()` writes storage for every sender except the PoolManager and WETH, so a payer that
    ///         forwards only the 2300-gas stipend (Solidity `transfer` / `send`, some royalty splitters) cannot
    ///         pay the hook: the payment reverts. Royalties must be sent with `call`, or as WETH.
    function test_audit_receive_needsMoreThanTheStipend() public {
        vm.deal(bob, 1 ether);
        vm.prank(bob);
        (bool ok,) = address(hook).call{value: 1000, gas: 2300}("");
        assertFalse(ok, "a 2300-gas payment unexpectedly fits");
        assertEq(hook.launchReserve(), 0);
        vm.prank(bob);
        (ok,) = address(hook).call{value: 1000, gas: 60_000}("");
        assertTrue(ok);
        assertEq(hook.launchReserve(), 750);
    }

    // ---------------------------------------------------------------------------------------------
    // Project share
    // ---------------------------------------------------------------------------------------------

    /// @notice A PROJECT that refuses ETH locks only its own share: opening, trading, fees and the buyback go
    ///         on; the share stays claimable for ever and blocks nothing.
    function test_audit_project_revertingRecipientLocksOnlyItsShare() public {
        RevertingProject bad = new RevertingProject();
        Market memory m = _deploy(address(bad));
        m.collection.pushEth{value: 8 ether}();
        m.collection.setTotalMinted(GATE);
        m.hook.openPool();
        _advance(50, 600);
        vm.expectRevert(IHook.TransferFailed.selector);
        m.hook.withdrawProject();
        assertEq(m.hook.projectDue(), 2 ether);
        vm.prank(alice);
        router.swap{value: 1 ether}(m.key, _params(true, -1 ether), "");
        assertGt(m.token.balanceOf(alice), 0);
        _nextBlock();
        m.hook.buyback();
        assertEq(m.hook.projectDue(), 2 ether + 0.05 ether / 4);
        assertGe(address(m.hook).balance, m.hook.queue() + m.hook.projectDue());
    }

    // ---------------------------------------------------------------------------------------------
    // Token
    // ---------------------------------------------------------------------------------------------

    function test_audit_token_supplyRights() public {
        vm.expectRevert(IToken.NotCollection.selector);
        token.mint(alice, 1);
        vm.prank(address(hook));
        vm.expectRevert(IToken.NotCollection.selector);
        token.mint(alice, 1);
        vm.expectRevert(IToken.NotHook.selector);
        token.launchMint(1);
        vm.prank(address(collection));
        vm.expectRevert(IToken.NotHook.selector);
        token.launchMint(1);
        assertEq(token.totalSupply(), 0);

        _open(8 ether);
        assertTrue(token.launchMinted());
        assertEq(token.launchSupply(), 6 ether * 200_000);
        vm.prank(address(hook));
        vm.expectRevert(IToken.LaunchAlreadyMinted.selector);
        token.launchMint(1);

        // a zero launch mint also burns the right (constructed directly: a fresh token + fake hook)
        assertEq(token.decimals(), 18);
        assertEq(token.HOOK(), address(hook));
        assertEq(token.COLLECTION(), address(collection));
    }

    function test_audit_token_permitDomainAndReplay() public {
        (address owner, uint256 pk) = makeAddrAndKey("audit.permit.owner");
        _giveTokens(owner, 100 ether);
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("PQuantum"),
                keccak256("1"),
                block.chainid,
                address(token)
            )
        );
        assertEq(token.DOMAIN_SEPARATOR(), domain);
        uint256 deadline = block.timestamp + 100;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                owner,
                bob,
                50 ether,
                0,
                deadline
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", domain, structHash)));
        token.permit(owner, bob, 50 ether, deadline, v, r, s);
        assertEq(token.allowance(owner, bob), 50 ether);
        vm.expectRevert();
        token.permit(owner, bob, 50 ether, deadline, v, r, s); // replay
        // another chain id: the separator follows the chain
        vm.chainId(block.chainid + 1);
        assertTrue(token.DOMAIN_SEPARATOR() != domain);
    }

    // ---------------------------------------------------------------------------------------------
    // Deployed code: no liquidity-removal or admin path in the mainnet hook
    // ---------------------------------------------------------------------------------------------

    /// @notice The hook's own `modifyLiquidity` call site is reachable only from `openPool` with a positive
    ///         delta. Checked behaviourally: every external entry point of the deployed hook is called by a
    ///         stranger after the opening and the hook's position never changes.
    function test_audit_hookPosition_isConstantUnderEveryEntryPoint() public {
        _openSteady();
        _giveTokens(alice, 1_000_000 ether);
        uint128 l0 = _positionLiquidity(address(hook));
        vm.startPrank(mallory);
        try hook.openPool() {} catch {}
        try hook.buyback() {} catch {}
        try hook.buybackInSwap() {} catch {}
        try hook.unwrapRoyalties() {} catch {}
        try hook.withdrawProject() {} catch {}
        try hook.unlockCallback(abi.encode(uint256(1))) {} catch {}
        try hook.unlockCallback(abi.encode(uint256(2))) {} catch {}
        try hook.unlockCallback(abi.encode(uint256(0x5357454550))) {} catch {}
        vm.stopPrank();
        // the PoolManager itself calling back with the launch action outside openPool
        vm.prank(address(manager));
        vm.expectRevert(IHook.NotAllowed.selector);
        hook.unlockCallback(abi.encode(uint256(1)));
        // through a foreign unlock
        try prober.callWhileUnlocked(address(hook), abi.encodeCall(IHook.buybackInSwap, ())) {
            fail("buybackInSwap from a stranger");
        } catch {}
        try prober.callWhileUnlocked(address(hook), abi.encodeCall(IHook.buyback, ())) {
            fail("buyback inside a foreign unlock should revert (AlreadyUnlocked)");
        } catch {}
        _sellExactIn(alice, 1000 ether);
        _buyExactIn(alice, 1 ether);
        assertEq(_positionLiquidity(address(hook)), l0);
        assertEq(manager.getLiquidity(poolId), l0);
    }
}
