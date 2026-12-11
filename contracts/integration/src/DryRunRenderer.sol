// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IRendererLike, TokenData} from "./Interfaces.sol";

/// @title DryRunRenderer
/// @notice NOT A RENDERER. A stand-in with the interface of SPEC section 16 that the deploy script uses only in
///         a mainnet DRY RUN (simulation on a fork, nothing sent), while the final renderer does not exist and
///         the testnet placeholder refuses chain id 1. A real mainnet deployment requires the address of the
///         final renderer and never creates this contract.
contract DryRunRenderer is IRendererLike {
    function tokenURI(TokenData calldata) external pure returns (string memory) {
        return "data:application/json;base64,eyJuYW1lIjoiZHJ5LXJ1biJ9"; // {"name":"dry-run"}
    }

    function contractURI() external pure returns (string memory) {
        return "data:application/json;base64,eyJuYW1lIjoiZHJ5LXJ1biJ9";
    }
}
