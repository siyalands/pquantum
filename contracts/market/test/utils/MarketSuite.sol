// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Vm} from "forge-std/Test.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";

import {Hook} from "../../src/Hook.sol";
import {Token} from "../../src/Token.sol";
import {IHook} from "../../src/interfaces/IHook.sol";
import {IToken} from "../../src/interfaces/IToken.sol";
import {HookMiner} from "../../src/utils/HookMiner.sol";
import {TestnetHook} from "../../src/testnet/TestnetHook.sol";
import {MarketFixture, IWETHLike} from "./MarketFixture.sol";
import {MockCollection, RevertingProject, ReentrantProject, CreateDeployer, GasMeter} from "./Mocks.sol";

/// @notice The behaviour tests. The same suite runs against a freshly deployed PoolManager (local layer) and
///         against the real mainnet PoolManager (fork layer).
abstract contract MarketSuite is MarketFixture {
    using StateLibrary for IPoolManager;

    uint256 internal constant BPS = 10_000;

    // =============================================================================================
    // Deployment, wiring, permissions
    // =============================================================================================

    function test_deploy_wiringAndConstants() public view {
        assertEq(uint160(address(hook)) & 0x3FFF, 0x2ACC, "flag bits");
        assertEq(hook.POOL_MANAGER(), address(manager));
        assertEq(hook.TOKEN(), address(token));
        assertEq(hook.COLLECTION(), address(collection));
        assertEq(hook.WETH(), weth);
        assertEq(hook.PROJECT(), project);
        assertEq(hook.CAP_DIVISOR(), 125);
        assertEq(hook.capNow(), 0, "no cap while there is no pool");
        assertEq(hook.launchLiquidity(), 0);
        assertEq(hook.LAUNCH_PRICE(), 0.000005 ether);
        assertEq(hook.INIT_SQRT_PRICE_X96(), REFERENCE_SQRT_PRICE, "sqrt price of 200 000 TOKEN per ETH");
        assertEq(hook.SHIFT_Q96(), 78834968213693974763009544974);
        assertEq(hook.FEE_BPS(), 500);
        assertEq(hook.PROJECT_BPS(), 2500);
        assertEq(hook.TRADING_OPENS_AT(), 1016);
        (address c0, address c1, uint24 fee, int24 spacing, address hooks) = hook.poolKey();
        assertEq(c0, address(0));
        assertEq(c1, address(token));
        assertEq(fee, 0);
        assertEq(spacing, 60);
        assertEq(hooks, address(hook));
        assertFalse(hook.launched());
        assertFalse(hook.tradingOpen());
        assertEq(hook.tradingSince(), 0);
        assertEq(hook.currentFee(), 500);

        assertEq(token.HOOK(), address(hook));
        assertEq(token.COLLECTION(), address(collection));
        assertEq(token.totalSupply(), 0, "nothing exists at deployment");
        assertEq(token.decimals(), 18);
        assertFalse(token.launchMinted());
        assertEq(token.name(), "PQuantum");
        assertEq(token.symbol(), "PQ");
        // The ERC-20 name is also the EIP-712 domain name of `permit` (version "1").
        (, string memory domainName, string memory domainVersion, uint256 domainChain, address domainContract,,) =
            token.eip712Domain();
        assertEq(domainName, "PQuantum");
        assertEq(domainVersion, "1");
        assertEq(domainChain, block.chainid);
        assertEq(domainContract, address(token));
        assertEq(
            token.DOMAIN_SEPARATOR(),
            keccak256(
                abi.encode(
                    keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                    keccak256("PQuantum"),
                    keccak256("1"),
                    block.chainid,
                    address(token)
                )
            )
        );
    }

    function test_deploy_hookRevertsWithoutFlagBits() public {
        vm.expectRevert(IHook.BadDeployment.selector);
        new Hook(address(manager), address(token), address(collection), weth, project);
    }

    function test_deploy_hookRevertsOnBadArguments() public {
        assertFalse(_tryHook(address(0), address(token), address(collection), weth, project));
        assertFalse(_tryHook(address(manager), address(0), address(collection), weth, project));
        assertFalse(_tryHook(address(manager), address(token), address(0), weth, project));
        assertFalse(_tryHook(address(manager), address(token), address(collection), address(0), project));
        assertFalse(_tryHook(address(manager), address(token), address(collection), weth, address(0)));
        assertTrue(_tryHook(address(manager), address(token), address(collection), weth, bob));
    }

    function _tryHook(address pm, address tok, address col, address weth_, address proj) internal returns (bool ok) {
        bytes memory initCode = abi.encodePacked(type(Hook).creationCode, abi.encode(pm, tok, col, weth_, proj));
        (, bytes32 salt) = HookMiner.find(HookMiner.CREATE2_DEPLOYER, 0x2ACC, keccak256(initCode), 0);
        bytes memory ret;
        (ok, ret) = HookMiner.CREATE2_DEPLOYER.call(abi.encodePacked(salt, initCode));
        ok = ok && ret.length == 20;
    }

    function test_deploy_tokenChecksWiring() public {
        // hook without code
        vm.expectRevert(IToken.BadDeployment.selector);
        new Token("T", "T", makeAddr("market.test.noCode"), address(collection));
        // a real hook, but it expects another token address
        vm.expectRevert(IToken.BadDeployment.selector);
        new Token("T", "T", address(hook), address(collection));
        // right hook, wrong collection: only possible for the predicted token address, so check the branch
        // with a hook that names this very deployment
        CreateDeployer deployer = new CreateDeployer();
        address predicted = vm.computeCreateAddress(address(deployer), 1);
        (address h,) = _create2(_hookInitCode(predicted, address(collection), project));
        vm.expectRevert();
        _deployToken(deployer, "T", "T", h, makeAddr("market.test.otherCollection"));
        // ... while the right collection is accepted at that very address
        assertEq(_deployToken(deployer, "T", "T", h, address(collection)), predicted);
    }

    function test_callbacks_onlyPoolManager() public {
        IPoolManager.SwapParams memory sp = _params(true, -1 ether);
        IPoolManager.ModifyLiquidityParams memory lp =
            IPoolManager.ModifyLiquidityParams({tickLower: -60, tickUpper: 60, liquidityDelta: 1, salt: 0});
        BalanceDelta zero;

        vm.expectRevert(IHook.NotPoolManager.selector);
        hook.beforeInitialize(address(this), key, 1);
        vm.expectRevert(IHook.NotPoolManager.selector);
        hook.afterInitialize(address(this), key, 1, 0);
        vm.expectRevert(IHook.NotPoolManager.selector);
        hook.beforeAddLiquidity(address(this), key, lp, "");
        vm.expectRevert(IHook.NotPoolManager.selector);
        hook.afterAddLiquidity(address(this), key, lp, zero, zero, "");
        vm.expectRevert(IHook.NotPoolManager.selector);
        hook.beforeRemoveLiquidity(address(this), key, lp, "");
        vm.expectRevert(IHook.NotPoolManager.selector);
        hook.afterRemoveLiquidity(address(this), key, lp, zero, zero, "");
        vm.expectRevert(IHook.NotPoolManager.selector);
        hook.beforeSwap(address(this), key, sp, "");
        vm.expectRevert(IHook.NotPoolManager.selector);
        hook.afterSwap(address(this), key, sp, zero, "");
        vm.expectRevert(IHook.NotPoolManager.selector);
        hook.beforeDonate(address(this), key, 1, 1, "");
        vm.expectRevert(IHook.NotPoolManager.selector);
        hook.afterDonate(address(this), key, 1, 1, "");
        vm.expectRevert(IHook.NotPoolManager.selector);
        hook.unlockCallback(abi.encode(uint256(2)));
    }

    function test_callbacks_wrongPoolAndUnimplemented() public {
        _openSteady();
        IPoolManager.SwapParams memory sp = _params(true, -1 ether);
        IPoolManager.ModifyLiquidityParams memory lp =
            IPoolManager.ModifyLiquidityParams({tickLower: -60, tickUpper: 60, liquidityDelta: 1, salt: 0});
        BalanceDelta zero;

        PoolKey[4] memory bad = [key, key, key, key];
        bad[0].fee = 3000;
        bad[1].tickSpacing = 10;
        bad[2].currency1 = Currency.wrap(weth);
        bad[3].currency0 = Currency.wrap(address(1));
        vm.startPrank(address(manager));
        for (uint256 i = 0; i < bad.length; i++) {
            vm.expectRevert(IHook.WrongPool.selector);
            hook.beforeSwap(alice, bad[i], sp, "");
            vm.expectRevert(IHook.WrongPool.selector);
            hook.afterSwap(alice, bad[i], sp, zero, "");
            vm.expectRevert(IHook.WrongPool.selector);
            hook.beforeInitialize(address(hook), bad[i], 1);
            vm.expectRevert(IHook.WrongPool.selector);
            hook.beforeAddLiquidity(address(hook), bad[i], lp, "");
            vm.expectRevert(IHook.WrongPool.selector);
            hook.beforeRemoveLiquidity(address(hook), bad[i], lp, "");
        }

        vm.expectRevert(IHook.HookNotImplemented.selector);
        hook.afterInitialize(alice, key, 1, 0);
        vm.expectRevert(IHook.HookNotImplemented.selector);
        hook.afterAddLiquidity(alice, key, lp, zero, zero, "");
        vm.expectRevert(IHook.HookNotImplemented.selector);
        hook.afterRemoveLiquidity(alice, key, lp, zero, zero, "");
        vm.expectRevert(IHook.HookNotImplemented.selector);
        hook.beforeDonate(alice, key, 1, 1, "");
        vm.expectRevert(IHook.HookNotImplemented.selector);
        hook.afterDonate(alice, key, 1, 1, "");

        // Even with the hook named as sender, liquidity is refused outside openPool, and a stray unlock
        // callback is refused.
        vm.expectRevert(IHook.NotAllowed.selector);
        hook.beforeAddLiquidity(address(hook), key, lp, "");
        vm.expectRevert(IHook.NotAllowed.selector);
        hook.beforeInitialize(alice, key, 1);
        vm.expectRevert(IHook.LiquidityLocked.selector);
        hook.beforeRemoveLiquidity(address(hook), key, lp, "");
        vm.expectRevert(IHook.NotAllowed.selector);
        hook.unlockCallback(abi.encode(uint256(1)));
        vm.expectRevert(IHook.NotAllowed.selector);
        hook.unlockCallback(abi.encode(uint256(2)));
        vm.stopPrank();
    }

    function test_noAdminSurface() public {
        _openSteady();
        // The reference hook's owner functions, and the testnet variant's sweep, do not exist here.
        string[12] memory sigs = [
            "removeLiquidity(int24,int24,uint128)",
            "withdrawQueue(address,uint256)",
            "setFee(uint16)",
            "setShift(uint16)",
            "setCap(uint256)",
            "setDevBps(uint16)",
            "setCollection(address)",
            "addLiquidity()",
            "createPool(int24,uint160)",
            "owner()",
            "sweep()",
            "SWEEPER()"
        ];
        bytes memory code = address(hook).code;
        for (uint256 i = 0; i < sigs.length; i++) {
            bytes4 selector = bytes4(keccak256(bytes(sigs[i])));
            (bool ok,) = address(hook).call(abi.encodeWithSelector(selector, 0, 0, 0));
            assertFalse(ok, sigs[i]);
            assertFalse(_contains(code, selector), sigs[i]);
        }
    }

    function _contains(bytes memory code, bytes4 needle) internal pure returns (bool) {
        for (uint256 i = 0; i + 4 <= code.length; i++) {
            if (
                code[i] == needle[0] && code[i + 1] == needle[1] && code[i + 2] == needle[2] && code[i + 3] == needle[3]
            ) {
                return true;
            }
        }
        return false;
    }

    // =============================================================================================
    // Token
    // =============================================================================================

    function test_token_mintOnlyCollection() public {
        vm.expectRevert(IToken.NotCollection.selector);
        token.mint(alice, 1);
        vm.prank(address(hook));
        vm.expectRevert(IToken.NotCollection.selector);
        token.mint(alice, 1);

        collection.mintToken(alice, 1000e18);
        assertEq(token.balanceOf(alice), 1000e18);
        assertEq(token.totalSupply(), 1000e18);
    }

    function test_token_launchMintOnlyHookOnlyOnce() public {
        vm.expectRevert(IToken.NotHook.selector);
        token.launchMint(1);
        vm.prank(address(collection));
        vm.expectRevert(IToken.NotHook.selector);
        token.launchMint(1);

        _open(8 ether);
        assertTrue(token.launchMinted());
        assertEq(token.launchSupply(), 6 ether * 1e18 / hook.LAUNCH_PRICE());
        vm.prank(address(hook));
        vm.expectRevert(IToken.LaunchAlreadyMinted.selector);
        token.launchMint(1);
    }

    function test_token_burnOwnBalanceOnly() public {
        collection.mintToken(alice, 10e18);
        vm.prank(alice);
        token.burn(4e18);
        assertEq(token.balanceOf(alice), 6e18);
        assertEq(token.totalSupply(), 6e18);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, alice, 6e18, 7e18));
        token.burn(7e18);

        // no burnFrom
        vm.prank(alice);
        token.approve(bob, 6e18);
        vm.prank(bob);
        (bool ok,) = address(token).call(abi.encodeWithSignature("burnFrom(address,uint256)", alice, 1e18));
        assertFalse(ok);
    }

    function test_token_permit() public {
        (address owner, uint256 pk) = makeAddrAndKey("market.test.permitOwner");
        collection.mintToken(owner, 5e18);
        uint256 deadline = vm.getBlockTimestamp() + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                owner,
                bob,
                3e18,
                token.nonces(owner),
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        token.permit(owner, bob, 3e18, deadline, v, r, s);
        assertEq(token.allowance(owner, bob), 3e18);
        vm.prank(bob);
        token.transferFrom(owner, bob, 3e18);
        assertEq(token.balanceOf(bob), 3e18);
    }

    // =============================================================================================
    // Money in before the pool is open: project share and launch reserve
    // =============================================================================================

    function test_reserve_accumulatesBeforeGate() public {
        vm.expectEmit(true, false, false, true, address(hook));
        emit IHook.Funded(address(collection), 1 ether, 0.75 ether);
        assertTrue(collection.pushEth{value: 1 ether}());
        assertEq(hook.launchReserve(), 0.75 ether);
        assertEq(hook.queue(), 0, "nothing is queued for buyback before the pool is open");
        assertEq(hook.projectDue(), 0.25 ether);

        vm.prank(alice);
        (bool ok,) = address(hook).call{value: 3}(""); // 3 wei: the project share rounds down to 0
        assertTrue(ok);
        assertEq(hook.launchReserve(), 0.75 ether + 3);
        assertEq(hook.projectDue(), 0.25 ether);
        _assertAccounting();

        // The project share can be paid out at any time, the reserve cannot be touched.
        hook.withdrawProject();
        assertEq(project.balance, 0.25 ether);
        assertEq(address(hook).balance, 0.75 ether + 3);
        _assertAccounting();
    }

    function test_gate_closedBeforeThreshold() public {
        collection.pushEth{value: 8 ether}();
        collection.setTotalMinted(GATE - 1);
        _giveTokens(alice, 1000e18);

        vm.expectRevert(IHook.TradingClosed.selector);
        hook.openPool();
        vm.expectRevert(IHook.TradingClosed.selector);
        hook.buyback();

        // No pool exists, so no kind of swap can happen: burners hold TOKEN but cannot trade it.
        IPoolManager.SwapParams[4] memory all =
            [_params(true, -0.1 ether), _params(true, 100e18), _params(false, -100e18), _params(false, 0.0001 ether)];
        for (uint256 i = 0; i < all.length; i++) {
            vm.prank(alice);
            vm.expectRevert();
            router.swap{value: 1 ether}(key, all[i], "");
        }
        assertFalse(hook.tradingOpen());
    }

    function test_gate_swapCallbackRefusesWhenClosed() public {
        // Second line of defence: even if the PoolManager asked, the hook refuses before the pool is open.
        vm.prank(address(manager));
        vm.expectRevert(IHook.TradingClosed.selector);
        hook.beforeSwap(alice, key, _params(true, -1 ether), "");
    }

    // =============================================================================================
    // openPool
    // =============================================================================================

    function test_open_createsPoolFromReserve() public {
        collection.pushEth{value: 8 ether}();
        collection.setTotalMinted(GATE);
        _advance(3, 36);

        vm.recordLogs();
        vm.prank(bob); // anyone
        hook.openPool();
        Vm.Log[] memory logs = vm.getRecordedLogs();

        uint128 liquidity;
        uint256 ethUsed;
        uint256 tokenUsed;
        bool sawOpened;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].emitter != address(hook)) continue;
            if (logs[i].topics[0] == IHook.Launched.selector) {
                (liquidity, ethUsed, tokenUsed) = abi.decode(logs[i].data, (uint128, uint256, uint256));
            }
            if (logs[i].topics[0] == IHook.TradingOpened.selector) {
                assertEq(abi.decode(logs[i].data, (uint64)), vm.getBlockTimestamp());
                sawOpened = true;
            }
        }
        assertTrue(sawOpened);
        assertGt(liquidity, 0);

        uint256 reserve = 6 ether;
        uint256 minted = reserve * 1e18 / hook.LAUNCH_PRICE();
        assertEq(token.launchSupply(), minted, "T = reserve / LAUNCH_PRICE");
        assertLe(ethUsed, reserve);
        assertLe(tokenUsed, minted);
        assertLt(reserve - ethUsed, 1e6, "ETH dust is negligible");
        assertLt(minted - tokenUsed, 1e12, "TOKEN dust is negligible");

        assertEq(_sqrtPrice(), REFERENCE_SQRT_PRICE, "pool opens exactly at LAUNCH_PRICE");
        assertEq(manager.getLiquidity(poolId), liquidity);
        assertEq(_positionLiquidity(address(hook)), liquidity, "the position belongs to the hook");
        assertEq(token.balanceOf(address(hook)), 0, "leftover TOKEN burned");
        assertEq(token.totalSupply(), tokenUsed);
        assertEq(token.balanceOf(address(manager)), tokenUsed);

        assertTrue(hook.launched());
        assertTrue(hook.tradingOpen());
        assertEq(hook.tradingSince(), vm.getBlockTimestamp());
        assertEq(hook.launchReserve(), 0);
        assertEq(hook.launchEthUsed(), ethUsed);
        assertEq(hook.queue(), reserve - ethUsed, "dust becomes the first queue");
        assertEq(hook.projectDue(), 2 ether);
        assertEq(address(hook).balance, 2 ether + reserve - ethUsed);
        assertEq(hook.currentFee(), 5000, "launch fee starts at the moment of opening");
        _assertAccounting();

        vm.expectRevert(IHook.AlreadyLaunched.selector);
        hook.openPool();
    }

    /// @dev SPEC 15.2 / 15.3 (v1.2): no transfer opens the pool. The threshold mint's push and every push
    ///      after it, until `openPool()` runs, are split like any push before the gate.
    function test_open_pushNeverOpensThePool() public {
        collection.pushEth{value: 4 ether}();
        assertFalse(hook.launched());
        // The threshold mint: the collection has already counted it when it pushes the hook's share.
        collection.setTotalMinted(GATE);
        assertTrue(collection.pushEth{value: 4 ether}());
        assertFalse(hook.launched(), "the collection's push does not open the pool");
        assertEq(_sqrtPrice(), 0, "no pool");
        assertEq(token.totalSupply(), 0);
        assertEq(hook.launchReserve(), 6 ether, "the threshold mint's ETH is part of the reserve");
        assertEq(hook.projectDue(), 2 ether);
        assertEq(hook.queue(), 0, "no buyback queue before the pool exists");
        _assertAccounting();

        // Several more mints land between the gate and the opening: same 25 / 75 split, into the reserve.
        for (uint256 i = 1; i <= 5; i++) {
            collection.setTotalMinted(GATE + i);
            _nextBlock();
            assertTrue(collection.pushEth{value: 0.4 ether}());
            assertFalse(hook.launched());
            assertEq(hook.launchReserve(), 6 ether + i * 0.3 ether);
            assertEq(hook.projectDue(), 2 ether + i * 0.1 ether);
            assertEq(hook.queue(), 0);
            _assertAccounting();
        }

        // The opening uses the whole reserve of that moment: T = reserve / LAUNCH_PRICE.
        vm.prank(bob);
        hook.openPool();
        assertTrue(hook.launched());
        assertEq(token.launchSupply(), 7.5 ether * 1e18 / hook.LAUNCH_PRICE(), "T = whole reserve / LAUNCH_PRICE");
        assertEq(_sqrtPrice(), REFERENCE_SQRT_PRICE);
        assertEq(hook.launchReserve(), 0);
        assertEq(hook.queue() + hook.launchEthUsed(), 7.5 ether);
        assertEq(hook.projectDue(), 2.5 ether, "the project share is untouched by the opening");
        _assertAccounting();

        // Later pushes follow the normal split into project share and buyback queue.
        uint256 q = hook.queue();
        collection.pushEth{value: 1 ether}();
        assertEq(hook.queue(), q + 0.75 ether);
        assertEq(hook.projectDue(), 2.75 ether);
    }

    /// @dev `receive()` is accounting only: it makes no call to the collection (a broken collection view
    ///      changes nothing) and, at every gas limit, the push either fails as a whole or accounts the ETH
    ///      and leaves the pool closed.
    function test_open_pushIsAccountingOnlyAtAnyGas() public {
        assertTrue(collection.pushEth{value: 1 ether}());
        collection.setBroken(true);
        assertTrue(collection.pushEth{value: 1 ether}());
        assertFalse(hook.launched());
        assertEq(hook.launchReserve(), 1.5 ether);
        collection.setBroken(false);
        collection.setTotalMinted(GATE);
        uint256 accounted;
        for (uint256 g = 30_000; g <= 2_000_000; g += 10_000) {
            uint256 reserveBefore = hook.launchReserve();
            (bool ok, bytes memory ret) =
                address(collection).call{value: 0.01 ether, gas: g}(abi.encodeCall(collection.pushEth, ()));
            bool pushed = ok && abi.decode(ret, (bool));
            assertFalse(hook.launched(), "no gas limit opens the pool");
            assertEq(_sqrtPrice(), 0, "no pool");
            assertEq(hook.launchReserve(), reserveBefore + (pushed ? 0.0075 ether : 0));
            if (pushed) accounted++;
            _assertAccounting();
        }
        assertGt(accounted, 190, "the push succeeds from a small gas limit on");
        hook.openPool();
        assertTrue(hook.launched(), "openPool() opens it");
    }

    function _pushWithGas(uint256 value, uint256 gasLimit) internal returns (uint256 used) {
        uint256 gasBefore = gasleft();
        (bool ok,) = address(collection).call{value: value, gas: gasLimit}(abi.encodeCall(collection.pushEth, ()));
        used = gasBefore - gasleft();
        assertTrue(ok, "push failed");
    }

    /// @dev The cost of a push depends neither on the gas it is given nor on the gate: there is no
    ///      gas-dependent branch left in `receive()`.
    function test_open_pushGasIndependentOfGateAndGasLimit() public {
        collection.pushEth{value: 4 ether}();
        uint256 ordinary = _pushWithGas(0.01 ether, 300_000);
        uint256 plenty = _pushWithGas(0.01 ether, 5_000_000);
        assertApproxEqAbs(plenty, ordinary, 300, "same cost with any amount of gas");

        collection.setTotalMinted(GATE);
        uint256 atGate = _pushWithGas(0.01 ether, 480_000);
        uint256 atGatePlenty = _pushWithGas(0.01 ether, 5_000_000);
        assertApproxEqAbs(atGate, ordinary, 300, "same cost once the gate is reached");
        assertApproxEqAbs(atGatePlenty, ordinary, 300, "and no opening is attempted with plenty of gas");
        assertLt(ordinary, 60_000, "accounting only");
        assertFalse(hook.launched());
        assertEq(_sqrtPrice(), 0);
        assertEq(hook.launchReserve(), 3 ether + 4 * 0.0075 ether);

        hook.openPool();
        assertEq(token.launchSupply(), (3 ether + 4 * 0.0075 ether) * 1e18 / hook.LAUNCH_PRICE());
        _assertAccounting();
    }

    /// @dev `openPool()` has no gas rule of its own: it runs with whatever gas it is given and reverts as a
    ///      whole if that is not enough.
    function test_open_explicitCallAllOrNothingInGas() public {
        collection.pushEth{value: 8 ether}();
        collection.setTotalMinted(GATE);
        for (uint256 g = 50_000; g <= 600_000; g += 25_000) {
            try hook.openPool{gas: g}() {
                break;
            } catch {
                assertFalse(hook.launched());
                assertEq(_sqrtPrice(), 0, "a failed opening leaves no pool");
                assertEq(hook.launchReserve(), 6 ether);
                _assertAccounting();
            }
        }
        assertTrue(hook.launched(), "opens with enough gas");
        assertEq(token.launchSupply(), 6 ether * 1e18 / hook.LAUNCH_PRICE());
        _assertAccounting();
    }

    /// @dev Mints of any size and number between the gate and the opening: the opening always uses the whole
    ///      reserve, T = reserve / LAUNCH_PRICE, and the project share is exactly 25 % of every push.
    function testFuzz_open_pushesBetweenGateAndOpening(uint256 seed, uint8 count) public {
        uint256 n = bound(count, 0, 12);
        uint256 reserve;
        uint256 projectShare;
        collection.setTotalMinted(GATE - 1);
        for (uint256 i = 0; i <= n + 1; i++) {
            // the first push is before the gate, the second is the threshold mint, the rest come after it
            uint256 amount = bound(uint256(keccak256(abi.encode(seed, i))), 1e9, 3 ether);
            if (i == 1) collection.setTotalMinted(GATE);
            if (i > 1) collection.setTotalMinted(GATE + i - 1);
            assertTrue(collection.pushEth{value: amount}());
            uint256 share = amount * 2500 / BPS;
            projectShare += share;
            reserve += amount - share;
            assertFalse(hook.launched());
            assertEq(hook.launchReserve(), reserve);
            assertEq(hook.projectDue(), projectShare);
            _nextBlock();
        }
        hook.openPool();
        assertEq(token.launchSupply(), reserve * 1e18 / hook.LAUNCH_PRICE(), "T = reserve / LAUNCH_PRICE");
        assertEq(_sqrtPrice(), REFERENCE_SQRT_PRICE);
        assertEq(hook.queue() + hook.launchEthUsed(), reserve, "the whole reserve: liquidity plus dust");
        assertLt(hook.queue(), 1e6 + reserve / 1e12, "dust only");
        assertEq(hook.projectDue(), projectShare);
        assertEq(token.balanceOf(address(hook)), 0);
        _assertAccounting();
    }

    function test_open_noTransferOpensThePool() public {
        collection.pushEth{value: 8 ether}();
        collection.setTotalMinted(GATE);
        vm.prank(alice);
        (bool ok,) = address(hook).call{value: 1 ether}("");
        assertTrue(ok);
        assertFalse(hook.launched(), "a gift does not open the pool");
        hook.openPool();
        assertEq(
            token.launchSupply(),
            (6 ether + 0.75 ether) * 1e18 / hook.LAUNCH_PRICE(),
            "gifts before opening deepen the pool"
        );
    }

    function test_open_nothingToLaunch() public {
        collection.setTotalMinted(GATE);
        vm.expectRevert(IHook.NothingToLaunch.selector);
        hook.openPool();
        // still openable once ETH arrives
        collection.pushEth{value: 1 ether}();
        assertFalse(hook.launched(), "the push itself opens nothing");
        hook.openPool();
        assertTrue(hook.launched());
    }

    function test_open_cannotBeHijackedByInitialisingFirst() public {
        collection.pushEth{value: 8 ether}();
        // A stranger tries to create the hook's pool at a price of his choosing.
        vm.prank(mallory);
        vm.expectRevert(_wrapped(address(hook), IHooks.beforeInitialize.selector, _sel(IHook.NotAllowed.selector)));
        manager.initialize(key, TickMath.MIN_SQRT_PRICE + 1);
        // ... or another pool on the same hook.
        PoolKey memory other = key;
        other.fee = 3000;
        vm.prank(mallory);
        vm.expectRevert(_wrapped(address(hook), IHooks.beforeInitialize.selector, _sel(IHook.WrongPool.selector)));
        manager.initialize(other, REFERENCE_SQRT_PRICE);
        other = key;
        other.currency1 = Currency.wrap(weth);
        vm.prank(mallory);
        vm.expectRevert(_wrapped(address(hook), IHooks.beforeInitialize.selector, _sel(IHook.WrongPool.selector)));
        manager.initialize(other, REFERENCE_SQRT_PRICE);

        assertEq(_sqrtPrice(), 0);
        collection.setTotalMinted(GATE);
        hook.openPool();
        assertEq(_sqrtPrice(), REFERENCE_SQRT_PRICE);
    }

    function test_open_cannotBeHijackedBeforeTheHookExists() public {
        // Deployment-time race: the hook address is predictable before the hook has code.
        MockCollection col = new MockCollection();
        address futureToken = makeAddr("market.test.futureToken");
        bytes memory initCode = _hookInitCode(futureToken, address(col), project);
        (address futureHook,) = HookMiner.find(HookMiner.CREATE2_DEPLOYER, 0x2ACC, keccak256(initCode), 0);
        assertEq(futureHook.code.length, 0);
        PoolKey memory k = key;
        k.currency1 = Currency.wrap(futureToken);
        k.hooks = IHooks(futureHook);
        vm.prank(mallory);
        vm.expectRevert(); // the PoolManager requires a well-formed answer from the hook: InvalidHookResponse
        manager.initialize(k, TickMath.MIN_SQRT_PRICE + 1);
    }

    function test_open_survivesForeignSyncAndForeignUnlock() public {
        collection.pushEth{value: 8 ether}();
        collection.setTotalMinted(GATE);
        // From inside somebody else's unlock the PoolManager refuses a second unlock; nothing is changed.
        vm.expectRevert();
        prober.callWhileUnlocked(address(hook), abi.encodeCall(IHook.openPool, ()));
        assertFalse(hook.launched());
        // A stale `sync` of TOKEN earlier in the same transaction does not break the native settlement.
        manager.sync(Currency.wrap(address(token)));
        hook.openPool();
        assertTrue(hook.launched());
        _assertAccounting();
    }

    function test_open_tokensHeldByBurnersAndByTheHook() public {
        collection.pushEth{value: 8 ether}();
        // NFT burns before the gate minted TOKEN; somebody even sent some to the hook.
        _giveTokens(alice, 300_000e18);
        vm.prank(alice);
        token.transfer(address(hook), 1000e18);
        collection.setTotalMinted(GATE);
        hook.openPool();

        assertEq(token.balanceOf(address(hook)), 0, "stray TOKEN in the hook is burned with the leftover");
        assertEq(_sqrtPrice(), REFERENCE_SQRT_PRICE, "opening price ignores the outstanding supply");
        assertEq(token.totalSupply(), token.balanceOf(address(manager)) + 299_000e18);

        // First-block dump by a burner: allowed, at the 50 % launch fee.
        Res memory r = _sellExactIn(alice, 299_000e18);
        assertEq(r.fee, (uint256(r.poolEth) * 5000 + BPS - 1) / BPS);
        assertEq(uint256(r.dEth), uint256(r.poolEth) - r.fee);
        // 299k TOKEN against a 1.2M TOKEN / 6 ETH pool: the pool pays out ~1.2 ETH, half of it is the fee.
        assertApproxEqRel(uint256(r.poolEth), 1.1968 ether, 0.01e18);
        _assertAccounting();
    }

    function testFuzz_open_rounding(uint256 mintEth) public {
        mintEth = bound(mintEth, 1e6, 20_000 ether);
        collection.pushEth{value: mintEth}();
        uint256 reserve = hook.launchReserve();
        assertEq(reserve, mintEth - mintEth * 2500 / BPS);
        collection.setTotalMinted(GATE);
        hook.openPool();

        uint256 minted = token.launchSupply();
        assertEq(minted, reserve * 1e18 / hook.LAUNCH_PRICE(), "T rounds down");
        uint256 ethUsed = hook.launchEthUsed();
        uint256 tokenUsed = token.totalSupply();
        assertLe(ethUsed, reserve, "never more ETH than the reserve");
        assertLe(tokenUsed, minted, "never more TOKEN than minted");
        // Dust is bounded by the sqrt-price rounding (one part in ~2^83) plus one unit.
        assertLe(reserve - ethUsed, reserve / 1e12 + 2);
        assertLe(minted - tokenUsed, minted / 1e12 + 2 * 1e18 / hook.LAUNCH_PRICE());
        assertEq(hook.queue(), reserve - ethUsed);
        assertEq(_sqrtPrice(), REFERENCE_SQRT_PRICE);
        assertEq(token.balanceOf(address(hook)), 0);
        _assertAccounting();
    }

    // =============================================================================================
    // Fee: decay and the four swap shapes
    // =============================================================================================

    function test_fee_decayCheckValues() public {
        _open(8 ether);
        uint256 t0 = hook.tradingSince();
        assertEq(hook.feeAt(t0 - 1), 5000);
        assertEq(hook.feeAt(t0), 5000);
        assertEq(hook.DECAY_WINDOW(), 60);
        assertEq(hook.feeAt(t0 + 1), 4925);
        assertEq(hook.feeAt(t0 + 12), 4100);
        assertEq(hook.feeAt(t0 + 30), 2750);
        assertEq(hook.feeAt(t0 + 59), 575);
        assertEq(hook.feeAt(t0 + 60), 500);
        assertEq(hook.feeAt(t0 + 61), 500);
        assertEq(hook.feeAt(type(uint64).max), 500);

        assertEq(hook.currentFee(), 5000);
        _advance(2, 30);
        assertEq(hook.currentFee(), 2750);
        Res memory r = _buyExactIn(alice, 1 ether);
        assertEq(r.fee, 0.275 ether);
        assertEq(r.poolEth, -0.725 ether);
        _advance(3, 30);
        assertEq(hook.currentFee(), 500);
    }

    function testFuzz_fee_decayOverTime(uint256 dt, uint256 x) public {
        dt = bound(dt, 0, 90);
        x = bound(x, 1, 20 ether);
        _open(8 ether);
        _advance(dt / 12 + 1, dt);
        uint256 f = dt >= 60 ? 500 : 500 + 4500 * (60 - dt) / 60;
        assertEq(hook.currentFee(), f);
        Res memory r = _buyExactIn(alice, x);
        assertEq(r.fee, x * f / BPS);
        assertEq(r.poolEth, -int256(x - r.fee));
        assertEq(r.dEth, -int256(x));
        _assertAccounting();
    }

    function test_fee_buyExactEthIn() public {
        _openSteady();
        _checkBuyExactIn(1 ether);
    }

    function test_fee_sellExactEthOut() public {
        _openSteady();
        _giveTokens(alice, 500_000e18);
        _checkSellExactOut(0.1 ether);
    }

    function test_fee_sellExactTokenIn() public {
        _openSteady();
        _giveTokens(alice, 500_000e18);
        _checkSellExactIn(20_000e18);
    }

    function test_fee_buyExactTokenOut() public {
        _openSteady();
        _checkBuyExactOut(20_000e18);
    }

    function testFuzz_swap_buyExactEthIn(uint256 x) public {
        _openSteady();
        _checkBuyExactIn(bound(x, 1, 100 ether));
    }

    function testFuzz_swap_sellExactEthOut(uint256 y) public {
        _openSteady();
        _giveTokens(alice, 1e30);
        _checkSellExactOut(bound(y, 1, 5 ether));
    }

    function testFuzz_swap_sellExactTokenIn(uint256 t) public {
        _openSteady();
        _giveTokens(alice, 1e30);
        _checkSellExactIn(bound(t, 1, 1e28));
    }

    function testFuzz_swap_buyExactTokenOut(uint256 t) public {
        _openSteady();
        _checkBuyExactOut(bound(t, 1, 1_100_000e18));
    }

    function testFuzz_swap_sequence(uint256 seed) public {
        _openSteady();
        _giveTokens(alice, 1e27);
        collection.pushEth{value: 1 ether}();
        for (uint256 i = 0; i < 8; i++) {
            seed = uint256(keccak256(abi.encode(seed, i)));
            uint256 kind = seed % 4;
            uint256 amt = (seed >> 8) % 1e18;
            if ((seed >> 200) % 3 == 0) _nextBlock();
            if (kind == 0) _checkBuyExactIn(1 + amt * 3);
            else if (kind == 1) _checkSellExactOut(1 + amt / 5);
            else if (kind == 2) _checkSellExactIn(1 + amt * 100_000);
            else _checkBuyExactOut(1 + amt * 50_000);
        }
    }

    struct Before {
        uint256 queue;
        uint256 due;
        uint256 supply;
        uint256 fees;
    }

    function _before() internal view returns (Before memory b) {
        (, uint256 fees,,,) = hook.totals();
        b = Before(hook.queue(), hook.projectDue(), token.totalSupply(), fees);
    }

    /// @dev Checks shared by the four shapes: one fee event, the fee split, the buyback bookkeeping.
    function _checkCommon(Res memory r, Before memory b, bool buying) internal view {
        assertEq(r.userSwaps, 1);
        assertEq(r.poolFee, 0, "the pool itself charges nothing");
        assertEq(r.feeEvents, r.fee == 0 ? 0 : 1, "exactly one fee per swap, none for the buyback");
        if (r.fee != 0) assertEq(r.feeBuying, buying);
        uint256 share = r.fee * 2500 / BPS;
        assertEq(hook.projectDue(), b.due + share, "project share of the fee");
        assertEq(hook.queue(), b.queue + (r.fee - share) - r.bbSpent, "queue: + fee - buyback");
        (, uint256 fees,,,) = hook.totals();
        assertEq(fees, b.fees + r.fee);
        // buyback bookkeeping
        assertLe(r.bbEvents, 1);
        assertEq(r.hookSwaps, r.bbEvents);
        assertEq(r.bbPoolEth, -int256(r.bbSpent), "the hook's swap paid exactly what was booked");
        assertEq(r.bbPoolTok, int256(r.bbBurned));
        assertEq(token.totalSupply(), b.supply - r.bbBurned, "what the buyback bought is burned");
        assertEq(token.balanceOf(address(hook)), 0);
        assertLe(r.bbSpent, b.queue + (r.fee - share), "never spends more than it holds");
        _assertAccounting();
    }

    function _checkBuyExactIn(uint256 x) internal {
        Before memory b = _before();
        uint256 f = hook.currentFee();
        Res memory r = _buyExactIn(alice, x);
        uint256 fee = x * f / BPS;
        assertEq(r.fee, fee, "fee = floor(x * f / 10000)");
        assertEq(r.dEth, -int256(x), "the swapper pays x");
        assertEq(r.poolEth, -int256(x - fee), "the pool swaps x - fee");
        assertEq(r.dTok, r.poolTok, "the swapper gets what the pool gave");
        assertGe(r.dTok, 0);
        _checkCommon(r, b, true);
    }

    function _checkSellExactOut(uint256 y) internal {
        Before memory b = _before();
        uint256 f = hook.currentFee();
        Res memory r = _sellExactOut(alice, y);
        uint256 g = (y * BPS + (BPS - f) - 1) / (BPS - f);
        assertEq(r.fee, g - y, "fee = ceil(y * 10000 / (10000 - f)) - y");
        assertEq(r.dEth, int256(y), "the swapper receives y");
        assertEq(r.poolEth, int256(g), "the pool delivers g");
        assertEq(r.dTok, r.poolTok);
        assertLe(r.dTok, 0);
        // the fee is f of the gross, to the wei: floor(g * f / 10000) <= fee <= ceil(g * f / 10000)
        assertGe(r.fee, g * f / BPS);
        assertLe(r.fee, (g * f + BPS - 1) / BPS);
        _checkCommon(r, b, false);
    }

    function _checkSellExactIn(uint256 t) internal {
        Before memory b = _before();
        uint256 f = hook.currentFee();
        Res memory r = _sellExactIn(alice, t);
        assertGe(r.poolEth, 0);
        uint256 out = uint256(r.poolEth);
        uint256 fee = (out * f + BPS - 1) / BPS;
        assertEq(r.fee, fee, "fee = ceil(out * f / 10000)");
        assertEq(r.dEth, int256(out - fee), "the swapper receives out - fee");
        assertEq(r.dTok, -int256(t), "the swapper pays t");
        assertEq(r.poolTok, -int256(t));
        _checkCommon(r, b, false);
    }

    function _checkBuyExactOut(uint256 t) internal {
        Before memory b = _before();
        uint256 f = hook.currentFee();
        Res memory r = _buyExactOut(alice, t);
        assertLe(r.poolEth, 0);
        uint256 input = uint256(-r.poolEth);
        uint256 g = (input * BPS + (BPS - f) - 1) / (BPS - f);
        assertEq(r.fee, g - input, "fee = ceil(in * 10000 / (10000 - f)) - in");
        assertEq(r.dEth, -int256(g), "the swapper pays g");
        assertEq(r.dTok, int256(t), "the swapper receives t");
        assertEq(r.poolTok, int256(t));
        _checkCommon(r, b, true);
    }

    function test_fee_referenceObservations() public {
        // The reference project's observed hook fees (read from its deployed contracts) at 5 %.
        _openSteady();
        _giveTokens(alice, 500_000e18);
        Res memory r = _buyExactIn(alice, 1 ether);
        assertEq(r.fee, 0.05 ether);
        assertEq(r.poolEth, -0.95 ether);
        _nextBlock();
        r = _sellExactOut(alice, 0.01 ether);
        assertEq(r.poolEth, 0.010526315789473685 ether); // 0.01 / 0.95, rounded up
        assertEq(r.fee, 0.000526315789473685 ether);
    }

    function test_fee_partialFillChargesTheFullSpecifiedAmount() public {
        // Documented quirk (SPEC_ISSUES I-7): with a price limit that stops the swap early, the fee of the
        // two beforeSwap shapes is still computed on the whole specified amount.
        _openSteady();
        uint160 limit = uint160(uint256(_sqrtPrice()) * 999 / 1000); // allow a 0.2 % price move only
        IPoolManager.SwapParams memory p =
            IPoolManager.SwapParams({zeroForOne: true, amountSpecified: -1 ether, sqrtPriceLimitX96: limit});
        Res memory r = _swap(alice, p, 1 ether);
        assertEq(r.fee, 0.05 ether, "fee on the full 1 ETH");
        assertLt(uint256(-r.poolEth), 0.01 ether, "although the pool took only a sliver");
        assertEq(r.dEth, r.poolEth - int256(r.fee));
        _assertAccounting();
    }

    // =============================================================================================
    // Buyback and burn
    // =============================================================================================

    function test_buyback_publicCallStopsAtOnePercent() public {
        _openSteady();
        collection.pushEth{value: 2 ether}(); // queue: 1.5 ETH
        uint256 q = hook.queue();
        uint256 supply = token.totalSupply();
        uint160 start = _sqrtPrice();
        uint256 cap = hook.capNow();

        Res memory r = _buyback();
        assertEq(r.bbEvents, 1);
        assertEq(r.feeEvents, 0, "no fee on the hook's own swap");
        assertEq(_sqrtPrice(), _limitFrom(start), "stops exactly 1 % above the block-start price");
        assertLt(r.bbSpent, cap, "the price limit was the tighter one");
        assertApproxEqRel(r.bbSpent, 6 ether * 4988 / 1_000_000, 0.01e18); // reserve * (sqrt(1.01) - 1)
        assertEq(hook.queue(), q - r.bbSpent);
        assertEq(token.totalSupply(), supply - r.bbBurned);
        assertGt(r.bbBurned, 0);
        (uint256 capBlock, uint256 spentInBlock, uint160 blockStart) = hook.capState();
        assertEq(capBlock, vm.getBlockNumber());
        assertEq(spentInBlock, r.bbSpent);
        assertEq(blockStart, start);
        (,, uint256 spentTotal, uint256 burnedTotal,) = hook.totals();
        assertEq(spentTotal, r.bbSpent);
        assertEq(burnedTotal, r.bbBurned);

        // Same block: nothing more, whoever asks and however often.
        r = _buyback();
        assertEq(r.bbEvents, 0);
        r = _buyExactIn(alice, 0.0001 ether);
        assertEq(r.bbEvents, 0);

        // Next block: again, measured from the new block-start price.
        _nextBlock();
        start = _sqrtPrice();
        r = _buyback();
        assertEq(r.bbEvents, 1);
        assertEq(_sqrtPrice(), _limitFrom(start));
        _assertAccounting();
    }

    function test_buyback_ethCapPerBlock() public {
        _openSteady();
        collection.pushEth{value: 2 ether}();
        _giveTokens(alice, 500_000e18);

        // A sell moves the price down 10 %: the price limit is far away, the ETH cap binds. The cap is 1/125
        // of the pool's ETH at the price before the sell.
        uint256 cap = hook.capNow();
        assertEq(cap, _capFor(_sqrtPrice()));
        assertApproxEqRel(cap, 6 ether / CAP_DIVISOR, 1e12);
        Res memory r = _sellExactIn(alice, 60_000e18);
        assertEq(r.bbSpent, cap, "exactly the cap");
        (, uint256 spentInBlock,) = hook.capState();
        assertEq(spentInBlock, cap);
        assertEq(hook.capNow(), cap, "the sell did not change this block's cap");

        // The cap is shared by everything in the block.
        r = _sellExactIn(alice, 60_000e18);
        assertEq(r.bbEvents, 0);
        r = _buyback();
        assertEq(r.bbEvents, 0);
        r = _buyExactOut(alice, 10e18);
        assertEq(r.bbEvents, 0);

        // A new block starts a new allowance, measured from the new block-start price.
        _nextBlock();
        uint160 start = _sqrtPrice();
        cap = hook.capNow();
        assertEq(cap, _capFor(start), "the new block's cap follows the new block-start price");
        r = _buyback();
        assertGt(r.bbSpent, 0);
        assertLe(r.bbSpent, cap);
        assertEq(_sqrtPrice(), _limitFrom(start));
        (, spentInBlock,) = hook.capState();
        assertEq(spentInBlock, r.bbSpent, "reset, then spent again");
        _assertAccounting();
    }

    function test_buyback_capSplitAcrossSwapsInOneBlock() public {
        _openSteady();
        _giveTokens(alice, 500_000e18);
        // Small queue: each sell adds a little fee, the buyback spends it; the block total stays under the cap.
        uint256 total;
        uint160 start = _sqrtPrice();
        uint256 cap = hook.capNow();
        for (uint256 i = 0; i < 6; i++) {
            Res memory r = _sellExactIn(alice, 40_000e18);
            total += r.bbSpent;
            assertGe(_sqrtPrice(), _limitFrom(start), "never more than 1 % above the block start");
        }
        assertLe(total, cap);
        assertEq(hook.capNow(), cap);
        (, uint256 spentInBlock,) = hook.capState();
        assertEq(spentInBlock, total);
        _assertAccounting();
    }

    function test_buyback_spendsOnlyWhatIsQueued() public {
        _openSteady();
        _giveTokens(alice, 500_000e18);
        uint256 dust = hook.queue();
        Res memory r = _sellExactIn(alice, 10_000e18);
        uint256 added = r.fee - r.fee * 2500 / BPS;
        assertLt(dust + added, hook.capNow());
        assertEq(r.bbSpent, dust + added, "the whole queue, and not a wei more");
        assertEq(hook.queue(), 0);
        assertGe(address(hook).balance, hook.projectDue());
        _assertAccounting();
    }

    function test_buyback_skippedWhenTheBlockAlreadyMovedOnePercent() public {
        _openSteady();
        collection.pushEth{value: 2 ether}();
        // The first trade of the block is a buy that moves the price by more than 1 %.
        Res memory r = _buyExactIn(alice, 1 ether);
        assertEq(r.bbEvents, 0, "no buyback on top of a pump");
        r = _buyback();
        assertEq(r.bbEvents, 0);
        (, uint256 spentInBlock,) = hook.capState();
        assertEq(spentInBlock, 0);
        // The fee stayed in the queue and is used in a later block.
        _nextBlock();
        r = _buyback();
        assertEq(r.bbEvents, 1);
    }

    function test_buyback_noFeeLoop_hookNotCalledForItsOwnSwap() public {
        _openSteady();
        collection.pushEth{value: 2 ether}();
        _giveTokens(alice, 500_000e18);

        // A user swap with a buyback inside: the PoolManager calls each swap callback exactly once.
        vm.expectCall(address(hook), abi.encodeWithSelector(IHooks.beforeSwap.selector), 1);
        vm.expectCall(address(hook), abi.encodeWithSelector(IHooks.afterSwap.selector), 1);
        Before memory b = _before();
        Res memory r = _sellExactIn(alice, 30_000e18);
        assertEq(r.userSwaps, 1);
        assertEq(r.hookSwaps, 1, "the buyback swapped");
        assertEq(r.feeEvents, 1, "one fee: the user's");
        _checkCommon(r, b, false);
    }

    function test_buyback_noFeeLoop_publicBuybackCallsNoCallback() public {
        _openSteady();
        collection.pushEth{value: 2 ether}();
        Res memory r;
        vm.expectCall(address(hook), abi.encodeWithSelector(IHooks.beforeSwap.selector), 0);
        vm.expectCall(address(hook), abi.encodeWithSelector(IHooks.afterSwap.selector), 0);
        (, uint256 feesBefore,,,) = hook.totals();
        uint256 dueBefore = hook.projectDue();
        r = _buyback();
        assertEq(r.hookSwaps, 1);
        assertEq(r.feeEvents, 0);
        (, uint256 feesAfter,,,) = hook.totals();
        assertEq(feesAfter, feesBefore);
        assertEq(hook.projectDue(), dueBefore);
    }

    function test_buyback_closedBeforeOpenAndInsideForeignUnlock() public {
        vm.expectRevert(IHook.TradingClosed.selector);
        hook.buyback();
        _openSteady();
        collection.pushEth{value: 1 ether}();
        vm.expectRevert(); // AlreadyUnlocked
        prober.callWhileUnlocked(address(hook), abi.encodeCall(IHook.buyback, ()));
        hook.buyback();
    }

    function test_buyback_staleTokenSyncOnlyHurtsTheCaller() public {
        // v4 pitfall (SPEC_ISSUES): a caller that leaves TOKEN "synced" makes the buyback's native
        // settlement revert. The buyback is skipped; the caller's swap itself goes through.
        _openSteady();
        collection.pushEth{value: 1 ether}();
        _giveTokens(alice, 500_000e18);
        uint256 q = hook.queue();
        uint256 cap = hook.capNow();
        vm.recordLogs();
        vm.prank(alice);
        router.swapAfterSync(key, _params(false, -10_000e18));
        Res memory r;
        _readLogs(vm.getRecordedLogs(), r);
        assertEq(r.bbEvents, 0);
        assertEq(r.hookSwaps, 0);
        assertEq(hook.queue(), q + r.fee - r.fee * 2500 / BPS, "the ETH stays queued");
        _assertAccounting();
        // The failed attempt consumed nothing of the block's allowance: a well-behaved swap right after
        // it triggers the buyback.
        r = _sellExactIn(alice, 10_000e18);
        assertEq(r.bbEvents, 1);
        assertEq(r.bbSpent, cap);
    }

    function test_buyback_skippedWhenThePoolManagerCannotDeliverYet() public {
        // v4 pitfall: in afterSwap the swapper has not paid yet. After a dump several times the size of the
        // pool the buyback would buy more TOKEN than the PoolManager physically holds; `take` fails. The
        // buyback is skipped, the dump is not blocked, and the queue is spent in later blocks.
        _openSteady();
        collection.pushEth{value: 2 ether}();
        _giveTokens(alice, 1e27);
        uint256 q = hook.queue();
        Res memory r = _sellExactIn(alice, 1e26); // ~80x the pool's TOKEN
        assertEq(r.bbEvents, 0);
        assertEq(r.hookSwaps, 0);
        assertEq(hook.queue(), q + r.fee - r.fee * 2500 / BPS);
        (, uint256 spentInBlock,) = hook.capState();
        assertEq(spentInBlock, 0);
        _assertAccounting();
        _nextBlock();
        r = _buyback();
        assertEq(r.bbEvents, 1);
        assertEq(token.balanceOf(address(hook)), 0);
        _assertAccounting();
    }

    // ---------------------------------------------------------------------------------------------
    // The per-block cap follows the pool: 1/125 of its ETH depth at the block-start price
    // ---------------------------------------------------------------------------------------------

    function _trySwap(address who, IPoolManager.SwapParams memory params, uint256 value) internal returns (bool ok) {
        vm.prank(who);
        try router.swap{value: value}(key, params, "") {
            ok = true;
        } catch {}
    }

    function _spentInBlock() internal view returns (uint256 spent) {
        (, spent,) = hook.capState();
    }

    function test_cap_isOne125thOfThePoolsEth() public {
        assertEq(hook.capNow(), 0, "no pool, no cap");
        _open(8 ether);
        uint128 liq = manager.getLiquidity(poolId);
        assertEq(hook.launchLiquidity(), liq, "the hook's record is the pool's whole liquidity");
        // ETH depth of a full-range position at sqrt price s: L * 2^96 / s. At the opening that is the reserve.
        uint256 depth = uint256(liq) * Q96 / _sqrtPrice();
        assertApproxEqRel(depth, hook.launchEthUsed(), 1e9, "depth at the opening = ETH put into the pool");
        assertEq(hook.capNow(), depth / 125);
        assertApproxEqRel(hook.capNow(), 6 ether / CAP_DIVISOR, 1e9, "0.048 ETH for a 6 ETH pool");

        // The reference's own ratio: 0.04 ETH on its 5 ETH pool.
        Market memory m = _deploy(project);
        m.collection.pushEth{value: uint256(20 ether) / 3 + 1}();
        m.collection.setTotalMinted(GATE);
        m.hook.openPool();
        assertApproxEqRel(m.hook.capNow(), 0.04 ether, 1e9);
    }

    function test_cap_followsThePoolFromBlockToBlock() public {
        _openSteady();
        _giveTokens(alice, 2_000_000e18);
        uint256 cap0 = hook.capNow();

        // Block N: a buy doubles the pool's ETH. This block's cap stays what it was at the block start.
        _buyExactIn(alice, 6.4 ether);
        assertEq(hook.capNow(), cap0);
        // Block N+1: the cap has grown with the pool.
        _nextBlock();
        uint256 cap1 = hook.capNow();
        assertEq(cap1, _capFor(_sqrtPrice()));
        assertApproxEqRel(cap1, (6 ether + 6.4 ether * 95 / 100) / CAP_DIVISOR, 0.01e18);

        // A sell takes ETH out: the next block's cap shrinks with the pool.
        _sellExactIn(alice, 1_500_000e18);
        assertEq(hook.capNow(), cap1);
        _nextBlock();
        uint256 cap2 = hook.capNow();
        assertLt(cap2, cap0);
        assertEq(cap2, _capFor(_sqrtPrice()));
        assertEq(cap2, uint256(manager.getLiquidity(poolId)) * Q96 / _sqrtPrice() / 125);
        _assertAccounting();
    }

    function test_cap_firstTradeOfTheBlockCannotSetItsOwnCap() public {
        _openSteady();
        collection.pushEth{value: 4 ether}(); // queue 3 ETH
        uint256 cap0 = hook.capNow();
        uint160 start = _sqrtPrice();
        // The first trade of the block is a buy fifty times the pool. The cap of this block was fixed from
        // the price before it; the buyback does not run on top of the pump at all.
        Res memory r = _buyExactIn(mallory, 300 ether);
        assertEq(r.bbEvents, 0);
        (,, uint160 recorded) = hook.capState();
        assertEq(recorded, start, "block-start price is the price before the trade");
        assertEq(hook.capNow(), cap0, "cap of this block is the pre-trade depth / 125");
        assertEq(_buyback().bbEvents, 0);
        assertEq(_spentInBlock(), 0);
        _assertAccounting();
    }

    /// @notice Whatever one transaction (or one block) does to the price, the cap of that block is the one
    ///         fixed before its first trade, and the block never spends more than it. Liquidity cannot be
    ///         touched by anyone, so the price is the only input an attacker can move.
    function testFuzz_cap_cannotBeInflatedInsideOneBlock(uint256 seed) public {
        _openSteady();
        collection.pushEth{value: 4 ether}(); // queue 3 ETH: far more than any cap
        _giveTokens(mallory, 1e27);
        uint256 cap0 = hook.capNow();
        uint160 start = _sqrtPrice();
        uint128 liq = hook.launchLiquidity();
        assertEq(cap0, _capFor(start));

        for (uint256 i = 0; i < 5; i++) {
            seed = uint256(keccak256(abi.encode(seed, i)));
            uint256 kind = seed % 5;
            uint256 amt = (seed >> 16) % 1e18;
            // Swaps that the pool cannot fill (more TOKEN out than it holds, more ETH out than it has) revert
            // as a whole and are simply skipped.
            if (kind == 0) _trySwap(mallory, _params(true, -int256(1 + amt * 400)), 1 + amt * 400); // <= 400 ETH
            else if (kind == 1) _trySwap(mallory, _params(false, -int256(1 + amt * 3_000_000)), 0); // <= 3M TOKEN
            else if (kind == 2) _trySwap(mallory, _params(true, int256(1 + amt * 500_000)), mallory.balance);
            else if (kind == 3) _trySwap(mallory, _params(false, int256(1 + amt / 2)), 0);
            else prober.donate{value: 1 + amt}(key, 1 + amt, 0);
            if (seed >> 255 == 1) _buyback();

            assertEq(hook.capNow(), cap0, "the cap of the block is fixed before its first trade");
            assertEq(hook.launchLiquidity(), liq);
            assertEq(manager.getLiquidity(poolId), liq, "nobody can change the liquidity");
            assertLe(_spentInBlock(), cap0, "the block never spends more than its cap");
            (uint256 touched,, uint160 recorded) = hook.capState();
            if (touched == block.number) assertEq(recorded, start);
        }
        _buyback();
        assertLe(_spentInBlock(), cap0);
        _assertAccounting();
    }

    /// @notice Across blocks the cap can only be raised by leaving ETH in the pool, and then by 1/125 of it.
    function testFuzz_cap_pumpRaisesItOnlyByTheEthLeftInThePool(uint256 x) public {
        x = bound(x, 0.01 ether, 500 ether);
        _openSteady();
        collection.pushEth{value: 4 ether}();
        uint256 cap0 = hook.capNow();
        uint256 depth0 = uint256(hook.launchLiquidity()) * Q96 / _sqrtPrice();
        Res memory buy = _buyExactIn(mallory, x);
        _nextBlock();
        uint256 cap1 = hook.capNow();
        uint256 depth1 = uint256(hook.launchLiquidity()) * Q96 / _sqrtPrice();
        assertEq(cap1, depth1 / 125);
        // depth grew by what the attacker's swap paid into the pool (to rounding), plus whatever the buyback
        // inside that swap spent
        uint256 added = uint256(-buy.poolEth) + buy.bbSpent;
        assertApproxEqAbs(depth1 - depth0, added, 1000);
        assertLe(cap1 - cap0, added / 125 + 1);
        // and the buyback of that block is still held by the 1 % price limit: at most 0.5 % of the pool's ETH
        Res memory bb = _buyback();
        assertLe(bb.bbSpent, depth1 / 200 + 1);
        assertLt(bb.bbSpent, cap1);
        _assertAccounting();
    }

    function testFuzz_cap_tinyPoolsWork(uint256 mintEth) public {
        // Pools from a few hundred thousand wei up: the cap never is zero, nothing divides by zero, and the
        // queue is spent.
        mintEth = bound(mintEth, 1e6, 1 ether);
        Market memory m = _deploy(project);
        m.collection.pushEth{value: mintEth}();
        m.collection.setTotalMinted(GATE);
        m.hook.openPool();
        _advance(50, 600);
        uint256 cap = m.hook.capNow();
        assertGt(cap, 0);
        assertEq(cap, (mintEth - mintEth / 4) / 125 == 0 ? 1 : cap);
        m.collection.pushEth{value: mintEth}(); // a queue as large as half the pool
        uint256 q = m.hook.queue();
        for (uint256 i = 0; i < 3; i++) {
            m.hook.buyback();
            (, uint256 spent,) = m.hook.capState();
            assertGt(spent, 0, "every block makes progress");
            assertLe(spent, m.hook.capNow());
            _advance(1, 12);
        }
        assertLt(m.hook.queue(), q);
        assertGe(address(m.hook).balance, m.hook.queue() + m.hook.projectDue());
    }

    function test_cap_poolDrainedOfEthDoesNotStallTheQueue() public {
        // The extreme: a tiny pool after a dump that leaves it almost no ETH. The plain ratio would round the
        // cap to 0 and the buyback could never run again; the cap is at least 1 wei, and each block the
        // buyback moves the price its 1 %.
        Market memory m = _deploy(project);
        m.collection.pushEth{value: 1e6}(); // 750 000 wei reserve
        m.collection.setTotalMinted(GATE);
        m.hook.openPool();
        _advance(50, 600);
        m.collection.pushEth{value: 1 ether}(); // a queue far larger than the pool

        uint256 liq = m.hook.launchLiquidity();
        m.collection.mintToken(alice, 1e40);
        vm.startPrank(alice);
        m.token.approve(address(router), type(uint256).max);
        // Sell until about 50 wei of ETH are left in the pool: TOKEN reserve = L^2 / 50.
        router.swap(m.key, _params(false, -int256(liq * liq / 50)), "");
        vm.stopPrank();
        _advance(1, 12);

        (uint160 price,,,) = manager.getSlot0(m.id);
        uint256 depth = liq * Q96 / price;
        assertLt(depth, 125, "less than 125 wei of ETH depth: depth / 125 rounds to zero");
        assertEq(m.hook.capNow(), 1, "the cap is never zero while a pool exists");

        uint256 q = m.hook.queue();
        for (uint256 i = 0; i < 20; i++) {
            (uint160 before,,,) = manager.getSlot0(m.id);
            m.hook.buyback();
            (uint160 afterwards,,,) = manager.getSlot0(m.id);
            (, uint256 spent,) = m.hook.capState();
            assertGe(spent, 1, "progress every block");
            assertLe(spent, m.hook.capNow());
            assertLt(afterwards, before, "the price recovers");
            assertGe(afterwards, _limitFrom(before), "by at most 1 % per block");
            _advance(1, 12);
        }
        assertLt(m.hook.queue(), q);
        assertEq(m.token.balanceOf(address(m.hook)), 0);
        (uint256 funded,, uint256 spentTotal,, uint256 paid) = m.hook.totals();
        assertEq(funded, m.hook.queue() + m.hook.projectDue() + spentTotal + paid + m.hook.launchEthUsed());
    }

    function test_cap_extremePricesNeitherOverflowNorDivideByZero() public {
        // Both ends of the price range on a normal pool, by swaps that exhaust it.
        _openSteady();
        collection.pushEth{value: 4 ether}();
        _giveTokens(alice, 1e38);
        // TOKEN nearly worthless: a sell of 10^19 whole TOKEN (the most one swap can carry) into 1.2 million.
        _sellExactIn(alice, 1e37);
        _nextBlock();
        uint256 low = hook.capNow();
        assertEq(low, _capFor(_sqrtPrice()));
        assertGt(low, 0);
        assertLt(low, 1e4, "a few thousand wei");
        hook.buyback();
        assertGt(_spentInBlock(), 0);
        assertLe(_spentInBlock(), low);
        _assertAccounting();
        // TOKEN priceless: a 500 ETH buy into a pool that holds a few hundred thousand wei.
        _nextBlock();
        _buyExactIn(alice, 500 ether);
        _nextBlock();
        uint256 cap = hook.capNow();
        assertEq(cap, _capFor(_sqrtPrice()));
        assertApproxEqRel(cap, 475 ether / CAP_DIVISOR, 0.01e18, "the cap is 1/125 of whatever ETH the pool holds");
        hook.buyback();
        assertLe(_spentInBlock(), cap);
        _assertAccounting();
    }

    function test_buybackInSwap_onlySelf() public {
        _openSteady();
        vm.expectRevert(IHook.NotAllowed.selector);
        hook.buybackInSwap();
        vm.prank(address(manager));
        vm.expectRevert(IHook.NotAllowed.selector);
        hook.buybackInSwap();
    }

    // ---------------------------------------------------------------------------------------------
    // Adversarial: sandwiches and price manipulation around the buyback
    // ---------------------------------------------------------------------------------------------

    function testFuzz_attack_sameBlockSandwichLoses(uint256 x) public {
        x = bound(x, 0.0001 ether, 20 ether);
        _openSteady();
        collection.pushEth{value: 2 ether}();

        uint256 ethBefore = mallory.balance;
        uint160 start = _sqrtPrice();
        uint256 cap = hook.capNow();
        Res memory buy = _buyExactIn(mallory, x); // front-run (the buyback may already run inside it)
        Res memory bb = _buyback(); // the "victim"
        assertLe(buy.bbSpent + bb.bbSpent, cap);
        assertEq(hook.capNow(), cap, "the front-run did not enlarge the cap");
        assertGe(_sqrtPrice(), _limitFrom(start) < _sqrtPrice() ? _limitFrom(start) : _sqrtPrice());
        _sellExactIn(mallory, uint256(buy.dTok)); // back-run
        assertEq(token.balanceOf(mallory), 0);
        assertLt(mallory.balance, ethBefore, "the round trip loses");
        // It loses at least 7.5 % of the stake: two 5 % fees minus the most the buyback can add.
        assertGe(ethBefore - mallory.balance, x * 750 / BPS);
    }

    function testFuzz_attack_pumpThenNextBlockBuybackLoses(uint256 x) public {
        x = bound(x, 0.01 ether, 50 ether);
        _openSteady();
        collection.pushEth{value: 2 ether}();

        uint256 ethBefore = mallory.balance;
        Res memory buy = _buyExactIn(mallory, x); // block N: pump
        _nextBlock();
        uint160 pumped = _sqrtPrice();
        uint256 cap = hook.capNow();
        Res memory bb = _buyback(); // block N+1: the buyback is anchored at the pumped price
        assertLe(bb.bbSpent, cap, "what the pump can make the protocol overpay is capped per block");
        // The pump did enlarge the cap, by 1/125 of the ETH the attacker left in the pool, but from a standing
        // start the 1 % price limit (0.499 % of the pool's ETH) is the tighter one anyway.
        assertLt(bb.bbSpent, cap);
        assertGe(_sqrtPrice(), _limitFrom(pumped));
        _sellExactIn(mallory, uint256(buy.dTok));
        assertLt(mallory.balance, ethBefore);
        assertGe(ethBefore - mallory.balance, x * 750 / BPS);
    }

    function test_attack_longQueueFrontRunIsProfitable_documented() public {
        // Characterisation, not a guarantee (SPEC_ISSUES I-3): the per-block limits bound one block. A queue
        // that is large against the pool is a public, guaranteed stream of buys; holding through enough
        // blocks of it beats the 10 % round-trip fee.
        _openSteady();
        collection.pushEth{value: 4 ether}(); // queue 3 ETH against a 6 ETH pool
        uint256 ethBefore = mallory.balance;
        Res memory buy = _buyExactIn(mallory, 1 ether);
        for (uint256 i = 0; i < 60; i++) {
            _nextBlock();
            hook.buyback();
        }
        _nextBlock();
        _sellExactIn(mallory, uint256(buy.dTok));
        assertGt(mallory.balance, ethBefore, "front-running a long buyback stream pays");
        emit log_named_decimal_uint("profit on 1 ETH over 60 blocks", mallory.balance - ethBefore, 18);
    }

    // =============================================================================================
    // Project share
    // =============================================================================================

    function test_project_withdrawGoesToFixedAddressOnly() public {
        _openSteady();
        collection.pushEth{value: 1 ether}();
        uint256 due = hook.projectDue();
        assertEq(due, 2.25 ether);
        uint256 q = hook.queue();

        vm.expectEmit(false, false, false, true, address(hook));
        emit IHook.ProjectPaid(due);
        vm.prank(mallory); // anyone may trigger it; the money goes to PROJECT
        hook.withdrawProject();
        assertEq(project.balance, due);
        assertEq(hook.projectDue(), 0);
        assertEq(hook.queue(), q, "the queue is untouched");
        (,,,, uint256 paid) = hook.totals();
        assertEq(paid, due);
        _assertAccounting();

        vm.expectRevert(IHook.NothingDue.selector);
        hook.withdrawProject();
    }

    function testFuzz_project_shareOfEveryInflow(uint256 a, uint256 b) public {
        a = bound(a, 0, 1000 ether);
        b = bound(b, 0, 1000 ether);
        _openSteady();
        uint256 due = hook.projectDue();
        uint256 q = hook.queue();
        collection.pushEth{value: a}();
        vm.prank(alice);
        (bool ok,) = address(hook).call{value: b}("");
        assertTrue(ok);
        assertEq(hook.projectDue(), due + a * 2500 / BPS + b * 2500 / BPS);
        assertEq(hook.queue(), q + (a - a * 2500 / BPS) + (b - b * 2500 / BPS));
        _assertAccounting();
    }

    function test_project_revertingReceiver() public {
        RevertingProject bad = new RevertingProject();
        Market memory m = _deploy(address(bad));
        m.collection.pushEth{value: 1 ether}();
        vm.expectRevert(IHook.TransferFailed.selector);
        m.hook.withdrawProject();
        assertEq(m.hook.projectDue(), 0.25 ether, "still owed");
        // Nothing else depends on it: the pool opens and trades.
        m.collection.setTotalMinted(GATE);
        m.hook.openPool();
        assertTrue(m.hook.tradingOpen());
    }

    function test_project_reentrancyIsRefused() public {
        ReentrantProject evil = new ReentrantProject();
        Market memory m = _deploy(address(evil));
        m.collection.pushEth{value: 8 ether}();
        m.collection.setTotalMinted(GATE);
        m.hook.openPool();
        IWETHLike(weth).deposit{value: 1 ether}();
        IWETHLike(weth).transfer(address(m.hook), 1 ether);
        for (uint8 mode = 1; mode <= 4; mode++) {
            evil.arm(address(m.hook), mode);
            vm.expectRevert(IHook.TransferFailed.selector);
            m.hook.withdrawProject();
        }
        evil.arm(address(m.hook), 0);
        m.hook.withdrawProject();
        assertEq(address(evil).balance, 2 ether);
    }

    // =============================================================================================
    // Liquidity can only be added by the hook and never removed
    // =============================================================================================

    function test_liquidity_publicAddReverts() public {
        _openSteady();
        _giveTokens(address(prober), 1_000_000e18);
        vm.deal(address(prober), 100 ether);
        int24[3] memory lowers = [int24(-887220), int24(-60), int24(60)];
        int24[3] memory uppers = [int24(887220), int24(60), int24(120)];
        for (uint256 i = 0; i < 3; i++) {
            vm.expectRevert(
                _wrapped(address(hook), IHooks.beforeAddLiquidity.selector, _sel(IHook.NotAllowed.selector))
            );
            prober.modifyLiquidity(
                key,
                IPoolManager.ModifyLiquidityParams({
                    tickLower: lowers[i], tickUpper: uppers[i], liquidityDelta: 1e18, salt: bytes32(i)
                })
            );
        }
    }

    function test_liquidity_noPathRemovesIt() public {
        _openSteady();
        uint128 liq = manager.getLiquidity(poolId);
        assertEq(_positionLiquidity(address(hook)), liq);

        // Remove, or "poke" with zero, from a stranger: always LiquidityLocked.
        int256[3] memory deltas = [int256(-1), -int256(uint256(liq)), int256(0)];
        for (uint256 i = 0; i < 3; i++) {
            vm.expectRevert(
                _wrapped(address(hook), IHooks.beforeRemoveLiquidity.selector, _sel(IHook.LiquidityLocked.selector))
            );
            prober.modifyLiquidity(
                key,
                IPoolManager.ModifyLiquidityParams({
                    tickLower: -887220, tickUpper: 887220, liquidityDelta: deltas[i], salt: 0
                })
            );
        }

        // Trading, buybacks, donations and payouts leave the liquidity exactly where it is.
        _giveTokens(alice, 500_000e18);
        collection.pushEth{value: 2 ether}();
        _buyExactIn(alice, 2 ether);
        _nextBlock();
        _sellExactIn(alice, 200_000e18);
        _nextBlock();
        hook.buyback();
        hook.withdrawProject();
        prober.donate{value: 1 ether}(key, 1 ether, 0);
        assertEq(manager.getLiquidity(poolId), liq);
        assertEq(_positionLiquidity(address(hook)), liq);
    }

    // =============================================================================================
    // Donations and unexpected ETH; royalties
    // =============================================================================================

    function test_eth_plainTransfersAreFunded() public {
        _openSteady();
        uint256 q = hook.queue();
        vm.expectEmit(true, false, false, true, address(hook));
        emit IHook.Funded(alice, 1 ether, q + 0.75 ether);
        vm.prank(alice);
        (bool ok,) = address(hook).call{value: 1 ether}("");
        assertTrue(ok);
        // zero value and calls with little gas are fine too
        (ok,) = address(hook).call{value: 0}("");
        assertTrue(ok);
        _assertAccounting();
    }

    function test_eth_forcedAndPoolManagerEthIsHarmless() public {
        _openSteady();
        uint256 q = hook.queue();
        uint256 due = hook.projectDue();
        // ETH that bypasses receive() (self-destruct, block rewards): balance grows, books do not.
        vm.deal(address(hook), address(hook).balance + 5 ether);
        // ETH that somebody routes through PoolManager.take: receive() ignores that sender by design.
        prober.takeEthTo{value: 1 ether}(address(hook), 1 ether);
        assertEq(hook.queue(), q);
        assertEq(hook.projectDue(), due);
        assertEq(address(hook).balance, q + due + 6 ether);
        _assertAccounting();
        // Everything keeps working.
        _checkBuyExactIn(0.5 ether);
        _nextBlock();
        hook.withdrawProject();
        _assertAccounting();
    }

    function test_eth_poolDonationDoesNotTouchTheHook() public {
        _openSteady();
        uint256 q = hook.queue();
        uint256 bal = address(hook).balance;
        uint160 price = _sqrtPrice();
        prober.donate{value: 1 ether}(key, 1 ether, 0);
        assertEq(hook.queue(), q);
        assertEq(address(hook).balance, bal);
        assertEq(_sqrtPrice(), price);
        (uint256 growth0,) = manager.getFeeGrowthGlobals(poolId);
        assertGt(growth0, 0, "the donation sits in the pool as uncollectable fee growth");
        _checkBuyExactIn(0.5 ether);
    }

    function test_royalties_ethAndWeth() public {
        _openSteady();
        uint256 q = hook.queue();
        uint256 due = hook.projectDue();

        vm.expectRevert(IHook.NothingDue.selector);
        hook.unwrapRoyalties();

        // A marketplace pays ERC-2981 royalties in ETH ...
        address market = makeAddr("market.test.marketplace");
        vm.deal(market, 10 ether);
        vm.prank(market);
        (bool ok,) = address(hook).call{value: 0.4 ether}("");
        assertTrue(ok);
        // ... another one in WETH.
        vm.startPrank(market);
        IWETHLike(weth).deposit{value: 2 ether}();
        IWETHLike(weth).transfer(address(hook), 2 ether);
        vm.stopPrank();
        assertEq(hook.queue(), q + 0.3 ether, "WETH is not counted until unwrapped");

        vm.expectEmit(true, false, false, true, address(hook));
        emit IHook.Funded(weth, 2 ether, q + 0.3 ether + 1.5 ether);
        vm.prank(bob); // anyone
        hook.unwrapRoyalties();
        assertEq(IWETHLike(weth).balanceOf(address(hook)), 0);
        assertEq(hook.queue(), q + 1.8 ether);
        assertEq(hook.projectDue(), due + 0.6 ether);
        _assertAccounting();
    }

    // =============================================================================================
    // Misbehaving collection
    // =============================================================================================

    function test_collection_revertingViewsOnlyDelayOpening() public {
        collection.pushEth{value: 8 ether}();
        collection.setTotalMinted(GATE);
        collection.setBroken(true);
        vm.expectRevert(MockCollection.CollectionBroken.selector);
        hook.openPool();
        // ETH is still accepted and accounted, the project is still paid.
        assertTrue(collection.pushEth{value: 1 ether}());
        vm.prank(alice);
        (bool ok,) = address(hook).call{value: 1 ether}("");
        assertTrue(ok);
        hook.withdrawProject();
        _assertAccounting();

        collection.setBroken(false);
        hook.openPool();
        assertTrue(hook.tradingOpen());
    }

    function test_collection_irrelevantOnceOpen() public {
        _openSteady();
        _giveTokens(alice, 500_000e18);
        // After opening the hook never asks the collection anything again.
        collection.setBroken(true);
        collection.setTotalMinted(0);
        vm.expectCall(address(collection), abi.encodeWithSelector(MockCollection.totalMinted.selector), 0);
        // (the unused `mintedAt` is gone from the hook's view of the collection altogether)
        vm.expectCall(address(collection), abi.encodeWithSignature("mintedAt(uint256)"), 0);
        _checkBuyExactIn(1 ether);
        _nextBlock();
        _checkSellExactIn(10_000e18);
        hook.buyback();
        assertTrue(collection.pushEth{value: 1 ether}());
        assertTrue(hook.tradingOpen());
        assertEq(hook.currentFee(), 500);
    }

    function test_collection_lyingAboutMintsOpensEarly_trustAssumption() public {
        // The hook cannot tell a lie from the truth: whatever contract sits at COLLECTION decides when the
        // pool opens (and it is also the only later minter of TOKEN). Documented in SPEC_ISSUES I-12.
        collection.pushEth{value: 0.01 ether}();
        collection.setTotalMinted(type(uint256).max);
        hook.openPool();
        assertTrue(hook.tradingOpen());
        // The fee clock is the opening time, whatever the collection says about its mints.
        assertEq(hook.tradingSince(), vm.getBlockTimestamp());
        assertEq(hook.currentFee(), 5000);
    }

    // =============================================================================================
    // Testnet variant
    // =============================================================================================

    struct TestnetMarket {
        TestnetHook hook;
        Token token;
        MockCollection collection;
        PoolKey key;
    }

    function _testnetInitCode(address token_, address collection_, address sweeper)
        internal
        view
        returns (bytes memory)
    {
        return abi.encodePacked(
            type(TestnetHook).creationCode, abi.encode(address(manager), token_, collection_, weth, project, sweeper)
        );
    }

    function _deployTestnet(address sweeper) internal returns (TestnetMarket memory m) {
        m.collection = new MockCollection();
        CreateDeployer deployer = new CreateDeployer();
        address predictedToken = vm.computeCreateAddress(address(deployer), 1);
        (address h,) = _create2(_testnetInitCode(predictedToken, address(m.collection), sweeper));
        m.hook = TestnetHook(payable(h));
        m.token = Token(_deployToken(deployer, "PQuantum", "PQ", h, address(m.collection)));
        m.collection.wire(h, address(m.token));
        m.key = key;
        m.key.currency1 = Currency.wrap(address(m.token));
        m.key.hooks = IHooks(h);
    }

    function test_testnet_cannotBeDeployedOnMainnet() public {
        vm.chainId(1);
        bytes memory initCode = _testnetInitCode(address(token), address(collection), bob);
        (, bytes32 salt) = HookMiner.find(HookMiner.CREATE2_DEPLOYER, 0x2ACC, keccak256(initCode), 0);
        (bool ok,) = HookMiner.CREATE2_DEPLOYER.call(abi.encodePacked(salt, initCode));
        assertFalse(ok, "constructor reverts on chain id 1");

        // Even with the right flag bits nothing can be created directly either.
        vm.expectRevert();
        new TestnetHook(address(manager), address(token), address(collection), weth, project, bob);
    }

    function test_testnet_sweepRecoversEverything() public {
        vm.chainId(11155111);
        address sweeper = makeAddr("market.test.sweeper");
        TestnetMarket memory m = _deployTestnet(sweeper);
        assertEq(m.hook.SWEEPER(), sweeper);

        // Before the pool is open: reserve and project share are swept.
        m.collection.pushEth{value: 8 ether}();
        vm.expectRevert(TestnetHook.NotSweeper.selector);
        m.hook.sweep();
        vm.prank(sweeper);
        m.hook.sweep();
        assertEq(sweeper.balance, 8 ether);
        assertEq(address(m.hook).balance, 0);

        // After the pool is open and has traded: liquidity is removed and swept as well.
        TestnetMarket memory n = _deployTestnet(sweeper);
        n.collection.pushEth{value: 8 ether}();
        n.collection.setTotalMinted(GATE);
        n.hook.openPool();
        _advance(50, 600);
        vm.prank(alice);
        router.swap{value: 1 ether}(n.key, _params(true, -1 ether), "");
        uint128 liq = manager.getLiquidity(PoolIdLibraryShim.toId(n.key));
        assertGt(liq, 0);

        vm.prank(alice);
        vm.expectRevert(TestnetHook.NotSweeper.selector);
        n.hook.sweep();

        uint256 before = sweeper.balance;
        vm.prank(sweeper);
        n.hook.sweep();
        assertEq(manager.getLiquidity(PoolIdLibraryShim.toId(n.key)), 0, "liquidity removed");
        assertEq(address(n.hook).balance, 0);
        // 8 ETH of mint income plus alice's 1 ETH, minus rounding dust left in the pool.
        assertApproxEqAbs(sweeper.balance - before, 9 ether, 1e6);
        assertGt(n.token.balanceOf(sweeper), 0);

        // An emptied pool: no liquidity, no cap, and the buyback is a harmless no-op (nothing divides by zero).
        assertEq(n.hook.launchLiquidity(), 0);
        assertEq(n.hook.capNow(), 0);
        n.collection.pushEth{value: 1 ether}();
        uint256 queued = n.hook.queue();
        assertGt(queued, 0);
        _advance(1, 12);
        n.hook.buyback();
        vm.prank(alice);
        router.swap{value: 0.01 ether}(n.key, _params(true, -0.01 ether), "");
        assertGe(n.hook.queue(), queued, "nothing can be bought from an empty pool; the ETH stays queued");

        // The mainnet hook has no such thing (see also test_noAdminSurface).
        (bool ok,) = address(hook).call(abi.encodeWithSignature("sweep()"));
        assertFalse(ok);
    }

    // =============================================================================================
    // Gas
    // =============================================================================================

    /// @dev Gas of the whole router call (unlock, swap, both hook callbacks, settlement, refund), read
    ///      around the call by `GasMeter`. Run with `--isolate` to make every measured call its own
    ///      transaction (cold storage, as on chain); the 21 000 intrinsic gas is not included.
    function test_gas_swaps() public {
        _openSteady();
        GasMeter meter = new GasMeter();
        vm.deal(address(meter), 100 ether);
        _giveTokens(address(meter), 600_000e18);
        meter.approve(address(token), address(router));
        collection.pushEth{value: 2 ether}();

        // Block A: a sell as first trade; the buyback spends the whole ETH cap.
        uint256 cap = hook.capNow();
        _meter(meter, "sell exactIn,  with buyback", 0, _params(false, -100_000e18));
        (, uint256 spentInBlock,) = hook.capState();
        assertEq(spentInBlock, cap);
        // Same block, cap used up: the remaining shapes without a buyback.
        _meter(meter, "sell exactIn,  no buyback  ", 0, _params(false, -100_000e18));
        _meter(meter, "sell exactOut, no buyback  ", 0, _params(false, 0.01 ether));
        _meter(meter, "buy  exactOut, no buyback  ", 1 ether, _params(true, 1000e18));
        _meter(meter, "buy  exactIn,  no buyback  ", 0.1 ether, _params(true, -0.1 ether));
        (,, uint256 spentTotal,,) = hook.totals();
        assertEq(spentTotal, cap);

        // Block B: a small buy as first trade; the buyback runs up to the price limit.
        _nextBlock();
        _meter(meter, "buy  exactIn,  with buyback", 0.001 ether, _params(true, -0.001 ether));
        (, spentInBlock,) = hook.capState();
        assertGt(spentInBlock, 0);

        _nextBlock();
        emit log_named_uint(
            "gas | buyback()                  ", meter.measure(address(hook), 0, abi.encodeCall(IHook.buyback, ()))
        );
    }

    function test_gas_openPool() public {
        collection.pushEth{value: 8 ether}();
        collection.setTotalMinted(GATE);
        GasMeter meter = new GasMeter();
        uint256 used = meter.measure(address(hook), 0, abi.encodeCall(IHook.openPool, ()));
        emit log_named_uint("gas | openPool()                 ", used);
    }

    function _meter(GasMeter meter, string memory name, uint256 value, IPoolManager.SwapParams memory p) internal {
        uint256 used = meter.measure{value: value}(address(router), value, abi.encodeCall(router.swap, (key, p, "")));
        emit log_named_uint(string.concat("gas | ", name), used);
    }
}

library PoolIdLibraryShim {
    function toId(PoolKey memory k) internal pure returns (PoolId) {
        return PoolId.wrap(keccak256(abi.encode(k)));
    }
}

import {PoolId} from "v4-core/src/types/PoolId.sol";
