// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title LocalWETH
/// @notice LOCAL CHAINS ONLY. The WETH9 behaviour the hook needs (`balanceOf`, `withdraw`) plus `deposit` and
///         `transfer`, for anvil runs and local tests where no WETH exists. Public networks use the real WETH9.
contract LocalWETH {
    string public constant name = "Wrapped Ether (local)";
    string public constant symbol = "WETH";
    uint8 public constant decimals = 18;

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
