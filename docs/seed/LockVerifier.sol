// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Non-normative prototype of the lock check in docs/SPEC.md (sections 5-8).
/// Written to measure gas and to cross-check sim/results/lock_vectors.json.
/// Curve: y^2 = x^3 - 3x + b over F_p, p = 3 (mod 4).
contract LockVerifier {
    bytes32 internal constant TAG_ROOT = keccak256("lock.v1.root");
    bytes32 internal constant TAG_B = keccak256("lock.v1.b");
    bytes32 internal constant TAG_G = keccak256("lock.v1.g");
    bytes32 internal constant TAG_P = keccak256("lock.v1.p");
    bytes32 internal constant TAG_MR = keccak256("lock.v1.mr");
    bytes32 internal constant TAG_COMMIT = keccak256("lock.v1.commit");
    uint256 internal constant MR_ROUNDS = 16;
    uint256 internal constant EMBED_MAX = 32;

    uint8 internal constant OK = 0;
    uint8 internal constant BAD_CURVE = 1;
    uint8 internal constant BAD_ORDER = 2;
    uint8 internal constant BAD_SOLUTION = 3;

    function _modexp(uint256 b, uint256 e, uint256 m) private view returns (uint256 r) {
        assembly ("memory-safe") {
            let f := mload(0x40)
            mstore(f, 32)
            mstore(add(f, 32), 32)
            mstore(add(f, 64), 32)
            mstore(add(f, 96), b)
            mstore(add(f, 128), e)
            mstore(add(f, 160), m)
            if iszero(staticcall(gas(), 5, f, 192, f, 32)) { revert(0, 0) }
            r := mload(f)
        }
    }

    /// k*(gx, gy) in Jacobian coordinates; Z == 0 means the point at infinity.
    function _mul(uint256 k, uint256 gx, uint256 gy, uint256 p) private pure returns (uint256 X, uint256 Y, uint256 Z) {
        assembly ("memory-safe") {
            function dbl(x, y, z, q) -> x3, y3, z3 {
                switch or(iszero(z), iszero(y))
                case 1 {
                    x3 := 0
                    y3 := 1
                    z3 := 0
                }
                default {
                    let d := mulmod(z, z, q)
                    let g := mulmod(y, y, q)
                    let be := mulmod(x, g, q)
                    let al := mulmod(3, mulmod(addmod(x, sub(q, d), q), addmod(x, d, q), q), q)
                    x3 := addmod(mulmod(al, al, q), sub(q, mulmod(8, be, q)), q)
                    z3 := mulmod(2, mulmod(y, z, q), q)
                    y3 := addmod(mulmod(al, addmod(mulmod(4, be, q), sub(q, x3), q), q), sub(q, mulmod(8, mulmod(g, g, q), q)), q)
                }
            }
            X := 0
            Y := 1
            Z := 0
            let bit := 0
            if k {
                // highest set bit
                let n := 0
                let t := k
                if gt(t, 0xffffffffffffffffffffffffffffffff) { t := shr(128, t) n := 128 }
                if gt(t, 0xffffffffffffffff) { t := shr(64, t) n := add(n, 64) }
                if gt(t, 0xffffffff) { t := shr(32, t) n := add(n, 32) }
                if gt(t, 0xffff) { t := shr(16, t) n := add(n, 16) }
                if gt(t, 0xff) { t := shr(8, t) n := add(n, 8) }
                if gt(t, 0xf) { t := shr(4, t) n := add(n, 4) }
                if gt(t, 0x3) { t := shr(2, t) n := add(n, 2) }
                if gt(t, 0x1) { n := add(n, 1) }
                bit := shl(n, 1)
            }
            for { } bit { bit := shr(1, bit) } {
                X, Y, Z := dbl(X, Y, Z, p)
                if and(k, bit) {
                    switch Z
                    case 0 {
                        X := gx
                        Y := gy
                        Z := 1
                    }
                    default {
                        let zz := mulmod(Z, Z, p)
                        let h := addmod(mulmod(gx, zz, p), sub(p, X), p)
                        let r := addmod(mulmod(gy, mulmod(Z, zz, p), p), sub(p, Y), p)
                        switch h
                        case 0 {
                            switch r
                            case 0 { X, Y, Z := dbl(X, Y, Z, p) }
                            default {
                                X := 0
                                Y := 1
                                Z := 0
                            }
                        }
                        default {
                            let hh := mulmod(h, h, p)
                            let hhh := mulmod(h, hh, p)
                            let v := mulmod(X, hh, p)
                            let x3 := addmod(addmod(mulmod(r, r, p), sub(p, hhh), p), sub(p, mulmod(2, v, p)), p)
                            Y := addmod(mulmod(r, addmod(v, sub(p, x3), p), p), sub(p, mulmod(Y, hhh, p)), p)
                            X := x3
                            Z := mulmod(Z, h, p)
                        }
                    }
                }
            }
        }
    }

    function hashToCurve(bytes32 tag, bytes32 root, uint256 b, uint256 p) public view returns (uint256 x, uint256 y) {
        unchecked {
            x = uint256(keccak256(abi.encode(tag, root))) % p;
            uint256 e = (p + 1) >> 2;
            uint256 m3 = p - 3;
            while (true) {
                uint256 rhs = addmod(addmod(mulmod(x, mulmod(x, x, p), p), mulmod(m3, x, p), p), b, p);
                y = _modexp(rhs, e, p);
                if (mulmod(y, y, p) == rhs) return (x, y);
                x = addmod(x, 1, p);
            }
        }
    }

    function isPrime(uint256 n) public view returns (bool) {
        unchecked {
            if (n < 5 || n & 1 == 0) return false;
            uint256 d = n - 1;
            uint256 s = 0;
            while (d & 1 == 0) {
                d >>= 1;
                ++s;
            }
            uint256 nm1 = n - 1;
            uint256 nm3 = n - 3;
            for (uint256 i = 0; i < MR_ROUNDS; ++i) {
                uint256 a = 2 + uint256(keccak256(abi.encode(TAG_MR, n, i))) % nm3;
                uint256 x = _modexp(a, d, n);
                if (x == 1 || x == nm1) continue;
                bool ok = false;
                for (uint256 j = 1; j < s; ++j) {
                    x = mulmod(x, x, n);
                    if (x == nm1) {
                        ok = true;
                        break;
                    }
                }
                if (!ok) return false;
            }
            return true;
        }
    }

    function orderShapeOk(uint256 n, uint256 p) public pure returns (bool) {
        unchecked {
            if (n & 1 == 0 || n == p) return false;
            uint256 t = n > p + 1 ? n - (p + 1) : (p + 1) - n;
            uint256 u = t >> 1;
            if (u >> 128 != 0) return false;
            if (u * (u + (t & 1)) >= p) return false;
            uint256 pm = p % n;
            uint256 x = 1;
            for (uint256 i = 0; i < EMBED_MAX; ++i) {
                x = mulmod(x, pm, n);
                if (x == 1) return false;
            }
            return true;
        }
    }

    function lockRoot(uint256 chainId, address collection, address miner, uint256 level, uint256 serial, uint256 counter)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(TAG_ROOT, chainId, collection, miner, level, serial, counter));
    }

    /// The whole lock check. p is the level's prime (the collection reads it from its table).
    function verifyLock(
        uint256 p,
        uint256 chainId,
        address collection,
        address miner,
        uint256 level,
        uint256 serial,
        uint256 counter,
        uint256 n,
        uint256 k
    ) public view returns (uint8 err, bytes32 commit) {
        bytes32 root = lockRoot(chainId, collection, miner, level, serial, counter);
        uint256 b = uint256(keccak256(abi.encode(TAG_B, root))) % p;
        if (b == 0 || b == 2 || b == p - 2) return (BAD_CURVE, 0);
        if (!orderShapeOk(n, p)) return (BAD_ORDER, 0);
        if (k == 0 || k >= n) return (BAD_SOLUTION, 0);
        if (!isPrime(n)) return (BAD_ORDER, 0);
        (uint256 gx, uint256 gy) = hashToCurve(TAG_G, root, b, p);
        (,, uint256 Z) = _mul(n, gx, gy, p);
        if (Z != 0) return (BAD_ORDER, 0);
        (uint256 px, uint256 py) = hashToCurve(TAG_P, root, b, p);
        uint256 X;
        uint256 Y;
        (X, Y, Z) = _mul(k, gx, gy, p);
        if (Z == 0) return (BAD_SOLUTION, 0);
        uint256 zz = mulmod(Z, Z, p);
        if (X != mulmod(px, zz, p) || Y != mulmod(py, mulmod(Z, zz, p), p)) return (BAD_SOLUTION, 0);
        commit = keccak256(abi.encode(TAG_COMMIT, root, k));
        return (OK, commit);
    }

    // gas probes
    function gasVerify(uint256 p, uint256 chainId, address collection, address miner, uint256 level, uint256 serial, uint256 counter, uint256 n, uint256 k)
        external
        view
        returns (uint256 used, uint8 err)
    {
        uint256 g = gasleft();
        (err,) = verifyLock(p, chainId, collection, miner, level, serial, counter, n, k);
        used = g - gasleft();
    }

    function gasParts(uint256 p, bytes32 root, uint256 n, uint256 k) external view returns (uint256 gShape, uint256 gPrime, uint256 gH2c, uint256 gMulN, uint256 gMulK) {
        uint256 b = uint256(keccak256(abi.encode(TAG_B, root))) % p;
        uint256 g = gasleft();
        orderShapeOk(n, p);
        gShape = g - gasleft();
        g = gasleft();
        isPrime(n);
        gPrime = g - gasleft();
        g = gasleft();
        (uint256 gx, uint256 gy) = hashToCurve(TAG_G, root, b, p);
        gH2c = g - gasleft();
        g = gasleft();
        _mul(n, gx, gy, p);
        gMulN = g - gasleft();
        g = gasleft();
        _mul(k, gx, gy, p);
        gMulK = g - gasleft();
    }
}
