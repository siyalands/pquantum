// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";

/// @title IHook
/// @notice External interface of the hook: SPEC 17.3 with the owner's launch amendment (`openPool()` and the
///         launch reserve replace `launch()`, `LAUNCH_ETH` and the genesis supply).
interface IHook is IHooks, IUnlockCallback {
    /// @notice Creates the pool at `LAUNCH_PRICE` from the launch reserve and opens trading. Once, by anyone,
    ///         as soon as the collection has minted `TRADING_OPENS_AT` tokens.
    function openPool() external;

    /// @notice Spends queued ETH on TOKEN and burns it, within the per-block limits.
    function buyback() external;

    /// @notice Internal step of `afterSwap`; reverts `NotAllowed` for every caller but the hook itself.
    function buybackInSwap() external;

    /// @notice Pays the accumulated project share to `PROJECT`. Callable by anyone.
    function withdrawProject() external;

    /// @notice Unwraps the hook's whole WETH balance (royalties) and accounts it as an inflow.
    function unwrapRoyalties() external;

    function launched() external view returns (bool);
    function tradingOpen() external view returns (bool);
    function tradingSince() external view returns (uint64);
    function currentFee() external view returns (uint256 bps);
    function feeAt(uint256 timestamp) external view returns (uint256 bps);
    function queue() external view returns (uint256);
    function launchReserve() external view returns (uint256);
    function launchEthUsed() external view returns (uint256);
    function projectDue() external view returns (uint256);

    /// @notice Liquidity of the hook's permanent full-range position; 0 before the pool is open.
    function launchLiquidity() external view returns (uint128);

    /// @notice The most ETH the buyback may spend in the current block: 1/`CAP_DIVISOR` of the pool's ETH
    ///         depth at the block-start price (at least 1 wei), 0 before the pool is open.
    function capNow() external view returns (uint256);
    function capState() external view returns (uint256 capBlock, uint256 spentInBlock, uint160 blockStartSqrt);
    function poolKey()
        external
        view
        returns (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks);
    function totals()
        external
        view
        returns (uint256 funded, uint256 fees, uint256 spentOnBuyback, uint256 tokenBurned, uint256 projectPaid);

    function POOL_MANAGER() external view returns (address);
    function TOKEN() external view returns (address);
    function COLLECTION() external view returns (address);
    function WETH() external view returns (address);
    function PROJECT() external view returns (address);
    function LAUNCH_PRICE() external view returns (uint256);
    function TRADING_OPENS_AT() external view returns (uint256);
    function OPEN_GAS_FLOOR() external view returns (uint256);
    function CAP_DIVISOR() external view returns (uint256);
    function INIT_SQRT_PRICE_X96() external view returns (uint160);

    event Launched(uint128 liquidity, uint256 ethUsed, uint256 tokenUsed);
    event TradingOpened(uint64 since);
    event Funded(address indexed from, uint256 amount, uint256 queue);
    event FeeTaken(bool buying, uint256 amount);
    event BoughtAndBurned(uint256 spent, uint256 burned, uint256 queue);
    event ProjectPaid(uint256 amount);

    error NotPoolManager();
    error WrongPool();
    error NotAllowed();
    error LiquidityLocked();
    error TradingClosed();
    error AlreadyLaunched();
    error NothingToLaunch();
    error NothingDue();
    error TransferFailed();
    error Reentrancy();
    error BadDeployment();
    error HookNotImplemented();
}
