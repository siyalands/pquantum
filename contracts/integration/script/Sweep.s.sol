// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ICollectionLike, IHookLike} from "../src/Interfaces.sol";
import {Sweep} from "../src/Sweep.sol";
import {Script, console2} from "forge-std/Script.sol";

/// @title SweepTestnet
/// @notice SPEC 28.2: recovers all ETH from an OLD TESTNET deployment before a redeployment. Refuses chain id 1
///         (the mainnet contracts have no sweep path at all).
///
///         Environment
///           HOOK, COLLECTION      the deployment to retire (or MANIFEST: path of its deployments/<chain>.json)
///           SWEEPER_PRIVATE_KEY   key of the deployment's SWEEPER; required unless DRY_RUN=true
///           DRY_RUN               true: simulate as the SWEEPER and report the amounts, send nothing
///
///           forge script script/Sweep.s.sol --rpc-url <url> [--broadcast]
contract SweepTestnet is Script, Sweep {
    function run() external returns (SweepReport memory r) {
        require(block.chainid != 1, "chain id 1: the mainnet contracts have no sweep");
        address hook;
        address collection;
        string memory manifest = vm.envOr("MANIFEST", string(""));
        if (bytes(manifest).length != 0) {
            string memory json = vm.readFile(manifest);
            require(vm.parseJsonUint(json, ".chainId") == block.chainid, "manifest: other chain");
            hook = vm.parseJsonAddress(json, ".addresses.hook");
            collection = vm.parseJsonAddress(json, ".addresses.collection");
        } else {
            hook = vm.envAddress("HOOK");
            collection = vm.envAddress("COLLECTION");
        }
        address sweeper = IHookLike(hook).SWEEPER();
        bool dryRun = vm.envOr("DRY_RUN", false);
        uint256 hookBefore = hook.balance;
        uint256 collectionBefore = collection.balance;

        if (dryRun) {
            vm.startPrank(sweeper);
        } else {
            uint256 key = vm.envUint("SWEEPER_PRIVATE_KEY");
            require(vm.addr(key) == sweeper, "the key is not the deployment's SWEEPER");
            vm.startBroadcast(key);
        }
        r = _sweep(hook, collection);
        if (dryRun) vm.stopPrank();
        else vm.stopBroadcast();

        console2.log(dryRun ? "DRY RUN (nothing is sent)" : "broadcast");
        console2.log("chain id                         ", block.chainid);
        console2.log("hook                             ", hook);
        console2.log("collection                       ", collection);
        console2.log("sweeper                          ", sweeper);
        console2.log("pool was open                    ", r.poolWasOpen);
        console2.log("hook ETH before (wei)            ", hookBefore);
        console2.log("collection ETH before (wei)      ", collectionBefore);
        console2.log("WETH royalties unwrapped (wei)   ", r.wethUnwrapped);
        console2.log("swept from the hook (wei)        ", r.hookEth);
        console2.log("  of which out of the pool (wei) ", r.hookEth - hookBefore - r.wethUnwrapped);
        console2.log("TOKEN swept from the hook        ", r.hookToken);
        console2.log("swept from the collection (wei)  ", r.collectionEth);
        console2.log("TOTAL ETH RECOVERED (wei)        ", r.totalEth);
        console2.log("hook ETH after                   ", hook.balance);
        console2.log("collection ETH after             ", collection.balance);
        console2.log(
            "minted / burned                  ",
            ICollectionLike(collection).totalMinted(),
            ICollectionLike(collection).totalBurned()
        );
    }
}
