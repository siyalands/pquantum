// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Collection} from "../Collection.sol";

/// @title TestnetCollection
/// @notice TESTNET ONLY. `Collection` plus one extra power: a fixed address may withdraw all ETH the contract
/// holds, so that test ETH can be recovered from abandoned deployments.
/// @dev Not part of the SPEC and never to be deployed on Ethereum mainnet: the constructor reverts on chain
/// id 1. A sweep takes the rent owed to token holders and any deferred hook share, so the solvency invariant
/// of SPEC 11.5 does not hold for this contract; claims and burns of tokens with rent fail afterwards unless
/// the contract is funded again by later mints. The mainnet `Collection` contains none of this code.
contract TestnetCollection is Collection {
    /// @notice The only address allowed to call `sweep`; fixed at deployment.
    address public immutable SWEEPER;

    event Swept(address indexed to, uint256 amount);

    error MainnetForbidden();
    error NotSweeper();

    constructor(
        string memory name_,
        string memory symbol_,
        address primes,
        address renderer,
        address token,
        address hook,
        uint16 startBits,
        uint16 launchBits,
        uint64 mintStart,
        address sweeper
    ) Collection(name_, symbol_, primes, renderer, token, hook, startBits, launchBits, mintStart) {
        if (block.chainid == 1) revert MainnetForbidden();
        if (sweeper == address(0)) revert BadDeployment();
        SWEEPER = sweeper;
    }

    /// @notice Sends the whole ETH balance of the contract to `SWEEPER`. Callable only by `SWEEPER`.
    /// @return amount The amount sent.
    function sweep() external nonReentrant returns (uint256 amount) {
        if (msg.sender != SWEEPER) revert NotSweeper();
        amount = address(this).balance;
        emit Swept(msg.sender, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
