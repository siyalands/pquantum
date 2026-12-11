// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

/// @title Lock
/// @notice The per-lock curve scheme of SPEC sections 5-7: derivation of the curve `y^2 = x^3 - 3x + b` over
/// `F_p` (`p = 3 mod 4`), of its base point `G` and lock point `P`, the order proof and the solution check.
/// @dev Pure library, no state. Every function takes the field prime explicitly; the caller reads it from the
/// prime table. All points handed to the arithmetic are constructed on the curve by `hashToCurve`.
library Lock {
    bytes32 internal constant TAG_ROOT = 0xefc0f600acc9d513bdf923e6b1e0c4cb13579ae86af9f7aa5ba260d63fe59524;
    bytes32 internal constant TAG_B = 0x2afb578aa58e842f39182006978157523814d3d81f7d9e4dd4c84626474ef797;
    bytes32 internal constant TAG_G = 0x3f43ffb41f2761e6dda01ed2046a291daaceada8069047c1c1e49990e6fcb697;
    bytes32 internal constant TAG_P = 0xbbe0c862bfffba351d89ba9d57ae9f80cbab8c8d181f11946bf4066ebf43a24a;
    bytes32 internal constant TAG_MR = 0x8a786924fc7c23500ae0f243f4c390500556c26df1011d965892ee91c46e6eb2;
    bytes32 internal constant TAG_COMMIT = 0x13282683fae17f331d2b3b0aff26f225b1762b7ba3164fc571a2b2272024bdb8;
    bytes32 internal constant TAG_SEED = 0x9f77be7c6a6e2d57784a184a9c27f2a8126bb81bc38863219e9c79763018e2b7;
    bytes32 internal constant TAG_SEED_FALLBACK = 0xf169178ba5021616f247017e15e5d22776920e7e61579bb923374ead385bf6fc;

    /// @dev Miller-Rabin rounds (SPEC 6.3).
    uint256 internal constant MR_ROUNDS = 16;
    /// @dev Largest embedding degree rejected (SPEC 6.4).
    uint256 internal constant EMBED_MAX = 32;

    /// @dev Result of the lock check, in the order of the SPEC sections that can fail.
    enum Status {
        Ok,
        BadCurve,
        BadOrder,
        BadSolution
    }

    // ------------------------------------------------------------------------------------------ hashing

    /// @dev `keccak256(abi.encode(a, b))`.
    function hash2(bytes32 a, bytes32 b) internal pure returns (bytes32 h) {
        assembly ("memory-safe") {
            mstore(0x00, a)
            mstore(0x20, b)
            h := keccak256(0x00, 0x40)
        }
    }

    /// @dev `keccak256(abi.encode(a, b, c))`.
    function hash3(bytes32 a, bytes32 b, bytes32 c) internal pure returns (bytes32 h) {
        assembly ("memory-safe") {
            let m := mload(0x40)
            mstore(m, a)
            mstore(add(m, 0x20), b)
            mstore(add(m, 0x40), c)
            h := keccak256(m, 0x60)
        }
    }

    // ------------------------------------------------------------------------------------------ section 5

    /// @dev `root = H(TAG_ROOT, chainId, collection, miner, level, serial, counter)`.
    function root(uint256 chainId, address collection, address miner, uint256 level, uint256 serial, uint256 counter)
        internal
        pure
        returns (bytes32 h)
    {
        bytes32 tag = TAG_ROOT;
        assembly ("memory-safe") {
            let m := mload(0x40)
            mstore(m, tag)
            mstore(add(m, 0x20), chainId)
            mstore(add(m, 0x40), and(collection, 0xffffffffffffffffffffffffffffffffffffffff))
            mstore(add(m, 0x60), and(miner, 0xffffffffffffffffffffffffffffffffffffffff))
            mstore(add(m, 0x80), level)
            mstore(add(m, 0xa0), serial)
            mstore(add(m, 0xc0), counter)
            h := keccak256(m, 0xe0)
        }
    }

    /// @dev Curve coefficient `b` and whether it is admissible (`b` not in `{0, 2, p - 2}`).
    function curveB(bytes32 root_, uint256 p) internal pure returns (uint256 b, bool ok) {
        b = uint256(hash2(TAG_B, root_)) % p;
        ok = bOk(b, p);
    }

    /// @dev `b = 2` and `b = p - 2` are the singular curves for `a = -3`; `b = 0` is excluded as well.
    function bOk(uint256 b, uint256 p) internal pure returns (bool) {
        unchecked {
            return b != 0 && b != 2 && b != p - 2;
        }
    }

    /// @dev `base^exponent mod modulus` through the MODEXP precompile (0x05).
    function modexp(uint256 base, uint256 exponent, uint256 modulus) internal view returns (uint256 r) {
        assembly ("memory-safe") {
            let f := mload(0x40)
            mstore(f, 32)
            mstore(add(f, 32), 32)
            mstore(add(f, 64), 32)
            mstore(add(f, 96), base)
            mstore(add(f, 128), exponent)
            mstore(add(f, 160), modulus)
            if iszero(staticcall(gas(), 5, f, 192, f, 32)) { revert(0, 0) }
            r := mload(f)
        }
    }

    /// @dev Try-and-increment hash to the curve `y^2 = x^3 - 3x + b`. `y` is the value the exponentiation
    /// returns (no sign normalisation); `rhs = 0` returns `(x, 0)`.
    function hashToCurve(bytes32 tag, bytes32 root_, uint256 b, uint256 p)
        internal
        view
        returns (uint256 x, uint256 y)
    {
        unchecked {
            x = uint256(hash2(tag, root_)) % p;
            uint256 e = (p + 1) >> 2;
            uint256 m3 = p - 3;
            while (true) {
                uint256 rhs = addmod(addmod(mulmod(x, mulmod(x, x, p), p), mulmod(m3, x, p), p), b, p);
                y = modexp(rhs, e, p);
                if (mulmod(y, y, p) == rhs) return (x, y);
                x = addmod(x, 1, p);
            }
        }
    }

    // ------------------------------------------------------------------------------------------ section 6

    /// @dev Checks 6.1 (odd, not anomalous), 6.2 (Hasse interval) and 6.4 (embedding degree > EMBED_MAX).
    function orderShapeOk(uint256 n, uint256 p) internal pure returns (bool) {
        unchecked {
            if (n & 1 == 0 || n == p) return false;
            // p + 1 cannot overflow: p is an odd prime below 2^256
            uint256 t = n > p + 1 ? n - (p + 1) : (p + 1) - n;
            uint256 u = t >> 1;
            if (u >> 128 != 0) return false;
            // u < 2^128 and u + r <= 2^128, so the product is below 2^256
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

    /// @dev Miller-Rabin base number `i` for `n` (requires `n > 3`): `2 <= a <= n - 2`.
    function mrBase(uint256 n, uint256 i) internal pure returns (uint256) {
        unchecked {
            return 2 + uint256(hash3(TAG_MR, bytes32(n), bytes32(i))) % (n - 3);
        }
    }

    /// @dev Miller-Rabin with `MR_ROUNDS` bases derived from `n` (SPEC 6.3). Total on all inputs: the SPEC only
    /// defines it for odd `n >= 5`; 2 and 3 are answered directly and every other `n < 5` or even `n` is false.
    function isPrime(uint256 n) internal view returns (bool) {
        unchecked {
            if (n < 4) return n > 1;
            if (n & 1 == 0) return false;
            uint256 nm1 = n - 1;
            uint256 d = nm1;
            uint256 s = 0;
            while (d & 1 == 0) {
                d >>= 1;
                ++s;
            }
            for (uint256 i = 0; i < MR_ROUNDS; ++i) {
                uint256 x = modexp(mrBase(n, i), d, n);
                if (x == 1 || x == nm1) continue;
                bool witnessFails = false;
                for (uint256 j = 1; j < s; ++j) {
                    x = mulmod(x, x, n);
                    if (x == nm1) {
                        witnessFails = true;
                        break;
                    }
                }
                if (!witnessFails) return false;
            }
            return true;
        }
    }

    // ------------------------------------------------------------------------------------------ arithmetic

    /// @dev `k * (gx, gy)` on `y^2 = x^3 - 3x + b` over `F_p`, in Jacobian coordinates; `Z == 0` is the point at
    /// infinity. Left-to-right binary method. Complete for affine inputs on the curve with coordinates below
    /// `p`: an accumulator equal to `G` is doubled, an accumulator equal to `-G` gives infinity, and points
    /// with `y = 0` double to infinity.
    function mul(uint256 k, uint256 gx, uint256 gy, uint256 p) internal pure returns (uint256 X, uint256 Y, uint256 Z) {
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
                    // a = -3: 3x^2 + a z^4 = 3 (x - z^2)(x + z^2)
                    let al := mulmod(3, mulmod(addmod(x, sub(q, d), q), addmod(x, d, q), q), q)
                    x3 := addmod(mulmod(al, al, q), sub(q, mulmod(8, be, q)), q)
                    z3 := mulmod(2, mulmod(y, z, q), q)
                    y3 := addmod(
                        mulmod(al, addmod(mulmod(4, be, q), sub(q, x3), q), q),
                        sub(q, mulmod(8, mulmod(g, g, q), q)),
                        q
                    )
                }
            }
            X := 0
            Y := 1
            Z := 0
            let bit := 0
            if k {
                // highest set bit of k
                let n := 0
                let t := k
                if gt(t, 0xffffffffffffffffffffffffffffffff) {
                    t := shr(128, t)
                    n := 128
                }
                if gt(t, 0xffffffffffffffff) {
                    t := shr(64, t)
                    n := add(n, 64)
                }
                if gt(t, 0xffffffff) {
                    t := shr(32, t)
                    n := add(n, 32)
                }
                if gt(t, 0xffff) {
                    t := shr(16, t)
                    n := add(n, 16)
                }
                if gt(t, 0xff) {
                    t := shr(8, t)
                    n := add(n, 8)
                }
                if gt(t, 0xf) {
                    t := shr(4, t)
                    n := add(n, 4)
                }
                if gt(t, 0x3) {
                    t := shr(2, t)
                    n := add(n, 2)
                }
                if gt(t, 0x1) { n := add(n, 1) }
                bit := shl(n, 1)
            }
            for {} bit { bit := shr(1, bit) } {
                X, Y, Z := dbl(X, Y, Z, p)
                if and(k, bit) {
                    switch Z
                    case 0 {
                        X := gx
                        Y := gy
                        Z := 1
                    }
                    default {
                        // mixed addition of the affine base point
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

    /// @dev Whether the Jacobian point `(X, Y, Z)` equals the affine point `(x, y)`.
    function equalsAffine(uint256 X, uint256 Y, uint256 Z, uint256 x, uint256 y, uint256 p)
        internal
        pure
        returns (bool)
    {
        if (Z == 0) return false;
        uint256 zz = mulmod(Z, Z, p);
        return X == mulmod(x, zz, p) && Y == mulmod(y, mulmod(Z, zz, p), p);
    }

    // ------------------------------------------------------------------------------------------ sections 5-7

    /// @dev The whole lock check for the lock with root `root_` at the level whose prime is `p`.
    /// Order of evaluation: section 5 (`b`), all of section 6, then section 7. A call that fails several
    /// checks reports the first one in that order.
    function check(uint256 p, bytes32 root_, uint256 n, uint256 k) internal view returns (Status) {
        (uint256 b, bool ok) = curveB(root_, p);
        if (!ok) return Status.BadCurve;
        if (!orderShapeOk(n, p)) return Status.BadOrder;
        if (!isPrime(n)) return Status.BadOrder;
        (uint256 gx, uint256 gy) = hashToCurve(TAG_G, root_, b, p);
        (,, uint256 Z) = mul(n, gx, gy, p);
        if (Z != 0) return Status.BadOrder;
        if (k == 0 || k >= n) return Status.BadSolution;
        (uint256 px, uint256 py) = hashToCurve(TAG_P, root_, b, p);
        uint256 X;
        uint256 Y;
        (X, Y, Z) = mul(k, gx, gy, p);
        if (!equalsAffine(X, Y, Z, px, py, p)) return Status.BadSolution;
        return Status.Ok;
    }

    /// @dev `commit = H(TAG_COMMIT, root, k)`.
    function commitOf(bytes32 root_, uint256 k) internal pure returns (bytes32) {
        return hash3(TAG_COMMIT, root_, bytes32(k));
    }
}
