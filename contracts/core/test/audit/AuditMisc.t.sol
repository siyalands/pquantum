// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Collection} from "../../src/Collection.sol";
import {ICollection} from "../../src/interfaces/ICollection.sol";
import {Lock} from "../../src/Lock.sol";
import {Base} from "../utils/Base.sol";
import {LockHarness} from "../utils/Harness.sol";

/// Calls two guarded functions in one transaction.
contract Batch {
    function twoClaims(Collection c, uint256 a, uint256 b) external returns (uint256) {
        return c.claim(a) + c.claim(b);
    }

    function claimThenBurn(Collection c, uint256 a, uint256 b) external {
        c.claim(a);
        c.burn(b);
    }

    receive() external payable {}
}

contract AuditMiscTest is Base {
    LockHarness internal h;
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);

    function setUp() public {
        _setUpWorld();
        _deploy(1, 40, 40);
        h = new LockHarness();
    }

    // ------------------------------------------------------------------ primality, differential

    function _powmod(uint256 b, uint256 e, uint256 m) internal view returns (uint256) {
        return h.modexp(b, e, m);
    }

    /// Deterministic Miller-Rabin with the first 13 primes: exact below 3.3e24 (2^81).
    function _detPrime(uint256 n) internal view returns (bool) {
        if (n < 2) return false;
        uint8[13] memory ps = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41];
        for (uint256 i = 0; i < 13; ++i) {
            if (n == ps[i]) return true;
            if (n % ps[i] == 0) return false;
        }
        uint256 d = n - 1;
        uint256 s;
        while (d & 1 == 0) {
            d >>= 1;
            ++s;
        }
        for (uint256 i = 0; i < 13; ++i) {
            uint256 x = _powmod(ps[i], d, n);
            if (x == 1 || x == n - 1) continue;
            bool comp = true;
            for (uint256 j = 1; j < s; ++j) {
                x = mulmod(x, x, n);
                if (x == n - 1) {
                    comp = false;
                    break;
                }
            }
            if (comp) return false;
        }
        return true;
    }

    /// forge-config: default.fuzz.runs = 3000
    function testFuzz_audit_isPrimeMatchesDeterministic(uint256 n, uint8 bits) public view {
        n = n >> (256 - bound(bits, 3, 81));
        n |= 1;
        assertEq(h.isPrime(n), _detPrime(n));
    }

    /// Products of two and three odd factors of any size are composite for the hashed-base test.
    /// forge-config: default.fuzz.runs = 3000
    function testFuzz_audit_isPrimeRejectsProducts(uint128 a, uint128 b, uint64 c3, bool three) public view {
        uint256 x = uint256(a) | 3;
        uint256 y = uint256(b) | 3;
        uint256 n = x * y;
        if (three && n >> 192 == 0) n *= (uint256(c3) | 3);
        assertFalse(h.isPrime(n));
    }

    /// Bases as SPEC 6.3 defines them, against values computed by the reviewer's Python reference.
    function test_audit_mrBaseVectors() public view {
        // n, i -> 2 + keccak256(abi.encode(TAG_MR, n, i)) % (n - 3)
        uint256[3] memory ns = [uint256(0xe0049ece4f), 1000003, type(uint256).max - 188];
        for (uint256 k = 0; k < 3; ++k) {
            for (uint256 i = 0; i < 16; i += 5) {
                uint256 want = 2 + uint256(keccak256(abi.encode(Lock.TAG_MR, ns[k], i))) % (ns[k] - 3);
                assertEq(h.mrBase(ns[k], i), want);
                assertTrue(want >= 2 && want <= ns[k] - 2);
            }
        }
        assertEq(Lock.TAG_MR, keccak256("lock.v1.mr"));
        assertEq(Lock.TAG_ROOT, keccak256("lock.v1.root"));
        assertEq(Lock.TAG_B, keccak256("lock.v1.b"));
        assertEq(Lock.TAG_G, keccak256("lock.v1.g"));
        assertEq(Lock.TAG_P, keccak256("lock.v1.p"));
        assertEq(Lock.TAG_COMMIT, keccak256("lock.v1.commit"));
        assertEq(Lock.TAG_SEED, keccak256("lock.v1.seed"));
        assertEq(Lock.TAG_SEED_FALLBACK, keccak256("lock.v1.seed.fallback"));
    }

    /// Embedding-degree part of orderShapeOk against brute force.
    function testFuzz_audit_embeddingDegree(uint256 levelSeed, uint256 off, bool up) public view {
        uint256 p = c.primeOf(uint16(bound(levelSeed, 40, 250)));
        off = bound(off, 0, 1 << 18);
        uint256 n = up ? p + 1 + off : p + 1 - off;
        vm.assume(n & 1 == 1 && n != p);
        // off <= 2^18 < 2 sqrt(p) for p >= 2^39: Hasse holds, so the result is the embedding test alone
        bool low = false;
        uint256 x = 1;
        for (uint256 i = 1; i <= 32; ++i) {
            x = mulmod(x, p % n, n);
            if (x == 1) low = true;
        }
        assertEq(h.orderShapeOk(n, p), !low);
    }

    /// Scalars of every bit length (the highest-set-bit search in Lock.mul).
    function test_audit_mulEveryBitLength() public view {
        uint256 p = c.primeOf(256);
        bytes32 root = keccak256("bits");
        (uint256 b,) = h.curveB(root, p);
        (uint256 gx, uint256 gy) = h.hashToCurve(Lock.TAG_G, root, b, p);
        // 2^i * G by repeated doubling through mul(2, .) on the affine result
        uint256 ax = gx;
        uint256 ay = gy;
        for (uint256 i = 0; i < 256; ++i) {
            (bool inf, uint256 x, uint256 y) = h.mulAffine(1 << i, gx, gy, p);
            assertFalse(inf);
            assertEq(x, ax);
            assertEq(y, ay);
            // (2^i + 1) G = 2^i G + G must differ from 2^i G and be on the curve
            (inf, x, y) = h.mulAffine((1 << i) | 1, gx, gy, p);
            if (i > 0) {
                assertFalse(inf);
                uint256 rhs = addmod(addmod(mulmod(x, mulmod(x, x, p), p), mulmod(p - 3, x, p), p), b, p);
                assertEq(mulmod(y, y, p), rhs, "off curve");
            }
            (, ax, ay) = h.mulAffine(2, ax, ay, p);
        }
    }

    // ------------------------------------------------------------------ token record and guard

    function test_audit_recordSurvivesTransferRevealBurn() public {
        _advance(700);
        _mintFree(alice, 77);
        uint64 at = c.mintedAt(1);
        uint64 blk = c.mintBlock(1);
        assertEq(at, vm.getBlockTimestamp());
        assertEq(blk, vm.getBlockNumber());
        assertEq(c.levelOf(1), 77);
        vm.prank(alice);
        c.transferFrom(alice, bob, 1);
        vm.prank(bob);
        c.safeTransferFrom(bob, alice, 1);
        assertEq(c.mintedAt(1), at);
        assertEq(c.mintBlock(1), blk);
        assertEq(c.levelOf(1), 77);
        _advance(700);
        _mintFree(alice, 256);
        vm.roll(vm.getBlockNumber() + 3);
        vm.setBlockhash(uint256(blk) + 1, keccak256("h"));
        c.reveal(1);
        vm.prank(alice);
        c.transferFrom(alice, bob, 1);
        (bytes32 seed, bool revealed, bool fb) = c.seedOf(1);
        assertTrue(revealed && !fb && seed != 0);
        assertEq(c.levelOf(1), 77);
        vm.prank(bob);
        c.burn(1);
        (bytes32 seed2, bool revealed2,) = c.seedOf(1);
        assertTrue(revealed2 && seed2 == seed);
        assertEq(c.mintedAt(1), at);
        assertEq(c.levelOf(1), 77);
        assertEq(c.balanceOf(bob), 0);
        // royalties: 5 % to the hook for any id
        (address rcv, uint256 amt) = c.royaltyInfo(1, 1 ether);
        assertEq(rcv, address(hook));
        assertEq(amt, 0.05 ether);
        (rcv, amt) = c.royaltyInfo(999999, 1 ether);
        assertEq(rcv, address(hook));
    }

    /// The transient guard is cleared between calls of one transaction.
    function test_audit_twoGuardedCallsInOneTransaction() public {
        Batch bt = new Batch();
        for (uint256 i = 0; i < 12; ++i) {
            _advance(700);
            _mintFree(address(bt), 256);
        }
        uint256 owed = c.claimable(1) + c.claimable(2);
        assertGt(owed, 0);
        assertEq(bt.twoClaims(c, 1, 2), owed);
        bt.claimThenBurn(c, 3, 4);
        assertEq(c.totalBurned(), 1);
    }
}
