// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ICollection} from "../../src/interfaces/ICollection.sol";
import {IRenderer} from "../../src/interfaces/IRenderer.sol";

/// Test double for the ERC-20 (SPEC 14 / 17.2): only the collection may mint; balances are recorded.
contract MockToken {
    address internal _collection;
    address public HOOK;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;

    error NotCollection();

    /// `collection == address(0)`: not wired yet; COLLECTION() then answers with the caller, so that a
    /// collection under construction (whose address the test does not need to predict) passes its check.
    function wire(address collection, address hook) external {
        _collection = collection;
        HOOK = hook;
    }

    function COLLECTION() external view returns (address) {
        return _collection == address(0) ? msg.sender : _collection;
    }

    function mint(address to, uint256 amount) external {
        if (msg.sender != _collection) revert NotCollection();
        balanceOf[to] += amount;
        totalSupply += amount;
    }
}

/// Test double for the hook / treasury (SPEC 15.2 `receive`): two counters and an event, like `_fund`.
/// Can be told to reject ETH or to try to re-enter the collection while receiving.
contract MockHook {
    address internal _collection;
    address public TOKEN;
    uint256 public queue;
    uint256 public projectDue;
    uint256 public received;
    bool public rejecting;
    bytes public reenterData;
    bool public reenterOk;
    bytes public reenterResult;

    event Funded(address indexed from, uint256 amount, uint256 queue);

    /// See MockToken.wire.
    function wire(address collection, address token) external {
        _collection = collection;
        TOKEN = token;
    }

    function COLLECTION() external view returns (address) {
        return _collection == address(0) ? msg.sender : _collection;
    }

    function setRejecting(bool on) external {
        rejecting = on;
    }

    function setReenter(bytes calldata data) external {
        reenterData = data;
    }

    receive() external payable {
        require(!rejecting, "rejecting");
        if (reenterData.length != 0) {
            (reenterOk, reenterResult) = msg.sender.call(reenterData);
        }
        uint256 share = msg.value * 2500 / 10000;
        projectDue += share;
        queue += msg.value - share;
        received += msg.value;
        emit Funded(msg.sender, msg.value, queue);
    }
}

/// Renderer that returns its input ABI-encoded, so tests can check what the collection passes.
contract MockRenderer is IRenderer {
    function tokenURI(TokenData calldata token) external pure returns (string memory) {
        return string(abi.encode(token));
    }

    function contractURI() external pure returns (string memory) {
        return "contract-uri";
    }
}

/// Stand-in for the EIP-2935 history contract: `get` with 32 bytes of calldata.
contract MockHistory {
    mapping(uint256 => bytes32) public hashes;
    uint8 public mode; // 0 normal, 1 revert, 2 return 64 bytes, 3 return nothing

    function set(uint256 number, bytes32 hash) external {
        hashes[number] = hash;
    }

    function setMode(uint8 m) external {
        mode = m;
    }

    fallback() external {
        uint256 number = abi.decode(msg.data, (uint256));
        bytes32 h = hashes[number];
        uint8 m = mode;
        assembly {
            if eq(m, 1) { revert(0, 0) }
            if eq(m, 3) { return(0, 0) }
            mstore(0, h)
            mstore(32, h)
            return(0, add(32, mul(32, eq(m, 2))))
        }
    }
}

/// A token holder that can refuse ETH or try to re-enter the collection when paid.
contract Holder {
    bool public rejecting;
    bytes public reenterData;
    bool public reenterOk;
    bytes public reenterResult;
    uint256 public received;

    function setRejecting(bool on) external {
        rejecting = on;
    }

    function setReenter(bytes calldata data) external {
        reenterData = data;
    }

    function exec(address target, bytes calldata data) external payable returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call{value: msg.value}(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        return ret;
    }

    receive() external payable {
        require(!rejecting, "rejecting");
        received += msg.value;
        if (reenterData.length != 0) {
            (reenterOk, reenterResult) = msg.sender.call(reenterData);
        }
    }
}
