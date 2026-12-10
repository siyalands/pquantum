// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract Lock {
    function _dbl(uint256 X, uint256 Y, uint256 Z, uint256 a, uint256 p) private pure returns (uint256, uint256, uint256) {
        if (Z == 0 || Y == 0) return (0, 1, 0);
        uint256 YY = mulmod(Y, Y, p);
        uint256 S = mulmod(4, mulmod(X, YY, p), p);
        uint256 ZZ = mulmod(Z, Z, p);
        uint256 M = addmod(mulmod(3, mulmod(X, X, p), p), mulmod(a, mulmod(ZZ, ZZ, p), p), p);
        uint256 X3 = addmod(mulmod(M, M, p), p - mulmod(2, S, p), p);
        uint256 Y3 = addmod(mulmod(M, addmod(S, p - X3, p), p), p - mulmod(8, mulmod(YY, YY, p), p), p);
        uint256 Z3 = mulmod(2, mulmod(Y, Z, p), p);
        return (X3, Y3, Z3);
    }

    function _add(uint256 X1, uint256 Y1, uint256 Z1, uint256 x2, uint256 y2, uint256 a, uint256 p) private pure returns (uint256, uint256, uint256) {
        if (Z1 == 0) return (x2, y2, 1);
        uint256 ZZ = mulmod(Z1, Z1, p);
        uint256 H = addmod(mulmod(x2, ZZ, p), p - X1, p);
        uint256 R = addmod(mulmod(y2, mulmod(Z1, ZZ, p), p), p - Y1, p);
        if (H == 0) {
            if (R == 0) return _dbl(X1, Y1, Z1, a, p);
            return (0, 1, 0);
        }
        uint256 HH = mulmod(H, H, p);
        uint256 HHH = mulmod(H, HH, p);
        uint256 V = mulmod(X1, HH, p);
        uint256 X3 = addmod(addmod(mulmod(R, R, p), p - HHH, p), p - mulmod(2, V, p), p);
        uint256 Y3 = addmod(mulmod(R, addmod(V, p - X3, p), p), p - mulmod(Y1, HHH, p), p);
        return (X3, Y3, mulmod(Z1, H, p));
    }

    function _mul(uint256 k, uint256 gx, uint256 gy, uint256 a, uint256 p) private pure returns (uint256 X, uint256 Y, uint256 Z) {
        (X, Y, Z) = (0, 1, 0);
        uint256 bit = 1 << 255;
        while (bit != 0 && (k & bit) == 0) bit >>= 1;
        while (bit != 0) {
            (X, Y, Z) = _dbl(X, Y, Z, a, p);
            if (k & bit != 0) (X, Y, Z) = _add(X, Y, Z, gx, gy, a, p);
            bit >>= 1;
        }
    }

    function _eq(uint256 X, uint256 Y, uint256 Z, uint256 px, uint256 py, uint256 p) private pure returns (bool) {
        if (Z == 0) return false;
        uint256 ZZ = mulmod(Z, Z, p);
        return X == mulmod(px, ZZ, p) && Y == mulmod(py, mulmod(Z, ZZ, p), p);
    }

    function _modexp(uint256 b, uint256 e, uint256 m) private view returns (uint256 r) {
        assembly {
            let f := mload(0x40)
            mstore(f, 32) mstore(add(f, 32), 32) mstore(add(f, 64), 32)
            mstore(add(f, 96), b) mstore(add(f, 128), e) mstore(add(f, 160), m)
            if iszero(staticcall(gas(), 5, f, 192, f, 32)) { revert(0, 0) }
            r := mload(f)
        }
    }

    // lock point derived from the miner address: nobody knows its discrete log
    function lockOf(address miner, uint256 a, uint256 b, uint256 p) public view returns (uint256 x, uint256 y) {
        x = uint256(keccak256(abi.encodePacked(miner))) % p;
        while (true) {
            uint256 rhs = addmod(addmod(mulmod(x, mulmod(x, x, p), p), mulmod(a, x, p), p), b, p);
            y = _modexp(rhs, (p + 1) / 4, p);
            if (mulmod(y, y, p) == rhs) return (x, y);
            x = addmod(x, 1, p);
        }
    }

    function mulCheck(uint256 p, uint256 a, uint256 gx, uint256 gy, uint256 k, uint256 px, uint256 py) external pure returns (bool) {
        (uint256 X, uint256 Y, uint256 Z) = _mul(k, gx, gy, a, p);
        return _eq(X, Y, Z, px, py, p);
    }

    // full path a mint would run: derive the lock, multiply, compare
    function verify(uint256 p, uint256 a, uint256 b, uint256 gx, uint256 gy, address miner, uint256 k) external view returns (bool) {
        (uint256 px, uint256 py) = lockOf(miner, a, b, p);
        (uint256 X, uint256 Y, uint256 Z) = _mul(k, gx, gy, a, p);
        return _eq(X, Y, Z, px, py, p);
    }
}
