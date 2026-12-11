// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Renderer} from "../../src/Renderer.sol";
import {IRenderer} from "../../src/interfaces/IRenderer.sol";
import {Test} from "forge-std/Test.sol";
import {SSTORE2} from "solady/utils/SSTORE2.sol";

/// Renderer: never reverts, bounded gas and size, for reachable and unreachable inputs.
contract AuditRendererTest is Test {
    Renderer internal r;
    bytes internal constant PREFIX = "data:application/json;base64,";

    function setUp() public {
        address primes = SSTORE2.write(vm.readFileBinary("data/primes.bin"));
        r = new Renderer(primes);
    }

    function _call(IRenderer.TokenData memory t) internal view returns (bool ok, uint256 len, uint256 gasUsed) {
        uint256 g = gasleft();
        bytes memory ret;
        (ok, ret) = address(r).staticcall(abi.encodeCall(IRenderer.tokenURI, (t)));
        gasUsed = g - gasleft();
        if (!ok) return (false, 0, gasUsed);
        string memory s = abi.decode(ret, (string));
        len = bytes(s).length;
        for (uint256 i = 0; i < PREFIX.length; ++i) {
            if (bytes(s)[i] != PREFIX[i]) return (false, len, gasUsed);
        }
        // ABI shape: offset, length, padded bytes, nothing else
        if (ret.length != 64 + ((len + 31) / 32) * 32) return (false, len, gasUsed);
    }

    /// Inputs the collection can produce.
    function testFuzz_audit_rendererReachableInputs(
        bytes32 seed,
        uint48 id,
        uint8 levelSeed,
        uint8 epoch,
        uint40 mintedAt,
        uint40 mintBlock,
        uint8 state
    ) public view {
        IRenderer.TokenData memory t = IRenderer.TokenData({
            tokenId: uint256(id) + 1,
            seed: state % 3 == 0 ? bytes32(0) : seed,
            revealed: state % 3 != 0,
            fallbackSeed: state % 3 == 2,
            level: uint16(40 + uint256(levelSeed) * 216 / 255),
            epoch: epoch,
            mintedAt: mintedAt,
            mintBlock: mintBlock
        });
        (bool ok, uint256 len, uint256 gasUsed) = _call(t);
        assertTrue(ok, "revert or malformed");
        assertLt(len, 40_000);
        assertLt(gasUsed, 3_000_000);
    }

    /// Anything at all (direct callers).
    function testFuzz_audit_rendererAnyInput(IRenderer.TokenData memory t) public view {
        (bool ok, uint256 len,) = _call(t);
        assertTrue(ok, "revert or malformed");
        assertLt(len, 41_000);
    }

    /// Worst cases by construction: dense seeds, every level, extreme numbers. Reports size and gas.
    function test_audit_rendererWorstCase() public {
        uint256 maxLen;
        uint256 maxGas;
        bytes32 worst;
        for (uint256 i = 0; i < 4000; ++i) {
            // bytes 8.. all ones (densest readouts), the eight trait bytes vary
            bytes32 seed = bytes32((uint256(keccak256(abi.encode(i))) << 192) | (type(uint256).max >> 64));
            IRenderer.TokenData memory t = IRenderer.TokenData({
                tokenId: type(uint48).max,
                seed: seed,
                revealed: true,
                fallbackSeed: false,
                level: 256,
                epoch: 253,
                mintedAt: type(uint40).max,
                mintBlock: type(uint40).max
            });
            (bool ok, uint256 len, uint256 gasUsed) = _call(t);
            assertTrue(ok);
            if (len > maxLen) {
                maxLen = len;
                worst = seed;
            }
            if (gasUsed > maxGas) maxGas = gasUsed;
        }
        emit log_named_uint("largest tokenURI (bytes)", maxLen);
        emit log_named_uint("largest gas", maxGas);
        emit log_named_bytes32("seed", worst);
        // SVG + JSON + URI written into one 64 KB reservation: URI = 16/9 SVG, JSON = 4/3 SVG
        uint256 svg = maxLen * 9 / 16;
        uint256 total = svg + svg * 4 / 3 + maxLen + 2000;
        emit log_named_uint("estimated working memory (bytes) of 65536 reserved", total);
        assertLt(total, 65536, "renderer would write past its reservation");
        for (uint16 level = 0; level <= 300; ++level) {
            IRenderer.TokenData memory t =
                IRenderer.TokenData(1, bytes32(uint256(level) << 240), level % 2 == 0, level % 3 == 0, level, 0, 0, 0);
            (bool ok,,) = _call(t);
            assertTrue(ok);
        }
        (bool ok2, bytes memory ret) = address(r).staticcall(abi.encodeCall(IRenderer.contractURI, ()));
        assertTrue(ok2 && ret.length > 64);
    }

    /// Gas of the largest screen found by the search above, measured alone.
    function test_audit_rendererWorstSeedGas() public {
        IRenderer.TokenData memory t = IRenderer.TokenData({
            tokenId: type(uint48).max,
            seed: 0xebfcf3ff58428b9effffffffffffffffffffffffffffffffffffffffffffffff,
            revealed: true,
            fallbackSeed: false,
            level: 256,
            epoch: 253,
            mintedAt: type(uint40).max,
            mintBlock: type(uint40).max
        });
        (bool ok, uint256 len, uint256 gasUsed) = _call(t);
        assertTrue(ok);
        emit log_named_uint("bytes", len);
        emit log_named_uint("gas (call + decode in the test)", gasUsed);
        assertLt(gasUsed, 3_000_000);
    }

    /// Prints sample URIs; the reviewer decoded them off-chain (base64 -> JSON -> base64 -> XML).
    function test_audit_rendererDump() public view {
        for (uint256 i = 0; i < 160; ++i) {
            bytes32 seed = keccak256(abi.encode("dump", i));
            if (i % 8 == 7) seed = bytes32((uint256(seed) << 192) | (type(uint256).max >> 64));
            IRenderer.TokenData memory t = IRenderer.TokenData({
                tokenId: i * i * 977 + 1,
                seed: i % 10 == 0 ? bytes32(0) : seed,
                revealed: i % 10 != 0,
                fallbackSeed: i % 10 == 5,
                level: uint16(40 + (i * 37) % 217),
                epoch: uint16(i % 40),
                mintedAt: uint64(1_800_000_000 + i * 86_399 * 31),
                mintBlock: uint64(20_000_000 + i)
            });
            console2Log(r.tokenURI(t));
        }
        console2Log(r.contractURI());
    }

    function console2Log(string memory s) internal view {
        // forge-std console
        (bool ok,) = address(0x000000000000000000636F6e736F6c652e6c6f67).staticcall(
            abi.encodeWithSignature("log(string)", string.concat("URI:", s))
        );
        ok;
    }
}
