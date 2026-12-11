// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {Hook} from "../src/Hook.sol";
import {HookMiner} from "../src/utils/HookMiner.sol";

/// @title MineSalt
/// @notice Prints the CREATE2 salt and the resulting hook address for a set of constructor arguments.
///         It only computes; it sends no transaction and needs no key.
///
///         forge script script/MineSalt.s.sol --sig "run(address,address,address,address,address,uint256)" \
///             <poolManager> <token> <collection> <weth> <project> <capPerBlock>
///
///         `token` and `collection` are the addresses predicted for the later deployments (SPEC 2.2 step 2).
///         The hook is then deployed by sending `salt ++ initCode` to the canonical CREATE2 deployer.
contract MineSalt is Script {
    function run(
        address poolManager,
        address token,
        address collection,
        address weth,
        address project,
        uint256 capPerBlock
    ) external pure returns (address hook, bytes32 salt, bytes32 initCodeHash) {
        bytes memory initCode = abi.encodePacked(
            type(Hook).creationCode, abi.encode(poolManager, token, collection, weth, project, capPerBlock)
        );
        initCodeHash = keccak256(initCode);
        (hook, salt) = HookMiner.find(HookMiner.CREATE2_DEPLOYER, 0x2ACC, initCodeHash, 0);
        console2.log("hook address  ", hook);
        console2.log("salt          ", vm.toString(salt));
        console2.log("init code hash", vm.toString(initCodeHash));
    }
}
