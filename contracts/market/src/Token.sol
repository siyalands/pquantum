// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {IToken} from "./interfaces/IToken.sol";

/// @notice The wiring views of the hook that the token checks at deployment.
interface IHookWiring {
    function TOKEN() external view returns (address);
    function COLLECTION() external view returns (address);
}

/// @title Token
/// @notice ERC-20 with 18 decimals and EIP-2612 permit (SPEC 14, with the owner's launch amendment).
///         Nothing is minted at deployment. Supply is created in exactly two ways: by the collection when an
///         NFT is burned, and once by the hook when it opens the pool. Anybody can burn their own balance.
///         There is no owner, minter list, pause, transfer fee, blocklist or `burnFrom`.
contract Token is ERC20, ERC20Permit, IToken {
    /// @inheritdoc IToken
    address public immutable COLLECTION;
    /// @inheritdoc IToken
    address public immutable HOOK;

    /// @inheritdoc IToken
    bool public launchMinted;
    /// @inheritdoc IToken
    uint256 public launchSupply;

    /// @param name_ ERC-20 name (also the EIP-712 domain name).
    /// @param symbol_ ERC-20 symbol.
    /// @param hook Already deployed hook.
    /// @param collection Predicted address of the collection.
    /// @dev Reverts `BadDeployment` unless the hook has code and reports this contract as `TOKEN` and
    ///      `collection` as `COLLECTION` (SPEC 2.2 step 4).
    constructor(string memory name_, string memory symbol_, address hook, address collection)
        ERC20(name_, symbol_)
        ERC20Permit(name_)
    {
        if (hook.code.length == 0 || collection == address(0) || collection == hook) {
            revert BadDeployment();
        }
        if (IHookWiring(hook).TOKEN() != address(this) || IHookWiring(hook).COLLECTION() != collection) {
            revert BadDeployment();
        }
        HOOK = hook;
        COLLECTION = collection;
    }

    /// @inheritdoc IToken
    function mint(address to, uint256 amount) external {
        if (msg.sender != COLLECTION) revert NotCollection();
        _mint(to, amount);
    }

    /// @inheritdoc IToken
    /// @dev The flag is set even for a zero amount, so the right can never be used twice.
    function launchMint(uint256 amount) external {
        if (msg.sender != HOOK) revert NotHook();
        if (launchMinted) revert LaunchAlreadyMinted();
        launchMinted = true;
        launchSupply = amount;
        _mint(msg.sender, amount);
    }

    /// @inheritdoc IToken
    function burn(uint256 amount) external {
        _burn(msg.sender, amount);
    }
}
