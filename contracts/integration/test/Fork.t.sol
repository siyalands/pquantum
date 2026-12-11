// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Scenarios} from "./utils/Scenarios.sol";

/// @notice Ethereum mainnet fork: the OWNERLESS contracts against the real Uniswap v4 PoolManager and the real
///         WETH9. Needs `MAINNET_RPC_URL` (any public endpoint; reads only); `MAINNET_FORK_BLOCK` pins the block.
///         Skipped when the variable is not set.
contract MainnetForkTest is Scenarios {
    function _env() internal override returns (bool) {
        return _forkEnv("MAINNET_RPC_URL", "MAINNET_FORK_BLOCK", CHAIN_MAINNET, false);
    }

    function test_fork_externalsAreTheCanonicalOnes() public view {
        assertEq(manager, MAINNET_POOL_MANAGER);
        assertEq(weth, MAINNET_WETH);
        assertGt(pm0, 1000 ether, "the live PoolManager");
    }
}

/// @notice Sepolia fork: the TESTNET variants and the placeholder renderer against the v4 PoolManager that the
///         Uniswap deployments page lists for Sepolia (0xE03A1074c86CFeDd5C142C4F04F1a1536e203543) and Sepolia
///         WETH. Needs `SEPOLIA_RPC_URL`; `SEPOLIA_FORK_BLOCK` pins the block. Skipped when not set. This is the
///         rehearsal of the testnet deployment: same contracts, same chain id, same external addresses.
contract SepoliaForkTest is Scenarios {
    function _env() internal override returns (bool) {
        return _forkEnv("SEPOLIA_RPC_URL", "SEPOLIA_FORK_BLOCK", CHAIN_SEPOLIA, true);
    }

    function test_fork_externalsAreTheCanonicalOnes() public view {
        assertEq(manager, SEPOLIA_POOL_MANAGER);
        assertEq(weth, SEPOLIA_WETH);
        assertGt(pm0, 100 ether, "the live Sepolia PoolManager");
    }
}
