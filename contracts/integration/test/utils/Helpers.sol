// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPoolManagerLike, ITokenLike, ModifyLiquidityParams, PoolKey, SwapParams} from "../../src/Interfaces.sol";

/// @notice Minimal swap router: one swap per call, settled for `msg.sender`. ETH owed is paid from `msg.value`
///         (the rest is refunded); TOKEN owed is pulled with `transferFrom`. Also runs the few other PoolManager
///         actions the tests probe with (liquidity changes, donations).
contract Router {
    IPoolManagerLike public immutable manager;

    enum Kind {
        Swap,
        ModifyLiquidity,
        Donate
    }

    constructor(address manager_) {
        manager = IPoolManagerLike(manager_);
    }

    receive() external payable {}

    function swap(PoolKey memory key, SwapParams memory params) external payable returns (int256 delta) {
        delta = abi.decode(manager.unlock(abi.encode(Kind.Swap, msg.sender, abi.encode(key, params))), (int256));
        _refund();
    }

    function modifyLiquidity(PoolKey memory key, ModifyLiquidityParams memory params) external payable {
        manager.unlock(abi.encode(Kind.ModifyLiquidity, msg.sender, abi.encode(key, params)));
        _refund();
    }

    function donate(PoolKey memory key, uint256 amount0) external payable {
        manager.unlock(abi.encode(Kind.Donate, msg.sender, abi.encode(key, amount0)));
        _refund();
    }

    function _refund() private {
        uint256 left = address(this).balance;
        if (left != 0) {
            (bool ok,) = msg.sender.call{value: left}("");
            require(ok, "refund failed");
        }
    }

    function unlockCallback(bytes calldata raw) external returns (bytes memory) {
        require(msg.sender == address(manager), "not manager");
        (Kind kind, address payer, bytes memory data) = abi.decode(raw, (Kind, address, bytes));
        int256 delta;
        PoolKey memory key;
        if (kind == Kind.Swap) {
            SwapParams memory params;
            (key, params) = abi.decode(data, (PoolKey, SwapParams));
            delta = manager.swap(key, params, "");
        } else if (kind == Kind.ModifyLiquidity) {
            ModifyLiquidityParams memory params;
            (key, params) = abi.decode(data, (PoolKey, ModifyLiquidityParams));
            (delta,) = manager.modifyLiquidity(key, params, "");
        } else {
            uint256 amount0;
            (key, amount0) = abi.decode(data, (PoolKey, uint256));
            delta = manager.donate(key, amount0, 0, "");
        }
        _resolve(key.currency0, int128(delta >> 128), payer);
        _resolve(key.currency1, int128(delta), payer);
        return abi.encode(delta);
    }

    function _resolve(address currency, int128 amount, address payer) private {
        if (amount > 0) {
            manager.take(currency, payer, uint128(amount));
        } else if (amount < 0) {
            uint256 owed = uint128(-amount);
            if (currency == address(0)) {
                manager.settle{value: owed}();
            } else {
                manager.sync(currency);
                require(ITokenLike(currency).transferFrom(payer, address(manager), owed), "pull failed");
                manager.settle();
            }
        }
    }
}

/// @notice Stand-in for the EIP-2935 history contract on the local chain (forks have the real one).
contract MockHistory {
    fallback() external {
        assembly {
            mstore(0, 0)
            return(0, 32)
        }
    }
}

/// @notice A marketplace that honours ERC-2981: it asks the collection and pays the royalty to the receiver,
///         in ETH or in WETH.
interface IRoyalty {
    function royaltyInfo(uint256 tokenId, uint256 salePrice) external view returns (address, uint256);
}

interface IWETHDeposit {
    function deposit() external payable;
    function transfer(address to, uint256 amount) external returns (bool);
}

contract Marketplace {
    function settleSale(address collection, uint256 tokenId, address seller, address weth) external payable {
        (address receiver, uint256 royalty) = IRoyalty(collection).royaltyInfo(tokenId, msg.value);
        if (weth == address(0)) {
            (bool ok,) = receiver.call{value: royalty}("");
            require(ok, "royalty failed");
        } else {
            IWETHDeposit(weth).deposit{value: royalty}();
            require(IWETHDeposit(weth).transfer(receiver, royalty), "weth royalty failed");
        }
        (bool paid,) = seller.call{value: msg.value - royalty}("");
        require(paid, "seller payment failed");
    }
}

/// @notice A contract that holds NFTs and can refuse ETH (a vault, an escrow, a module without `receive`):
///         the owner the rent credit of SPEC 11.6 exists for. `exec` lets a test act through it.
contract Vault {
    bool public rejecting = true;

    function setRejecting(bool on) external {
        rejecting = on;
    }

    function exec(address target, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        return ret;
    }

    receive() external payable {
        require(!rejecting, "vault: no ETH");
    }
}
