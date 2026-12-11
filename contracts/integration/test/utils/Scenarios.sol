// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {
    ICollectionLike,
    IHookLike,
    IPoolManagerLike,
    IRendererLike,
    IWETHLike,
    ModifyLiquidityParams,
    SwapParams,
    TokenData
} from "../../src/Interfaces.sol";
import {Sweep} from "../../src/Sweep.sol";
import {Fixture} from "./Fixture.sol";
import {Vault} from "./Helpers.sol";
import {Vm} from "forge-std/Test.sol";

/// @notice The end-to-end scenarios. Every concrete layer (local chain, mainnet fork, Sepolia fork; ownerless
///         contracts or testnet variants) runs all of them against the real contracts wired together.
///         All mints are real: each one carries a lock solved by the project's miner for this chain id, this
///         collection address and its miner, at the level the collection demands at that moment.
abstract contract Scenarios is Fixture, Sweep {
    // What SPEC 15.3 / 21 / 28 state for an undisturbed run to the gate (no burns, no gifts).
    uint256 internal constant MINT_ETH_TO_GATE = 6.828072 ether;
    uint256 internal constant HOOK_ETH_TO_GATE = 2.048808 ether;
    uint256 internal constant RESERVE_AT_GATE = 1.536606 ether;
    uint256 internal constant PROJECT_AT_GATE = 0.512202 ether;
    uint256 internal constant RENT_AT_GATE = 4.779264 ether;
    uint256 internal constant LAUNCH_SUPPLY = 307_321.2 ether;

    // ------------------------------------------------------------------------------------------ helpers

    function _epochOf(uint256 id) internal pure returns (uint256 e) {
        uint256 end = 8;
        uint256 size = 8;
        while (id > end) {
            size *= 2;
            end += size;
            ++e;
        }
    }

    function _createdBefore(uint256 e) internal pure returns (uint256) {
        return 8 * (2 ** e - 1);
    }

    /// @dev SPEC 12, written out independently of the contract.
    function _expectedReward(uint256 id, uint256 minted) internal pure returns (uint256) {
        uint256 n = _epochOf(minted);
        uint256 r = n - _epochOf(id);
        if (r == 0) return 1000 ether;
        uint256 top = 1000 ether / 2 ** (r - 1);
        uint256 i = 8 * 2 ** n - 1;
        uint256 a = minted - (_createdBefore(n) + 1);
        return top * (2 * i - a) / (2 * i);
    }

    function _assertClosed(string memory when) internal {
        assertFalse(hook.launched(), when);
        assertFalse(hook.tradingOpen(), when);
        assertEq(hook.capNow(), 0, when);
        assertEq(_sqrtPrice(), 0, when);
        assertFalse(_trySwap(alice, _params(true, -0.01 ether), 0.01 ether), "buy exact in before the gate");
        assertFalse(_trySwap(alice, _params(true, 1 ether), 1 ether), "buy exact out before the gate");
        assertFalse(_trySwap(alice, _params(false, -1 ether), 0), "sell exact in before the gate");
        assertFalse(_trySwap(alice, _params(false, 0.001 ether), 0), "sell exact out before the gate");
        if (collection.totalMinted() < GATE) {
            vm.expectRevert(IHookLike.TradingClosed.selector);
            hook.openPool();
        }
        vm.expectRevert(IHookLike.TradingClosed.selector);
        hook.buyback();
        // nobody but the hook can create its pool
        vm.prank(mallory);
        vm.expectRevert();
        IPoolManagerLike(manager).initialize(key, INIT_SQRT_PRICE_X96);
    }

    function _assertOpenedAsSpecified(uint256 reserve) internal view {
        assertTrue(hook.launched() && hook.tradingOpen(), "open");
        uint256 expectedT = reserve * 1 ether / LAUNCH_PRICE;
        assertEq(token.launchSupply(), expectedT, "T = reserve / 0.000005");
        assertTrue(token.launchMinted(), "launch mint used");
        assertEq(hook.launchReserve(), 0, "the reserve became liquidity");
        assertEq(hook.launchEthUsed() + hook.queue(), reserve, "reserve = liquidity ETH + dust queued");
        assertLt(hook.queue(), 1000, "ETH dust");
        assertLt(gLaunchLeftover, 1e9, "TOKEN dust burned");
        assertEq(_sqrtPrice(), INIT_SQRT_PRICE_X96, "the pool opens at 0.000005 ETH");
        assertEq(_liquidity(), hook.launchLiquidity(), "the hook's record is the pool's liquidity");
        assertGt(_liquidity(), 0, "liquidity");
        assertEq(token.balanceOf(manager), expectedT - gLaunchLeftover, "the launch mint is in the pool");
        assertEq(hook.capNow(), _depthAt(INIT_SQRT_PRICE_X96) / 125, "cap = 1/125 of the pool's ETH");
        assertApproxEqAbs(hook.capNow(), reserve / 125, 1e6, "cap = reserve / 125 at the opening");
    }

    function _lowestGas(uint256 index, bool mustOpen) internal returns (uint256 lo) {
        // lowest gas for which the mint succeeds (and, if asked, opens the pool)
        uint256 hi = 4_000_000;
        lo = 60_000;
        while (hi - lo > 1) {
            uint256 mid = (hi + lo) / 2;
            uint256 snap = vm.snapshotState();
            (bool ok,) = _tryMint(index, mid);
            bool good = ok && (!mustOpen || hook.launched());
            vm.revertToState(snap);
            if (good) hi = mid;
            else lo = mid;
        }
        return hi;
    }

    // ------------------------------------------------------------------------------------------ deployment

    function test_deployment_isWiredAsSpecified() public view {
        // setUp ran the whole SPEC 27.5 checklist; here: what the layer adds
        assertEq(dep.collection, EXPECTED_COLLECTION);
        assertEq(uint160(dep.hook) & 0x3FFF, 0x2ACC);
        assertEq(dep.primes, vm.computeCreateAddress(D, 0));
        assertEq(dep.renderer, vm.computeCreateAddress(D, 1));
        assertEq(dep.token, vm.computeCreateAddress(D, 3));
        assertEq(dep.collection, vm.computeCreateAddress(D, 4));
        assertEq(vm.getNonce(D), 5, "five transactions");
        assertEq(token.name(), "PQuantum");
        assertEq(token.symbol(), "PQ");
        assertEq(collection.name(), "PQuantum");
        assertEq(collection.symbol(), "PQUANTUM");
        assertEq(token.decimals(), 18);
        assertEq(token.totalSupply(), 0, "nothing is minted at deployment");
        assertEq(address(collection).balance + address(hook).balance + dep.token.balance, 0);
    }

    function test_token_permitDomainUsesTheFinalName() public {
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("PQuantum"),
                keccak256("1"),
                block.chainid,
                address(token)
            )
        );
        assertEq(token.DOMAIN_SEPARATOR(), expected, "EIP-712 domain: PQuantum / 1");
        (, string memory name, string memory version, uint256 chainId, address verifying,,) = token.eip712Domain();
        assertEq(name, "PQuantum");
        assertEq(version, "1");
        assertEq(chainId, block.chainid);
        assertEq(verifying, address(token));

        // a permit signed for that domain is accepted by the real token and spends through the real pool
        _reachSteady();
        (address holder, uint256 holderKey) = makeAddrAndKey("pquantum.integration.permit");
        Res memory r = _buyExactIn(alice, 0.05 ether);
        vm.prank(alice);
        token.transfer(holder, uint256(r.dTok));
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                holder,
                address(router),
                uint256(r.dTok),
                0,
                deadline
            )
        );
        (uint8 v, bytes32 rr, bytes32 ss) =
            vm.sign(holderKey, keccak256(abi.encodePacked("\x19\x01", expected, structHash)));
        token.permit(holder, address(router), uint256(r.dTok), deadline, v, rr, ss);
        _nextBlock();
        Res memory s = _sellExactIn(holder, uint256(r.dTok));
        assertGt(s.dEth, 0, "sold through the permit");
        _checkBooks();
    }

    // ------------------------------------------------------------------------------------------ locks

    function test_locks_areRealAndBoundToMinerChainAndCollection() public {
        Lock memory f = locks[0];
        uint256 price = collection.mintPrice();
        _advance(5000, 1);
        assertEq(collection.requiredBits(), f.level, "the lock is at the level the collection demands");

        // somebody else's lock
        vm.deal(mallory, price);
        vm.prank(mallory);
        vm.expectRevert();
        collection.mint{value: price}(f.level, f.serial, f.counter, f.n, f.k);

        // a wrong solution
        vm.deal(f.miner, price);
        vm.prank(f.miner);
        vm.expectRevert(ICollectionLike.BadSolution.selector);
        collection.mint{value: price}(f.level, f.serial, f.counter, f.n, f.k == 1 ? 2 : f.k - 1);
        vm.deal(f.miner, 0);

        // the same miner's lock solved for the other chain id
        {
            uint256 other = block.chainid == CHAIN_MAINNET ? CHAIN_SEPOLIA : CHAIN_MAINNET;
            string memory json = vm.readFile(string.concat("fixtures/locks-", vm.toString(other), ".json"));
            uint256[] memory counter = vm.parseJsonUintArray(json, ".counter");
            uint256[] memory n = vm.parseJsonUintArray(json, ".n");
            uint256[] memory k = vm.parseJsonUintArray(json, ".k");
            assertEq(vm.parseJsonAddressArray(json, ".miner")[0], f.miner);
            assertTrue(n[0] != f.n || counter[0] != f.counter, "the chain id changes the lock");
            vm.deal(f.miner, price);
            vm.prank(f.miner);
            vm.expectRevert();
            collection.mint{value: price}(f.level, f.serial, uint64(counter[0]), n[0], k[0]);
            vm.deal(f.miner, 0);
        }

        // the real one
        (bool ok, uint256 id) = _tryMint(0, 0);
        assertTrue(ok && id == 1, "real lock accepted");
        assertEq(collection.ownerOf(1), f.miner);
        assertEq(collection.commitOf(1), f.commit, "commit as the miner computed it");
        assertEq(collection.lockRoot(f.miner, f.level, f.serial, f.counter) != bytes32(0), true);

        // one mint per block, each serial once
        (ok,) = _tryMint(1, 0);
        assertFalse(ok, "second mint in the same block");
        _advance(5000, 1);
        vm.deal(f.miner, price);
        vm.prank(f.miner);
        vm.expectRevert(ICollectionLike.SerialUsed.selector);
        collection.mint{value: price}(f.level, f.serial, f.counter, f.n, f.k);
        vm.deal(f.miner, 0);

        // the floor rises with the epochs: a 40-bit lock is refused in epoch 2
        _mintTo(24);
        _advance(5000, 1);
        assertEq(collection.requiredBits(), 42);
        price = collection.mintPrice();
        vm.deal(f.miner, price);
        vm.prank(f.miner);
        vm.expectRevert(ICollectionLike.LevelTooLow.selector);
        collection.mint{value: price}(f.level, f.serial, f.counter, f.n, f.k);
        vm.deal(f.miner, 0);
        _checkBooks();
    }

    // ------------------------------------------------------------------------------------------ to the gate

    function test_journey_1016RealMints_everyStepConserved() public {
        _assertClosed("before the first mint");
        for (uint256 id = 1; id <= GATE; ++id) {
            uint256 e = _epochOf(id);
            uint256 price = e == 0 ? 0.000069 ether : 0.00002 ether * _createdBefore(e);
            uint256 toHook = e == 0 ? price : 0.000006 ether * _createdBefore(e);
            _advance(5000, 1);
            assertEq(collection.mintPrice(), price, "price");
            assertEq(collection.requiredBits(), locks[id - 1].level, "lock level = demanded level");
            (uint256 fundedBefore,,,,) = hook.totals();
            uint256 heldBefore = address(collection).balance;

            (bool ok, uint256 minted) = _tryMint(id - 1, 0);
            assertTrue(ok && minted == id, "mint");

            (uint256 funded,,,,) = hook.totals();
            assertEq(funded - fundedBefore, toHook, "hook share of the mint");
            assertEq(address(collection).balance - heldBefore, price - toHook, "rent share of the mint");
            assertEq(collection.ownerOf(id), locks[id - 1].miner);
            assertEq(collection.levelOf(id), locks[id - 1].level);
            assertEq(collection.hookDue(), 0, "nothing deferred");
            _checkBooks();
            if (id == 1 || id == 8 || id == 24 || id == 504 || id == GATE - 1) _assertClosed("before the gate");
            if (id == GATE - 1) {
                assertEq(hook.launchReserve(), RESERVE_AT_GATE - 0.000006 ether * 504 * 3 / 4, "reserve at 1015");
                _checkSolvency();
            }
        }
        // the 1016th mint, sent with all the gas there is, did not open the pool: openPool() does
        _assertClosed("gate reached, pool not opened yet");
        assertEq(hook.launchReserve(), RESERVE_AT_GATE, "the whole reserve waits for openPool()");
        _openPool();
        _assertOpenedAsSpecified(RESERVE_AT_GATE);
        assertEq(gMintPaid, MINT_ETH_TO_GATE, "6.828072 ETH paid by minters");
        (uint256 total,,,,) = hook.totals();
        assertEq(total, HOOK_ETH_TO_GATE, "2.048808 ETH to the hook");
        assertEq(hook.projectDue(), PROJECT_AT_GATE, "0.512202 ETH for the project");
        assertEq(token.launchSupply(), LAUNCH_SUPPLY, "307,321.2 TOKEN");
        assertEq(address(collection).balance, RENT_AT_GATE, "4.779264 ETH of rent in the collection");
        assertEq(hook.tradingSince(), block.timestamp);
        assertEq(token.totalSupply(), LAUNCH_SUPPLY - gLaunchLeftover, "no TOKEN but the pool's");
        assertLt(_checkSolvency(), GATE, "rent dust below one wei per token");
        _checkBooks();

        // and trading works at once
        Res memory r = _buyExactIn(alice, 0.01 ether);
        assertGt(r.dTok, 0);
        assertEq(r.fee, 0.005 ether, "50 % in the opening block");
        _checkBooks();
    }

    /// @dev SPEC 15.3 (v1.2): the 1016th mint is an ordinary mint. It pays the hook and emits its two events;
    ///      nothing of the opening happens in it. `openPool()`, sent by anyone, then does all of it at once.
    function test_gate_the1016thMintDoesNotOpenThePool() public {
        _mintTo(GATE - 1);
        _assertClosed("at 1015");
        _advance(5000, 1);
        vm.recordLogs();
        (bool ok, uint256 id) = _tryMint(GATE - 1, 0); // all the gas the test has
        assertTrue(ok && id == GATE);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 seen;
        for (uint256 i = 0; i < logs.length; ++i) {
            assertTrue(logs[i].emitter != manager, "the mint touched the PoolManager");
            assertTrue(logs[i].emitter != address(token), "the mint touched the Token");
            if (logs[i].emitter == address(hook)) {
                assertEq(logs[i].topics[0], IHookLike.Funded.selector, "the hook did more than account the ETH");
                seen |= 1;
            }
            if (logs[i].emitter == address(collection) && logs[i].topics[0] == ICollectionLike.HookFunded.selector) {
                seen |= 4;
            }
            if (logs[i].emitter == address(collection) && logs[i].topics[0] == ICollectionLike.Mined.selector) {
                seen |= 8;
            }
        }
        assertEq(seen, 13, "Funded, HookFunded and Mined, and nothing else from the hook");
        _assertClosed("gate reached, pool not opened yet");
        assertEq(hook.launchReserve(), RESERVE_AT_GATE);
        assertEq(hook.projectDue(), PROJECT_AT_GATE);
        assertEq(token.totalSupply(), 0);
        _checkBooks();

        vm.recordLogs();
        _openPool();
        logs = vm.getRecordedLogs();
        seen = 0;
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].emitter == address(hook) && logs[i].topics[0] == IHookLike.Launched.selector) {
                (uint128 liquidity, uint256 ethUsed, uint256 tokenUsed) =
                    abi.decode(logs[i].data, (uint128, uint256, uint256));
                assertEq(liquidity, hook.launchLiquidity());
                assertEq(ethUsed, hook.launchEthUsed());
                assertEq(tokenUsed, token.balanceOf(manager));
                seen |= 1;
            }
            if (logs[i].emitter == address(hook) && logs[i].topics[0] == IHookLike.TradingOpened.selector) seen |= 2;
        }
        assertEq(seen, 3, "Launched and TradingOpened in the openPool() transaction");
        _assertOpenedAsSpecified(RESERVE_AT_GATE);
        assertEq(opener.balance, 0, "the opener gains nothing");
        assertEq(token.balanceOf(opener), 0);
        vm.expectRevert(IHookLike.AlreadyLaunched.selector);
        hook.openPool();
        _checkBooks();
        _checkSolvency();
    }

    /// @dev The gas of the threshold mint. A wallet sends what `eth_estimateGas` returns, the lowest gas with
    ///      which the transaction succeeds (found here by bisection), or any amount above it. Whatever the
    ///      limit, the mint either fails as a whole or succeeds with the hook paid, and leaves the pool closed:
    ///      there is no gas-dependent branch left anywhere on the path. (That the gas USED is the same for
    ///      every limit is asserted in test/audit/AuditIntegration.t.sol, which is not run in isolate mode.)
    function test_gate_mintGasDoesNotDependOnTheGate() public {
        _mintTo(GATE - 2);
        _advance(5000, 1);
        // the mint before the gate, for comparison (same epoch, same price, same split)
        uint256 snap = vm.snapshotState();
        (bool before,) = _tryMint(GATE - 2, 0);
        assertTrue(before);
        uint256 gasBeforeGate = lastMintGas;
        vm.revertToState(snap);
        _mintNext();
        _advance(5000, 1);

        uint256 lowest = _lowestGas(GATE - 1, false);
        emit log_named_uint("lowest call gas, mint 1016 succeeds", lowest);
        emit log_named_uint("call gas used by mint 1015 (ample gas)", gasBeforeGate);

        uint256[6] memory probes = [lowest, lowest + 100_000, 1_000_000, 2_000_000, 4_000_000, 30_000_000];
        for (uint256 i = 0; i < probes.length; ++i) {
            snap = vm.snapshotState();
            (bool ok,) = _tryMint(GATE - 1, probes[i]);
            assertTrue(ok, "mint succeeds");
            assertFalse(hook.launched(), "no gas limit opens the pool");
            assertEq(_sqrtPrice(), 0, "no pool");
            assertEq(hook.launchReserve(), RESERVE_AT_GATE, "the ETH arrived");
            assertEq(collection.hookDue(), 0, "nothing deferred");
            vm.revertToState(snap);
        }
        // the lock of token 1016 and that of token 1015 differ (other curve, other scalar), nothing else does
        assertApproxEqAbs(lowest, gasBeforeGate, 60_000, "the threshold mint needs what its neighbour uses");

        // around the lowest limit a mint either fails as a whole or succeeds with the hook paid: the real hook
        // cannot be starved into a deferred share (`hookDue` stays 0)
        for (uint256 gasLimit = lowest - 40_000; gasLimit <= lowest + 40_000; gasLimit += 1000) {
            snap = vm.snapshotState();
            (bool ok,) = _tryMint(GATE - 1, gasLimit);
            assertEq(ok, gasLimit >= lowest, "one threshold");
            if (ok) {
                assertEq(collection.hookDue(), 0, "nothing deferred");
                assertEq(hook.launchReserve(), RESERVE_AT_GATE);
            }
            assertFalse(hook.launched());
            vm.revertToState(snap);
        }

        (bool minted, uint256 id) = _tryMint(GATE - 1, lowest);
        assertTrue(minted && id == GATE, "mint with the estimated gas");
        assertEq(collection.totalMinted(), GATE);
        _assertClosed("gate reached, pool not opened yet");
        assertEq(hook.launchReserve(), RESERVE_AT_GATE);
        _checkBooks();

        // anyone, any time later; openPool() is all-or-nothing in gas too
        _advance(777, 5);
        uint256 lowestOpen;
        for (uint256 gasLimit = 100_000; gasLimit <= 800_000 && lowestOpen == 0; gasLimit += 20_000) {
            snap = vm.snapshotState();
            vm.prank(mallory);
            try hook.openPool{gas: gasLimit}() {
                lowestOpen = gasLimit;
            } catch {
                assertFalse(hook.launched());
                assertEq(_sqrtPrice(), 0, "a failed opening leaves no pool");
                assertEq(hook.launchReserve(), RESERVE_AT_GATE);
            }
            vm.revertToState(snap);
        }
        emit log_named_uint("lowest gas limit for openPool() (20k steps)", lowestOpen);
        assertGt(lowestOpen, 0);
        vm.prank(mallory);
        uint256 g = gasleft();
        hook.openPool();
        g -= gasleft();
        emit log_named_uint("openPool() call gas", g);
        _noteOpening(0);
        _assertOpenedAsSpecified(RESERVE_AT_GATE);
        assertEq(token.launchSupply(), LAUNCH_SUPPLY, "307,321.2 TOKEN");
        assertEq(mallory.balance, 1_000_000 ether, "the opener gains nothing");
        assertEq(token.balanceOf(mallory), 0);
        assertEq(hook.tradingSince(), block.timestamp, "the fee decay starts at the opening");
        _checkBooks();
        _checkSolvency();
    }

    /// @dev SPEC 15.2 / 15.3 (v1.2): ETH that reaches the hook after the gate but before `openPool()` is treated
    ///      exactly like ETH before the gate: 25 % project share, 75 % launch reserve. Several mints, burns,
    ///      claims, a gift and a royalty land in that window; the opening then takes the whole reserve of that
    ///      moment, T = reserve / LAUNCH_PRICE, and TOKEN minted by burns in the window is not part of it.
    function test_gate_lateOpeningTakesTheWholeReserve() public {
        _mintTo(GATE);
        _assertClosed("gate reached");
        uint256 reserve = RESERVE_AT_GATE;
        uint256 projectDue = PROJECT_AT_GATE;
        assertEq(hook.launchReserve(), reserve);
        uint256 burnRewards;

        for (uint256 i = 1; i <= 9; ++i) {
            // a mint after the gate (epoch 7 begins at 1017: epoch 6 joins, the price doubles)
            (uint256 fundedBefore,,,,) = hook.totals();
            uint256 id = _mintNext();
            assertEq(id, GATE + i);
            (uint256 funded,,,,) = hook.totals();
            uint256 toHook = funded - fundedBefore;
            assertGe(toHook, 0.000006 ether * 1016, "hook share of an epoch-7 mint (plus the dead cut)");
            uint256 share = toHook * 2500 / 10_000;
            projectDue += share;
            reserve += toHook - share;
            assertFalse(hook.launched(), "a mint after the gate opened the pool");
            assertEq(hook.launchReserve(), reserve, "75 % of the push to the reserve");
            assertEq(hook.projectDue(), projectDue, "25 % of the push to the project");
            assertEq(hook.queue(), 0, "no buyback queue before the pool exists");
            assertEq(collection.hookDue(), 0);
            _checkBooks();

            // burns and claims in the window
            if (i % 3 == 1) {
                (uint256 reward, uint256 rent) = _burn(i * 37);
                burnRewards += reward;
                assertGt(reward, 0);
                assertGt(rent, 0, "epoch 6 and older tokens have rent once 1017 exists");
                assertEq(hook.launchReserve(), reserve, "a burn does not touch the reserve");
            } else if (i % 3 == 2) {
                assertGt(_claim(i * 41), 0);
            }
            // TOKEN from burns exists and moves, but cannot be sold: there is still no pool
            assertEq(token.totalSupply(), burnRewards);
            _assertClosed("in the window between the gate and openPool()");
            _checkBooks();
        }
        // a burn of a token minted in the window itself (the newest one cannot be burned)
        vm.prank(collection.ownerOf(GATE + 9));
        vm.expectRevert(ICollectionLike.NoNextMintYet.selector);
        collection.burn(GATE + 9);
        (uint256 rewardNew,) = _burn(GATE + 3);
        assertEq(rewardNew, 1000 ether, "a token of the current epoch gives the base reward");
        burnRewards += rewardNew;

        // other inflows in the window follow the same split
        _gift(alice, 1 ether);
        reserve += 0.75 ether;
        projectDue += 0.25 ether;
        assertEq(_royaltyEth(500, 2 ether), 0.1 ether);
        reserve += 0.075 ether;
        projectDue += 0.025 ether;
        assertEq(hook.launchReserve(), reserve);
        assertEq(hook.projectDue(), projectDue);
        // the project can be paid before the opening; the reserve is untouched
        hook.withdrawProject();
        assertEq(project.balance, projectDue);
        assertEq(hook.launchReserve(), reserve);
        _checkBooks();
        _checkSolvency();

        assertGt(reserve, RESERVE_AT_GATE + 9 * 0.000006 ether * 1016 * 3 / 4, "the window's mints are in the reserve");
        _openPool();
        _assertOpenedAsSpecified(reserve);
        assertEq(token.launchSupply(), reserve * 1 ether / LAUNCH_PRICE, "T = whole reserve / LAUNCH_PRICE");
        assertEq(token.totalSupply(), burnRewards + token.launchSupply() - gLaunchLeftover, "burn TOKEN is outside");
        assertEq(hook.projectDue(), 0);
        _checkBooks();
        _checkSolvency();

        // from the opening on, mint ETH feeds the buyback queue
        uint256 queueBefore = hook.queue();
        (uint256 f0,,,,) = hook.totals();
        _mintNext();
        (uint256 f1,,,,) = hook.totals();
        assertEq(hook.queue() - queueBefore, (f1 - f0) - (f1 - f0) * 2500 / 10_000);
        assertEq(hook.launchReserve(), 0);
        // and the burners of the window can sell
        _advance(600, 5);
        address seller = _ownerOfLock(37);
        Res memory s1 = _sellExactIn(seller, token.balanceOf(seller));
        assertGt(s1.dEth, 0, "TOKEN from a burn in the window sells after the opening");
        _checkBooks();
        _checkSolvency();
    }

    // ------------------------------------------------------------------------------------------ fee

    function test_fee_decaysFrom50To5PercentIn60Seconds() public {
        _reachGate();
        uint256 since = hook.tradingSince();
        assertEq(since, block.timestamp);
        uint256[7] memory secs = [uint256(0), 1, 15, 30, 45, 60, 600];
        uint256[7] memory bps = [uint256(5000), 4925, 3875, 2750, 1625, 500, 500];
        for (uint256 i = 0; i < secs.length; ++i) {
            if (i != 0) _advance(since + secs[i] - block.timestamp, 1);
            assertEq(hook.currentFee(), bps[i], "fee schedule");
            assertEq(hook.feeAt(since + secs[i]), bps[i]);

            Res memory b = _buyExactIn(alice, 0.02 ether);
            assertEq(b.fee, 0.02 ether * bps[i] / BPS, "buy: fee = x * f");
            assertEq(b.dEth, -0.02 ether, "buy: pays exactly x");
            assertEq(-b.poolEth, int256(0.02 ether - b.fee), "buy: the pool swaps x - fee");
            assertEq(b.dTok, b.poolTok);
            _checkBooks();

            Res memory s = _sellExactIn(alice, uint256(b.dTok) / 2);
            assertEq(s.fee, (uint256(s.poolEth) * bps[i] + BPS - 1) / BPS, "sell: fee = ceil(out * f)");
            assertEq(s.dEth, s.poolEth - int256(s.fee), "sell: receives out - fee");
            _checkBooks();
        }
        // the two exact-output kinds at the final fee
        _nextBlock();
        Res memory bo = _buyExactOut(alice, 100 ether);
        assertEq(bo.dTok, 100 ether, "buy exact out: receives exactly");
        uint256 poolIn = uint256(-bo.poolEth);
        assertEq(bo.fee, (poolIn * BPS + 9499) / 9500 - poolIn, "buy exact out: fee on top");
        assertEq(bo.dEth, -int256(poolIn + bo.fee));
        Res memory so = _sellExactOut(alice, 0.0001 ether);
        assertEq(so.dEth, 0.0001 ether, "sell exact out: receives exactly");
        assertEq(so.fee, (uint256(0.0001 ether) * BPS + 9499) / 9500 - 0.0001 ether);
        assertEq(uint256(so.poolEth), 0.0001 ether + so.fee);
        _checkBooks();
        (, uint256 fees,,,) = hook.totals();
        assertGt(fees, 0.04 ether, "the launch fees went to the hook");
    }

    // ------------------------------------------------------------------------------------------ burns

    function test_burns_beforeTheGate_mintTokenThatSellsOnlyAfterTheOpening() public {
        _mintTo(600);
        address o1 = collection.ownerOf(1);
        address o599 = collection.ownerOf(599);
        // the latest token cannot be burned
        vm.prank(collection.ownerOf(600));
        vm.expectRevert(ICollectionLike.NoNextMintYet.selector);
        collection.burn(600);

        (uint256 r1,) = _burn(1);
        assertEq(r1, _expectedReward(1, 600), "epoch-0 token burned in epoch 6");
        assertEq(r1, uint256(31.25 ether) * (1022 - 95) / 1022);
        (uint256 r599,) = _burn(599);
        assertEq(r599, 1000 ether, "a token of the current epoch gives the base reward");
        assertEq(token.totalSupply(), r1 + r599, "the only TOKEN in existence");
        assertFalse(token.launchMinted());
        _checkBooks();
        _assertClosed("burn rewards exist, the pool does not");

        // TOKEN moves freely but cannot be sold: there is no pool
        vm.prank(o1);
        token.transfer(alice, r1 / 2);
        assertFalse(_trySwap(alice, _params(false, -int256(r1 / 2)), 0), "no sale before the opening");
        vm.prank(alice);
        token.transfer(o1, r1 / 2);

        // the dead token's rent share goes to the hook from the next mint on (30 %)
        (uint256 fundedBefore,,,,) = hook.totals();
        _mintNext();
        (uint256 funded,,,,) = hook.totals();
        assertEq(funded - fundedBefore, 0.000006 ether * 504 + 0.000014 ether * 3 / 10, "dead cut");
        _checkBooks();

        // to the gate: the pool is sized by the reserve alone, whatever TOKEN already exists
        _mintTo(GATE - 1);
        uint256 reserve = hook.launchReserve() + 0.000006 ether * 504 * 3 / 4 + 0.000014 ether * 3 / 10 * 3 / 4;
        _mintNext();
        assertFalse(hook.launched());
        assertEq(hook.launchReserve(), reserve);
        _openPool();
        assertGt(reserve, RESERVE_AT_GATE, "the dead cut made the reserve larger");
        _assertOpenedAsSpecified(reserve);
        assertEq(token.totalSupply(), r1 + r599 + token.launchSupply() - gLaunchLeftover);
        _checkBooks();

        // now they sell
        _advance(600, 5);
        Res memory s = _sellExactIn(o1, r1);
        assertEq(s.dTok, -int256(r1));
        assertGt(s.dEth, 0, "sold after the opening");
        assertApproxEqRel(uint256(s.dEth), r1 * LAUNCH_PRICE / 1 ether * 95 / 100, 0.01e18, "near the launch price");
        Res memory s2 = _sellExactIn(o599, r599);
        assertGt(s2.dEth, 0);
        _checkBooks();
        _checkSolvency();
    }

    function test_burns_afterTheGate_mintAndSell() public {
        _reachSteady();
        _mintTo(GATE + 2);
        uint256 minted = collection.totalMinted();
        address o1016 = collection.ownerOf(GATE);
        address o9 = collection.ownerOf(9);
        uint256 supply = token.totalSupply();
        uint256 rent = collection.claimable(GATE);
        assertGt(rent, 0, "epoch 6 joined at the first mint of epoch 7");

        (uint256 reward, uint256 paid) = _burn(GATE);
        assertEq(paid, rent);
        assertEq(reward, _expectedReward(GATE, minted));
        assertEq(reward, uint256(1000 ether) * (2 * 1023 - 1) / (2 * 1023), "previous epoch, one mint in");
        (uint256 reward9,) = _burn(9);
        assertEq(reward9, _expectedReward(9, minted));
        assertEq(token.totalSupply(), supply + reward + reward9, "burns mint TOKEN after the gate too");
        vm.expectRevert(ICollectionLike.NoSuchToken.selector);
        collection.claim(GATE);
        _checkBooks();

        _nextBlock();
        Res memory s = _sellExactIn(o1016, reward);
        assertGt(s.dEth, 0);
        Res memory s9 = _sellExactIn(o9, reward9);
        assertGt(s9.dEth, 0);
        _checkBooks();
        _checkSolvency();
    }

    // ------------------------------------------------------------------------------------------ buyback

    function test_buyback_runsInsideLaterSwapsWithinTheNewLimits() public {
        _reachSteady();
        _gift(bob, 0.2 ether); // 0.15 ETH queued, 0.05 ETH for the project
        _mintNext(); // mint ETH after the opening is queued as well
        assertGt(hook.queue(), 0.15 ether);
        Res memory first = _buyExactIn(alice, 0.05 ether);
        uint256 aliceTokens = uint256(first.dTok);

        uint256 blocks;
        uint256 burnedTotal;
        uint256 supply = token.totalSupply();
        while (hook.queue() > 0 && blocks < 400) {
            _nextBlock();
            ++blocks;
            uint160 start = _sqrtPrice();
            uint256 cap = _depthAt(start) / 125;
            assertEq(hook.capNow(), cap, "cap = ETH depth / 125 at the block start");
            uint256 queueBefore = hook.queue();

            // somebody trades; the buyback rides in the same transaction
            Res memory r = blocks % 2 == 0 ? _buyExactIn(alice, 0.001 ether) : _sellExactIn(alice, aliceTokens / 500);
            assertEq(r.bbEvents, 1, "one buyback in the first swap of the block");
            assertLe(r.bbSpent, cap, "within the per-block cap");
            assertGt(r.bbBurned, 0, "bought and burned");
            assertGe(_sqrtPrice(), _limitFrom(start) - 1, "never beyond 1 % above the block-start price");
            assertEq(hook.capNow(), cap, "the cap of this block is fixed");
            (, uint256 spentInBlock,) = hook.capState();
            assertEq(spentInBlock, r.bbSpent);
            burnedTotal += r.bbBurned;
            _checkBooks();

            // more trades in the same block never spend past the cap or the price limit
            Res memory again = _sellExactIn(alice, aliceTokens / 500);
            burnedTotal += again.bbBurned;
            (, spentInBlock,) = hook.capState();
            assertLe(spentInBlock, cap, "cap holds over the whole block");
            assertGe(_sqrtPrice(), _limitFrom(start) - 1);
            if (hook.queue() < queueBefore) assertLe(queueBefore - hook.queue(), cap, "the queue falls by <= cap");
            _checkBooks();
        }
        assertEq(hook.queue(), 0, "the queue drains over the blocks");
        assertGt(blocks, 10, "spread over many blocks");
        (,, uint256 spent, uint256 burned,) = hook.totals();
        assertEq(burned, burnedTotal);
        assertGt(spent, 0.15 ether);
        assertLt(token.totalSupply(), supply, "supply shrank");
        emit log_named_uint("blocks to drain the queue", blocks);

        // the standalone entry point does the same for anyone
        _gift(bob, 0.01 ether);
        _nextBlock();
        Res memory b = _buyback();
        assertEq(b.bbEvents, 1);
        _checkBooks();
        _checkSolvency();
    }

    function test_cap_cannotBeInflatedInsideOneTransaction() public {
        _reachSteady();
        _gift(bob, 8 ether); // a large queue worth attacking
        _nextBlock();
        uint160 start = _sqrtPrice();
        uint256 cap = hook.capNow();
        assertEq(cap, _depthAt(start) / 125);
        uint256 supplyBefore = token.totalSupply();

        // liquidity cannot be added by anyone, nor ETH donated, to enlarge the depth
        vm.prank(mallory);
        vm.expectRevert();
        router.modifyLiquidity{value: 100 ether}(
            key, ModifyLiquidityParams({tickLower: -887220, tickUpper: 887220, liquidityDelta: 1e21, salt: 0})
        );
        // a donation is possible (SPEC 15.2: it accrues to the hook's position and is never collected) but
        // changes neither the liquidity nor the price, so it buys no cap
        uint128 liquidityBefore = _liquidity();
        vm.prank(mallory);
        router.donate{value: 10 ether}(key, 10 ether);
        gDonated += 10 ether;
        assertEq(_liquidity(), liquidityBefore, "donation: liquidity unchanged");
        assertEq(_sqrtPrice(), start, "donation: price unchanged");
        assertEq(hook.capNow(), cap, "donation: cap unchanged");
        _checkBooks();

        // pump the pool's ETH side 30-fold in the first trade of the block, then trade again and again
        Res memory pump = _buyExactIn(mallory, 50 ether);
        assertGt(_depthAt(_sqrtPrice()), 20 * _depthAt(start), "the pool holds far more ETH now");
        assertEq(hook.capNow(), cap, "the cap is the block-start cap");
        uint256 spentTotal = pump.bbSpent;
        for (uint256 i = 0; i < 5; ++i) {
            Res memory r = _sellExactIn(mallory, uint256(pump.dTok) / 5);
            spentTotal += r.bbSpent;
            Res memory b = _buyback();
            spentTotal += b.bbSpent;
            assertEq(hook.capNow(), cap);
        }
        (, uint256 spentInBlock,) = hook.capState();
        assertEq(spentInBlock, spentTotal);
        assertLe(spentTotal, cap, "one block spends at most the block-start cap");
        assertLt(mallory.balance, 1_000_000 ether, "and the round trip cost the attacker fees");
        assertLt(token.totalSupply(), supplyBefore + 1, "nothing but burns happened to the supply");
        _checkBooks();

        // the next block measures the pool again
        _nextBlock();
        assertEq(hook.capNow(), _depthAt(_sqrtPrice()) / 125);
        _checkBooks();
    }

    // ------------------------------------------------------------------------------------------ royalties

    function test_royalties_ethAndWethReachTheHookAndTheProjectIsPaid() public {
        // before the gate a royalty feeds the launch reserve
        _mintTo(100);
        (address receiver, uint256 amount) = collection.royaltyInfo(7, 1 ether);
        assertEq(receiver, address(hook));
        assertEq(amount, 0.05 ether, "5 %");
        uint256 reserveBefore = hook.launchReserve();
        assertEq(_royaltyEth(7, 1 ether), 0.05 ether);
        assertEq(hook.launchReserve() - reserveBefore, 0.0375 ether, "75 % to the reserve");
        _checkBooks();

        // WETH royalties wait in the hook until anyone unwraps them
        assertEq(_royaltyWeth(8, 2 ether), 0.1 ether);
        assertEq(IWETHLike(weth).balanceOf(address(hook)), 0.1 ether);
        assertEq(hook.launchReserve() - reserveBefore, 0.0375 ether, "WETH is not counted yet");
        _checkBooks();
        vm.prank(mallory);
        hook.unwrapRoyalties();
        assertEq(IWETHLike(weth).balanceOf(address(hook)), 0);
        assertEq(hook.launchReserve() - reserveBefore, 0.1125 ether);
        vm.expectRevert(IHookLike.NothingDue.selector);
        hook.unwrapRoyalties();
        _checkBooks();

        // the project share can be withdrawn by anyone, to the project only
        uint256 due = hook.projectDue();
        vm.prank(mallory);
        hook.withdrawProject();
        assertEq(project.balance, due);
        assertEq(hook.projectDue(), 0);
        _checkBooks();

        // the reserve with the royalties in it becomes the pool
        _mintTo(GATE);
        _openPool();
        _assertOpenedAsSpecified(RESERVE_AT_GATE + 0.1125 ether);

        // after the gate royalties feed the buyback queue
        _advance(600, 5);
        uint256 queueBefore = hook.queue();
        _royaltyEth(500, 4 ether);
        assertEq(hook.queue() - queueBefore, 0.15 ether);
        _royaltyWeth(501, 4 ether);
        hook.unwrapRoyalties();
        assertEq(hook.queue() - queueBefore, 0.3 ether);
        // (a small trade: a buy of more than 0.5 % of the pool's ETH uses up the 1 % price limit by itself)
        Res memory r = _buyExactIn(alice, 0.001 ether);
        assertEq(r.bbEvents, 1, "royalties are bought back and burned");
        hook.withdrawProject();
        (,,,, uint256 paid) = hook.totals();
        assertEq(project.balance, paid);
        _checkBooks();
        _checkSolvency();
    }

    // ------------------------------------------------------------------------------------------ rent

    function test_rent_claimsTransfersAndBurnsInterleaved() public {
        _mintTo(120);
        uint256 burned;
        uint256 claimed;
        uint256 moved;
        for (uint256 step = 0; collection.totalMinted() < 420; ++step) {
            _mintNext();
            uint256 minted = collection.totalMinted();
            uint256 id = (step * 7919) % (minted - 1) + 1;
            bool alive = _exists(id);
            if (alive && step % 3 == 0 && collection.claimable(id) != 0) {
                uint256 expected = collection.claimable(id);
                assertEq(_claim(id), expected);
                assertEq(collection.claimable(id), 0, "claimed");
                ++claimed;
            } else if (alive && step % 3 == 1) {
                // rent follows the token, not the holder
                address owner = collection.ownerOf(id);
                uint256 accrued = collection.claimable(id);
                address to = step % 2 == 0 ? alice : bob;
                vm.prank(owner);
                collection.transferFrom(owner, to, id);
                assertEq(collection.claimable(id), accrued, "a transfer moves the unclaimed rent with the token");
                if (accrued != 0 && step % 4 == 1) assertEq(_claim(id), accrued, "the new owner claims");
                ++moved;
            } else if (alive && step % 3 == 2) {
                (uint256 reward,) = _burn(id);
                assertEq(reward, _expectedReward(id, minted));
                assertEq(collection.claimable(id), 0);
                ++burned;
            }
            _checkBooks();
            if (step % 25 == 0) _checkSolvency();
        }
        assertGt(burned, 50);
        assertGt(claimed, 10);
        assertGt(moved, 50);
        assertEq(collection.totalBurned(), burned);
        assertEq(collection.totalSupply(), collection.totalMinted() - burned);
        assertEq(token.totalSupply(), gBurnRewards, "before the gate all TOKEN comes from burns");
        _checkSolvency();

        // on to the gate and beyond with a third of the early tokens gone
        _mintTo(GATE);
        assertFalse(hook.launched());
        _openPool();
        assertGt(token.launchSupply(), LAUNCH_SUPPLY, "dead tokens' rent share enlarged the reserve");
        _mintTo(GATE + 20);
        _checkBooks();
        uint256 dust = _checkSolvency();
        emit log_named_uint("unowed wei in the collection", dust);
    }

    /// @dev SPEC 11.6 with the real contracts: an owner that cannot receive ETH (a vault) burns, claims and
    ///      claims in a batch; nothing reverts, the rent is credited, the collection keeps holding it, and the
    ///      vault takes it out later. The TOKEN reward of the burn is minted all the same.
    function test_rent_ownerRefusingEthIsCreditedAndPaidLater() public {
        _mintTo(40);
        Vault vault = new Vault();
        uint256[] memory ids = new uint256[](4);
        (ids[0], ids[1], ids[2], ids[3]) = (3, 9, 10, 12);
        for (uint256 i = 0; i < ids.length; ++i) {
            address from = collection.ownerOf(ids[i]);
            vm.prank(from);
            collection.transferFrom(from, address(vault), ids[i]);
        }
        _mintTo(60);
        uint256 heldBefore = address(collection).balance;

        // claim: credited, not paid, not reverted
        uint256 c3 = collection.claimable(3);
        assertGt(c3, 0);
        vm.expectEmit(true, false, false, true, address(collection));
        emit ICollectionLike.RentDeferred(address(vault), c3);
        assertEq(_claim(3), c3);
        assertEq(collection.owed(address(vault)), c3);
        assertEq(collection.claimable(3), 0, "the token's rent is settled");
        _checkBooks();

        // claimMany of a vault token and a stranger's token by their owners: the vault's batch goes through
        uint256 c9 = collection.claimable(9);
        uint256 c10 = collection.claimable(10);
        uint256[] memory two = new uint256[](2);
        (two[0], two[1]) = (9, 10);
        vm.prank(address(vault));
        assertEq(collection.claimMany(two), c9 + c10);
        gRentCredited += c9 + c10;
        assertEq(collection.owed(address(vault)), c3 + c9 + c10);

        // burn: the exit cannot be blocked by the owner's own receive()
        uint256 c12 = collection.claimable(12);
        (uint256 reward,) = _burn(12);
        assertGt(reward, 0);
        assertEq(token.balanceOf(address(vault)), reward, "the burn reward is minted");
        uint256 credit = c3 + c9 + c10 + c12;
        assertEq(collection.owed(address(vault)), credit);
        assertEq(collection.totalOwed(), credit);
        assertEq(address(collection).balance, heldBefore, "credited rent stays in the collection");
        _checkBooks();
        _checkSolvency();

        // nobody else can take it; the vault cannot take it to itself while it refuses ETH
        vm.prank(mallory);
        vm.expectRevert(ICollectionLike.NothingToClaim.selector);
        collection.withdrawOwedTo(mallory);
        vm.prank(address(vault));
        vm.expectRevert(ICollectionLike.TransferFailed.selector);
        collection.withdrawOwed();
        assertEq(collection.owed(address(vault)), credit, "a failed withdrawal keeps the credit");

        // mints go on in between; the credit is not diluted and not shared
        _mintTo(70);
        assertEq(collection.owed(address(vault)), credit);
        _checkSolvency();

        // the vault names an address that can receive
        address safe = makeAddr("pquantum.integration.safe");
        vm.expectEmit(true, true, false, true, address(collection));
        emit ICollectionLike.OwedWithdrawn(address(vault), safe, credit);
        assertEq(_withdrawOwed(address(vault), safe), credit);
        assertEq(safe.balance, credit);
        assertEq(collection.totalOwed(), 0);
        vm.deal(safe, 0);
        _checkBooks();
        _checkSolvency();

        // once it accepts ETH it is paid directly again
        vault.setRejecting(false);
        uint256 again = collection.claimable(3);
        assertGt(again, 0);
        assertEq(_claim(3), again);
        assertEq(collection.owed(address(vault)), 0, "paid, not credited");
        vm.deal(address(vault), 0);
        _checkBooks();

        // L-2: the collection takes no ETH with approvals and transfers
        address o20 = collection.ownerOf(20);
        vm.deal(o20, 1 ether);
        vm.startPrank(o20);
        vm.expectRevert(ICollectionLike.WrongPayment.selector);
        collection.approve{value: 1}(alice, 20);
        vm.expectRevert(ICollectionLike.WrongPayment.selector);
        collection.transferFrom{value: 1}(o20, alice, 20);
        vm.expectRevert(ICollectionLike.WrongPayment.selector);
        collection.safeTransferFrom{value: 1}(o20, alice, 20);
        vm.expectRevert(ICollectionLike.WrongPayment.selector);
        collection.safeTransferFrom{value: 1}(o20, alice, 20, "");
        vm.stopPrank();
        vm.deal(o20, 0);
        _checkBooks();
        _checkSolvency();
    }

    function _exists(uint256 id) internal view returns (bool) {
        try collection.ownerOf(id) returns (address owner) {
            return owner != address(0);
        } catch {
            return false;
        }
    }

    // ------------------------------------------------------------------------------------------ reveal, URI

    function test_reveal_andTokenURIThroughTheRenderer() public {
        _mintTo(40);
        (bytes32 seed, bool revealed,) = collection.seedOf(1);
        assertTrue(revealed, "mints reveal older tokens");
        assertTrue(seed != bytes32(0));
        (, bool lastRevealed,) = collection.seedOf(40);
        assertFalse(lastRevealed);
        _advance(24, 2);
        collection.reveal(40);
        (bytes32 seed40, bool revealed40, bool fallback40) = collection.seedOf(40);
        assertTrue(revealed40 && !fallback40 && seed40 != bytes32(0));

        // every layer has the real renderer of contracts/core (the art), not the placeholder
        assertFalse(dep.rendererIsPlaceholder);
        assertFalse(_isPlaceholderRenderer(dep.renderer));
        assertGt(dep.rendererVectorsChecked, 1, "compared with the JS reference at deployment");
        assertEq(IRendererLike(dep.renderer).PRIMES(), dep.primes);
        assertEq(collection.RENDERER(), dep.renderer);

        // the collection hands the renderer exactly its stored data
        string memory uri = collection.tokenURI(40);
        assertEq(_prefix(uri, 29), "data:application/json;base64,", "a data URI");
        TokenData memory t = TokenData({
            tokenId: 40,
            seed: seed40,
            revealed: true,
            fallbackSeed: false,
            level: collection.levelOf(40),
            epoch: 2,
            mintedAt: collection.mintedAt(40),
            mintBlock: collection.mintBlock(40)
        });
        assertEq(uri, IRendererLike(dep.renderer).tokenURI(t), "revealed token");
        assertEq(collection.contractURI(), IRendererLike(dep.renderer).contractURI());

        // a token that is not revealed yet is drawn sealed, whatever else is known about it
        _mintTo(41);
        (, bool revealed41,) = collection.seedOf(41);
        assertFalse(revealed41);
        t = TokenData({
            tokenId: 41,
            seed: bytes32(0),
            revealed: false,
            fallbackSeed: false,
            level: collection.levelOf(41),
            epoch: 2,
            mintedAt: collection.mintedAt(41),
            mintBlock: collection.mintBlock(41)
        });
        string memory sealedUri = collection.tokenURI(41);
        assertEq(sealedUri, IRendererLike(dep.renderer).tokenURI(t), "sealed token");
        assertTrue(keccak256(bytes(sealedUri)) != keccak256(bytes(uri)));
        _checkBooks();
    }

    /// @dev The placeholder renderer exists only behind the explicit flag, and only on testnets: a second,
    ///      complete deployment with the flag passes the checklist there; without the flag an already deployed
    ///      placeholder is refused; with the ownerless contracts the flag itself is refused.
    function test_deployment_placeholderRendererOnlyBehindTheFlag() public {
        address d2 = makeAddr("pquantum.integration.deployer2");
        Config memory c = cfg;
        c.primes = dep.primes;
        c.mintStart = uint64(block.timestamp + 3600);
        c.placeholderRenderer = true;
        if (!testnet) {
            vm.expectRevert(
                abi.encodeWithSelector(CheckFailed.selector, "config: the placeholder renderer is for testnets only")
            );
            this.checkConfigExternal(c);
            return;
        }
        Plan memory p = _plan(c, d2, 0);
        vm.startPrank(d2);
        Deployment memory second = _execute(c, p);
        vm.stopPrank();
        assertTrue(second.rendererIsPlaceholder && second.rendererVectorsChecked == 0);
        assertTrue(_isPlaceholderRenderer(second.renderer));
        assertEq(
            second.renderer, vm.computeCreateAddress(d2, 0), "Primes reused: the renderer is the first transaction"
        );
        assertEq(vm.getNonce(d2), 4, "renderer, hook, token, collection");
        _checklist(c, second);
        assertEq(ICollectionLike(second.collection).RENDERER(), second.renderer);

        // the same placeholder, reused by address: accepted with the flag, refused without it
        c.renderer = second.renderer;
        (bool placeholder,) = _checkRenderer(c, second.renderer);
        assertTrue(placeholder);
        c.placeholderRenderer = false;
        vm.expectRevert(
            abi.encodeWithSelector(
                CheckFailed.selector, "renderer: this is the testnet placeholder; ask for it explicitly"
            )
        );
        this.checkRendererExternal(c, second.renderer);

        // and the real renderer is refused when the placeholder was asked for
        c.placeholderRenderer = true;
        vm.expectRevert(
            abi.encodeWithSelector(CheckFailed.selector, "renderer: the placeholder was asked for, this is not it")
        );
        this.checkRendererExternal(c, dep.renderer);
    }

    /// @dev A renderer that is neither the artifact of contracts/core nor the placeholder is refused, and so is
    ///      one whose prime table is not the prime table.
    function test_deployment_refusesAnyOtherRenderer() public {
        Config memory c = cfg;
        vm.expectRevert(abi.encodeWithSelector(CheckFailed.selector, "renderer: runtime code is not the artifact"));
        this.checkRendererExternal(c, address(router));
        vm.expectRevert(abi.encodeWithSelector(CheckFailed.selector, "renderer: no code"));
        this.checkRendererExternal(c, address(0xBEEF));
        // the real renderer already deployed is accepted by address, and found identical to the JS reference
        (bool placeholder, uint256 vectors) = _checkRenderer(c, dep.renderer);
        assertTrue(!placeholder && vectors == dep.rendererVectorsChecked);
        // its constructor accepts nothing but the prime table
        bytes memory init = abi.encodePacked(vm.getCode(ART_RENDERER), abi.encode(address(router)));
        (address made,) = _tryCreate(init);
        assertEq(made, address(0), "Renderer with a wrong prime table");
    }

    function checkConfigExternal(Config memory c) external view {
        _checkConfig(c);
    }

    function checkRendererExternal(Config memory c, address renderer) external view {
        _checkRenderer(c, renderer);
    }

    function _prefix(string memory s, uint256 n) internal pure returns (string memory) {
        bytes memory b = bytes(s);
        require(b.length >= n, "short");
        bytes memory out = new bytes(n);
        for (uint256 i = 0; i < n; ++i) {
            out[i] = b[i];
        }
        return string(out);
    }

    // ------------------------------------------------------------------------------------------ sweep

    function _life() internal {
        _reachSteady();
        _mintTo(GATE + 6);
        Res memory r = _buyExactIn(alice, 0.3 ether);
        _nextBlock();
        _sellExactIn(alice, uint256(r.dTok) / 3);
        _burn(700);
        _claim(3);
        _royaltyEth(20, 1 ether);
        _royaltyWeth(21, 1 ether); // left wrapped on purpose
        _checkBooks();
    }

    function test_sweep_testnetVariantsGiveEverythingBack() public {
        if (!testnet) return;
        _life();
        uint256 hookEth = address(hook).balance;
        uint256 collectionEth = address(collection).balance;
        uint256 poolEth = manager.balance - pm0;
        assertGt(hookEth, 0);
        assertGt(collectionEth, 4 ether);
        assertGt(poolEth, 1.5 ether);

        // nobody but the sweeper
        vm.prank(mallory);
        vm.expectRevert(IHookLike.NotSweeper.selector);
        hook.sweep();
        vm.prank(mallory);
        vm.expectRevert(ICollectionLike.NotSweeper.selector);
        collection.sweep();
        vm.prank(D);
        vm.expectRevert(IHookLike.NotSweeper.selector);
        hook.sweep();

        vm.startPrank(sweeper);
        SweepReport memory rep = _sweep(address(hook), address(collection));
        vm.stopPrank();
        gSwept += rep.totalEth;
        booksVoid = true;

        assertEq(address(hook).balance, 0, "hook: zero ETH");
        assertEq(address(collection).balance, 0, "collection: zero ETH");
        assertEq(IWETHLike(weth).balanceOf(address(hook)), 0, "hook: zero WETH");
        assertEq(token.balanceOf(address(hook)), 0, "hook: zero TOKEN");
        assertEq(_liquidity(), 0, "no liquidity left in the pool");
        assertEq(hook.launchLiquidity(), 0);
        assertTrue(rep.poolWasOpen);
        assertEq(rep.wethUnwrapped, 0.05 ether);
        assertEq(rep.collectionEth, collectionEth, "everything the collection held");
        assertApproxEqAbs(rep.hookEth, hookEth + 0.05 ether + poolEth, 10, "hook balance + royalties + pool ETH");
        assertEq(sweeper.balance, rep.totalEth);
        assertLe(manager.balance - pm0, 10, "at most rounding dust stays in the PoolManager");
        assertGt(rep.hookToken, 0, "the TOKEN side of the liquidity came out too");
        _checkBooks(); // the system equation still holds: nothing vanished
        emit log_named_decimal_uint("swept from the hook (ETH)", rep.hookEth, 18);
        emit log_named_decimal_uint("swept from the collection (ETH)", rep.collectionEth, 18);

        // a retired deployment neither reverts nor traps ETH: no cap, no buyback, late mints are swept again
        assertEq(hook.capNow(), 0, "no pool, no cap, no division by zero");
        hook.buyback();
        _nextBlock();
        hook.buyback();
        _mintNext();
        assertGt(address(hook).balance, 0);
        vm.startPrank(sweeper);
        SweepReport memory again = _sweep(address(hook), address(collection));
        vm.stopPrank();
        gSwept += again.totalEth;
        assertEq(again.totalEth, 0.00002 ether * 1016, "a late mint is recovered in full");
        assertEq(address(hook).balance + address(collection).balance, 0);
        _checkBooks();
    }

    function test_sweep_worksBeforeThePoolOpens() public {
        if (!testnet) return;
        _mintTo(500);
        _burn(10);
        _royaltyWeth(30, 1 ether);
        uint256 held = address(hook).balance + address(collection).balance;
        vm.startPrank(sweeper);
        SweepReport memory rep = _sweep(address(hook), address(collection));
        vm.stopPrank();
        gSwept += rep.totalEth;
        booksVoid = true;
        assertFalse(rep.poolWasOpen);
        assertEq(rep.totalEth, held + 0.05 ether, "all ETH and the wrapped royalty");
        assertEq(address(hook).balance + address(collection).balance, 0);
        assertEq(IWETHLike(weth).balanceOf(address(hook)), 0);
        assertEq(gMintPaid + 0.05 ether, sweeper.balance + gRentPaid, "minters' ETH: swept or paid out as rent");
        _checkBooks();
    }

    function test_sweep_scriptLogicRefusesChainId1AndForeignPairs() public {
        if (!testnet) return;
        vm.startPrank(sweeper);
        vm.expectRevert();
        this.sweepExternal(address(hook), address(token));
        vm.chainId(1);
        vm.expectRevert(
            abi.encodeWithSelector(SweepRefused.selector, "chain id 1: the mainnet contracts have no sweep")
        );
        this.sweepExternal(address(hook), address(collection));
        vm.stopPrank();
        // and the hook's own sweep refuses the chain as well
        vm.prank(sweeper);
        vm.expectRevert(IHookLike.MainnetForbidden.selector);
        hook.sweep();
    }

    function sweepExternal(address hook_, address collection_) external returns (SweepReport memory) {
        return _sweep(hook_, collection_);
    }

    function test_mainnetContracts_exposeNoSweep() public {
        bytes4 sweepSel = bytes4(keccak256("sweep()"));
        bytes4 sweeperSel = bytes4(keccak256("SWEEPER()"));
        if (testnet) {
            assertTrue(_contains(address(hook).code, sweepSel) && _contains(address(collection).code, sweepSel));
            assertEq(hook.SWEEPER(), sweeper);
            assertEq(collection.SWEEPER(), sweeper);
            assertFalse(_contains(address(token).code, sweepSel), "there is no testnet token");
            return;
        }
        _life();
        assertFalse(_contains(address(hook).code, sweepSel) || _contains(address(hook).code, sweeperSel));
        assertFalse(_contains(address(collection).code, sweepSel) || _contains(address(collection).code, sweeperSel));
        assertFalse(_contains(address(token).code, sweepSel));
        address[4] memory callers = [D, project, sweeper, mallory];
        uint256 held = address(hook).balance + address(collection).balance;
        for (uint256 i = 0; i < callers.length; ++i) {
            vm.startPrank(callers[i]);
            (bool ok,) = address(hook).call(abi.encodeWithSelector(sweepSel));
            assertFalse(ok, "Hook.sweep()");
            (ok,) = address(collection).call(abi.encodeWithSelector(sweepSel));
            assertFalse(ok, "Collection.sweep()");
            (ok,) = address(hook).call(abi.encodeWithSelector(sweeperSel));
            assertFalse(ok, "Hook.SWEEPER()");
            (ok,) = address(collection).call(abi.encodeWithSelector(sweeperSel));
            assertFalse(ok, "Collection.SWEEPER()");
            vm.stopPrank();
        }
        assertEq(address(hook).balance + address(collection).balance, held);

        // liquidity cannot be removed by anyone
        vm.prank(D);
        vm.expectRevert();
        router.modifyLiquidity(
            key, ModifyLiquidityParams({tickLower: -887220, tickUpper: 887220, liquidityDelta: -1e18, salt: 0})
        );
        _checkBooks();
    }

    /// @dev The testnet variants and the placeholder renderer cannot exist on chain id 1.
    function test_testnetCode_refusesChainId1() public {
        uint256 chain = block.chainid;
        uint256 elsewhere = chain == CHAIN_MAINNET ? CHAIN_SEPOLIA : chain;
        address d2 = makeAddr("pquantum.integration.deployer2");

        // an ownerless hook and token on chain id 1, wired for a collection at CREATE(d2, 2)
        vm.chainId(CHAIN_MAINNET);
        Config memory c = cfg;
        c.testnet = false;
        c.sweeper = address(0);
        c.primes = dep.primes;
        c.renderer = dep.renderer;
        c.mintStart = uint64(block.timestamp + 3600);
        Plan memory p = _plan(c, d2, 0);
        vm.startPrank(d2);
        (bool ok,) = CREATE2_DEPLOYER.call(abi.encodePacked(p.salt, p.hookInitCode));
        assertTrue(ok && p.hook.code.length != 0, "Hook on chain id 1");
        vm.setNonce(d2, 1);
        assertEq(_create(p.tokenInitCode, "Token"), p.token);

        // TestnetCollection with every constructor check of its parent satisfied: refused for the chain alone
        c.testnet = true;
        c.sweeper = sweeper;
        bytes memory collectionInit = _collectionInitCode(c, p.primes, p.renderer, p.token, p.hook);
        uint256 snap = vm.snapshotState();
        (address made, bytes4 reason) = _tryCreate(collectionInit);
        assertEq(made, address(0), "TestnetCollection on chain id 1");
        assertEq(reason, ICollectionLike.MainnetForbidden.selector);
        vm.revertToState(snap);
        vm.chainId(elsewhere);
        (made,) = _tryCreate(collectionInit);
        assertEq(made, p.collection, "the same creation succeeds on another chain");
        vm.stopPrank();

        // TestnetHook: the CREATE2 deployer hides the reason, so compare with the same call elsewhere
        bytes memory hookInit = _hookInitCode(c, address(0xB0B1), address(0xB0B2));
        (address predicted, bytes32 salt) = _mineSalt(keccak256(hookInit));
        vm.chainId(CHAIN_MAINNET);
        (ok,) = CREATE2_DEPLOYER.call(abi.encodePacked(salt, hookInit));
        assertFalse(ok, "TestnetHook on chain id 1");
        assertEq(predicted.code.length, 0);
        vm.chainId(elsewhere);
        (ok,) = CREATE2_DEPLOYER.call(abi.encodePacked(salt, hookInit));
        assertTrue(ok && predicted.code.length != 0, "the same creation succeeds on another chain");

        // PlaceholderRenderer
        bytes memory rendererInit = vm.getCode(ART_PLACEHOLDER_RENDERER);
        vm.chainId(CHAIN_MAINNET);
        (made, reason) = _tryCreate(rendererInit);
        assertEq(made, address(0), "PlaceholderRenderer on chain id 1");
        assertEq(reason, ICollectionLike.MainnetForbidden.selector);
        vm.chainId(elsewhere);
        (made,) = _tryCreate(rendererInit);
        assertTrue(made != address(0), "the same creation succeeds on another chain");
        vm.chainId(chain);
    }

    function _tryCreate(bytes memory initCode) internal returns (address made, bytes4 reason) {
        assembly ("memory-safe") {
            made := create(0, add(initCode, 0x20), mload(initCode))
            if iszero(made) {
                returndatacopy(0, 0, 4)
                reason := mload(0)
            }
        }
    }

    // ------------------------------------------------------------------------------------------ gas

    /// @dev Gas of the full flows on this layer, as the caller sees it (the difference of `gasleft()` around the
    ///      call: execution gas without the 21,000 intrinsic and the calldata gas). Run with `--isolate`, so
    ///      that every call is its own transaction and pays for cold accounts and slots.
    function test_gas_fullFlows() public {
        uint256 g;
        _advance(5000, 1);
        _tryMint(0, 0);
        emit log_named_uint("gas mint #1 (epoch 0, 40 bits)", lastMintGas);
        _mintTo(600);
        _advance(5000, 1);
        _tryMint(600, 0);
        emit log_named_uint("gas mint #601 (epoch 6, 50 bits)", lastMintGas);
        vm.prank(collection.ownerOf(3));
        g = gasleft();
        collection.claim(3);
        emit log_named_uint("gas claim", g - gasleft());
        _mintTo(GATE - 1);
        _advance(5000, 1);
        _tryMint(GATE - 1, 0);
        emit log_named_uint("gas mint #1016 (the gate; pool stays closed)", lastMintGas);
        assertFalse(hook.launched());
        _advance(5000, 1);
        _tryMint(GATE, 0);
        emit log_named_uint("gas mint #1017 (epoch 7 begins: join, 54 bits)", lastMintGas);
        _nextBlock();
        vm.prank(opener);
        g = gasleft();
        hook.openPool();
        emit log_named_uint("gas openPool()", g - gasleft());
        assertTrue(hook.launched());
        uint256[] memory three = new uint256[](3);
        (three[0], three[1], three[2]) = (17, 18, 19);
        address holder = collection.ownerOf(17);
        for (uint256 t = 18; t <= 19; ++t) {
            address from = collection.ownerOf(t);
            vm.prank(from);
            collection.transferFrom(from, holder, t);
        }
        vm.prank(holder);
        g = gasleft();
        collection.claimMany(three);
        emit log_named_uint("gas claimMany (3 tokens, 3 transfers)", g - gasleft());
        _advance(600, 5);
        SwapParams memory buy = _params(true, -0.01 ether);
        vm.prank(alice);
        g = gasleft();
        router.swap{value: 0.01 ether}(key, buy);
        emit log_named_uint("gas buy exact in (router, with buyback)", g - gasleft());
        vm.prank(alice);
        g = gasleft();
        router.swap{value: 0.01 ether}(key, buy);
        emit log_named_uint("gas buy exact in (router, second in the block)", g - gasleft());
        SwapParams memory sell = _params(false, -100 ether);
        vm.prank(alice);
        g = gasleft();
        router.swap(key, sell);
        emit log_named_uint("gas sell exact in (router)", g - gasleft());
        _nextBlock();
        g = gasleft();
        hook.buyback();
        emit log_named_uint("gas buyback()", g - gasleft());
        vm.prank(collection.ownerOf(9));
        g = gasleft();
        collection.burn(9);
        emit log_named_uint("gas burn (rent paid, TOKEN minted)", g - gasleft());
        g = gasleft();
        hook.withdrawProject();
        emit log_named_uint("gas withdrawProject()", g - gasleft());
        if (testnet) {
            vm.prank(sweeper);
            g = gasleft();
            hook.sweep();
            emit log_named_uint("gas TestnetHook.sweep()", g - gasleft());
            vm.prank(sweeper);
            g = gasleft();
            collection.sweep();
            emit log_named_uint("gas TestnetCollection.sweep()", g - gasleft());
        }
    }
}
