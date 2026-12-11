// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId} from "v4-core/src/types/PoolId.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";

import {Hook} from "../../src/Hook.sol";
import {Token} from "../../src/Token.sol";
import {MarketFixture, IWETHLike} from "../utils/MarketFixture.sol";
import {MockCollection, MockWETH} from "../utils/Mocks.sol";
import {TestRouter, Prober} from "../utils/TestRouter.sol";

/// @notice Random actor for the invariant run: trades all four swap shapes, feeds the hook through every
///         entry point, mints TOKEN as the collection would, burns, donates, pays the project, moves time.
contract Handler is Test {
    using StateLibrary for IPoolManager;

    IPoolManager internal manager;
    Hook internal hook;
    Token internal token;
    MockCollection internal collection;
    TestRouter internal router;
    Prober internal prober;
    IWETHLike internal weth;
    PoolKey internal key;
    PoolId internal poolId;

    // ghosts
    uint256 public collectionMinted; // TOKEN minted through the collection
    uint256 public userBurned; // TOKEN burned by holders
    uint256 public tokenSentToHook; // TOKEN transferred to the hook after the pool opened
    uint256 public forcedEth; // ETH that reached the hook without being accounted
    uint256 public launchLeftoverBurned; // TOKEN the hook burned when it opened the pool
    uint128 public launchLiquidity;
    bool public violation;
    string public violationReason;
    uint256 public swapsDone;
    uint256 public buybacksSeen;

    constructor(
        IPoolManager manager_,
        Hook hook_,
        Token token_,
        MockCollection collection_,
        TestRouter router_,
        Prober prober_,
        address weth_,
        PoolKey memory key_,
        PoolId poolId_
    ) {
        manager = manager_;
        hook = hook_;
        token = token_;
        collection = collection_;
        router = router_;
        prober = prober_;
        weth = IWETHLike(weth_);
        key = key_;
        poolId = poolId_;
        token.approve(address(router), type(uint256).max);
    }

    receive() external payable {}

    function _flag(string memory reason) internal {
        violation = true;
        violationReason = reason;
    }

    // ---- funding ----------------------------------------------------------------------------------

    function mintIncome(uint256 amount, uint256 mintedCount) external {
        amount = bound(amount, 0, 3 ether);
        // The collection's counter only grows; around the gate it sometimes crosses it.
        if (!hook.launched() && mintedCount % 4 == 0) collection.setTotalMinted(1016);
        bool wasOpen = hook.launched();
        uint256 supplyBefore = token.totalSupply();
        uint256 reserveBefore = hook.launchReserve();
        uint256 dueBefore = hook.projectDue();
        collection.pushEth{value: amount}();
        // v1.2: a push never opens the pool, also not once the gate is reached; until openPool() runs the
        // ETH keeps going 25 % to the project share and 75 % to the launch reserve.
        if (!wasOpen) {
            if (hook.launched()) _flag("a push opened the pool");
            if (token.totalSupply() != supplyBefore) _flag("a push minted TOKEN");
            uint256 share = amount * 2500 / 10_000;
            if (hook.projectDue() != dueBefore + share) _flag("project share of a pre-opening push");
            if (hook.launchReserve() != reserveBefore + amount - share) _flag("reserve share of a pre-opening push");
        }
    }

    function openPool() external {
        if (hook.launched()) return;
        collection.setTotalMinted(1016);
        uint256 supplyBefore = token.totalSupply();
        uint256 strayBefore = token.balanceOf(address(hook));
        uint256 reserve = hook.launchReserve();
        try hook.openPool() {
            _afterOpen(supplyBefore, strayBefore);
            if (token.launchSupply() != reserve * 1e18 / hook.LAUNCH_PRICE()) _flag("T != reserve / LAUNCH_PRICE");
            if (hook.queue() + hook.launchEthUsed() != reserve) _flag("the opening did not use the whole reserve");
        } catch {}
    }

    function _afterOpen(uint256 supplyBefore, uint256 strayBefore) internal {
        launchLiquidity = manager.getLiquidity(poolId);
        // supply after = supply before + launchSupply - leftover burned (which includes stray TOKEN)
        launchLeftoverBurned = supplyBefore + token.launchSupply() - token.totalSupply();
        if (token.balanceOf(address(hook)) != 0) _flag("hook keeps TOKEN after opening");
        if (launchLeftoverBurned < strayBefore) _flag("stray TOKEN not burned at opening");
    }

    function gift(uint256 amount) external {
        amount = bound(amount, 0, 1 ether);
        (bool ok,) = address(hook).call{value: amount}("");
        if (!ok) _flag("receive() reverted");
    }

    function royaltyWeth(uint256 amount, bool unwrap) external {
        amount = bound(amount, 1, 1 ether);
        weth.deposit{value: amount}();
        weth.transfer(address(hook), amount);
        if (unwrap) hook.unwrapRoyalties();
    }

    function forceEth(uint256 amount, bool viaPoolManager) external {
        amount = bound(amount, 1, 0.5 ether);
        if (viaPoolManager) prober.takeEthTo{value: amount}(address(hook), amount);
        else vm.deal(address(hook), address(hook).balance + amount);
        forcedEth += amount;
    }

    function donateToPool(uint256 amount) external {
        if (!hook.launched()) return;
        amount = bound(amount, 1, 0.5 ether);
        prober.donate{value: amount}(key, amount, 0);
    }

    function withdrawProject() external {
        if (hook.projectDue() == 0) return;
        hook.withdrawProject();
    }

    // ---- TOKEN supply -----------------------------------------------------------------------------

    function burnReward(uint256 amount) external {
        amount = bound(amount, 1, 50_000e18);
        collection.mintToken(address(this), amount);
        collectionMinted += amount;
    }

    function holderBurn(uint256 amount) external {
        uint256 bal = token.balanceOf(address(this));
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        token.burn(amount);
        userBurned += amount;
    }

    function sendTokenToHook(uint256 amount) external {
        uint256 bal = token.balanceOf(address(this));
        if (bal == 0) return;
        amount = bound(amount, 1, bal / 10 + 1);
        token.transfer(address(hook), amount);
        if (hook.launched()) tokenSentToHook += amount;
    }

    // ---- trading ----------------------------------------------------------------------------------

    function swap(uint256 kind, uint256 amount) external {
        if (!hook.launched()) return;
        kind = kind % 4;
        IPoolManager.SwapParams memory p;
        uint256 value;
        if (kind == 0) {
            amount = bound(amount, 1, 5 ether);
            p = _params(true, -int256(amount));
            value = amount;
        } else if (kind == 1) {
            amount = bound(amount, 1, token.balanceOf(address(manager)) / 3 + 1);
            p = _params(true, int256(amount));
            value = address(this).balance / 2;
        } else if (kind == 2) {
            uint256 bal = token.balanceOf(address(this));
            if (bal == 0) return;
            amount = bound(amount, 1, bal);
            p = _params(false, -int256(amount));
        } else {
            amount = bound(amount, 1, 0.5 ether);
            p = _params(false, int256(amount));
        }
        (uint256 capBlockBefore,, uint160 startBefore) = hook.capState();
        uint160 priceBefore = _price();
        (,, uint256 spentBefore,,) = hook.totals();
        try router.swap{value: value}(key, p, "") {
            swapsDone++;
            _checkBuyback(capBlockBefore, startBefore, priceBefore, spentBefore);
        } catch {}
    }

    function buyback() external {
        if (!hook.launched()) return;
        (uint256 capBlockBefore,, uint160 startBefore) = hook.capState();
        uint160 priceBefore = _price();
        (,, uint256 spentBefore,,) = hook.totals();
        hook.buyback();
        _checkBuyback(capBlockBefore, startBefore, priceBefore, spentBefore);
    }

    /// @dev If a buyback ran in the call, the price it left is within 1 % of the block-start price.
    function _checkBuyback(uint256 capBlockBefore, uint160 startBefore, uint160 priceBefore, uint256 spentBefore)
        internal
    {
        (,, uint256 spentAfter,,) = hook.totals();
        (uint256 capBlock, uint256 spentInBlock, uint160 start) = hook.capState();
        if (capBlock != block.number) return _flag("block not touched");
        uint160 expectedStart = capBlockBefore == block.number ? startBefore : priceBefore;
        if (start != expectedStart) _flag("block-start price is not the price before the block's first trade");
        uint256 cap = hook.capNow();
        if (spentInBlock > cap) _flag("cap exceeded");
        // The cap is exactly 1/125 of the pool's ETH depth at the block-start price (at least 1 wei).
        uint256 expected = FullMath.mulDiv(manager.getLiquidity(poolId), 1 << 96, start) / 125;
        if (expected == 0) expected = 1;
        if (cap != expected) _flag("cap is not depth / 125");
        if (hook.launchLiquidity() != launchLiquidity) _flag("recorded liquidity changed");
        if (spentAfter != spentBefore) {
            buybacksSeen++;
            uint256 limit = FullMath.mulDiv(start, hook.SHIFT_Q96(), 1 << 96);
            if (_price() < limit) _flag("buyback pushed the price beyond 1 % of the block start");
        }
    }

    function advance(uint256 blocks) external {
        blocks = bound(blocks, 1, 5);
        vm.roll(vm.getBlockNumber() + blocks);
        vm.warp(vm.getBlockTimestamp() + 12 * blocks);
    }

    function _price() internal view returns (uint160 p) {
        (p,,,) = manager.getSlot0(poolId);
    }

    function _params(bool zeroForOne, int256 amountSpecified) internal pure returns (IPoolManager.SwapParams memory) {
        return IPoolManager.SwapParams({
            zeroForOne: zeroForOne,
            amountSpecified: amountSpecified,
            sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
        });
    }
}

/// @notice Invariants of the hook's treasury and of the TOKEN supply, on a local PoolManager.
contract MarketInvariantTest is MarketFixture {
    using StateLibrary for IPoolManager;

    Handler internal handler;

    function _env() internal override returns (bool) {
        manager = IPoolManager(address(new PoolManager(address(this))));
        weth = address(new MockWETH());
        vm.deal(address(manager), 1000 ether);
        return true;
    }

    function setUp() public override {
        super.setUp();
        handler = new Handler(manager, hook, token, collection, router, prober, weth, key, poolId);
        vm.deal(address(handler), 100_000_000 ether);
        // Mint income that arrives before the run starts, as in real life.
        collection.pushEth{value: 2 ether}();
        targetContract(address(handler));
    }

    /// @notice hook ETH balance >= launch reserve + queued buyback + unclaimed project share
    function invariant_hookBalanceCoversItsDebts() public view {
        assertGe(address(hook).balance, hook.launchReserve() + hook.queue() + hook.projectDue());
        // ... and exactly so, apart from ETH that was forced in around receive().
        assertEq(address(hook).balance, hook.launchReserve() + hook.queue() + hook.projectDue() + handler.forcedEth());
    }

    /// @notice every accounted wei is in exactly one bucket
    function invariant_fundedIsConserved() public view {
        (uint256 funded, uint256 fees, uint256 spent,, uint256 paid) = hook.totals();
        assertEq(funded, hook.launchReserve() + hook.queue() + hook.projectDue() + spent + paid + hook.launchEthUsed());
        assertLe(fees, funded);
        if (!hook.launched()) assertEq(hook.queue() + spent + fees, 0, "nothing trades or is bought before opening");
    }

    /// @notice TOKEN supply changes only by collection mints, the hook's one launch mint, and burns
    function invariant_tokenSupply() public view {
        (,,, uint256 buybackBurned,) = hook.totals();
        assertEq(
            token.totalSupply(),
            handler.collectionMinted() + token.launchSupply() - handler.launchLeftoverBurned() - handler.userBurned()
                - buybackBurned
        );
        if (!hook.launched()) assertEq(token.launchSupply(), 0);
        else assertTrue(token.launchMinted());
    }

    /// @notice the hook never keeps TOKEN (what the buyback buys is burned in the same call)
    function invariant_hookHoldsNoBoughtToken() public view {
        if (hook.launched()) assertEq(token.balanceOf(address(hook)), handler.tokenSentToHook());
    }

    /// @notice the liquidity added at opening is all there is, for ever
    function invariant_liquidityIsPermanent() public view {
        if (!hook.launched()) {
            (uint160 price,,,) = manager.getSlot0(poolId);
            assertEq(price, 0, "no pool before opening");
            return;
        }
        assertGt(handler.launchLiquidity(), 0);
        assertEq(manager.getLiquidity(poolId), handler.launchLiquidity());
        assertEq(_positionLiquidity(address(hook)), handler.launchLiquidity());
    }

    /// @notice per-block limits and block-start anchoring, checked by the handler after every action
    function invariant_buybackLimits() public view {
        assertFalse(handler.violation(), handler.violationReason());
        (uint256 capBlock, uint256 spentInBlock,) = hook.capState();
        if (capBlock == block.number) assertLe(spentInBlock, hook.capNow());
        if (!hook.launched()) assertEq(hook.capNow(), 0);
        else assertGt(hook.capNow(), 0, "an open pool always has a cap of at least 1 wei");
    }

    function afterInvariant() public {
        emit log_named_uint("swaps", handler.swapsDone());
        emit log_named_uint("buybacks", handler.buybacksSeen());
    }
}
