// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {Position} from "v4-core/src/libraries/Position.sol";

import {Hook} from "../Hook.sol";

/// @title TestnetHook
/// @notice TESTNETS ONLY. The hook plus one extra power: a fixed sweeper address can pull the hook's
///         liquidity out of the pool and withdraw all ETH the hook holds, so that test ETH can be recovered
///         from old deployments.
/// @dev This contract cannot exist on Ethereum mainnet: its constructor reverts when `block.chainid == 1`.
///      The mainnet contract is `Hook`, which has no sweeper, no sweep function and no way to remove
///      liquidity; none of the code in this file is part of it. After a sweep the deployment is retired:
///      the hook's internal accounting no longer matches its balance.
contract TestnetHook is Hook {
    using StateLibrary for IPoolManager;

    /// @notice The only address that may call `sweep`.
    address public immutable SWEEPER;

    uint256 private constant ACTION_SWEEP = 0x5357454550; // "SWEEP"

    event Swept(address indexed to, uint256 eth, uint256 token, uint128 liquidityRemoved);

    error MainnetForbidden();
    error NotSweeper();

    constructor(address poolManager, address token, address collection, address weth, address project, address sweeper)
        Hook(poolManager, token, collection, weth, project)
    {
        if (block.chainid == 1) revert MainnetForbidden();
        if (sweeper == address(0)) revert BadDeployment();
        SWEEPER = sweeper;
    }

    /// @notice Removes all of the hook's liquidity (if the pool is open) and sends every wei and every TOKEN
    ///         the hook then holds to `SWEEPER`.
    function sweep() external nonReentrant {
        if (msg.sender != SWEEPER) revert NotSweeper();
        if (block.chainid == 1) revert MainnetForbidden();

        uint128 liquidity;
        if (tradingOpen()) {
            liquidity = abi.decode(IPoolManager(POOL_MANAGER).unlock(abi.encode(ACTION_SWEEP)), (uint128));
        }

        uint256 tokenAmount = ISweepToken(TOKEN).balanceOf(address(this));
        if (tokenAmount != 0) ISweepToken(TOKEN).transfer(SWEEPER, tokenAmount);

        uint256 ethAmount = address(this).balance;
        if (ethAmount != 0) {
            (bool ok,) = SWEEPER.call{value: ethAmount}("");
            if (!ok) revert TransferFailed();
        }
        emit Swept(SWEEPER, ethAmount, tokenAmount, liquidity);
    }

    /// @dev Adds the sweep action to the hook's unlock callback.
    function unlockCallback(bytes calldata data) external override returns (bytes memory) {
        _onlyPoolManager();
        if (!_isLocked()) revert NotAllowed();
        uint256 action = abi.decode(data, (uint256));
        if (action == ACTION_SWEEP) return abi.encode(_removeAll());
        if (action == ACTION_BUYBACK) {
            _buyback();
            return "";
        }
        return _launchCallback(action);
    }

    function _removeAll() private returns (uint128 liquidity) {
        IPoolManager manager = IPoolManager(POOL_MANAGER);
        bytes32 positionId = Position.calculatePositionKey(address(this), TICK_LOWER, TICK_UPPER, bytes32(0));
        liquidity = manager.getPositionLiquidity(PoolIdLibrary.toId(_key()), positionId);
        if (liquidity == 0) return 0;

        // The PoolManager does not call a hook for the hook's own actions, so `beforeRemoveLiquidity`
        // (which always reverts) is not involved.
        (BalanceDelta delta,) = manager.modifyLiquidity(
            _key(),
            IPoolManager.ModifyLiquidityParams({
                tickLower: TICK_LOWER,
                tickUpper: TICK_UPPER,
                liquidityDelta: -int256(uint256(liquidity)),
                salt: bytes32(0)
            }),
            ""
        );
        // No liquidity, no buyback cap: `capNow()` is 0 from here on and the buyback does nothing.
        _liquidity = 0;
        if (delta.amount0() > 0) manager.take(Currency.wrap(address(0)), address(this), uint128(delta.amount0()));
        if (delta.amount1() > 0) manager.take(Currency.wrap(TOKEN), address(this), uint128(delta.amount1()));
    }
}

interface ISweepToken {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}
