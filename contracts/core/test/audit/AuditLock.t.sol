// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ICollection} from "../../src/interfaces/ICollection.sol";
import {Lock} from "../../src/Lock.sol";
import {Base} from "../utils/Base.sol";
import {LockHarness} from "../utils/Harness.sol";

/// Independent review tests for Lock.sol and the lock path of Collection.mint (audit, core).
contract AuditLockTest is Base {
    LockHarness internal h;

    struct Pt {
        bool inf;
        uint256 x;
        uint256 y;
    }

    function setUp() public {
        _setUpWorld();
        _deploy(PLAIN, 40, 40);
        _loadLocks();
        h = new LockHarness();
    }

    // ------------------------------------------------------------------ independent affine arithmetic

    function _inv(uint256 a, uint256 p) internal view returns (uint256) {
        return h.modexp(a, p - 2, p);
    }

    function _add(Pt memory a, Pt memory b, uint256 p) internal view returns (Pt memory r) {
        if (a.inf) return b;
        if (b.inf) return a;
        uint256 l;
        if (a.x == b.x) {
            if (addmod(a.y, b.y, p) == 0) {
                r.inf = true;
                return r;
            }
            // (3x^2 - 3) / 2y
            l = mulmod(addmod(mulmod(3, mulmod(a.x, a.x, p), p), p - 3, p), _inv(mulmod(2, a.y, p), p), p);
        } else {
            l = mulmod(addmod(b.y, p - a.y, p), _inv(addmod(b.x, p - a.x, p), p), p);
        }
        r.x = addmod(mulmod(l, l, p), p - addmod(a.x, b.x, p), p);
        r.y = addmod(mulmod(l, addmod(a.x, p - r.x, p), p), p - a.y, p);
    }

    /// right-to-left binary, affine: a different algorithm from the contract's
    function _mulRef(uint256 k, Pt memory g, uint256 p) internal view returns (Pt memory r) {
        r.inf = true;
        Pt memory q = g;
        while (k != 0) {
            if (k & 1 == 1) r = _add(r, q, p);
            q = _add(q, q, p);
            k >>= 1;
        }
    }

    function _mulLock(uint256 k, Pt memory g, uint256 p) internal view returns (Pt memory r) {
        (r.inf, r.x, r.y) = h.mulAffine(k, g.x, g.y, p);
    }

    function _eq(Pt memory a, Pt memory b) internal pure returns (bool) {
        if (a.inf || b.inf) return a.inf == b.inf;
        return a.x == b.x && a.y == b.y;
    }

    function _curve(uint256 levelSeed, bytes32 root) internal view returns (uint256 p, uint256 b, Pt memory g, bool ok) {
        uint16 level = uint16(bound(levelSeed, 40, 256));
        p = c.primeOf(level);
        (b, ok) = h.curveB(root, p);
        if (!ok) return (p, b, g, false);
        (g.x, g.y) = h.hashToCurve(Lock.TAG_G, root, b, p);
    }

    // ------------------------------------------------------------------ arithmetic

    /// forge-config: default.fuzz.runs = 400
    function testFuzz_audit_mulMatchesAffineReference(uint256 levelSeed, bytes32 root, uint256 k) public view {
        (uint256 p,, Pt memory g, bool ok) = _curve(levelSeed, root);
        vm.assume(ok);
        // on-curve sanity of the derived point
        assertLt(g.x, p);
        assertLt(g.y, p);
        Pt memory a = _mulLock(k, g, p);
        Pt memory r = _mulRef(k, g, p);
        assertTrue(_eq(a, r), "mul differs from affine reference");
    }

    /// forge-config: default.fuzz.runs = 200
    function testFuzz_audit_mulAt256Bits(bytes32 root, uint256 k1, uint256 k2) public view {
        (uint256 p,, Pt memory g, bool ok) = _curve(256, root);
        vm.assume(ok);
        k1 >>= 1;
        k2 >>= 1; // k1 + k2 does not overflow
        Pt memory s = _add(_mulLock(k1, g, p), _mulLock(k2, g, p), p);
        assertTrue(_eq(s, _mulLock(k1 + k2, g, p)), "not additive at 256 bits");
        assertTrue(_eq(_mulLock(k1, g, p), _mulRef(k1, g, p)), "256-bit mul differs");
    }

    /// k near the group order: the accumulator meets G (k = n + 1) and -G (k = n) in the last step.
    function test_audit_mulAroundTheOrder() public view {
        for (uint256 i = 0; i < 200; i += 7) {
            Fix memory f = locks[i];
            (uint256 p,, uint256 gx, uint256 gy,,) = c.lockOf(f.miner, f.level, f.serial, f.counter);
            Pt memory g = Pt(false, gx, gy);
            assertTrue(_mulLock(0, g, p).inf, "0*G");
            assertTrue(_eq(_mulLock(1, g, p), g), "1*G");
            assertTrue(_mulLock(f.n, g, p).inf, "n*G");
            assertTrue(_eq(_mulLock(f.n + 1, g, p), g), "(n+1)*G");
            Pt memory neg = Pt(false, gx, p - gy);
            assertTrue(_eq(_mulLock(f.n - 1, g, p), neg), "(n-1)*G");
            assertTrue(_mulLock(2 * f.n, g, p).inf, "2n*G");
            assertTrue(_eq(_mulLock(2 * f.n + 2, g, p), _add(g, g, p)), "(2n+2)*G");
            assertTrue(_eq(_mulLock(f.n + 2, g, p), _add(g, g, p)), "(n+2)*G");
        }
    }

    /// A point with y = 0 (order 2) on y^2 = x^3 - 3x + b, at every level.
    function test_audit_mulOrderTwoPoint() public view {
        for (uint16 level = 40; level <= 256; level += 9) {
            uint256 p = c.primeOf(level);
            uint256 x = uint256(keccak256(abi.encode("x", level))) % p;
            // rhs(x) = 0 by construction of b; the arithmetic never needs b
            (uint256 X, uint256 Y, uint256 Z) = h.mul(1, x, 0, p);
            assertTrue(Z != 0 && X == x && Y == 0);
            (,, Z) = h.mul(2, x, 0, p);
            assertEq(Z, 0, "2*T");
            (X, Y, Z) = h.mul(3, x, 0, p);
            assertTrue(h.equalsAffine(X, Y, Z, x, 0, p), "3*T");
            (,, Z) = h.mul(type(uint256).max - 1, x, 0, p);
            assertEq(Z, 0, "even*T");
            (X, Y, Z) = h.mul(type(uint256).max, x, 0, p);
            assertTrue(h.equalsAffine(X, Y, Z, x, 0, p), "odd*T");
        }
    }

    // ------------------------------------------------------------------ order checks

    function test_audit_orderShapeAt256BitsNoOverflow() public view {
        uint256 p = c.primeOf(256);
        assertFalse(h.orderShapeOk(type(uint256).max, p)); // odd, far outside Hasse for this p or inside?
        assertFalse(h.orderShapeOk(p, p));
        assertFalse(h.orderShapeOk(p + 1, p));
        assertFalse(h.orderShapeOk(1, p));
        assertFalse(h.orderShapeOk(3, p));
        assertFalse(h.orderShapeOk(0, p));
        // exact Hasse edge: t = floor(2 sqrt p) accepted (shape only), t + 2 rejected
        uint256 r = _isqrt4(p);
        uint256 nIn = p + 1 + r;
        uint256 nOut = p + 1 + r + 1;
        if (nIn & 1 == 0) nIn -= 1;
        if (nOut & 1 == 0) nOut += 1;
        // embedding degree may reject nIn, so only assert that nOut is rejected in both directions
        assertFalse(h.orderShapeOk(nOut, p));
        assertFalse(h.orderShapeOk(p + 1 - (nOut - p - 1), p));
    }

    /// Hasse check equals t^2 <= 4p exactly, on small numbers by brute force.
    function testFuzz_audit_hasseExact(uint256 levelSeed, uint256 off, bool up) public view {
        uint256 p = c.primeOf(uint16(bound(levelSeed, 40, 120)));
        uint256 r = _isqrt4(p);
        off = bound(off, 0, r + 1000);
        uint256 n = up ? p + 1 + off : p + 1 - off;
        vm.assume(n & 1 == 1 && n != p);
        bool expected = off * off <= 4 * p;
        bool got = h.orderShapeOk(n, p);
        // orderShapeOk also applies the embedding-degree test: it may only be stricter
        if (!expected) assertFalse(got);
        if (got) assertTrue(expected);
    }

    function _isqrt4(uint256 p) internal pure returns (uint256 r) {
        // floor(sqrt(4p)) = floor(2 sqrt p) for p < 2^254, else computed on p and doubled conservatively
        if (p >> 254 == 0) return _isqrt(4 * p);
        uint256 s = _isqrt(p);
        r = 2 * s;
        // 4p >= (2s+1)^2 ?  <=>  p >= s^2 + s + 1 (integers)
        if (p - s * s > s) r += 1;
    }

    function _isqrt(uint256 a) internal pure returns (uint256 x) {
        if (a == 0) return 0;
        x = a;
        uint256 y = (x >> 1) + 1;
        while (y < x) {
            x = y;
            y = (x + a / x) >> 1;
        }
    }

    /// Known strong pseudoprimes and Carmichael numbers must be rejected by the hashed-base test.
    function test_audit_isPrimeRejectsKnownPseudoprimes() public view {
        uint256[12] memory bad = [
            uint256(3215031751), // spsp(2,3,5,7)
            2152302898747, // spsp(2..11)
            3474749660383, // spsp(2..13)
            341550071728321, // spsp(2..17)
            3825123056546413051, // spsp(2..23)
            318665857834031151167461, // spsp(first 12 primes)
            3317044064679887385961981, // spsp(first 13 primes)
            561,
            1105,
            41041,
            825265,
            321197185
        ];
        for (uint256 i = 0; i < bad.length; ++i) {
            assertFalse(h.isPrime(bad[i]), "pseudoprime accepted");
        }
        // Arnault's 397-digit number does not fit; squares and prime powers of table primes instead
        for (uint16 level = 40; level <= 120; level += 11) {
            uint256 p = c.primeOf(level);
            assertTrue(h.isPrime(p), "table prime rejected");
            assertFalse(h.isPrime(p * p), "square accepted");
            assertFalse(h.isPrime(p * (2 * p - 1)), "p(2p-1) accepted");
        }
        for (uint16 level = 129; level <= 256; level += 13) {
            assertTrue(h.isPrime(c.primeOf(level)), "table prime rejected");
        }
    }

    // ------------------------------------------------------------------ solution variants (mint)

    function _try(address miner, Fix memory f, uint16 level, uint64 serial, uint64 counter, uint256 n, uint256 k)
        internal
        returns (bool ok, bytes memory ret)
    {
        uint256 price = c.mintPrice();
        vm.deal(miner, miner.balance + price);
        vm.prank(miner);
        (ok, ret) = address(c).call{value: price}(abi.encodeCall(ICollection.mint, (level, serial, counter, n, k)));
        f;
    }

    /// Every way of presenting a known solution other than the exact one fails; the exact one works after.
    function test_audit_noMintWithoutTheExactSolution() public {
        _advance(5000);
        Fix memory f = locks[0];
        uint256 p = c.primeOf(f.level);
        bool ok;
        // k variants
        (ok,) = _try(f.miner, f, f.level, f.serial, f.counter, f.n, 0);
        assertFalse(ok, "k = 0");
        (ok,) = _try(f.miner, f, f.level, f.serial, f.counter, f.n, f.n);
        assertFalse(ok, "k = n");
        (ok,) = _try(f.miner, f, f.level, f.serial, f.counter, f.n, f.k + f.n);
        assertFalse(ok, "k + n");
        (ok,) = _try(f.miner, f, f.level, f.serial, f.counter, f.n, f.n - f.k);
        assertFalse(ok, "n - k");
        (ok,) = _try(f.miner, f, f.level, f.serial, f.counter, f.n, f.k + 1);
        assertFalse(ok, "k + 1");
        // n variants with the right k
        (ok,) = _try(f.miner, f, f.level, f.serial, f.counter, p, f.k);
        assertFalse(ok, "n = p");
        (ok,) = _try(f.miner, f, f.level, f.serial, f.counter, 2 * f.n, f.k);
        assertFalse(ok, "2n");
        (ok,) = _try(f.miner, f, f.level, f.serial, f.counter, 3 * f.n, f.k);
        assertFalse(ok, "3n");
        (ok,) = _try(f.miner, f, f.level, f.serial, f.counter, f.n + 2, f.k);
        assertFalse(ok, "n + 2");
        (ok,) = _try(f.miner, f, f.level, f.serial, f.counter, 1, f.k);
        assertFalse(ok, "n = 1");
        (ok,) = _try(f.miner, f, f.level, f.serial, f.counter, 0, f.k);
        assertFalse(ok, "n = 0");
        // binding
        (ok,) = _try(address(0xBEEF), f, f.level, f.serial, f.counter, f.n, f.k);
        assertFalse(ok, "other sender");
        (ok,) = _try(f.miner, f, f.level, f.serial + 1000, f.counter, f.n, f.k);
        assertFalse(ok, "other serial");
        (ok,) = _try(f.miner, f, f.level, f.serial, f.counter + 1, f.n, f.k);
        assertFalse(ok, "other counter");
        (ok,) = _try(f.miner, f, f.level + 1, f.serial, f.counter, f.n, f.k);
        assertFalse(ok, "other level");
        vm.chainId(11155111);
        (ok,) = _try(f.miner, f, f.level, f.serial, f.counter, f.n, f.k);
        assertFalse(ok, "other chain");
        vm.chainId(1);
        // same code and storage at another address: a different collection
        address other = address(0xC0118);
        vm.etch(other, address(c).code);
        vm.copyStorage(address(c), other);
        {
            uint256 price = c.mintPrice();
            vm.deal(f.miner, price);
            vm.prank(f.miner);
            (ok,) = other.call{value: price}(abi.encodeCall(ICollection.mint, (f.level, f.serial, f.counter, f.n, f.k)));
            assertFalse(ok, "other collection");
        }
        assertEq(c.totalMinted(), 0);
        // the failed attempts left the serial free
        assertFalse(c.serialUsed(f.miner, f.serial));
        bytes memory ret;
        (ok, ret) = _try(f.miner, f, f.level, f.serial, f.counter, f.n, f.k);
        assertTrue(ok, "exact solution");
        assertEq(c.totalMinted(), 1);
        // replay
        _advance(5000);
        (ok, ret) = _try(f.miner, f, f.level, f.serial, f.counter, f.n, f.k);
        assertFalse(ok);
        assertEq(bytes4(ret), ICollection.SerialUsed.selector);
    }

    /// The upper bits of the uint64 serial select the storage word; serials 2^8 apart do not collide.
    function test_audit_serialBitmapNoAliasing() public {
        Fix memory a = locks[0];
        _advance(5000);
        _mintAs(a);
        assertTrue(c.serialUsed(a.miner, a.serial));
        assertFalse(c.serialUsed(a.miner, a.serial + 256));
        assertFalse(c.serialUsed(a.miner, a.serial + (1 << 32)));
        assertFalse(c.serialUsed(a.miner, type(uint64).max));
        assertFalse(c.serialUsed(address(uint160(a.miner) + 1), a.serial));
    }

    /// Curve b in {0, 2, p-2} and the status order of Lock.check.
    function test_audit_singularCurvesRejected() public view {
        uint256 p = c.primeOf(64);
        assertFalse(h.bOk(0, p));
        assertFalse(h.bOk(2, p));
        assertFalse(h.bOk(p - 2, p));
        assertTrue(h.bOk(1, p));
        assertTrue(h.bOk(p - 1, p));
        assertTrue(h.bOk(3, p));
    }

    /// Lock check gas at 256 bits stays far below the 2^24 transaction gas cap (EIP-7825).
    function test_audit_checkGasAt256() public {
        uint256 p = c.primeOf(256);
        // a prime in the Hasse interval is needed to reach the two scalar multiplications; search one
        uint256 n = p + 2;
        bytes32 root = keccak256("gas");
        while (!(h.orderShapeOk(n, p) && h.isPrime(n))) n += 2;
        uint256 g0 = gasleft();
        Lock.Status s = h.check(p, root, n, 12345);
        uint256 used = g0 - gasleft();
        emit log_named_uint("Lock.check gas at 256 bits (fails at n*G != O after one full scalar mul)", used);
        assertTrue(s == Lock.Status.BadOrder);
        assertLt(used * 2, 4_000_000);
    }
}
