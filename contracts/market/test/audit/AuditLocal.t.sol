// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {AuditSuite} from "./AuditSuite.sol";
import {MockWETH} from "../utils/Mocks.sol";
import {TestnetHook} from "../../src/testnet/TestnetHook.sol";
import {HookMiner} from "../../src/utils/HookMiner.sol";

/// @notice Audit suite against a PoolManager built here from v4-core v4.0.0.
contract AuditLocalTest is AuditSuite {
    function _env() internal override returns (bool) {
        manager = IPoolManager(address(new PoolManager(address(this))));
        weth = address(new MockWETH());
        vm.deal(address(manager), 1000 ether);
        return true;
    }

    /// @notice The sweepable testnet hook cannot be created on chain id 1, through the CREATE2 factory or
    ///         otherwise; on any other chain id the same init code deploys.
    function test_audit_testnetHook_refusesChainId1() public {
        bytes memory init = abi.encodePacked(
            type(TestnetHook).creationCode,
            abi.encode(address(manager), address(0x1111), address(0x2222), weth, project, mallory)
        );
        (, bytes32 salt) = HookMiner.find(HookMiner.CREATE2_DEPLOYER, 0x2ACC, keccak256(init), 0);
        vm.chainId(1);
        (bool ok,) = HookMiner.CREATE2_DEPLOYER.call(abi.encodePacked(salt, init));
        assertFalse(ok, "TestnetHook deployed on chain id 1");
        vm.chainId(31337); // (block.chainid cannot be saved first: via-IR re-reads it after the cheatcode)
        bytes memory ret;
        (ok, ret) = HookMiner.CREATE2_DEPLOYER.call(abi.encodePacked(salt, init));
        assertTrue(ok);
        // and a deployed one refuses to sweep if the chain id ever reads 1
        TestnetHook t = TestnetHook(payable(address(bytes20(ret))));
        vm.chainId(1);
        vm.prank(mallory);
        vm.expectRevert(TestnetHook.MainnetForbidden.selector);
        t.sweep();
    }
}
