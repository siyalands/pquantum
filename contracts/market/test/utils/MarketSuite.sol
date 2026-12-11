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
        assertEq(hook.CAP_PER_BLOCK(), CAP);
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
    }

    function test_deploy_hookRevertsWithoutFlagBits() public {
        vm.expectRevert(IHook.BadDeployment.selector);
        new Hook(address(manager), address(token), address(collection), weth, project, CAP);
    }

    function test_deploy_hookRevertsOnBadArguments() public {
        assertFalse(_tryHook(address(0), address(token), address(collection), weth, project, CAP));
        assertFalse(_tryHook(address(manager), address(0), address(collection), weth, project, CAP));
        assertFalse(_tryHook(address(manager), address(token), address(0), weth, project, CAP));
        assertFalse(_tryHook(address(manager), address(token), address(collection), address(0), project, CAP));
        assertFalse(_tryHook(address(manager), address(token), address(collection), weth, address(0), CAP));
        assertFalse(_tryHook(address(manager), address(token), address(collection), weth, project, 0));
        assertFalse(
            _tryHook(
                address(manager), address(token), address(collection), weth, project, uint256(type(uint96).max) + 1
            )
        );
        assertTrue(_tryHook(address(manager), address(token), address(collection), weth, bob, CAP));
    }

    function _tryHook(address pm, address tok, address col, address weth_, address proj, uint256 cap)
        internal
        returns (bool ok)
    {
        bytes memory initCode = abi.encodePacked(type(Hook).creationCode, abi.encode(pm, tok, col, weth_, proj, cap));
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
        (address h,) = _create2(_hookInitCode(predicted, address(collection), project, CAP));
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

    function test_open_lazilyFromCollectionPush() public {
        collection.pushEth{value: 4 ether}();
        assertFalse(hook.launched());
        // The threshold mint: the collection has already counted it when it pushes the hook's share.
        collection.setTotalMinted(GATE);
        assertTrue(collection.pushEth{value: 4 ether}());
        assertTrue(hook.launched(), "opened inside the collection's push");
        assertEq(
            token.launchSupply(),
            6 ether * 1e18 / hook.LAUNCH_PRICE(),
            "the threshold mint's ETH is part of the reserve"
        );
        assertEq(_sqrtPrice(), REFERENCE_SQRT_PRICE);
        _assertAccounting();

        // Later pushes follow the normal split into project share and buyback queue.
        uint256 q = hook.queue();
        collection.pushEth{value: 1 ether}();
        assertEq(hook.queue(), q + 0.75 ether);
        assertEq(hook.projectDue(), 2.25 ether);
    }

    function test_open_lazyAttemptNeverBlocksThePush() public {
        // gate not reached
        assertTrue(collection.pushEth{value: 1 ether}());
        // collection views broken
        collection.setBroken(true, true);
        assertTrue(collection.pushEth{value: 1 ether}());
        assertFalse(hook.launched());
        assertEq(hook.launchReserve(), 1.5 ether);
        // starved of gas: the push still succeeds or fails as a whole, and never leaves a half-open pool
        collection.setBroken(false, false);
        collection.setTotalMinted(GATE);
        for (uint256 g = 30_000; g < 700_000; g += 10_000) {
            if (hook.launched()) break;
            uint256 reserveBefore = hook.launchReserve();
            (bool ok,) = address(collection).call{value: 0.01 ether, gas: g}(abi.encodeCall(collection.pushEth, ()));
            if (!hook.launched()) {
                assertEq(_sqrtPrice(), 0, "no pool unless fully opened");
                if (!ok) assertEq(hook.launchReserve(), reserveBefore);
            }
            _assertAccounting();
        }
        assertTrue(hook.launched(), "opens once enough gas is supplied");
    }

    function test_open_onlyCollectionPushTriggersLazily() public {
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
        bytes memory initCode = _hookInitCode(futureToken, address(col), project, CAP);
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
        // The reference's observed numbers (docs/REFERENCE.md section 8) at 5 %.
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

        Res memory r = _buyback();
        assertEq(r.bbEvents, 1);
        assertEq(r.feeEvents, 0, "no fee on the hook's own swap");
        assertEq(_sqrtPrice(), _limitFrom(start), "stops exactly 1 % above the block-start price");
        assertLt(r.bbSpent, CAP, "the price limit was the tighter one");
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

        // A sell moves the price down 10 %: the price limit is far away, the ETH cap binds.
        Res memory r = _sellExactIn(alice, 60_000e18);
        assertEq(r.bbSpent, CAP, "exactly CAP_PER_BLOCK");
        (, uint256 spentInBlock,) = hook.capState();
        assertEq(spentInBlock, CAP);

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
        r = _buyback();
        assertGt(r.bbSpent, 0);
        assertLe(r.bbSpent, CAP);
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
        for (uint256 i = 0; i < 6; i++) {
            Res memory r = _sellExactIn(alice, 40_000e18);
            total += r.bbSpent;
            assertGe(_sqrtPrice(), _limitFrom(start), "never more than 1 % above the block start");
        }
        assertLe(total, CAP);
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
        assertLt(dust + added, CAP);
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
        assertEq(r.bbSpent, CAP);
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
        Res memory buy = _buyExactIn(mallory, x); // front-run (the buyback may already run inside it)
        Res memory bb = _buyback(); // the "victim"
        assertLe(buy.bbSpent + bb.bbSpent, CAP);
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
        Res memory bb = _buyback(); // block N+1: the buyback is anchored at the pumped price
        assertLe(bb.bbSpent, CAP, "what the pump can make the protocol overpay is capped per block");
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
        Market memory m = _deploy(address(bad), CAP);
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
        Market memory m = _deploy(address(evil), CAP);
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
        collection.setBroken(true, true);
        vm.expectRevert(MockCollection.CollectionBroken.selector);
        hook.openPool();
        // ETH is still accepted and accounted, the project is still paid.
        assertTrue(collection.pushEth{value: 1 ether}());
        vm.prank(alice);
        (bool ok,) = address(hook).call{value: 1 ether}("");
        assertTrue(ok);
        hook.withdrawProject();
        _assertAccounting();

        collection.setBroken(false, false);
        hook.openPool();
        assertTrue(hook.tradingOpen());
    }

    function test_collection_irrelevantOnceOpen() public {
        _openSteady();
        _giveTokens(alice, 500_000e18);
        // After opening the hook never asks the collection anything again.
        collection.setBroken(true, true);
        collection.setTotalMinted(0);
        vm.expectCall(address(collection), abi.encodeWithSelector(MockCollection.totalMinted.selector), 0);
        vm.expectCall(address(collection), abi.encodeWithSelector(MockCollection.mintedAt.selector), 0);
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
        // The lie about the mint time has no effect: the fee clock is the opening time.
        collection.setMintedAt(GATE, type(uint64).max);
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
            type(TestnetHook).creationCode,
            abi.encode(address(manager), token_, collection_, weth, project, CAP, sweeper)
        );
    }

    function _deployTestnet(address sweeper) internal returns (TestnetMarket memory m) {
        m.collection = new MockCollection();
        CreateDeployer deployer = new CreateDeployer();
        address predictedToken = vm.computeCreateAddress(address(deployer), 1);
        (address h,) = _create2(_testnetInitCode(predictedToken, address(m.collection), sweeper));
        m.hook = TestnetHook(payable(h));
        m.token = Token(_deployToken(deployer, "Test", "TEST", h, address(m.collection)));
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
        new TestnetHook(address(manager), address(token), address(collection), weth, project, CAP, bob);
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
        _meter(meter, "sell exactIn,  with buyback", 0, _params(false, -100_000e18));
        (, uint256 spentInBlock,) = hook.capState();
        assertEq(spentInBlock, CAP);
        // Same block, cap used up: the remaining shapes without a buyback.
        _meter(meter, "sell exactIn,  no buyback  ", 0, _params(false, -100_000e18));
        _meter(meter, "sell exactOut, no buyback  ", 0, _params(false, 0.01 ether));
        _meter(meter, "buy  exactOut, no buyback  ", 1 ether, _params(true, 1000e18));
        _meter(meter, "buy  exactIn,  no buyback  ", 0.1 ether, _params(true, -0.1 ether));
        (,, uint256 spentTotal,,) = hook.totals();
        assertEq(spentTotal, CAP);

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
