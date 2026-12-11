// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {IRenderer} from "../interfaces/IRenderer.sol";
import {Base64} from "solady/utils/Base64.sol";
import {LibString} from "solady/utils/LibString.sol";

/// @title PlaceholderRenderer
/// @notice TESTNET ONLY PLACEHOLDER. Not the art. A minimal `IRenderer` (SPEC section 16) so that
/// `TestnetCollection` can be deployed before the real renderer exists (SPEC 28.1, change K-2): a plain SVG card
/// that prints the token id, the lock level and the seed.
/// @dev Never to be deployed on Ethereum mainnet: the constructor reverts on chain id 1. It deliberately breaks
/// one rule of SPEC 16 that binds the real renderer (the image shows the level, not only the seed). Both views
/// are pure functions of their arguments and never revert.
contract PlaceholderRenderer is IRenderer {
    error MainnetForbidden();

    constructor() {
        if (block.chainid == 1) revert MainnetForbidden();
    }

    /// @notice Always true; lets scripts and sites recognise the placeholder.
    function IS_PLACEHOLDER() external pure returns (bool) {
        return true;
    }

    /// @inheritdoc IRenderer
    function tokenURI(TokenData calldata token) external pure returns (string memory) {
        string memory id = LibString.toString(token.tokenId);
        string memory level = LibString.toString(uint256(token.level));
        string memory seed = token.revealed ? LibString.toHexString(uint256(token.seed), 32) : "sealed";
        string memory svg = string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 480">',
            '<rect width="480" height="480" fill="#111"/>',
            '<g fill="#eee" font-family="monospace">',
            '<text x="24" y="60" font-size="22">PLACEHOLDER (testnet)</text>',
            '<text x="24" y="150" font-size="56">#',
            id,
            '</text><text x="24" y="220" font-size="28">level ',
            level,
            ' bits</text><text x="24" y="290" font-size="11">seed ',
            seed,
            "</text></g></svg>"
        );
        string memory json = string.concat(
            '{"name":"PQuantum placeholder #',
            id,
            '","description":"Testnet placeholder. Not the final art.","image":"data:image/svg+xml;base64,',
            Base64.encode(bytes(svg)),
            '","attributes":[{"trait_type":"Level","value":',
            level,
            '},{"trait_type":"Epoch","value":',
            LibString.toString(uint256(token.epoch)),
            '},{"trait_type":"Revealed","value":"',
            token.revealed ? (token.fallbackSeed ? "fallback" : "yes") : "no",
            '"}]}'
        );
        return string.concat("data:application/json;base64,", Base64.encode(bytes(json)));
    }

    /// @inheritdoc IRenderer
    function contractURI() external pure returns (string memory) {
        return string.concat(
            "data:application/json;base64,",
            Base64.encode(
                bytes(
                    '{"name":"PQuantum (testnet placeholder)","description":"Testnet deployment. Not the final art."}'
                )
            )
        );
    }
}
