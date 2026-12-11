// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IToken
/// @notice TOKEN-specific surface (SPEC 17.2). The ERC-20, ERC-20 metadata and EIP-2612 interfaces are
///         implemented as published and are not repeated here.
interface IToken {
    /// @notice Mints `amount` to `to`. Callable only by `COLLECTION` (used by `Collection.burn`).
    function mint(address to, uint256 amount) external;

    /// @notice Burns `amount` from the caller's balance.
    function burn(uint256 amount) external;

    /// @notice The only address that may mint after deployment.
    function COLLECTION() external view returns (address);

    /// @notice Mints `amount` to the hook. Callable only by `HOOK`, exactly once (when it opens the pool).
    function launchMint(uint256 amount) external;

    /// @notice The hook; holder of the one-time launch mint right.
    function HOOK() external view returns (address);

    /// @notice Whether the hook's one-time mint right has been used.
    function launchMinted() external view returns (bool);

    /// @notice Amount minted by `launchMint` (0 before).
    function launchSupply() external view returns (uint256);

    /// @notice `mint` was called by an address other than `COLLECTION`.
    error NotCollection();

    /// @notice `launchMint` was called by an address other than `HOOK`.
    error NotHook();

    /// @notice `launchMint` was called a second time.
    error LaunchAlreadyMinted();

    /// @notice A constructor cross-check failed.
    error BadDeployment();
}
