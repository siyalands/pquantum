// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {Hook} from "../src/Hook.sol";
import {TestnetHook} from "../src/testnet/TestnetHook.sol";
import {HookMiner} from "../src/utils/HookMiner.sol";

/// @title MineSalt
/// @notice Prints the CREATE2 salt and the resulting hook address for a set of constructor arguments.
///         It only computes; it sends no transaction and needs no key. Three entry points:
///
///         Hook (mainnet):
///         forge script script/MineSalt.s.sol --sig "run(address,address,address,address,address)" \
///             <poolManager> <token> <collection> <weth> <project>
///
///         TestnetHook (testnets; one more argument, the sweeper):
///         forge script script/MineSalt.s.sol --sig "runTestnet(address,address,address,address,address,address)" \
///             <poolManager> <token> <collection> <weth> <project> <sweeper>
///
///         Any init code, by its hash (what the integration deploy script uses for artifacts it loads itself):
///         forge script script/MineSalt.s.sol --sig "runHash(bytes32)" <keccak256(initCode)>
///
///         `token` and `collection` are the addresses predicted for the later deployments (SPEC 27.2).
///         The hook is then deployed by sending `salt ++ initCode` to the canonical CREATE2 deployer.
contract MineSalt is Script {
    function run(address poolManager, address token, address collection, address weth, address project)
        external
        pure
        returns (address hook, bytes32 salt, bytes32 initCodeHash)
    {
        return _mine(initCodeHook(poolManager, token, collection, weth, project));
    }

    function runTestnet(
        address poolManager,
        address token,
        address collection,
        address weth,
        address project,
        address sweeper
    ) external pure returns (address hook, bytes32 salt, bytes32 initCodeHash) {
        return _mine(initCodeTestnetHook(poolManager, token, collection, weth, project, sweeper));
    }

    function runHash(bytes32 initCodeHash_) external pure returns (address hook, bytes32 salt, bytes32 initCodeHash) {
        initCodeHash = initCodeHash_;
        (hook, salt) = HookMiner.find(HookMiner.CREATE2_DEPLOYER, 0x2ACC, initCodeHash, 0);
        _print(hook, salt, initCodeHash);
    }

    /// @notice `creationCode ++ abi.encode(constructor arguments)` of `Hook`.
    function initCodeHook(address poolManager, address token, address collection, address weth, address project)
        public
        pure
        returns (bytes memory)
    {
        return abi.encodePacked(type(Hook).creationCode, abi.encode(poolManager, token, collection, weth, project));
    }

    /// @notice `creationCode ++ abi.encode(constructor arguments)` of `TestnetHook`.
    function initCodeTestnetHook(
        address poolManager,
        address token,
        address collection,
        address weth,
        address project,
        address sweeper
    ) public pure returns (bytes memory) {
        return abi.encodePacked(
            type(TestnetHook).creationCode, abi.encode(poolManager, token, collection, weth, project, sweeper)
        );
    }

    function _mine(bytes memory initCode) private pure returns (address hook, bytes32 salt, bytes32 initCodeHash) {
        initCodeHash = keccak256(initCode);
        (hook, salt) = HookMiner.find(HookMiner.CREATE2_DEPLOYER, 0x2ACC, initCodeHash, 0);
        _print(hook, salt, initCodeHash);
    }

    function _print(address hook, bytes32 salt, bytes32 initCodeHash) private pure {
        console2.log("hook address  ", hook);
        console2.log("salt          ", vm.toString(salt));
        console2.log("init code hash", vm.toString(initCodeHash));
    }
}
