// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Minimal swap router for tests: one swap per call, settled for `msg.sender`.
///         ETH owed is paid from `msg.value` (the rest is refunded); TOKEN owed is pulled with `transferFrom`.
contract TestRouter is IUnlockCallback {
    IPoolManager public immutable manager;

    struct Call {
        address payer;
        PoolKey key;
        IPoolManager.SwapParams params;
        bytes hookData;
        bool syncTokenFirst;
    }

    constructor(IPoolManager manager_) {
        manager = manager_;
    }

    receive() external payable {}

    function swap(PoolKey memory key, IPoolManager.SwapParams memory params, bytes memory hookData)
        external
        payable
        returns (BalanceDelta delta)
    {
        return _swap(Call(msg.sender, key, params, hookData, false));
    }

    /// @notice Same, but marks TOKEN as the synced currency before swapping (a v4 pitfall probe).
    function swapAfterSync(PoolKey memory key, IPoolManager.SwapParams memory params)
        external
        payable
        returns (BalanceDelta delta)
    {
        return _swap(Call(msg.sender, key, params, "", true));
    }

    function _swap(Call memory c) private returns (BalanceDelta delta) {
        delta = abi.decode(manager.unlock(abi.encode(c)), (BalanceDelta));
        uint256 left = address(this).balance;
        if (left != 0) {
            (bool ok,) = msg.sender.call{value: left}("");
            require(ok, "refund failed");
        }
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "not manager");
        Call memory c = abi.decode(data, (Call));
        if (c.syncTokenFirst) manager.sync(c.key.currency1);

        BalanceDelta delta = manager.swap(c.key, c.params, c.hookData);
        _resolve(c.key.currency0, delta.amount0(), c.payer);
        _resolve(c.key.currency1, delta.amount1(), c.payer);
        return abi.encode(delta);
    }

    function _resolve(Currency currency, int128 amount, address payer) private {
        if (amount > 0) {
            manager.take(currency, payer, uint128(amount));
        } else if (amount < 0) {
            uint256 owed = uint128(-amount);
            if (Currency.unwrap(currency) == address(0)) {
                manager.settle{value: owed}();
            } else {
                manager.sync(currency);
                require(IERC20(Currency.unwrap(currency)).transferFrom(payer, address(manager), owed), "pull failed");
                manager.settle();
            }
        }
    }
}

/// @notice Runs arbitrary PoolManager actions inside one unlock; used for attack and edge-case tests.
contract Prober is IUnlockCallback {
    IPoolManager public immutable manager;

    enum Kind {
        ModifyLiquidity,
        Donate,
        TakeEthTo,
        CallTarget
    }

    constructor(IPoolManager manager_) {
        manager = manager_;
    }

    receive() external payable {}

    function modifyLiquidity(PoolKey memory key, IPoolManager.ModifyLiquidityParams memory params) external payable {
        manager.unlock(abi.encode(Kind.ModifyLiquidity, abi.encode(key, params)));
    }

    function donate(PoolKey memory key, uint256 amount0, uint256 amount1) external payable {
        manager.unlock(abi.encode(Kind.Donate, abi.encode(key, amount0, amount1)));
    }

    /// @notice Pays `amount` ETH into the PoolManager and has it sent to `to` with `take`.
    function takeEthTo(address to, uint256 amount) external payable {
        manager.unlock(abi.encode(Kind.TakeEthTo, abi.encode(to, amount)));
    }

    /// @notice Calls `target` with `data` while the PoolManager is unlocked by this contract.
    function callWhileUnlocked(address target, bytes memory data) external {
        manager.unlock(abi.encode(Kind.CallTarget, abi.encode(target, data)));
    }

    function unlockCallback(bytes calldata raw) external returns (bytes memory) {
        require(msg.sender == address(manager), "not manager");
        (Kind kind, bytes memory data) = abi.decode(raw, (Kind, bytes));
        if (kind == Kind.ModifyLiquidity) {
            (PoolKey memory key, IPoolManager.ModifyLiquidityParams memory params) =
                abi.decode(data, (PoolKey, IPoolManager.ModifyLiquidityParams));
            (BalanceDelta delta,) = manager.modifyLiquidity(key, params, "");
            _pay(key, delta);
        } else if (kind == Kind.Donate) {
            (PoolKey memory key, uint256 amount0, uint256 amount1) = abi.decode(data, (PoolKey, uint256, uint256));
            BalanceDelta delta = manager.donate(key, amount0, amount1, "");
            _pay(key, delta);
        } else if (kind == Kind.TakeEthTo) {
            (address to, uint256 amount) = abi.decode(data, (address, uint256));
            manager.settle{value: amount}();
            manager.take(Currency.wrap(address(0)), to, amount);
        } else {
            (address target, bytes memory callData) = abi.decode(data, (address, bytes));
            (bool ok, bytes memory ret) = target.call(callData);
            if (!ok) {
                assembly {
                    revert(add(ret, 0x20), mload(ret))
                }
            }
        }
        return "";
    }

    function _pay(PoolKey memory key, BalanceDelta delta) private {
        if (delta.amount0() < 0) manager.settle{value: uint128(-delta.amount0())}();
        if (delta.amount0() > 0) manager.take(key.currency0, address(this), uint128(delta.amount0()));
        if (delta.amount1() < 0) {
            manager.sync(key.currency1);
            IERC20(Currency.unwrap(key.currency1)).transfer(address(manager), uint128(-delta.amount1()));
            manager.settle();
        }
        if (delta.amount1() > 0) manager.take(key.currency1, address(this), uint128(delta.amount1()));
    }
}
