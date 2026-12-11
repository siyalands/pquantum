// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IToken} from "../../src/interfaces/IToken.sol";

interface IHookActions {
    function buyback() external;
    function withdrawProject() external;
    function unwrapRoyalties() external;
    function openPool() external;
}

/// @notice Stand-in for the collection (SPEC 17.1): only what the hook and the token use, plus switches
///         that make it revert or lie.
contract MockCollection {
    address public hook;
    IToken public token;

    uint256 internal _totalMinted;
    mapping(uint256 => uint64) internal _mintedAt;

    bool public revertTotalMinted;
    bool public revertMintedAt;
    bool public burnGas;

    error CollectionBroken();

    function wire(address hook_, address token_) external {
        hook = hook_;
        token = IToken(token_);
    }

    function setTotalMinted(uint256 n) external {
        _totalMinted = n;
    }

    function setMintedAt(uint256 id, uint64 ts) external {
        _mintedAt[id] = ts;
    }

    function setBroken(bool total, bool minted) external {
        revertTotalMinted = total;
        revertMintedAt = minted;
    }

    function totalMinted() external view returns (uint256) {
        if (revertTotalMinted) revert CollectionBroken();
        return _totalMinted;
    }

    function mintedAt(uint256 id) external view returns (uint64) {
        if (revertMintedAt) revert CollectionBroken();
        return _mintedAt[id];
    }

    /// @notice The hook's share of a mint payment, pushed exactly as SPEC 11.4 does.
    function pushEth() external payable returns (bool ok) {
        (ok,) = hook.call{value: msg.value}("");
    }

    /// @notice What `Collection.burn` does to TOKEN.
    function mintToken(address to, uint256 amount) external {
        token.mint(to, amount);
    }
}

/// @notice WETH9 behaviour needed by the tests (local layer only; the fork layer uses the real WETH).
contract MockWETH {
    mapping(address => uint256) public balanceOf;

    receive() external payable {
        deposit();
    }

    function deposit() public payable {
        balanceOf[msg.sender] += msg.value;
    }

    function withdraw(uint256 amount) external {
        balanceOf[msg.sender] -= amount;
        (bool ok,) = msg.sender.call{value: amount}("");
        require(ok, "weth: send failed");
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

/// @notice A project address that refuses ETH.
contract RevertingProject {
    receive() external payable {
        revert("no thanks");
    }
}

/// @notice A project address that tries to re-enter the hook while being paid.
contract ReentrantProject {
    address public hook;
    uint8 public mode; // 1 withdrawProject, 2 buyback, 3 unwrapRoyalties, 4 openPool
    bytes public lastError;

    function arm(address hook_, uint8 mode_) external {
        hook = hook_;
        mode = mode_;
    }

    receive() external payable {
        bytes memory data;
        if (mode == 1) data = abi.encodeCall(IHookActions.withdrawProject, ());
        else if (mode == 2) data = abi.encodeCall(IHookActions.buyback, ());
        else if (mode == 3) data = abi.encodeCall(IHookActions.unwrapRoyalties, ());
        else if (mode == 4) data = abi.encodeCall(IHookActions.openPool, ());
        else return;
        (bool ok, bytes memory ret) = hook.call(data);
        lastError = ret;
        // Propagate the failure so the test sees what the hook did with it.
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }
}

/// @notice Deploys contracts with CREATE from an account whose nonce the tests control, so that addresses
///         can be predicted (SPEC 2.2 step 2) in every forge execution mode.
contract CreateDeployer {
    function deploy(bytes memory initCode) external returns (address deployed) {
        assembly {
            deployed := create(0, add(initCode, 0x20), mload(initCode))
        }
        require(deployed != address(0), "create failed");
    }
}

/// @notice Makes one call and reports the gas it used; `gasleft()` is read immediately around the call.
contract GasMeter {
    receive() external payable {}

    function approve(address tokenAddr, address spender) external {
        (bool ok,) = tokenAddr.call(abi.encodeWithSignature("approve(address,uint256)", spender, type(uint256).max));
        require(ok);
    }

    function measure(address target, uint256 value, bytes calldata data) external payable returns (uint256 used) {
        uint256 before = gasleft();
        (bool ok, bytes memory ret) = target.call{value: value}(data);
        used = before - gasleft();
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }
}
