// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Renderer} from "../../src/Renderer.sol";

/// The renderer with its trait function exposed, for the distribution tests. Never deployed outside tests.
contract RendererHarness is Renderer {
    constructor(address primes) Renderer(primes) {}

    /// Value index of every slot (tier, readout, chrome, effect, polarity, cursor, prompt) after the clash rules.
    function traits(bytes32 seed) external pure returns (uint256[7] memory t) {
        return _slots(_traits(true, false, seed));
    }

    /// The same for a revealed token with the given fallback flag (SPEC 16.3: a fallback seed draws nothing).
    function traitsOf(bytes32 seed, bool fallbackSeed) external pure returns (uint256[7] memory t) {
        return _slots(_traits(true, fallbackSeed, seed));
    }

    function _slots(uint256[8] memory all) private pure returns (uint256[7] memory t) {
        for (uint256 k = 0; k < 7; ++k) {
            t[k] = all[k];
        }
    }
}
