// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Scenarios} from "./utils/Scenarios.sol";

/// @notice Local chain, chain id 1: the OWNERLESS contracts (`Collection`, `Hook`, `Token`, `Renderer`) exactly as they
///         would go to mainnet, against a PoolManager built from v4-core v4.0.0.
contract LocalMainnetContractsTest is Scenarios {
    function _env() internal override returns (bool) {
        return _localEnv(CHAIN_MAINNET, false);
    }
}

/// @notice Local chain, chain id 11155111: the TESTNET variants (`TestnetCollection`, `TestnetHook`) with the
///         real renderer, as the Sepolia deployment will be.
contract LocalTestnetVariantsTest is Scenarios {
    function _env() internal override returns (bool) {
        return _localEnv(CHAIN_SEPOLIA, true);
    }
}
