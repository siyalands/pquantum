// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IRenderer
/// @notice The only thing the collection knows about the art (SPEC section 16).
interface IRenderer {
    struct TokenData {
        uint256 tokenId;
        bytes32 seed; // 0 while not revealed
        bool revealed;
        bool fallbackSeed; // the seed came from the fallback rule (SPEC 13.3)
        uint16 level; // lock size in bits
        uint16 epoch; // epochOf(tokenId)
        uint64 mintedAt; // unix seconds
        uint64 mintBlock;
    }

    /// @notice Full ERC-721 metadata URI (data: URI with JSON and the image), built on-chain.
    function tokenURI(TokenData calldata token) external view returns (string memory);

    /// @notice Collection-level metadata (ERC-7572 style).
    function contractURI() external view returns (string memory);
}
