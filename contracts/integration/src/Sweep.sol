// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ICollectionLike, IHookLike, ITokenLike, IWETHLike} from "./Interfaces.sol";

/// @title Sweep
/// @notice SPEC 28.2, steps 2 to 6: recovers all ETH from a TESTNET deployment through the sweep paths of
///         `TestnetHook` and `TestnetCollection`. The caller must be the deployment's `SWEEPER` (under
///         `vm.startBroadcast` in the script, `vm.startPrank` in tests). Never usable on chain id 1: the
///         ownerless contracts have no sweep and this code refuses the chain as well.
abstract contract Sweep {
    struct SweepReport {
        address sweeper;
        uint256 wethUnwrapped; // royalties that sat in the hook as WETH (step 2)
        uint256 hookEth; // ETH received from the hook: its balance plus the pool liquidity (step 3)
        uint256 hookToken; // TOKEN received from the hook (the TOKEN side of the liquidity)
        uint256 collectionEth; // ETH received from the collection (step 5)
        uint256 totalEth;
        bool poolWasOpen;
    }

    error SweepRefused(string why);

    function _sweep(address hook_, address collection_) internal returns (SweepReport memory r) {
        if (block.chainid == 1) revert SweepRefused("chain id 1: the mainnet contracts have no sweep");
        IHookLike hook = IHookLike(hook_);
        ICollectionLike collection = ICollectionLike(collection_);
        if (collection.HOOK() != hook_ || hook.COLLECTION() != collection_) {
            revert SweepRefused("the two addresses are not one deployment");
        }
        r.sweeper = hook.SWEEPER();
        if (collection.SWEEPER() != r.sweeper) revert SweepRefused("the two contracts have different sweepers");
        ITokenLike token = ITokenLike(hook.TOKEN());
        IWETHLike weth = IWETHLike(hook.WETH());
        r.poolWasOpen = hook.launched();

        // step 2
        r.wethUnwrapped = weth.balanceOf(hook_);
        if (r.wethUnwrapped != 0) hook.unwrapRoyalties();

        // step 3
        uint256 ethBefore = r.sweeper.balance;
        uint256 tokenBefore = token.balanceOf(r.sweeper);
        hook.sweep();
        r.hookEth = r.sweeper.balance - ethBefore;
        r.hookToken = token.balanceOf(r.sweeper) - tokenBefore;

        // step 5 (step 4: a deferred hook share sits in the collection and is taken here)
        ethBefore = r.sweeper.balance;
        collection.sweep();
        r.collectionEth = r.sweeper.balance - ethBefore;
        r.totalEth = r.hookEth + r.collectionEth;

        // step 6
        if (hook_.balance != 0) revert SweepRefused("the hook still holds ETH");
        if (collection_.balance != 0) revert SweepRefused("the collection still holds ETH");
        if (hook.launchLiquidity() != 0) revert SweepRefused("the hook still has liquidity");
        if (weth.balanceOf(hook_) != 0) revert SweepRefused("the hook still holds WETH");
    }
}
