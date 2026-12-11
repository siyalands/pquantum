// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {MarketSuite} from "../utils/MarketSuite.sol";
import {MockWETH} from "../utils/Mocks.sol";

/// @notice Layer 1: the whole suite against a PoolManager deployed here from v4-core v4.0.0.
contract LocalMarketTest is MarketSuite {
    function _env() internal override returns (bool) {
        manager = IPoolManager(address(new PoolManager(address(this))));
        weth = address(new MockWETH());
        // The local PoolManager starts empty; give it the ETH depth the fee `take` in beforeSwap relies on.
        vm.deal(address(manager), 1000 ether);
        return true;
    }
}
