// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Collection} from "../src/Collection.sol";
import {IRenderer} from "../src/interfaces/IRenderer.sol";
import {PlaceholderRenderer} from "../src/testnet/PlaceholderRenderer.sol";
import {Base} from "./utils/Base.sol";
import {Base64} from "solady/utils/Base64.sol";
import {LibString} from "solady/utils/LibString.sol";

/// The testnet placeholder renderer (SPEC 16 interface, SPEC 28.1, change K-2).
contract PlaceholderRendererTest is Base {
    using LibString for string;

    PlaceholderRenderer internal r;
    string internal constant JSON_PREFIX = "data:application/json;base64,";
    string internal constant SVG_PREFIX = "data:image/svg+xml;base64,";

    function setUp() public {
        _setUpWorld();
        vm.chainId(11155111);
        r = new PlaceholderRenderer();
    }

    function _data(uint256 id, bytes32 seed, bool revealed, bool fallbackSeed, uint16 level)
        internal
        pure
        returns (IRenderer.TokenData memory)
    {
        return IRenderer.TokenData({
            tokenId: id,
            seed: seed,
            revealed: revealed,
            fallbackSeed: fallbackSeed,
            level: level,
            epoch: 3,
            mintedAt: 1_800_000_000,
            mintBlock: 20_000_000
        });
    }

    function _json(string memory uri) internal pure returns (string memory) {
        assertTrue(uri.startsWith(JSON_PREFIX), "data URI with base64 JSON");
        return string(Base64.decode(uri.slice(bytes(JSON_PREFIX).length)));
    }

    function _svg(string memory json) internal pure returns (string memory) {
        string memory image = vm.parseJsonString(json, ".image");
        assertTrue(image.startsWith(SVG_PREFIX), "image is a base64 SVG data URI");
        return string(Base64.decode(image.slice(bytes(SVG_PREFIX).length)));
    }

    function test_placeholder_refusesMainnet() public {
        vm.chainId(1);
        vm.expectRevert(PlaceholderRenderer.MainnetForbidden.selector);
        new PlaceholderRenderer();
        vm.chainId(31337);
        assertTrue(new PlaceholderRenderer().IS_PLACEHOLDER());
    }

    function test_placeholder_revealedToken() public view {
        bytes32 seed = 0x00000000000000000000000000000000000000000000000000000000c0ffee01;
        string memory json = _json(r.tokenURI(_data(1016, seed, true, false, 52)));
        assertEq(vm.parseJsonString(json, ".name"), "PQuantum placeholder #1016");
        assertEq(vm.parseJsonUint(json, ".attributes[0].value"), 52);
        assertEq(vm.parseJsonString(json, ".attributes[0].trait_type"), "Level");
        assertEq(vm.parseJsonUint(json, ".attributes[1].value"), 3);
        assertEq(vm.parseJsonString(json, ".attributes[2].value"), "yes");
        string memory svg = _svg(json);
        assertTrue(svg.startsWith("<svg xmlns=\"http://www.w3.org/2000/svg\""));
        assertTrue(svg.endsWith("</svg>"));
        assertTrue(svg.contains("PLACEHOLDER"), "says what it is");
        assertTrue(svg.contains("#1016"), "token id");
        assertTrue(svg.contains("level 52 bits"), "level");
        assertTrue(
            svg.contains("seed 0x00000000000000000000000000000000000000000000000000000000c0ffee01"), "the whole seed"
        );
    }

    function test_placeholder_sealedAndFallback() public view {
        string memory json = _json(r.tokenURI(_data(7, bytes32(0), false, false, 40)));
        assertEq(vm.parseJsonString(json, ".attributes[2].value"), "no");
        string memory svg = _svg(json);
        assertTrue(svg.contains("seed sealed"));
        assertTrue(svg.contains("#7"));

        json = _json(r.tokenURI(_data(8, bytes32(uint256(1)), true, true, 40)));
        assertEq(vm.parseJsonString(json, ".attributes[2].value"), "fallback");
    }

    function test_placeholder_contractURI() public view {
        string memory json = _json(r.contractURI());
        assertTrue(vm.parseJsonString(json, ".name").contains("placeholder"));
    }

    /// SPEC 16: both views never revert, for any input, and depend on their arguments only.
    function testFuzz_placeholder_neverReverts(IRenderer.TokenData memory d) public view {
        string memory uri = r.tokenURI(d);
        string memory json = _json(uri);
        string memory svg = _svg(json);
        assertTrue(svg.contains(string.concat("#", LibString.toString(d.tokenId))));
        assertTrue(svg.contains(string.concat("level ", LibString.toString(uint256(d.level)), " bits")));
        assertEq(vm.parseJsonUint(json, ".attributes[0].value"), d.level);
        if (d.revealed) assertTrue(svg.contains(LibString.toHexString(uint256(d.seed), 32)));
        assertEq(r.tokenURI(d), uri, "same input, same output");
    }

    /// Through the collection, as deployed on a testnet: sealed, then revealed.
    function test_placeholder_throughTheCollection() public {
        vm.chainId(1); // the fixture locks are for chain id 1; only the renderer's constructor cares
        renderer = MockRendererLike(address(r));
        _deploy(PLAIN, 40, 40);
        _loadLocks();
        uint256 id = _mintNext();
        string memory svg = _svg(_json(c.tokenURI(id)));
        assertTrue(svg.contains("#1") && svg.contains("level 40 bits") && svg.contains("seed sealed"));
        _advance(12);
        _advance(12);
        c.reveal(id);
        (bytes32 seed,,) = c.seedOf(id);
        svg = _svg(_json(c.tokenURI(id)));
        assertTrue(svg.contains(LibString.toHexString(uint256(seed), 32)));
        assertEq(c.contractURI(), r.contractURI());
        assertEq(Collection(address(c)).RENDERER(), address(r));
    }
}

import {MockRenderer as MockRendererLike} from "./utils/Mocks.sol";
