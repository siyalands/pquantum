// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ICollection
/// @notice SPEC section 17.1. The collection also implements ERC-721, ERC-721 Metadata, ERC-165, ERC-2981 and
/// the ERC-4906 events, which are not repeated here.
interface ICollection {
    // ---- mining
    function mint(uint16 level, uint64 serial, uint64 counter, uint256 n, uint256 k)
        external
        payable
        returns (uint256 tokenId);
    function mintPrice() external view returns (uint256);
    function priceOf(uint256 tokenId) external pure returns (uint256);
    function currentLevel() external view returns (uint256 units); // for the next mint, now
    function levelAt(uint256 timestamp) external view returns (uint256 units); // assuming no mint until then
    function requiredBits() external view returns (uint16);
    function floorBits(uint256 epoch) external view returns (uint16);
    function levelState() external view returns (uint32 storedLevel, uint64 lastMintTime, uint64 lastMintBlock);
    function serialUsed(address miner, uint64 serial) external view returns (bool);
    function primeOf(uint16 level) external view returns (uint256 p);
    function lockRoot(address miner, uint16 level, uint64 serial, uint64 counter) external view returns (bytes32);
    function lockOf(address miner, uint16 level, uint64 serial, uint64 counter)
        external
        view
        returns (uint256 p, uint256 b, uint256 gx, uint256 gy, uint256 px, uint256 py); // reverts BadCurve
    function isPrime(uint256 n) external view returns (bool); // SPEC 6.3, for cross-checks

    // ---- epochs
    function totalMinted() external view returns (uint256);
    function totalBurned() external view returns (uint256);
    function totalSupply() external view returns (uint256); // minted - burned
    function epochOf(uint256 tokenId) external pure returns (uint256);
    function epochSize(uint256 epoch) external pure returns (uint256);
    function createdBefore(uint256 epoch) external pure returns (uint256);
    function currentEpoch() external view returns (uint256); // epochOf(totalMinted + 1)

    // ---- token records (readable after burn)
    function mintedAt(uint256 tokenId) external view returns (uint64);
    function mintBlock(uint256 tokenId) external view returns (uint64);
    function levelOf(uint256 tokenId) external view returns (uint16);
    function commitOf(uint256 tokenId) external view returns (bytes32); // before the reveal
    function seedOf(uint256 tokenId) external view returns (bytes32 seed, bool revealed, bool fallbackSeed);

    // ---- reveal
    function reveal(uint256 tokenId) external;
    function revealMany(uint256[] calldata tokenIds) external;
    function revealCursor() external view returns (uint256);
    function revealStatus(uint256 tokenId) external view returns (uint8); // 0 too early, 1 revealable now, 2 revealed

    // ---- rent and burn
    function claimable(uint256 tokenId) external view returns (uint256);
    function claim(uint256 tokenId) external returns (uint256 amount);
    function claimMany(uint256[] calldata tokenIds) external returns (uint256 total);
    function burnReward(uint256 tokenId) external view returns (uint256);
    function burnRewardAt(uint256 tokenId, uint256 minted) external pure returns (uint256);
    function canBurn(uint256 tokenId) external view returns (bool ok, bool hasNext, uint256 readyAt);
    function burn(uint256 tokenId) external returns (uint256 reward);
    function accPerToken() external view returns (uint256);
    function liveEligible() external view returns (uint256);
    function joinAcc(uint256 epoch) external view returns (uint256);
    function burnedInEpoch(uint256 epoch) external view returns (uint256);
    function hookDue() external view returns (uint256);
    function flushToHook() external;
    // rent that could not be paid to an owner (SPEC 11.6): credited, withdrawn by the credited address only
    function owed(address account) external view returns (uint256);
    function totalOwed() external view returns (uint256); // sum of owed() over all accounts
    function withdrawOwed() external returns (uint256 amount); // to msg.sender
    function withdrawOwedTo(address to) external returns (uint256 amount); // msg.sender's credit, to `to`

    // ---- wiring (immutables)
    function PRIMES() external view returns (address);
    function RENDERER() external view returns (address);
    function TOKEN() external view returns (address);
    function HOOK() external view returns (address);
    function START_BITS() external view returns (uint16);
    function LAUNCH_BITS() external view returns (uint16);
    function MINT_START() external view returns (uint64);
    function contractURI() external view returns (string memory);

    event Mined(
        uint256 indexed tokenId,
        address indexed miner,
        uint16 level,
        uint64 serial,
        uint64 counter,
        uint256 n,
        uint256 k,
        bytes32 commit,
        uint256 price,
        uint256 storedLevel
    );
    event Revealed(uint256 indexed tokenId, bytes32 seed, bool fallbackSeed);
    event EpochJoined(uint256 indexed epoch, uint256 accPerToken, uint256 liveEligible);
    event RentClaimed(uint256 indexed tokenId, address indexed to, uint256 amount);
    event Burned(uint256 indexed tokenId, address indexed owner, uint256 reward, uint256 rent);
    event HookFunded(uint256 amount);
    event HookDeferred(uint256 amount);
    event RentDeferred(address indexed to, uint256 amount); // a rent payment failed and was credited to `to`
    event OwedWithdrawn(address indexed account, address indexed to, uint256 amount);

    /// @dev ERC-4906.
    event MetadataUpdate(uint256 _tokenId);
    /// @dev ERC-4906 (declared for completeness; never emitted).
    event BatchMetadataUpdate(uint256 _fromTokenId, uint256 _toTokenId);

    error NotStarted();
    error OneMintPerBlock();
    error WrongPayment();
    error BadLevel();
    error LevelTooLow();
    error SerialUsed();
    error BadCurve();
    error BadOrder();
    error BadSolution();
    error NoSuchToken();
    error RevealTooEarly();
    error AlreadyRevealed();
    error HashUnavailable();
    error NotOwnerOrApproved();
    error NothingToClaim();
    error NoNextMintYet();
    error TooFresh();
    error TransferFailed();
    error Reentrancy();
    error BadDeployment();
}
