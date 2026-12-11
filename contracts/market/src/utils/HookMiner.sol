// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title HookMiner
/// @notice Deterministic CREATE2 salt search for a hook address whose low 14 bits equal the wanted
///         permission flags. Used by tests and by `script/MineSalt.s.sol`; never deployed.
/// @dev The search is a plain counter starting at `startSalt`, so the same inputs always give the same salt.
///      A random address matches with probability 2^-14; about 16 384 tries are expected.
library HookMiner {
    /// @notice Canonical CREATE2 deployer (SPEC 2.2 step 3). It expects `salt ++ initCode` as calldata.
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    uint160 internal constant FLAG_MASK = 0x3FFF;
    uint256 internal constant MAX_TRIES = 1_000_000;

    error SaltNotFound();

    /// @notice Finds the first salt `>= startSalt` for which the CREATE2 address carries exactly `flags`.
    /// @param deployer The contract that will execute CREATE2.
    /// @param flags Wanted value of the low 14 address bits (`0x2ACC` for the hook).
    /// @param initCodeHash `keccak256(creationCode ++ abi.encode(constructor arguments))`.
    /// @param startSalt First salt to try.
    function find(address deployer, uint160 flags, bytes32 initCodeHash, uint256 startSalt)
        internal
        pure
        returns (address hook, bytes32 salt)
    {
        // keccak256(0xff ++ deployer ++ salt ++ initCodeHash) over one reused 85-byte buffer.
        bytes memory buffer = abi.encodePacked(bytes1(0xff), deployer, bytes32(0), initCodeHash);
        unchecked {
            for (uint256 i = startSalt; i < startSalt + MAX_TRIES; ++i) {
                bytes32 digest;
                assembly ("memory-safe") {
                    mstore(add(buffer, 0x35), i)
                    digest := keccak256(add(buffer, 0x20), 85)
                }
                if (uint160(uint256(digest)) & FLAG_MASK == flags) {
                    return (address(uint160(uint256(digest))), bytes32(i));
                }
            }
        }
        revert SaltNotFound();
    }

    /// @notice The CREATE2 address for `(deployer, salt, initCodeHash)`.
    function compute(address deployer, bytes32 salt, bytes32 initCodeHash) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), deployer, salt, initCodeHash)))));
    }
}
