// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Collection} from "../../src/Collection.sol";
import {Lock} from "../../src/Lock.sol";

/// Test-only variants of the lock check. Everything else is the production code.
///   mode 0  the real check (identical to Collection)
///   mode 1  no check at all: any (n, k) is accepted; the commit is still H(TAG_COMMIT, root, k).
///           Used for controller / economy tests at levels and counts no test can solve.
///   mode 2  the real check is executed in full, but a BadSolution result is tolerated.
///           Used only to measure gas at levels whose discrete log cannot be solved in a test run.
contract CollectionHarness is Collection {
    uint8 public mode;

    constructor(
        string memory name_,
        string memory symbol_,
        address primes,
        address renderer,
        address token,
        address hook,
        uint16 startBits,
        uint16 launchBits,
        uint64 mintStart,
        uint8 mode_
    ) Collection(name_, symbol_, primes, renderer, token, hook, startBits, launchBits, mintStart) {
        mode = mode_;
    }

    function _checkLock(address miner, uint256 level, uint256 serial, uint256 counter, uint256 n, uint256 k)
        internal
        view
        override
        returns (bytes32 commit)
    {
        uint8 m = mode;
        if (m == 0) return super._checkLock(miner, level, serial, counter, n, k);
        bytes32 root = Lock.root(block.chainid, address(this), miner, level, serial, counter);
        require(m <= 2, "harness mode");
        if (m == 2) {
            Lock.Status status = Lock.check(primeOf(uint16(level)), root, n, k);
            if (status == Lock.Status.BadCurve) revert BadCurve();
            if (status == Lock.Status.BadOrder) revert BadOrder();
        }
        return Lock.commitOf(root, k);
    }

    function exposedCurrentLevel(uint256 storedLevel, uint256 lastMintTime, uint256 e, uint256 t)
        external
        view
        returns (uint256)
    {
        return _currentLevel(storedLevel, lastMintTime, e, t);
    }
}

/// Exposes the internal library for direct tests.
contract LockHarness {
    function root(uint256 chainId, address collection, address miner, uint256 level, uint256 serial, uint256 counter)
        external
        pure
        returns (bytes32)
    {
        return Lock.root(chainId, collection, miner, level, serial, counter);
    }

    function curveB(bytes32 root_, uint256 p) external pure returns (uint256 b, bool ok) {
        return Lock.curveB(root_, p);
    }

    function bOk(uint256 b, uint256 p) external pure returns (bool) {
        return Lock.bOk(b, p);
    }

    function hashToCurve(bytes32 tag, bytes32 root_, uint256 b, uint256 p) external view returns (uint256, uint256) {
        return Lock.hashToCurve(tag, root_, b, p);
    }

    function orderShapeOk(uint256 n, uint256 p) external pure returns (bool) {
        return Lock.orderShapeOk(n, p);
    }

    function mrBase(uint256 n, uint256 i) external pure returns (uint256) {
        return Lock.mrBase(n, i);
    }

    function isPrime(uint256 n) external view returns (bool) {
        return Lock.isPrime(n);
    }

    function modexp(uint256 b, uint256 e, uint256 m) external view returns (uint256) {
        return Lock.modexp(b, e, m);
    }

    function mul(uint256 k, uint256 gx, uint256 gy, uint256 p) external pure returns (uint256, uint256, uint256) {
        return Lock.mul(k, gx, gy, p);
    }

    /// k * G in affine form; (inf, x, y).
    function mulAffine(uint256 k, uint256 gx, uint256 gy, uint256 p) external view returns (bool, uint256, uint256) {
        (uint256 X, uint256 Y, uint256 Z) = Lock.mul(k, gx, gy, p);
        if (Z == 0) return (true, 0, 0);
        uint256 zi = Lock.modexp(Z, p - 2, p);
        uint256 zi2 = mulmod(zi, zi, p);
        return (false, mulmod(X, zi2, p), mulmod(Y, mulmod(zi, zi2, p), p));
    }

    function equalsAffine(uint256 X, uint256 Y, uint256 Z, uint256 x, uint256 y, uint256 p)
        external
        pure
        returns (bool)
    {
        return Lock.equalsAffine(X, Y, Z, x, y, p);
    }

    function check(uint256 p, bytes32 root_, uint256 n, uint256 k) external view returns (Lock.Status) {
        return Lock.check(p, root_, n, k);
    }

    function commitOf(bytes32 root_, uint256 k) external pure returns (bytes32) {
        return Lock.commitOf(root_, k);
    }

    function tags() external pure returns (bytes32[8] memory t) {
        t[0] = Lock.TAG_ROOT;
        t[1] = Lock.TAG_B;
        t[2] = Lock.TAG_G;
        t[3] = Lock.TAG_P;
        t[4] = Lock.TAG_MR;
        t[5] = Lock.TAG_COMMIT;
        t[6] = Lock.TAG_SEED;
        t[7] = Lock.TAG_SEED_FALLBACK;
    }
}
