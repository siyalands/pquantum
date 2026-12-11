// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Lock} from "../src/Lock.sol";
import {LockHarness} from "./utils/Harness.sol";
import {Test} from "forge-std/Test.sol";
import {FixedPointMathLib} from "solady/utils/FixedPointMathLib.sol";

/// Differential and property tests of the arithmetic in `Lock`:
///  * precomputed vectors from the Python reference (affine arithmetic; tools/gen_arith_vectors.py),
///  * fuzzing against an independent affine implementation written here,
///  * Miller-Rabin against a deterministic test with fixed bases and a hand-written exponentiation.
contract LockArithTest is Test {
    LockHarness internal lib;
    bytes internal primes;

    function setUp() public {
        lib = new LockHarness();
        primes = vm.readFileBinary("data/primes.bin");
    }

    function _prime(uint256 level) internal view returns (uint256 p) {
        bytes memory t = primes;
        assembly {
            p := mload(add(add(t, 32), mul(32, sub(level, 40))))
        }
    }

    // ------------------------------------------------------------------------------------------ prime table

    function test_primeTable_shape() public view {
        assertEq(primes.length, 6944);
        assertEq(sha256(primes), 0xbd363412b82711929f25d48947525ea5ed802c179c09defebedf507efe384954);
        assertEq(
            keccak256(abi.encodePacked(bytes1(0), primes)),
            0xe0f16b1a85d22e366bfff0b46e3cc30e42e723c7a54ce761c67ee3b2b6240ef3
        );
        for (uint256 level = 40; level <= 256; ++level) {
            uint256 p = _prime(level);
            assertEq(p >> (level - 1), 1, "exact bit length");
            assertEq(p & 3, 3, "p = 3 mod 4");
            assertTrue(lib.isPrime(p), "prime");
            // p + 1 + 2 sqrt(p) < 2^level: an order never needs more bits than its level
            uint256 s = FixedPointMathLib.sqrt(p) + 1;
            if (level < 256) assertLt(p + 1 + 2 * s, 1 << level);
            else assertLt(2 * s + 1, type(uint256).max - p);
        }
    }

    // ------------------------------------------------------------------------------------------ independent affine reference

    struct Pt {
        bool inf;
        uint256 x;
        uint256 y;
    }

    function _pow(uint256 b, uint256 e, uint256 m) internal pure returns (uint256 r) {
        r = 1 % m;
        b %= m;
        while (e != 0) {
            if (e & 1 == 1) r = mulmod(r, b, m);
            b = mulmod(b, b, m);
            e >>= 1;
        }
    }

    function _add(Pt memory a, Pt memory b, uint256 p) internal pure returns (Pt memory r) {
        if (a.inf) return b;
        if (b.inf) return a;
        uint256 lam;
        if (a.x == b.x) {
            if (addmod(a.y, b.y, p) == 0) return Pt(true, 0, 0);
            // (3 x^2 - 3) / (2 y)
            lam = mulmod(addmod(mulmod(3, mulmod(a.x, a.x, p), p), p - 3, p), _pow(mulmod(2, a.y, p), p - 2, p), p);
        } else {
            lam = mulmod(addmod(b.y, p - a.y, p), _pow(addmod(b.x, p - a.x, p), p - 2, p), p);
        }
        r.x = addmod(addmod(mulmod(lam, lam, p), p - a.x, p), p - b.x, p);
        r.y = addmod(mulmod(lam, addmod(a.x, p - r.x, p), p), p - a.y, p);
    }

    /// Right-to-left double-and-add (the library works left to right in Jacobian coordinates).
    function _mul(uint256 k, Pt memory g, uint256 p) internal pure returns (Pt memory r) {
        r = Pt(true, 0, 0);
        Pt memory q = g;
        while (k != 0) {
            if (k & 1 == 1) r = _add(r, q, p);
            q = _add(q, q, p);
            k >>= 1;
        }
    }

    function _onCurve(Pt memory a, uint256 b, uint256 p) internal pure returns (bool) {
        if (a.inf) return true;
        uint256 rhs = addmod(addmod(mulmod(a.x, mulmod(a.x, a.x, p), p), mulmod(p - 3, a.x, p), p), b, p);
        return mulmod(a.y, a.y, p) == rhs;
    }

    function _point(uint256 seed, uint256 b, uint256 p) internal pure returns (Pt memory g) {
        uint256 x = seed % p;
        while (true) {
            uint256 rhs = addmod(addmod(mulmod(x, mulmod(x, x, p), p), mulmod(p - 3, x, p), p), b, p);
            uint256 y = _pow(rhs, (p + 1) / 4, p);
            if (mulmod(y, y, p) == rhs) return Pt(false, x, seed >> 255 == 1 ? (p - y) % p : y);
            x = addmod(x, 1, p);
        }
        revert();
    }

    function _libMul(uint256 k, Pt memory g, uint256 p) internal view returns (Pt memory r) {
        (r.inf, r.x, r.y) = lib.mulAffine(k, g.x, g.y, p);
    }

    function _eq(Pt memory a, Pt memory b) internal pure returns (bool) {
        return a.inf == b.inf && (a.inf || (a.x == b.x && a.y == b.y));
    }

    // ------------------------------------------------------------------------------------------ scalar multiplication

    function test_mul_pythonVectors() public view {
        string memory json = vm.readFile("test/fixtures/arith.json");
        uint256[] memory p = vm.parseJsonUintArray(json, ".p");
        uint256[] memory gx = vm.parseJsonUintArray(json, ".gx");
        uint256[] memory gy = vm.parseJsonUintArray(json, ".gy");
        uint256[] memory k = vm.parseJsonUintArray(json, ".k");
        uint256[] memory rx = vm.parseJsonUintArray(json, ".rx");
        uint256[] memory ry = vm.parseJsonUintArray(json, ".ry");
        bool[] memory inf = vm.parseJsonBoolArray(json, ".inf");
        assertEq(p.length, vm.parseJsonUint(json, ".count"));
        assertGt(p.length, 1000);
        uint256 infinities;
        for (uint256 i = 0; i < p.length; ++i) {
            (bool gotInf, uint256 x, uint256 y) = lib.mulAffine(k[i], gx[i], gy[i], p[i]);
            assertEq(gotInf, inf[i], "infinity");
            if (!gotInf) {
                assertEq(x, rx[i], "x");
                assertEq(y, ry[i], "y");
                (uint256 X, uint256 Y, uint256 Z) = lib.mul(k[i], gx[i], gy[i], p[i]);
                assertTrue(lib.equalsAffine(X, Y, Z, rx[i], ry[i], p[i]));
                if (ry[i] != 0) assertFalse(lib.equalsAffine(X, Y, Z, rx[i], p[i] - ry[i], p[i]), "-R");
            } else {
                ++infinities;
            }
        }
        assertGt(infinities, 50, "the vectors exercise the point at infinity");
    }

    /// forge-config: default.fuzz.runs = 1500
    function testFuzz_mul_matchesAffineReference(
        uint256 levelSeed,
        uint256 bSeed,
        uint256 pointSeed,
        uint256 k,
        uint8 shape
    ) public view {
        uint256 level = bound(levelSeed, 40, 256);
        uint256 p = _prime(level);
        uint256 b = bound(bSeed, 0, p - 1);
        Pt memory g = _point(pointSeed, b, p);
        if (shape % 4 == 1) k >>= 256 - level;
        else if (shape % 4 == 2) k %= 64;
        else if (shape % 4 == 3) k >>= (k % 256);
        Pt memory want = _mul(k, g, p);
        Pt memory got = _libMul(k, g, p);
        assertTrue(_eq(got, want), "k*G");
        assertTrue(_onCurve(got, b, p), "on curve");
    }

    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_mul_isHomomorphic(uint256 levelSeed, uint256 bSeed, uint256 pointSeed, uint128 k1, uint128 k2)
        public
        view
    {
        uint256 p = _prime(bound(levelSeed, 40, 256));
        uint256 b = bound(bSeed, 0, p - 1);
        Pt memory g = _point(pointSeed, b, p);
        Pt memory sum = _add(_libMul(k1, g, p), _libMul(k2, g, p), p);
        assertTrue(_eq(sum, _libMul(uint256(k1) + k2, g, p)), "(k1 + k2) G");
        // k * (-G) = -(k * G)
        Pt memory neg = _libMul(k1, Pt(false, g.x, (p - g.y) % p), p);
        Pt memory pos = _libMul(k1, g, p);
        assertTrue(neg.inf == pos.inf && neg.x == pos.x && addmod(neg.y, pos.y, p) == 0, "negation");
    }

    function test_mul_edgeCases() public view {
        uint256 p = _prime(40);
        // (x0, 0) on y^2 = x^3 - 3x + b: a point of order 2
        uint256 x0 = 123456789;
        uint256 b = p - addmod(mulmod(x0, mulmod(x0, x0, p), p), mulmod(p - 3, x0, p), p);
        for (uint256 k = 0; k < 9; ++k) {
            (,, uint256 Z) = lib.mul(k, x0, 0, p);
            assertEq(Z == 0, k % 2 == 0, "order 2");
        }
        (uint256 X, uint256 Y, uint256 Z0) = lib.mul(0, x0, 5, p);
        assertEq(Z0, 0);
        assertFalse(lib.equalsAffine(X, Y, Z0, 0, 1, p), "infinity equals no affine point");
        b;
    }

    // ------------------------------------------------------------------------------------------ hash to curve

    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_hashToCurve(bytes32 root, uint256 levelSeed, uint8 tagSeed) public view {
        uint256 p = _prime(bound(levelSeed, 40, 256));
        bytes32 tag = tagSeed % 2 == 0 ? Lock.TAG_G : Lock.TAG_P;
        (uint256 b,) = lib.curveB(root, p);
        assertEq(b, uint256(keccak256(abi.encode(Lock.TAG_B, root))) % p);
        (uint256 x, uint256 y) = lib.hashToCurve(tag, root, b, p);
        assertTrue(x < p && y < p);
        assertTrue(_onCurve(Pt(false, x, y), b, p), "on curve");
        uint256 x0 = uint256(keccak256(abi.encode(tag, root))) % p;
        uint256 steps = addmod(x, p - x0, p);
        assertLt(steps, 64);
        // every skipped x has a non-residue right-hand side, and y is the principal root returned by MODEXP
        for (uint256 i = 0; i < steps; ++i) {
            uint256 xi = addmod(x0, i, p);
            uint256 rhs = addmod(addmod(mulmod(xi, mulmod(xi, xi, p), p), mulmod(p - 3, xi, p), p), b, p);
            assertEq(_pow(rhs, (p - 1) / 2, p), p - 1, "skipped x is a non-residue");
        }
        uint256 rhsX = addmod(addmod(mulmod(x, mulmod(x, x, p), p), mulmod(p - 3, x, p), p), b, p);
        assertEq(y, _pow(rhsX, (p + 1) / 4, p), "no sign normalisation");
    }

    function testFuzz_rootAndHashes(
        uint256 chainId,
        address collection,
        address miner,
        uint256 level,
        uint256 serial,
        uint256 counter,
        uint256 k
    ) public view {
        bytes32 root = lib.root(chainId, collection, miner, level, serial, counter);
        assertEq(root, keccak256(abi.encode(Lock.TAG_ROOT, chainId, collection, miner, level, serial, counter)));
        assertEq(lib.commitOf(root, k), keccak256(abi.encode(Lock.TAG_COMMIT, root, k)));
    }

    function test_bOk() public view {
        for (uint256 level = 40; level <= 256; level += 27) {
            uint256 p = _prime(level);
            assertFalse(lib.bOk(0, p));
            assertFalse(lib.bOk(2, p));
            assertFalse(lib.bOk(p - 2, p));
            assertTrue(lib.bOk(1, p));
            assertTrue(lib.bOk(3, p));
            assertTrue(lib.bOk(p - 1, p));
            assertTrue(lib.bOk(p - 3, p));
        }
    }

    function testFuzz_bOk(uint256 b, uint256 levelSeed) public view {
        uint256 p = _prime(bound(levelSeed, 40, 256));
        b = bound(b, 0, p - 1);
        // singular iff 4 a^3 + 27 b^2 = 27 (b^2 - 4) = 0
        bool singular = mulmod(27, addmod(mulmod(b, b, p), p - 4, p), p) == 0;
        assertEq(lib.bOk(b, p), !singular && b != 0);
    }

    function testFuzz_modexp(uint256 b, uint256 e, uint256 m) public view {
        m = bound(m, 2, type(uint256).max);
        assertEq(lib.modexp(b, e, m), _pow(b, e, m));
    }

    // ------------------------------------------------------------------------------------------ Miller-Rabin

    /// Deterministic for n < 3.3e24 (bases = the first 13 primes), hand-written exponentiation.
    function _isPrimeRef(uint256 n) internal pure returns (bool) {
        if (n < 2) return false;
        uint8[13] memory small = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41];
        for (uint256 i = 0; i < 13; ++i) {
            if (n % small[i] == 0) return n == small[i];
        }
        uint256 d = n - 1;
        uint256 s;
        while (d & 1 == 0) {
            d >>= 1;
            ++s;
        }
        for (uint256 i = 0; i < 13; ++i) {
            uint256 x = _pow(small[i], d, n);
            if (x == 1 || x == n - 1) continue;
            bool composite = true;
            for (uint256 j = 1; j < s; ++j) {
                x = mulmod(x, x, n);
                if (x == n - 1) {
                    composite = false;
                    break;
                }
            }
            if (composite) return false;
        }
        return true;
    }

    function test_isPrime_pythonVectors() public view {
        string memory json = vm.readFile("test/fixtures/mr.json");
        uint256[] memory n = vm.parseJsonUintArray(json, ".n");
        bool[] memory prime = vm.parseJsonBoolArray(json, ".prime");
        assertEq(n.length, vm.parseJsonUint(json, ".count"));
        assertGt(n.length, 800);
        uint256 primesSeen;
        for (uint256 i = 0; i < n.length; ++i) {
            assertEq(lib.isPrime(n[i]), prime[i], vm.toString(n[i]));
            if (prime[i]) ++primesSeen;
        }
        assertGt(primesSeen, 300);
    }

    function test_isPrime_small() public view {
        for (uint256 n = 0; n < 2000; ++n) {
            bool want = n > 1;
            for (uint256 d = 2; d * d <= n; ++d) {
                if (n % d == 0) {
                    want = false;
                    break;
                }
            }
            assertEq(lib.isPrime(n), want, vm.toString(n));
        }
    }

    /// forge-config: default.fuzz.runs = 2000
    function testFuzz_isPrime_matchesDeterministic(uint80 raw, uint8 shape) public view {
        uint256 n = raw;
        if (shape % 4 == 1) {
            n |= 1;
        } else if (shape % 4 == 2) {
            n = (uint256(uint40(raw)) | 1) * ((raw >> 40) | 1); // product of two odd factors
        } else if (shape % 4 == 3) {
            // walk up to the next prime: positives for the comparison
            n |= 1;
            for (uint256 i = 0; i < 400 && !_isPrimeRef(n); ++i) {
                n += 2;
            }
        }
        assertEq(lib.isPrime(n), _isPrimeRef(n));
    }

    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_isPrime_rejectsProducts(uint128 a, uint128 b) public view {
        vm.assume(a > 1 && b > 1);
        assertFalse(lib.isPrime(uint256(a) * b));
    }

    function testFuzz_mrBase_range(uint256 n, uint8 i) public view {
        n = bound(n, 5, type(uint256).max);
        uint256 a = lib.mrBase(n, i);
        assertEq(a, 2 + uint256(keccak256(abi.encode(Lock.TAG_MR, n, uint256(i)))) % (n - 3));
        assertTrue(a >= 2 && a <= n - 2);
    }

    // ------------------------------------------------------------------------------------------ order shape

    /// floor(2 sqrt(p)): the Hasse bound on |n - (p + 1)|.
    function _hasseBound(uint256 p) internal pure returns (uint256) {
        uint256 s = FixedPointMathLib.sqrt(p);
        return 2 * s + (s * s + s < p ? 1 : 0);
    }

    function _shapeRef(uint256 n, uint256 p) internal view returns (bool) {
        if (n % 2 == 0 || n == p) return false;
        uint256 t = n > p + 1 ? n - (p + 1) : p + 1 - n;
        if (t > _hasseBound(p)) return false;
        for (uint256 i = 1; i <= 32; ++i) {
            if (lib.modexp(p, i, n) == 1) return false;
        }
        return true;
    }

    /// forge-config: default.fuzz.runs = 2000
    function testFuzz_orderShape(uint256 levelSeed, uint256 offset, bool above, uint8 shape) public view {
        uint256 p = _prime(bound(levelSeed, 40, 256));
        uint256 w = _hasseBound(p);
        uint256 n;
        if (shape % 3 == 0) {
            offset = bound(offset, 0, 2 * w + 4); // around the interval, both inside and outside
            n = above ? p + 1 + offset : p + 1 - offset;
            if (above && n < p) n = type(uint256).max; // wrapped (only possible at 256 bits)
        } else if (shape % 3 == 1) {
            offset = bound(offset, 0, 6); // right at the edges
            n = above ? p + 1 + w + 3 - offset : p + 1 - w - 3 + offset;
            if (above && n < p) n = type(uint256).max;
        } else {
            n = offset; // anything
        }
        if (n < 3) n = 3;
        assertEq(lib.orderShapeOk(n, p), _shapeRef(n, p));
    }

    function test_orderShape_edges() public view {
        for (uint256 level = 40; level <= 256; ++level) {
            uint256 p = _prime(level);
            uint256 w = _hasseBound(p);
            assertFalse(lib.orderShapeOk(p, p), "anomalous");
            assertFalse(lib.orderShapeOk(p + 1, p), "even / supersingular");
            // the first n beyond each end of the interval is rejected whatever its parity
            assertFalse(lib.orderShapeOk(p + 1 - w - 1, p));
            assertFalse(lib.orderShapeOk(p + 1 - w - 2, p));
            if (level < 256) {
                assertFalse(lib.orderShapeOk(p + 1 + w + 1, p));
                assertFalse(lib.orderShapeOk(p + 1 + w + 2, p));
            }
            assertFalse(lib.orderShapeOk(1, p));
            assertFalse(lib.orderShapeOk(type(uint256).max, p));
        }
    }
}
