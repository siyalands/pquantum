// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {MarketSuite} from "../utils/MarketSuite.sol";

interface IOwned {
    function owner() external view returns (address);
}

/// @notice Layer 2: the whole suite against the real PoolManager on an Ethereum mainnet fork.
///         Needs `MAINNET_RPC_URL` (any public endpoint, e.g. https://ethereum-rpc.publicnode.com);
///         without it every test of this contract is skipped.
contract ForkMarketTest is MarketSuite {
    /// @dev Uniswap v4 PoolManager on Ethereum mainnet (docs.uniswap.org/contracts/v4/deployments).
    address internal constant MAINNET_POOL_MANAGER = 0x000000000004444c5dc75cB358380D2e3dE08A90;
    address internal constant MAINNET_WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;

    function _env() internal override returns (bool) {
        string memory url = vm.envOr("MAINNET_RPC_URL", string(""));
        if (bytes(url).length == 0) return false;
        uint256 pinned = vm.envOr("MAINNET_FORK_BLOCK", uint256(0));
        if (pinned == 0) vm.createSelectFork(url);
        else vm.createSelectFork(url, pinned);
        manager = IPoolManager(MAINNET_POOL_MANAGER);
        weth = MAINNET_WETH;
        onFork = true;
        return true;
    }

    function test_fork_environment() public view {
        assertEq(block.chainid, 1);
        assertGt(MAINNET_POOL_MANAGER.code.length, 20_000, "PoolManager has code");
        assertGt(MAINNET_WETH.code.length, 0);
        assertGt(MAINNET_POOL_MANAGER.balance, 100 ether, "the singleton holds every v4 pool's ETH");
        assertTrue(IOwned(MAINNET_POOL_MANAGER).owner() != address(0));
    }

    /// @notice The PoolManager built here from v4-core v4.0.0 (the code the local layer runs against) is,
    ///         byte for byte, the code deployed on mainnet, once its one immutable (its own address, used by
    ///         NoDelegateCall) is replaced.
    function test_fork_localPoolManagerIsTheDeployedCode() public {
        address local = address(new PoolManager(address(this)));
        bytes memory code = local.code;
        bytes20 own = bytes20(local);
        bytes20 real = bytes20(MAINNET_POOL_MANAGER);
        uint256 replaced;
        for (uint256 i = 0; i + 20 <= code.length; i++) {
            bool hit = true;
            for (uint256 j = 0; j < 20; j++) {
                if (code[i + j] != own[j]) {
                    hit = false;
                    break;
                }
            }
            if (hit) {
                for (uint256 j = 0; j < 20; j++) {
                    code[i + j] = real[j];
                }
                replaced++;
            }
        }
        assertGt(replaced, 0);
        assertEq(code.length, MAINNET_POOL_MANAGER.code.length, "same length");
        assertEq(keccak256(code), MAINNET_POOL_MANAGER.codehash, "same code");
    }
}
