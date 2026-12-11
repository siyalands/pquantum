// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Renderer} from "../../src/Renderer.sol";

/// The renderer with its trait function exposed, for the distribution tests. Never deployed outside tests.
contract RendererHarness is Renderer {
    constructor(address primes) Renderer(primes) {}

    /// Value index of every slot (tier, readout, chrome, effect, polarity, cursor, prompt) after the clash rules.
    function traits(bytes32 seed) external pure returns (uint256[7] memory t) {
        uint256[8] memory all = _traits(true, false, seed);
        for (uint256 k = 0; k < 7; ++k) {
            t[k] = all[k];
        }
    }
}
