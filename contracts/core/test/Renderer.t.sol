// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Collection} from "../src/Collection.sol";
import {Renderer} from "../src/Renderer.sol";
import {IRenderer} from "../src/interfaces/IRenderer.sol";
import {Base} from "./utils/Base.sol";
import {MockRenderer} from "./utils/Mocks.sol";
import {RendererHarness} from "./utils/RendererHarness.sol";
import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";
import {Base64} from "solady/utils/Base64.sol";
import {LibString} from "solady/utils/LibString.sol";

/// The real renderer (SPEC section 16) against its JS reference, art/terminal/generator.js.
/// The vectors of test/fixtures/renderer.json are written by tools/gen_renderer_vectors.js; no FFI here.
contract RendererTest is Base {
    using LibString for string;

    Renderer internal r;
    RendererHarness internal h;
    string internal constant JSON_PREFIX = "data:application/json;base64,";
    string internal constant SVG_PREFIX = "data:image/svg+xml;base64,";
    string internal constant GROUP = "Renderer";

    // the fixture, column by column
    string internal fixture;
    uint256[] internal vTokenId;
    bytes32[] internal vSeed;
    bool[] internal vRevealed;
    bool[] internal vFallback;
    uint256[] internal vLevel;
    uint256[] internal vEpoch;
    uint256[] internal vMintedAt;
    uint256[] internal vMintBlock;
    uint256[] internal vTraits;
    uint256[] internal vSvgLength;
    bytes32[] internal vSvgHash;
    uint256[] internal vUriLength;
    bytes32[] internal vUriHash;

    // art/terminal/data/traits.js, restated independently of the contract
    string[7] internal SLOT = ["Tier", "Readout", "Chrome", "Effect", "Polarity", "Cursor", "Prompt"];
    string[][7] internal NAME;
    uint256[][7] internal WEIGHT;

    function setUp() public {
        _setUpWorld();
        r = new Renderer(primes);
        h = new RendererHarness(primes);

        fixture = vm.readFile("test/fixtures/renderer.json");
        vTokenId = vm.parseJsonUintArray(fixture, ".tokenId");
        vSeed = vm.parseJsonBytes32Array(fixture, ".seed");
        vRevealed = vm.parseJsonBoolArray(fixture, ".revealed");
        vFallback = vm.parseJsonBoolArray(fixture, ".fallbackSeed");
        vLevel = vm.parseJsonUintArray(fixture, ".level");
        vEpoch = vm.parseJsonUintArray(fixture, ".epoch");
        vMintedAt = vm.parseJsonUintArray(fixture, ".mintedAt");
        vMintBlock = vm.parseJsonUintArray(fixture, ".mintBlock");
        vTraits = vm.parseJsonUintArray(fixture, ".traits");
        vSvgLength = vm.parseJsonUintArray(fixture, ".svgLength");
        vSvgHash = vm.parseJsonBytes32Array(fixture, ".svgHash");
        vUriLength = vm.parseJsonUintArray(fixture, ".uriLength");
        vUriHash = vm.parseJsonBytes32Array(fixture, ".uriHash");
        assertEq(vTokenId.length, vm.parseJsonUint(fixture, ".count"));
        assertEq(vUriHash.length, vTokenId.length);

        NAME[0] = ["Slate", "Phosphor", "Amber", "Paper", "Cobalt", "Spectrum"];
        NAME[1] = ["Bits", "Bytes", "Nibbles", "Strip"];
        NAME[2] = ["Bare", "Rule", "Bar", "Frame", "Double"];
        NAME[3] = ["None", "Scanlines", "Glow", "CRT"];
        NAME[4] = ["Normal", "Reverse"];
        NAME[5] = ["Block", "Underline", "Bar", "Hollow"];
        NAME[6] = ["$", ">", "#", "%", "]", ":", "?"];
        WEIGHT[0] = [30147, 17695, 9830, 5243, 2294, 327];
        WEIGHT[1] = [102, 70, 54, 30];
        WEIGHT[2] = [87, 72, 51, 31, 15];
        WEIGHT[3] = [184, 44, 20, 8];
        WEIGHT[4] = [243, 13];
        WEIGHT[5] = [141, 56, 33, 26];
        WEIGHT[6] = [102, 56, 36, 26, 18, 10, 8];
    }

    // ------------------------------------------------------------------------------------------ helpers

    function _vector(uint256 i) internal view returns (IRenderer.TokenData memory d) {
        d.tokenId = vTokenId[i];
        d.seed = vSeed[i];
        d.revealed = vRevealed[i];
        d.fallbackSeed = vFallback[i];
        d.level = uint16(vLevel[i]);
        d.epoch = uint16(vEpoch[i]);
        d.mintedAt = uint64(vMintedAt[i]);
        d.mintBlock = uint64(vMintBlock[i]);
    }

    function _token(uint256 id, bytes32 seed, bool revealed, uint16 level)
        internal
        pure
        returns (IRenderer.TokenData memory)
    {
        return IRenderer.TokenData({
            tokenId: id,
            seed: seed,
            revealed: revealed,
            fallbackSeed: false,
            level: level,
            epoch: 3,
            mintedAt: 1_800_000_000,
            mintBlock: 25_180_000
        });
    }

    function _json(string memory uri) internal pure returns (string memory) {
        assertTrue(uri.startsWith(JSON_PREFIX), "data URI with base64 JSON");
        return string(Base64.decode(uri.slice(bytes(JSON_PREFIX).length)));
    }

    /// The image out of the JSON text, without a JSON parser: it is the only base64 payload in it.
    function _svg(string memory json) internal pure returns (string memory) {
        uint256 from = json.indexOf(SVG_PREFIX);
        assertTrue(from != LibString.NOT_FOUND, "image is a base64 SVG data URI");
        from += bytes(SVG_PREFIX).length;
        uint256 to = json.indexOf('"', from);
        return string(Base64.decode(json.slice(from, to)));
    }

    function _pack(uint256[7] memory t) internal pure returns (uint256 packed) {
        for (uint256 k = 0; k < 7; ++k) {
            packed |= t[k] << (8 * k);
        }
    }

    // ------------------------------------------------------------------------------------------ differential

    /// Byte identity with the JS reference for every vector: the whole URI, and the SVG inside it.
    function test_renderer_vectors_byteIdentical() public view {
        uint256 n = vTokenId.length;
        assertGe(n, 300, "at least 300 vectors");
        uint256 sealedCount;
        for (uint256 i = 0; i < n; ++i) {
            IRenderer.TokenData memory d = _vector(i);
            string memory uri = r.tokenURI(d);
            string memory label = string.concat(
                "vector ",
                vm.toString(i),
                " (",
                vm.parseJsonString(fixture, string.concat(".note[", vm.toString(i), "]")),
                ")"
            );
            string memory svg = _svg(_json(uri));
            assertEq(bytes(svg).length, vSvgLength[i], string.concat(label, ": SVG length"));
            assertEq(sha256(bytes(svg)), vSvgHash[i], string.concat(label, ": SVG differs from generator.js"));
            assertEq(bytes(uri).length, vUriLength[i], string.concat(label, ": URI length"));
            assertEq(sha256(bytes(uri)), vUriHash[i], string.concat(label, ": tokenURI differs from generator.js"));
            if (d.revealed) assertEq(_pack(h.traitsOf(d.seed, d.fallbackSeed)), vTraits[i], string.concat(label, ": traits"));
            else ++sealedCount;
        }
        assertGt(sealedCount, 10, "sealed vectors");
    }

    /// The fixture covers what it must: every value of every slot (after the clash rules), both polarities,
    /// the sealed state, levels 40 and 256, token ids of 1, 4 and 7+ digits.
    function test_renderer_vectors_coverage() public view {
        uint256[7] memory seen;
        bool sealedSeen;
        bool fallbackSeen;
        uint256 levels;
        uint256 digits;
        for (uint256 i = 0; i < vTokenId.length; ++i) {
            if (vRevealed[i]) {
                for (uint256 k = 0; k < 7; ++k) {
                    seen[k] |= 1 << ((vTraits[i] >> (8 * k)) & 0xff);
                }
                if (vFallback[i]) fallbackSeen = true;
            } else {
                sealedSeen = true;
            }
            if (vLevel[i] == 40) levels |= 1;
            if (vLevel[i] == 256) levels |= 2;
            uint256 len = bytes(vm.toString(vTokenId[i])).length;
            digits |= 1 << (len > 7 ? 7 : len);
        }
        for (uint256 k = 0; k < 7; ++k) {
            assertEq(seen[k], (1 << NAME[k].length) - 1, string.concat("every value of ", SLOT[k]));
        }
        assertTrue(sealedSeen && fallbackSeen, "sealed and fallback");
        assertEq(levels, 3, "levels 40 and 256");
        assertEq(digits & 0x92, 0x92, "token ids of 1, 4 and 7+ digits");
    }

    function test_renderer_contractURI() public view {
        string memory uri = r.contractURI();
        assertEq(uri, vm.parseJsonString(fixture, ".contractURI"), "contractURI differs from generator.js");
        string memory json = _json(uri);
        assertEq(vm.parseJsonString(json, ".name"), "PQuantum");
        assertGt(bytes(vm.parseJsonString(json, ".description")).length, 100);
        // the same description as every token
        string memory token = _json(r.tokenURI(_vector(0)));
        assertEq(vm.parseJsonString(token, ".description"), vm.parseJsonString(json, ".description"));
    }

    // ------------------------------------------------------------------------------------------ JSON

    function _attr(string memory json, uint256 i, string memory field) internal pure returns (string memory) {
        return string.concat(".attributes[", vm.toString(i), "].", field);
    }

    function _checkJson(IRenderer.TokenData memory d) internal view returns (string memory svg) {
        string memory uri = r.tokenURI(d);
        string memory json = _json(uri);
        assertEq(vm.parseJsonString(json, ".name"), string.concat("PQuantum #", vm.toString(d.tokenId)));
        assertGt(bytes(vm.parseJsonString(json, ".description")).length, 100);
        string memory image = vm.parseJsonString(json, ".image");
        assertTrue(image.startsWith(SVG_PREFIX), "image is a base64 SVG data URI");
        svg = string(Base64.decode(image.slice(bytes(SVG_PREFIX).length)));
        assertEq(svg, _svg(json));
        assertTrue(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">'), "svg start");
        assertTrue(svg.endsWith("</g></svg>") || svg.endsWith('"/></svg>'), "svg end");
        string[] memory keys = vm.parseJsonKeys(json, "$");
        assertEq(keys.length, 4, "name, description, image, attributes");

        uint256 a = 0;
        if (d.revealed) {
            uint256[7] memory t = h.traitsOf(d.seed, d.fallbackSeed);
            for (uint256 k = 0; k < 7; ++k) {
                assertEq(vm.parseJsonString(json, _attr(json, k, "trait_type")), SLOT[k]);
                assertEq(vm.parseJsonString(json, _attr(json, k, "value")), NAME[k][t[k]]);
            }
            a = 7;
        }
        assertEq(vm.parseJsonString(json, _attr(json, a, "trait_type")), "Seed");
        assertEq(
            vm.parseJsonString(json, _attr(json, a, "value")),
            !d.revealed ? "Sealed" : d.fallbackSeed ? "Fallback" : "Blockhash"
        );
        assertEq(vm.parseJsonString(json, _attr(json, a + 1, "trait_type")), "Level");
        assertEq(vm.parseJsonString(json, _attr(json, a + 1, "display_type")), "number");
        assertEq(vm.parseJsonUint(json, _attr(json, a + 1, "value")), d.level);
        assertEq(vm.parseJsonString(json, _attr(json, a + 2, "trait_type")), "Epoch");
        assertEq(vm.parseJsonUint(json, _attr(json, a + 2, "value")), d.epoch);
        assertEq(vm.parseJsonString(json, _attr(json, a + 3, "trait_type")), "Minted");
        assertEq(vm.parseJsonString(json, _attr(json, a + 3, "display_type")), "date");
        assertEq(vm.parseJsonUint(json, _attr(json, a + 3, "value")), d.mintedAt);
        assertFalse(vm.keyExistsJson(json, string.concat(".attributes[", vm.toString(a + 4), "]")), "attribute count");
    }

    /// Valid JSON with the documented keys and attributes, for sealed and revealed vectors.
    function test_renderer_json_isValidAndComplete() public view {
        for (uint256 i = 0; i < vTokenId.length; i += 7) {
            _checkJson(_vector(i));
        }
        _checkJson(_vector(0));
        _checkJson(_vector(1));
    }

    /// Every character of every output is printable ASCII, and inside the JSON nothing needs escaping.
    function test_renderer_output_isPlainAscii() public view {
        for (uint256 i = 0; i < vTokenId.length; i += 5) {
            bytes memory json = bytes(_json(r.tokenURI(_vector(i))));
            for (uint256 j = 0; j < json.length; ++j) {
                uint8 ch = uint8(json[j]);
                assertTrue(ch >= 0x20 && ch < 0x7f && ch != 0x5c, "printable, no backslash");
            }
        }
    }

    function test_renderer_sealed_showsNoTraitAndNoSeed() public view {
        IRenderer.TokenData memory d = _token(7731, bytes32(type(uint256).max), false, 54);
        string memory svg = _checkJson(d);
        assertTrue(svg.contains("waits for block 25180001"), "the reveal target");
        assertTrue(svg.contains(">sealed</text>") && svg.contains(">--------</text>"), "sealed readout and dump");
        assertFalse(svg.contains("<path"), "no live marks");
        assertTrue(svg.contains('fill="#14161a"'), "Slate ground");
        // the seed and the fallback flag are ignored while sealed
        string memory a = r.tokenURI(d);
        d.seed = bytes32(0);
        d.fallbackSeed = true;
        assertEq(r.tokenURI(d), a);
    }

    // ------------------------------------------------------------------------------------------ fallback (v1.2)

    /// SPEC 13.5 / 16.3 (audit L-1): a fallback seed draws nothing. Whatever the seed, every slot has its base
    /// value, while the same seed as a block hash seed draws as before.
    function testFuzz_renderer_fallbackDrawsNothing(bytes32 seed) public view {
        uint256[7] memory t = h.traitsOf(seed, true);
        for (uint256 k = 0; k < 7; ++k) {
            assertEq(t[k], 0, SLOT[k]);
        }
        assertEq(_pack(h.traitsOf(seed, false)), _pack(h.traits(seed)), "a block hash seed is not affected");
    }

    /// The whole output of a fallback token: Slate colours, base attributes, the seed still shown, and the
    /// rarest raw draw of every slot ignored. The same seed without the flag is the Spectrum screen.
    function test_renderer_fallback_rendersTheBaseScreen() public view {
        uint256 seed = (_byteFor(0, 5) << 240) | (_byteFor(1, 3) << 232) | (_byteFor(2, 4) << 224)
            | (_byteFor(3, 3) << 216) | (_byteFor(4, 1) << 208) | (_byteFor(5, 3) << 200) | (_byteFor(6, 6) << 192) | 0xabcdef;
        IRenderer.TokenData memory d = _token(1016, bytes32(seed), true, 54);
        string memory json = _json(r.tokenURI(d));
        assertTrue(json.contains('{"trait_type":"Tier","value":"Spectrum"}'), "the raw draw is Spectrum");
        assertTrue(json.contains('{"trait_type":"Chrome","value":"Double"}'));

        d.fallbackSeed = true;
        string memory svg = _checkJson(d);
        json = _json(r.tokenURI(d));
        for (uint256 k = 0; k < 7; ++k) {
            assertTrue(
                json.contains(string.concat('{"trait_type":"', SLOT[k], '","value":"', NAME[k][0], '"}')),
                string.concat("base value of ", SLOT[k])
            );
        }
        assertTrue(json.contains('{"trait_type":"Seed","value":"Fallback"}'));
        assertTrue(svg.contains('fill="#14161a"'), "Slate ground");
        assertFalse(svg.contains("#ff5c7a") || svg.contains("#0c0a13"), "no Spectrum colour");
        assertTrue(svg.contains(">fallback, commit only</text>"), "seed line");
        assertTrue(svg.contains(">00abcdef</text>"), "the dump still shows the seed");
        assertTrue(svg.contains(">$ </text>") || svg.contains(">$</text>") || svg.contains("$ pq break"), "base prompt");
    }

    /// The fixture holds the v1.2 fallback vectors: more than a hundred, every one with no trait drawn.
    function test_renderer_vectors_fallbackSet() public view {
        assertGe(vTokenId.length, 864, "739 vectors of v1.1 and the fallback vectors of v1.2");
        uint256 fallbackCount;
        uint256 rawUpside;
        for (uint256 i = 0; i < vTokenId.length; ++i) {
            if (!vRevealed[i] || !vFallback[i]) continue;
            ++fallbackCount;
            assertEq(vTraits[i], 0, "a fallback vector with a drawn trait");
            if (_pack(h.traits(vSeed[i])) != 0) ++rawUpside;
        }
        assertGe(fallbackCount, 130, "fallback vectors");
        assertGe(rawUpside, 100, "fallback vectors whose raw draw is not the base screen");
    }

    function test_renderer_revealed_showsTheChainData() public view {
        bytes32 seed = 0x8f3a61c2d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f;
        IRenderer.TokenData memory d = _token(1016, seed, true, 54);
        string memory svg = _checkJson(d);
        assertTrue(svg.contains(">#1016</text>") && svg.contains(">pq break 1016</text>"), "token id");
        assertTrue(svg.contains(">p = 0x2957b14c85a63f</text>"), "the field prime of level 54");
        assertTrue(svg.contains(">54 bit, prime order</text>"), "level");
        assertTrue(svg.contains(">blockhash 25180001</text>"), "the reveal target");
        assertTrue(svg.contains(">epoch 3</text>") && svg.contains(">2027-01-15 08:00 UTC</text>"), "status line");
        assertTrue(svg.contains(">8f3a61c2</text>") && svg.contains(">5c6d7e8f</text>"), "the dump");
        d.fallbackSeed = true;
        svg = _checkJson(d);
        assertTrue(svg.contains(">fallback, commit only</text>") && !svg.contains("blockhash"), "fallback");
        d.level = 256;
        svg = _checkJson(d);
        assertTrue(svg.contains(">256 bit, prime order</text>"));
        uint256 p256 = c_primeOf(256);
        string memory hexP = LibString.toHexStringNoPrefix(p256);
        assertTrue(
            svg.contains(string.concat(">p = 0x", hexP.slice(0, 7), "..", hexP.slice(57), "</text>")),
            "prime, shortened"
        );
    }

    function c_primeOf(uint256 level) internal view returns (uint256 p) {
        address table = primes;
        assembly {
            extcodecopy(table, 0, add(1, mul(32, sub(level, 40))), 32)
            p := mload(0)
        }
    }

    // ------------------------------------------------------------------------------------------ traits

    /// Exact: every one of the 65 536 tier draws and of the 256 draws of each other slot, counted. The counts
    /// are the documented weights, so no value is more or less likely than art/terminal/NOTES.txt says.
    function test_renderer_traits_exactWeights() public view {
        uint256[] memory count = new uint256[](6);
        for (uint256 v = 0; v < 65536; ++v) {
            ++count[h.traits(bytes32(v << 240))[0]];
        }
        for (uint256 i = 0; i < 6; ++i) {
            assertEq(count[i], WEIGHT[0][i], string.concat("tier ", NAME[0][i]));
        }
        // the other slots, on Slate (draw 0) so that no clash rule interferes; polarity and effect alone
        for (uint256 k = 1; k < 7; ++k) {
            count = new uint256[](NAME[k].length);
            for (uint256 v = 0; v < 256; ++v) {
                ++count[h.traits(bytes32(v << (248 - 8 * (k + 1))))[k]];
            }
            for (uint256 i = 0; i < count.length; ++i) {
                assertEq(count[i], WEIGHT[k][i], string.concat(SLOT[k], " ", NAME[k][i]));
            }
        }
    }

    /// A seed byte for which slot `k` (1..6) draws value `v`, and the two seed bytes for tier `v`.
    function _byteFor(uint256 k, uint256 v) internal view returns (uint256) {
        uint256 limit = k == 0 ? 65536 : 256;
        for (uint256 b = 0; b < limit; ++b) {
            bytes32 seed = k == 0 ? bytes32(b << 240) : bytes32(b << (248 - 8 * (k + 1)));
            if (h.traits(seed)[k] == v) return b;
        }
        revert("no draw");
    }

    /// The clash rules, for every raw combination of tier, effect and polarity.
    function test_renderer_traits_clashRules() public view {
        for (uint256 tier = 0; tier < 6; ++tier) {
            for (uint256 effect = 0; effect < 4; ++effect) {
                for (uint256 polarity = 0; polarity < 2; ++polarity) {
                    uint256 seed =
                        (_byteFor(0, tier) << 240) | (_byteFor(3, effect) << 216) | (_byteFor(4, polarity) << 208);
                    uint256[7] memory t = h.traits(bytes32(seed));
                    (uint256 e, uint256 q) = _clash(tier, effect, polarity);
                    assertEq(t[0], tier);
                    assertEq(t[3], e, "effect after the rules");
                    assertEq(t[4], q, "polarity after the rules");
                }
            }
        }
    }

    /// art/terminal/NOTES.txt section 2, restated: Paper has no effect and no reverse; Spectrum no reverse;
    /// on a reversed screen Glow becomes None and CRT becomes Scanlines.
    function _clash(uint256 tier, uint256 effect, uint256 polarity) internal pure returns (uint256, uint256) {
        if (tier == 3) return (0, 0);
        if (tier == 5) polarity = 0;
        if (polarity == 1) {
            if (effect == 2) effect = 0;
            else if (effect == 3) effect = 1;
        }
        return (effect, polarity);
    }

    /// Many seeds: the observed frequency of every value of every slot, after the clash rules, is within six
    /// standard deviations of the probability that follows from the documented weights.
    function test_renderer_traits_distributionOverManySeeds() public view {
        uint256 n = 60_000;
        uint256[8][7] memory count;
        bytes32 seed = keccak256("pquantum.renderer.distribution");
        for (uint256 i = 0; i < n; ++i) {
            seed = keccak256(abi.encode(seed));
            uint256[7] memory t = h.traits(seed);
            for (uint256 k = 0; k < 7; ++k) {
                ++count[k][t[k]];
            }
        }
        // expected probabilities over 2^32 (tier 2^16, effect 2^8, polarity 2^8)
        uint256[8][7] memory expected;
        for (uint256 k = 0; k < 7; ++k) {
            if (k == 3 || k == 4) continue;
            for (uint256 i = 0; i < WEIGHT[k].length; ++i) {
                expected[k][i] = WEIGHT[k][i] << (k == 0 ? 16 : 24);
            }
        }
        for (uint256 tier = 0; tier < 6; ++tier) {
            for (uint256 effect = 0; effect < 4; ++effect) {
                for (uint256 polarity = 0; polarity < 2; ++polarity) {
                    (uint256 e, uint256 q) = _clash(tier, effect, polarity);
                    uint256 w = WEIGHT[0][tier] * WEIGHT[3][effect] * WEIGHT[4][polarity];
                    expected[3][e] += w;
                    expected[4][q] += w;
                }
            }
        }
        // the figures of NOTES.txt: None 74.5 %, Scanlines 16.0 %, Glow 6.8 %, CRT 2.7 %, Reverse 4.65 %
        assertApproxEqAbs(expected[3][0] * 1000 >> 32, 745, 1);
        assertApproxEqAbs(expected[3][1] * 1000 >> 32, 160, 1);
        assertApproxEqAbs(expected[3][2] * 1000 >> 32, 68, 1);
        assertApproxEqAbs(expected[3][3] * 1000 >> 32, 27, 1);
        assertApproxEqAbs(expected[4][1] * 10000 >> 32, 465, 1);
        for (uint256 k = 0; k < 7; ++k) {
            uint256 total;
            for (uint256 i = 0; i < NAME[k].length; ++i) {
                total += expected[k][i];
                uint256 mean = n * expected[k][i] >> 32;
                // six sigma, sigma^2 <= mean
                uint256 tolerance = 6 * _sqrt(mean) + 6;
                assertApproxEqAbs(count[k][i], mean, tolerance, string.concat(SLOT[k], " ", NAME[k][i]));
                assertGt(count[k][i], 0, "every value occurs");
            }
            assertEq(total, 1 << 32, "probabilities sum to one");
        }
    }

    function _sqrt(uint256 x) internal pure returns (uint256 y) {
        while ((y + 1) * (y + 1) <= x) ++y;
    }

    /// The deployed renderer reports in its metadata exactly the traits the harness computes (random seeds).
    function test_renderer_traits_metadataMatches() public view {
        bytes32 seed = keccak256("pquantum.renderer.metadata");
        for (uint256 i = 0; i < 120; ++i) {
            seed = keccak256(abi.encode(seed));
            _checkJson(_token(1 + i * 37, seed, true, uint16(40 + (uint256(seed) % 217))));
        }
    }

    // ------------------------------------------------------------------------------------------ never reverts

    /// SPEC 16: never reverts, for any input at all, and the answer is well formed.
    function testFuzz_renderer_neverReverts_anyInput(IRenderer.TokenData memory d) public view {
        string memory uri = r.tokenURI(d);
        string memory svg = _checkJson(d);
        assertTrue(svg.contains(string.concat(">#", vm.toString(d.tokenId), "</text>")));
        assertTrue(svg.contains(string.concat(">", vm.toString(uint256(d.level)), " bit, prime order</text>")));
        assertEq(r.tokenURI(d), uri, "same input, same output");
    }

    /// Any seed, any level the collection can produce: the field prime of the level is on the screen.
    function testFuzz_renderer_neverReverts_inRange(
        bytes32 seed,
        uint16 level,
        uint256 id,
        uint64 time,
        uint64 blk,
        bool fb
    ) public view {
        level = uint16(bound(level, 40, 256));
        IRenderer.TokenData memory d = IRenderer.TokenData(id, seed, true, fb, level, uint16(id % 50), time, blk);
        string memory svg = _checkJson(d);
        string memory hexP = LibString.toMinimalHexStringNoPrefix(c_primeOf(level));
        if (bytes(hexP).length > 16) hexP = string.concat(hexP.slice(0, 7), "..", hexP.slice(bytes(hexP).length - 7));
        assertTrue(svg.contains(string.concat(">p = 0x", hexP, "</text>")), "the field prime");
        string memory dump = LibString.toHexStringNoPrefix(uint256(seed), 32);
        for (uint256 i = 0; i < 8; ++i) {
            assertTrue(svg.contains(string.concat(">", dump.slice(8 * i, 8 * i + 8), "</text>")), "the dump");
        }
    }

    // ------------------------------------------------------------------------------------------ gas

    /// Gas of one `tokenURI` call (an upper bound of what an `eth_call` spends, including the 21 000 intrinsic
    /// gas and the calldata), over all vectors: the worst case per tier, for sealed tokens, and overall. Written to
    /// snapshots/Renderer.json.
    function test_renderer_gas_perTierAndWorstCase() public {
        uint256[6] memory worst;
        uint256[6] memory least;
        uint256 worstSealed;
        uint256 worstAll;
        uint256 worstIndex;
        for (uint256 i = 0; i < vTokenId.length; ++i) {
            uint256 gas = _gasOf(_vector(i));
            if (gas > worstAll) (worstAll, worstIndex) = (gas, i);
            if (!vRevealed[i]) {
                if (gas > worstSealed) worstSealed = gas;
                continue;
            }
            uint256 tier = vTraits[i] & 0xff;
            if (gas > worst[tier]) worst[tier] = gas;
            if (least[tier] == 0 || gas < least[tier]) least[tier] = gas;
        }
        for (uint256 tier = 0; tier < 6; ++tier) {
            vm.snapshotValue(GROUP, string.concat("tokenURI ", NAME[0][tier], ", worst vector"), worst[tier]);
            vm.snapshotValue(GROUP, string.concat("tokenURI ", NAME[0][tier], ", lightest vector"), least[tier]);
        }
        vm.snapshotValue(GROUP, "tokenURI sealed, worst vector", worstSealed);
        vm.snapshotValue(GROUP, "tokenURI worst case", worstAll);
        console2.log("worst vector", worstIndex, worstAll);
        // far below any node's eth_call gas cap (the lowest common default is 50 million; some use 10 million)
        assertLt(worstAll, 2_000_000, "tokenURI gas");
    }

    /// Gas of the call alone (a STATICCALL whose return data is not copied), plus what a transaction or an
    /// `eth_call` adds on top: 21 000 and the calldata (260 bytes, at most 16 gas each).
    function _gasOf(IRenderer.TokenData memory d) internal view returns (uint256 used) {
        bytes memory data = abi.encodeCall(IRenderer.tokenURI, (d));
        address target = address(r);
        bool ok;
        assembly ("memory-safe") {
            used := gas()
            ok := staticcall(gas(), target, add(data, 0x20), mload(data), 0, 0)
            used := sub(used, gas())
        }
        assertTrue(ok);
        used += 21_000 + 16 * data.length;
    }

    /// A typical token of each tier (the first vector of the fixture's tier x readout block).
    function test_renderer_gas_typical() public {
        r.tokenURI(_vector(0));
        vm.snapshotGasLastCall(GROUP, "tokenURI sealed sample");
        r.tokenURI(_vector(1));
        vm.snapshotGasLastCall(GROUP, "tokenURI revealed sample (Slate, Bits)");
        r.contractURI();
        vm.snapshotGasLastCall(GROUP, "contractURI");
    }

    // ------------------------------------------------------------------------------------------ deployment

    function test_renderer_constructor_requiresThePrimeTable() public {
        assertEq(r.PRIMES(), primes);
        vm.expectRevert(Renderer.BadPrimes.selector);
        new Renderer(address(0));
        vm.expectRevert(Renderer.BadPrimes.selector);
        new Renderer(address(token));
        // not bound to a chain: the same contract on mainnet and on testnets
        vm.chainId(11155111);
        assertEq(new Renderer(primes).tokenURI(_vector(1)), r.tokenURI(_vector(1)));
    }

    /// Ownerless and immutable: three functions, no storage, and no opcode that could change anything.
    function test_renderer_isStatelessAndFitsTheCodeLimit() public {
        bytes memory code = address(r).code;
        assertLt(code.length, 24_576, "EIP-170");
        vm.snapshotValue(GROUP, "runtime code size", code.length);

        vm.record();
        r.tokenURI(_vector(1));
        r.tokenURI(_vector(0));
        r.contractURI();
        (bytes32[] memory reads, bytes32[] memory writes) = vm.accesses(address(r));
        assertEq(reads.length + writes.length, 0, "no storage access");

        // linear sweep over the code: no SLOAD/SSTORE/TLOAD/TSTORE, no call but STATICCALL-free code at all,
        // no CREATE, no SELFDESTRUCT, no LOG
        for (uint256 i = 0; i < code.length; ++i) {
            uint8 op = uint8(code[i]);
            if (op >= 0x60 && op <= 0x7f) {
                i += op - 0x5f;
                continue;
            }
            assertFalse(op == 0x54 || op == 0x55 || op == 0x5c || op == 0x5d, "storage opcode");
            assertFalse(
                op == 0xf0 || op == 0xf1 || op == 0xf2 || op == 0xf4 || op == 0xf5 || op == 0xfa, "call or create"
            );
            assertFalse(op == 0xff || (op >= 0xa0 && op <= 0xa4), "selfdestruct or log");
            // nothing newer than Cancun (MCOPY): the renderer does not need the Osaka opcode CLZ
            assertFalse(op == 0x1e, "CLZ");
        }
    }

    // ------------------------------------------------------------------------------------------ collection

    /// Through the real collection: sealed after the mint, revealed after the reveal, with the stored data.
    function test_renderer_throughTheCollection() public {
        renderer = MockRenderer(address(r));
        _deploy(PLAIN, 40, 40);
        _loadLocks();
        uint256 id = _mintNext();
        string memory svg = _svg(_json(c.tokenURI(id)));
        assertTrue(svg.contains(">#1</text>") && svg.contains(">40 bit, prime order</text>"));
        assertTrue(svg.contains(string.concat(">waits for block ", vm.toString(c.mintBlock(id) + 1), "</text>")));
        assertTrue(svg.contains(">sealed</text>"));
        _advance(12);
        _advance(12);
        c.reveal(id);
        (bytes32 seed,, bool fallbackSeed) = c.seedOf(id);
        assertFalse(fallbackSeed);
        string memory uri = c.tokenURI(id);
        IRenderer.TokenData memory d = IRenderer.TokenData({
            tokenId: id,
            seed: seed,
            revealed: true,
            fallbackSeed: false,
            level: c.levelOf(id),
            epoch: uint16(c.epochOf(id)),
            mintedAt: c.mintedAt(id),
            mintBlock: c.mintBlock(id)
        });
        assertEq(uri, r.tokenURI(d), "the collection passes its stored data");
        svg = _svg(_json(uri));
        assertTrue(svg.contains(string.concat(">blockhash ", vm.toString(c.mintBlock(id) + 1), "</text>")));
        assertTrue(svg.contains(string.concat(">", LibString.toHexStringNoPrefix(uint256(seed) >> 224, 4), "</text>")));
        assertEq(c.contractURI(), r.contractURI());
        assertEq(Collection(address(c)).RENDERER(), address(r));
    }

    // ------------------------------------------------------------------------------------------ samples

    /// Prints the contract's own output for a few vectors; tools/extract_renderer_samples.js turns the lines
    /// into art/terminal/onchain/*.svg and *.png. (`forge test --mt test_renderer_printSamples -vv`)
    function test_renderer_printSamples() public view {
        uint256[] memory picks = vm.parseJsonUintArray(fixture, ".samples");
        for (uint256 i = 0; i < picks.length; ++i) {
            console2.log(string.concat("SAMPLE ", vm.toString(picks[i]), " ", r.tokenURI(_vector(picks[i]))));
        }
    }
}
