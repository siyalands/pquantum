// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// The integration project never compiles the contracts it deploys (they are built by contracts/core and
// contracts/market with different compilers). It talks to them through the minimal interfaces below, which
// repeat SPEC section 17 and the few Uniswap v4 entry points the tests and scripts need. A wrong signature
// here cannot hide: every one of them is called against the real bytecode in the tests.

struct TokenData {
    uint256 tokenId;
    bytes32 seed;
    bool revealed;
    bool fallbackSeed;
    uint16 level;
    uint16 epoch;
    uint64 mintedAt;
    uint64 mintBlock;
}

interface IRendererLike {
    function tokenURI(TokenData calldata token) external view returns (string memory);
    function contractURI() external view returns (string memory);
    /// The real renderer only (`Renderer` of contracts/core): the prime table it reads the field primes from.
    function PRIMES() external view returns (address);
}

interface ICollectionLike {
    function mint(uint16 level, uint64 serial, uint64 counter, uint256 n, uint256 k)
        external
        payable
        returns (uint256 tokenId);
    function mintPrice() external view returns (uint256);
    function priceOf(uint256 tokenId) external pure returns (uint256);
    function currentLevel() external view returns (uint256);
    function requiredBits() external view returns (uint16);
    function floorBits(uint256 epoch) external view returns (uint16);
    function levelState() external view returns (uint32 storedLevel, uint64 lastMintTime, uint64 lastMintBlock);
    function serialUsed(address miner, uint64 serial) external view returns (bool);
    function primeOf(uint16 level) external view returns (uint256);
    function lockRoot(address miner, uint16 level, uint64 serial, uint64 counter) external view returns (bytes32);
    function lockOf(address miner, uint16 level, uint64 serial, uint64 counter)
        external
        view
        returns (uint256 p, uint256 b, uint256 gx, uint256 gy, uint256 px, uint256 py);

    function totalMinted() external view returns (uint256);
    function totalBurned() external view returns (uint256);
    function totalSupply() external view returns (uint256);
    function epochOf(uint256 tokenId) external pure returns (uint256);
    function epochSize(uint256 epoch) external pure returns (uint256);
    function createdBefore(uint256 epoch) external pure returns (uint256);
    function currentEpoch() external view returns (uint256);

    function mintedAt(uint256 tokenId) external view returns (uint64);
    function mintBlock(uint256 tokenId) external view returns (uint64);
    function levelOf(uint256 tokenId) external view returns (uint16);
    function commitOf(uint256 tokenId) external view returns (bytes32);
    function seedOf(uint256 tokenId) external view returns (bytes32 seed, bool revealed, bool fallbackSeed);

    function reveal(uint256 tokenId) external;
    function revealCursor() external view returns (uint256);
    function revealStatus(uint256 tokenId) external view returns (uint8);

    function claimable(uint256 tokenId) external view returns (uint256);
    function claim(uint256 tokenId) external returns (uint256 amount);
    function claimMany(uint256[] calldata tokenIds) external returns (uint256 total);
    function burnReward(uint256 tokenId) external view returns (uint256);
    function burnRewardAt(uint256 tokenId, uint256 minted) external pure returns (uint256);
    function canBurn(uint256 tokenId) external view returns (bool ok, bool hasNext, uint256 readyAt);
    function burn(uint256 tokenId) external returns (uint256 reward);
    function accPerToken() external view returns (uint256);
    function liveEligible() external view returns (uint256);
    function hookDue() external view returns (uint256);
    function flushToHook() external;
    function owed(address account) external view returns (uint256);
    function totalOwed() external view returns (uint256);
    function withdrawOwed() external returns (uint256 amount);
    function withdrawOwedTo(address to) external returns (uint256 amount);

    function PRIMES() external view returns (address);
    function RENDERER() external view returns (address);
    function TOKEN() external view returns (address);
    function HOOK() external view returns (address);
    function START_BITS() external view returns (uint16);
    function LAUNCH_BITS() external view returns (uint16);
    function MINT_START() external view returns (uint64);
    function contractURI() external view returns (string memory);

    // ERC-721 / ERC-2981 / ERC-165
    function name() external view returns (string memory);
    function symbol() external view returns (string memory);
    function tokenURI(uint256 tokenId) external view returns (string memory);
    function ownerOf(uint256 tokenId) external view returns (address);
    function balanceOf(address owner) external view returns (uint256);
    function transferFrom(address from, address to, uint256 tokenId) external payable;
    function safeTransferFrom(address from, address to, uint256 tokenId) external payable;
    function safeTransferFrom(address from, address to, uint256 tokenId, bytes calldata data) external payable;
    function approve(address to, uint256 tokenId) external payable;
    function royaltyInfo(uint256 tokenId, uint256 salePrice) external view returns (address receiver, uint256 amount);
    function supportsInterface(bytes4 interfaceId) external view returns (bool);

    // testnet variant only
    function SWEEPER() external view returns (address);
    function sweep() external returns (uint256 amount);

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
    event EpochJoined(uint256 indexed epoch, uint256 accPerToken, uint256 liveEligible);
    event RentClaimed(uint256 indexed tokenId, address indexed to, uint256 amount);
    event Burned(uint256 indexed tokenId, address indexed owner, uint256 reward, uint256 rent);
    event HookFunded(uint256 amount);
    event HookDeferred(uint256 amount);
    event RentDeferred(address indexed to, uint256 amount);
    event OwedWithdrawn(address indexed account, address indexed to, uint256 amount);
    event Swept(address indexed to, uint256 amount);

    error NotStarted();
    error OneMintPerBlock();
    error WrongPayment();
    error LevelTooLow();
    error SerialUsed();
    error BadSolution();
    error NoSuchToken();
    error NothingToClaim();
    error NoNextMintYet();
    error TooFresh();
    error TransferFailed();
    error BadDeployment();
    error MainnetForbidden();
    error NotSweeper();
}

interface ITokenLike {
    function name() external view returns (string memory);
    function symbol() external view returns (string memory);
    function decimals() external view returns (uint8);
    function totalSupply() external view returns (uint256);
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external;
    function nonces(address owner) external view returns (uint256);
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function eip712Domain()
        external
        view
        returns (
            bytes1 fields,
            string memory name,
            string memory version,
            uint256 chainId,
            address verifyingContract,
            bytes32 salt,
            uint256[] memory extensions
        );

    function mint(address to, uint256 amount) external;
    function launchMint(uint256 amount) external;
    function burn(uint256 amount) external;
    function COLLECTION() external view returns (address);
    function HOOK() external view returns (address);
    function launchMinted() external view returns (bool);
    function launchSupply() external view returns (uint256);

    error NotCollection();
    error NotHook();
    error LaunchAlreadyMinted();
}

interface IHookLike {
    function openPool() external;
    function buyback() external;
    function buybackInSwap() external;
    function withdrawProject() external;
    function unwrapRoyalties() external;

    function launched() external view returns (bool);
    function tradingOpen() external view returns (bool);
    function tradingSince() external view returns (uint64);
    function currentFee() external view returns (uint256);
    function feeAt(uint256 timestamp) external view returns (uint256);
    function queue() external view returns (uint256);
    function launchReserve() external view returns (uint256);
    function launchEthUsed() external view returns (uint256);
    function launchLiquidity() external view returns (uint128);
    function projectDue() external view returns (uint256);
    function capNow() external view returns (uint256);
    function capState() external view returns (uint256 capBlock, uint256 spentInBlock, uint160 blockStartSqrt);
    function poolKey()
        external
        view
        returns (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks);
    function totals()
        external
        view
        returns (uint256 funded, uint256 fees, uint256 spentOnBuyback, uint256 tokenBurned, uint256 projectPaid);

    function POOL_MANAGER() external view returns (address);
    function TOKEN() external view returns (address);
    function COLLECTION() external view returns (address);
    function WETH() external view returns (address);
    function PROJECT() external view returns (address);
    function LAUNCH_PRICE() external view returns (uint256);
    function TRADING_OPENS_AT() external view returns (uint256);
    function CAP_DIVISOR() external view returns (uint256);
    function INIT_SQRT_PRICE_X96() external view returns (uint160);
    function FEE_BPS() external view returns (uint256);
    function DECAY_START_BPS() external view returns (uint256);
    function DECAY_WINDOW() external view returns (uint256);
    function SHIFT_BPS() external view returns (uint256);
    function SHIFT_Q96() external view returns (uint256);
    function PROJECT_BPS() external view returns (uint256);
    function TICK_SPACING() external view returns (int24);
    function TICK_LOWER() external view returns (int24);
    function TICK_UPPER() external view returns (int24);
    function HOOK_FLAGS() external view returns (uint160);

    // testnet variant only
    function SWEEPER() external view returns (address);
    function sweep() external;

    event Launched(uint128 liquidity, uint256 ethUsed, uint256 tokenUsed);
    event TradingOpened(uint64 since);
    event Funded(address indexed from, uint256 amount, uint256 queue);
    event FeeTaken(bool buying, uint256 amount);
    event BoughtAndBurned(uint256 spent, uint256 burned, uint256 queue);
    event ProjectPaid(uint256 amount);
    event Swept(address indexed to, uint256 eth, uint256 token, uint128 liquidityRemoved);

    error TradingClosed();
    error AlreadyLaunched();
    error NothingDue();
    error NotAllowed();
    error MainnetForbidden();
    error NotSweeper();
}

interface IWETHLike {
    function deposit() external payable;
    function withdraw(uint256 amount) external;
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
    function symbol() external view returns (string memory);
}

/// @dev ABI-compatible with v4-core's `PoolKey` (Currency and IHooks are address wrappers).
struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

struct ModifyLiquidityParams {
    int24 tickLower;
    int24 tickUpper;
    int256 liquidityDelta;
    bytes32 salt;
}

/// @dev The parts of the v4 PoolManager used here. `BalanceDelta` is an int256: amount0 in the upper 128 bits,
///      amount1 in the lower 128 bits.
interface IPoolManagerLike {
    function unlock(bytes calldata data) external returns (bytes memory);
    function initialize(PoolKey memory key, uint160 sqrtPriceX96) external returns (int24 tick);
    function swap(PoolKey memory key, SwapParams memory params, bytes calldata hookData) external returns (int256);
    function modifyLiquidity(PoolKey memory key, ModifyLiquidityParams memory params, bytes calldata hookData)
        external
        returns (int256 callerDelta, int256 feesAccrued);
    function donate(PoolKey memory key, uint256 amount0, uint256 amount1, bytes calldata hookData)
        external
        returns (int256);
    function sync(address currency) external;
    function take(address currency, address to, uint256 amount) external;
    function settle() external payable returns (uint256);
    function extsload(bytes32 slot) external view returns (bytes32);
    function owner() external view returns (address);

    event Swap(
        bytes32 indexed id,
        address indexed sender,
        int128 amount0,
        int128 amount1,
        uint160 sqrtPriceX96,
        uint128 liquidity,
        int24 tick,
        uint24 fee
    );
}
