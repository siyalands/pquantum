// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, toBeforeSwapDelta} from "v4-core/src/types/BeforeSwapDelta.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {SafeCast} from "v4-core/src/libraries/SafeCast.sol";
import {Pool} from "v4-core/src/libraries/Pool.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {IHook} from "./interfaces/IHook.sol";
import {IToken} from "./interfaces/IToken.sol";
import {IWETH} from "./interfaces/IWETH.sol";
import {ICollectionGate} from "./interfaces/ICollectionGate.sol";

/// @notice ERC-20 view used at launch.
interface IERC20Balance {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}

/// @notice The hook's one-time mint right on TOKEN.
interface ITokenLaunch {
    function launchMint(uint256 amount) external;
}

/// @notice Self-call used by `receive()` to open the pool without ever reverting.
interface IOpenPool {
    function openPool() external;
}

/// @title Hook
/// @notice Uniswap v4 hook and treasury for the single ETH/TOKEN pool (SPEC 15).
///
///         - Launch reserve and gate: until the collection reports `TRADING_OPENS_AT` mints the hook only
///           accumulates ETH. `openPool()` then mints TOKEN at `LAUNCH_PRICE` against the whole reserve,
///           adds both as a permanent full-range position and opens trading. No ETH comes from the deployer
///           and no TOKEN exists before that except what NFT burns minted.
///         - Fee: taken by the hook in ETH on the gross ETH side of every swap; the pool's LP fee is 0.
///           It starts at `DECAY_START_BPS` and falls linearly to `FEE_BPS` during `DECAY_WINDOW`.
///         - Treasury: every ETH inflow (mint ETH, fees, royalties, gifts) is split into the project share
///           (`PROJECT_BPS`, paid to the immutable `PROJECT`) and the buyback queue.
///         - Buyback and burn: at the end of every swap, and in `buyback()`, queued ETH buys TOKEN in the pool
///           and burns it, limited per block by 1/`CAP_DIVISOR` of the pool's ETH depth and by a 1 % price
///           move from the block-start price.
///         - Liquidity: only the hook adds liquidity, once, in `openPool()`; it can never be removed.
///
///         There is no owner, admin, pause, upgrade path or setter. Every parameter is a constant or an
///         immutable.
/// @dev Developed against Uniswap v4-core v4.0.0 (the version of the mainnet PoolManager). v4 does not call a
///      hook for actions the hook itself starts (`noSelfCall` in `Hooks.sol`), so the hook's own
///      `initialize`, `modifyLiquidity` and buyback `swap` calls never reach the callbacks below.
contract Hook is IHook {
    using StateLibrary for IPoolManager;
    using SafeCast for uint256;

    // ------------------------------------------------------------------------------------------------
    // Constants (SPEC 3.3)
    // ------------------------------------------------------------------------------------------------

    /// @notice Number of minted collection tokens from which the pool can be opened.
    uint256 public constant TRADING_OPENS_AT = 1016;
    /// @notice Price at which the pool opens, in wei per whole TOKEN (10^18 base units): the reference's
    ///         5 ETH : 1 000 000 TOKEN, confirmed by the owner as final. This is the only place the number
    ///         appears; the opening sqrt price and the minted amount are derived from it.
    uint256 public constant LAUNCH_PRICE = 0.000005 ether;
    /// @notice Gas that must be left in `receive()` for the lazy pool opening to be attempted. Opening costs
    ///         about 350k gas; below the floor the attempt is not started at all (it could only burn the gas
    ///         it was given), the ETH is accounted and `openPool()` stays callable by anyone.
    uint256 public constant OPEN_GAS_FLOOR = 500_000;
    /// @notice Trade fee after the launch decay, in bps of the ETH side.
    uint256 public constant FEE_BPS = 500;
    /// @notice Trade fee at the moment trading opens, in bps.
    uint256 public constant DECAY_START_BPS = 5000;
    /// @notice Length of the launch fee decay, in seconds of `block.timestamp` from the `openPool` block.
    uint256 public constant DECAY_WINDOW = 60;
    /// @notice Maximum TOKEN price increase per block that the buyback may cause, in bps.
    uint256 public constant SHIFT_BPS = 100;
    /// @notice `floor(2^96 * sqrt(10000 / 10100))`: factor applied to the block-start sqrt price.
    uint256 public constant SHIFT_Q96 = 78834968213693974763009544974;
    /// @notice The buyback may spend at most 1/`CAP_DIVISOR` of the pool's ETH depth per block (0.8 %).
    uint256 public constant CAP_DIVISOR = 125;
    /// @notice Share of every inflow owed to `PROJECT`, in bps.
    uint256 public constant PROJECT_BPS = 2500;
    /// @notice Tick spacing of the pool.
    int24 public constant TICK_SPACING = 60;
    /// @notice Lower tick of the permanent full-range position.
    int24 public constant TICK_LOWER = -887220;
    /// @notice Upper tick of the permanent full-range position.
    int24 public constant TICK_UPPER = 887220;
    /// @notice Permission bits this hook's address must carry (SPEC 15.1).
    uint160 public constant HOOK_FLAGS = 0x2ACC;

    uint160 private constant FLAG_MASK = 0x3FFF;
    uint256 private constant BPS = 10_000;
    uint256 private constant Q96 = 0x1000000000000000000000000;

    uint256 private constant ONE_TOKEN = 1e18;

    uint256 internal constant ACTION_LAUNCH = 1;
    uint256 internal constant ACTION_BUYBACK = 2;

    /// @dev Transient storage slots (EIP-1153): reentrancy lock and "launch in progress".
    uint256 private constant T_LOCK = uint256(keccak256("market.hook.lock")) - 1;
    uint256 private constant T_LAUNCHING = uint256(keccak256("market.hook.launching")) - 1;

    // ------------------------------------------------------------------------------------------------
    // Immutables
    // ------------------------------------------------------------------------------------------------

    /// @inheritdoc IHook
    address public immutable POOL_MANAGER;
    /// @inheritdoc IHook
    address public immutable TOKEN;
    /// @inheritdoc IHook
    address public immutable COLLECTION;
    /// @inheritdoc IHook
    address public immutable WETH;
    /// @inheritdoc IHook
    address public immutable PROJECT;
    /// @inheritdoc IHook
    uint160 public immutable INIT_SQRT_PRICE_X96;

    /// @dev `keccak256(abi.encode(poolKey))`.
    PoolId private immutable POOL_ID;

    // ------------------------------------------------------------------------------------------------
    // Storage (packed; see the getters for the SPEC names)
    // ------------------------------------------------------------------------------------------------

    // slot 0. `_queue` holds the launch reserve until the pool is open and the buyback queue afterwards.
    uint128 private _queue;
    uint128 private _projectDue;
    // slot 1
    uint160 private _blockStartSqrt;
    uint96 private _spentInBlock;
    // slot 2. `_liquidity` is the hook's full-range position, set once in `openPool()`. Nobody else can add
    // liquidity and the mainnet hook has no code that removes it, so it is also the pool's whole liquidity.
    // It fits 112 bits: the reserve is at most 2^96 - 1 wei and liquidity = reserve * sqrtPrice < reserve * 448.
    uint64 private _capBlock;
    uint64 private _tradingSince;
    bool private _launched;
    uint112 internal _liquidity;
    // slot 3 onwards: launch record and running totals (informational)
    uint128 private _launchEthUsed;
    uint128 private _totalFunded;
    uint128 private _totalFees;
    uint128 private _totalSpent;
    uint128 private _totalProjectPaid;
    uint256 private _totalTokenBurned;

    // ------------------------------------------------------------------------------------------------
    // Construction
    // ------------------------------------------------------------------------------------------------

    /// @param poolManager Uniswap v4 PoolManager.
    /// @param token Predicted address of TOKEN (deployed after the hook).
    /// @param collection Predicted address of the collection.
    /// @param weth WETH9.
    /// @param project Receiver of the project share. Can never be changed.
    /// @dev Reverts `BadDeployment` unless this contract's address carries exactly the flag bits `0x2ACC`
    ///      and all arguments are set.
    constructor(address poolManager, address token, address collection, address weth, address project) {
        if (uint160(address(this)) & FLAG_MASK != HOOK_FLAGS) revert BadDeployment();
        if (
            poolManager == address(0) || token == address(0) || collection == address(0) || weth == address(0)
                || project == address(0)
        ) revert BadDeployment();

        POOL_MANAGER = poolManager;
        TOKEN = token;
        COLLECTION = collection;
        WETH = weth;
        PROJECT = project;

        // sqrt price of LAUNCH_PRICE: floor(sqrt(floor(10^18 * 2^192 / LAUNCH_PRICE))), TOKEN base units per wei.
        uint256 sqrtPrice = Math.sqrt(FullMath.mulDiv(ONE_TOKEN, 1 << 192, LAUNCH_PRICE));
        if (sqrtPrice <= TickMath.MIN_SQRT_PRICE || sqrtPrice >= TickMath.MAX_SQRT_PRICE) revert BadDeployment();
        INIT_SQRT_PRICE_X96 = uint160(sqrtPrice);

        POOL_ID = PoolIdLibrary.toId(_key());
    }

    // ------------------------------------------------------------------------------------------------
    // Modifiers and guards
    // ------------------------------------------------------------------------------------------------

    modifier nonReentrant() {
        uint256 slot = T_LOCK;
        uint256 locked;
        assembly ("memory-safe") {
            locked := tload(slot)
        }
        if (locked != 0) revert Reentrancy();
        assembly ("memory-safe") {
            tstore(slot, 1)
        }
        _;
        assembly ("memory-safe") {
            tstore(slot, 0)
        }
    }

    function _isLocked() internal view returns (bool locked) {
        uint256 slot = T_LOCK;
        assembly ("memory-safe") {
            locked := tload(slot)
        }
    }

    function _onlyPoolManager() internal view {
        if (msg.sender != POOL_MANAGER) revert NotPoolManager();
    }

    function _checkKey(PoolKey calldata key) private view {
        if (
            Currency.unwrap(key.currency0) != address(0) || Currency.unwrap(key.currency1) != TOKEN || key.fee != 0
                || key.tickSpacing != TICK_SPACING || address(key.hooks) != address(this)
        ) revert WrongPool();
    }

    function _key() internal view returns (PoolKey memory) {
        return PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(TOKEN),
            fee: 0,
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(this))
        });
    }

    // ------------------------------------------------------------------------------------------------
    // Money in (SPEC 15.2)
    // ------------------------------------------------------------------------------------------------

    /// @notice Accepts ETH from anyone: mint ETH pushed by the collection, royalties, gifts. The amount is
    ///         split into the project share and, before the pool is open, the launch reserve; afterwards the
    ///         buyback queue. ETH sent by the PoolManager or by WETH is not accounted here; the code that
    ///         asked for it does that.
    /// @dev Cannot revert for any realistic amount (it would need 2^128 wei). The only external call is the
    ///      guarded attempt to open the pool when the collection pushes ETH while the pool is still closed
    ///      and at least `OPEN_GAS_FLOOR` gas is left: a self-call whose failure (gate not reached,
    ///      PoolManager already unlocked, re-entrancy lock held, out of gas) is swallowed. Below the floor
    ///      nothing is attempted. `openPool()` stays callable by anyone.
    receive() external payable {
        if (msg.sender == POOL_MANAGER || msg.sender == WETH) return;
        _fund(msg.sender, msg.value);
        if (!_launched && msg.sender == COLLECTION && gasleft() >= OPEN_GAS_FLOOR) {
            try IOpenPool(address(this)).openPool() {} catch {}
        }
    }

    /// @dev `Funded.queue` is the launch reserve before the pool is open and the buyback queue afterwards.
    function _fund(address from, uint256 amount) private {
        uint256 share = amount * PROJECT_BPS / BPS;
        uint128 newQueue = _queue + uint128(amount - share);
        _queue = newQueue;
        _projectDue += uint128(share);
        _totalFunded += uint128(amount);
        emit Funded(from, amount, newQueue);
    }

    /// @inheritdoc IHook
    function withdrawProject() external nonReentrant {
        uint256 amount = _projectDue;
        if (amount == 0) revert NothingDue();
        _projectDue = 0;
        _totalProjectPaid += uint128(amount);
        (bool ok,) = PROJECT.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit ProjectPaid(amount);
    }

    /// @inheritdoc IHook
    function unwrapRoyalties() external nonReentrant {
        uint256 bal = IWETH(WETH).balanceOf(address(this));
        if (bal == 0) revert NothingDue();
        IWETH(WETH).withdraw(bal);
        _fund(WETH, bal);
    }

    // ------------------------------------------------------------------------------------------------
    // Pool opening (SPEC 15.3 as amended by the owner: no deployer ETH, no genesis supply)
    // ------------------------------------------------------------------------------------------------

    /// @inheritdoc IHook
    /// @dev Once, by anyone, as soon as the collection reports `TRADING_OPENS_AT` mints. The outcome does not
    ///      depend on the caller. In one transaction: the pool is created at `LAUNCH_PRICE`, the hook mints
    ///      `T = floor(reserve * 10^18 / LAUNCH_PRICE)` TOKEN to itself (its one-time mint right), adds the
    ///      whole reserve and `T` as a full-range position, and trading opens with the launch fee decay
    ///      starting now. ETH the position did not take (rounding dust) becomes the first buyback queue;
    ///      TOKEN the position did not take is burned.
    function openPool() external nonReentrant {
        if (_launched) revert AlreadyLaunched();
        if (ICollectionGate(COLLECTION).totalMinted() < TRADING_OPENS_AT) revert TradingClosed();

        uint256 reserve = _queue;
        uint256 minted = FullMath.mulDiv(reserve, ONE_TOKEN, LAUNCH_PRICE);
        uint128 liquidity = _launchLiquidity(reserve, minted);
        if (liquidity == 0) revert NothingToLaunch();

        _launched = true;
        _tradingSince = uint64(block.timestamp);
        _liquidity = uint112(liquidity);

        IPoolManager(POOL_MANAGER).initialize(_key(), INIT_SQRT_PRICE_X96);
        ITokenLaunch(TOKEN).launchMint(minted);

        _setLaunching(liquidity);
        bytes memory result = IPoolManager(POOL_MANAGER).unlock(abi.encode(ACTION_LAUNCH));
        _setLaunching(0);
        (uint256 ethUsed, uint256 tokenUsed) = abi.decode(result, (uint256, uint256));

        // The reserve becomes liquidity; what is left of it is the buyback queue from now on.
        _queue = uint128(reserve - ethUsed);
        _launchEthUsed = uint128(ethUsed);

        uint256 left = IERC20Balance(TOKEN).balanceOf(address(this));
        if (left != 0) IToken(TOKEN).burn(left);

        emit Launched(liquidity, ethUsed, tokenUsed);
        emit TradingOpened(uint64(block.timestamp));
    }

    /// @inheritdoc IUnlockCallback
    /// @dev Reached only through this contract's own `unlock` calls (`openPool` and `buyback`): the
    ///      PoolManager calls back the caller of `unlock`.
    function unlockCallback(bytes calldata data) external virtual returns (bytes memory) {
        _onlyPoolManager();
        if (!_isLocked()) revert NotAllowed();
        uint256 action = abi.decode(data, (uint256));
        if (action == ACTION_BUYBACK) {
            _buyback();
            return "";
        }
        return _launchCallback(action);
    }

    function _launchCallback(uint256 action) internal returns (bytes memory) {
        uint256 liquidity = _launching();
        if (action == ACTION_LAUNCH && liquidity != 0) {
            return _addLaunchLiquidity(uint128(liquidity));
        }
        revert NotAllowed();
    }

    function _addLaunchLiquidity(uint128 liquidity) private returns (bytes memory) {
        IPoolManager manager = IPoolManager(POOL_MANAGER);

        (BalanceDelta delta,) = manager.modifyLiquidity(
            _key(),
            IPoolManager.ModifyLiquidityParams({
                tickLower: TICK_LOWER,
                tickUpper: TICK_UPPER,
                liquidityDelta: int256(uint256(liquidity)),
                salt: bytes32(0)
            }),
            ""
        );
        uint256 ethUsed = uint256(uint128(-delta.amount0()));
        uint256 tokenUsed = uint256(uint128(-delta.amount1()));

        // Native settle: make sure no ERC-20 is marked as synced (anyone can call `sync` beforehand).
        manager.sync(Currency.wrap(address(0)));
        manager.settle{value: ethUsed}();

        manager.sync(Currency.wrap(TOKEN));
        if (!IERC20Balance(TOKEN).transfer(POOL_MANAGER, tokenUsed)) revert TransferFailed();
        manager.settle();

        return abi.encode(ethUsed, tokenUsed);
    }

    /// @dev Liquidity of a full-range position at the opening price that needs at most the given amounts;
    ///      0 if it would not fit the pool (`uint128` and the per-tick maximum). With the ETH amount below
    ///      2^96 the result is below 2^105 (the opening sqrt price is about 447.2), so it fits `_liquidity`.
    function _launchLiquidity(uint256 ethAmount, uint256 tokenAmount) private view returns (uint128) {
        if (ethAmount > type(uint96).max) return 0;
        uint128 liquidity = LiquidityAmounts.getLiquidityForAmounts(
            INIT_SQRT_PRICE_X96,
            TickMath.getSqrtPriceAtTick(TICK_LOWER),
            TickMath.getSqrtPriceAtTick(TICK_UPPER),
            ethAmount,
            tokenAmount
        );
        if (liquidity > Pool.tickSpacingToMaxLiquidityPerTick(TICK_SPACING)) return 0;
        return liquidity;
    }

    /// @dev Transient: the liquidity being added by `openPool`, 0 at any other time.
    function _setLaunching(uint256 value) private {
        uint256 slot = T_LAUNCHING;
        assembly ("memory-safe") {
            tstore(slot, value)
        }
    }

    function _launching() private view returns (uint256 value) {
        uint256 slot = T_LAUNCHING;
        assembly ("memory-safe") {
            value := tload(slot)
        }
    }

    // ------------------------------------------------------------------------------------------------
    // Trading gate (SPEC 15.4)
    // ------------------------------------------------------------------------------------------------

    /// @inheritdoc IHook
    /// @dev True from `openPool()` on; it never closes again.
    function tradingOpen() public view returns (bool) {
        return _launched;
    }

    /// @dev First step of `beforeSwap` and of `buyback()`. The PoolManager already refuses swaps in a pool
    ///      that does not exist, so for swaps this is a second line of defence.
    function _openGate() private view {
        if (!_launched) revert TradingClosed();
    }

    // ------------------------------------------------------------------------------------------------
    // Fee (SPEC 15.5)
    // ------------------------------------------------------------------------------------------------

    /// @inheritdoc IHook
    function feeAt(uint256 timestamp) public view returns (uint256 bps) {
        uint256 since = _tradingSince;
        if (since == 0 || timestamp >= since + DECAY_WINDOW) return FEE_BPS;
        if (timestamp <= since) return DECAY_START_BPS;
        return FEE_BPS + (DECAY_START_BPS - FEE_BPS) * (since + DECAY_WINDOW - timestamp) / DECAY_WINDOW;
    }

    /// @inheritdoc IHook
    function currentFee() public view returns (uint256 bps) {
        return feeAt(block.timestamp);
    }

    /// @dev `ceil(amount * 10000 / (10000 - f)) - amount`: the fee that makes `amount` the net of a gross.
    function _feeOnTop(uint256 amount, uint256 f) private pure returns (uint256) {
        return (amount * BPS + (BPS - f) - 1) / (BPS - f) - amount;
    }

    function _takeFee(bool buying, uint256 fee) private {
        IPoolManager(POOL_MANAGER).take(Currency.wrap(address(0)), address(this), fee);
        _totalFees += uint128(fee);
        _fund(POOL_MANAGER, fee);
        emit FeeTaken(buying, fee);
    }

    // ------------------------------------------------------------------------------------------------
    // Swap callbacks
    // ------------------------------------------------------------------------------------------------

    /// @inheritdoc IHooks
    /// @dev Opens the gate, records the block-start price, and takes the fee when ETH is the specified
    ///      currency (buy with exact ETH in; sell with exact ETH out). `hookData` is ignored.
    function beforeSwap(address, PoolKey calldata key, IPoolManager.SwapParams calldata params, bytes calldata)
        external
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        _onlyPoolManager();
        _checkKey(key);
        _openGate();
        _touchBlock();

        int128 feeDelta;
        bool exactInput = params.amountSpecified < 0;
        if (params.zeroForOne == exactInput) {
            uint256 f = currentFee();
            uint256 fee;
            if (exactInput) {
                // Buy, exact ETH in x: fee = floor(x * f / 10000); the pool swaps x - fee.
                uint256 x;
                unchecked {
                    x = uint256(-params.amountSpecified);
                }
                fee = uint256(x.toUint128()) * f / BPS;
            } else {
                // Sell, exact ETH out y: the pool delivers g = ceil(y * 10000 / (10000 - f)); fee = g - y.
                fee = _feeOnTop(uint256(uint256(params.amountSpecified).toUint128()), f);
            }
            if (fee != 0) {
                feeDelta = fee.toInt128();
                _takeFee(params.zeroForOne, fee);
            }
        }
        return (IHooks.beforeSwap.selector, toBeforeSwapDelta(feeDelta, 0), 0);
    }

    /// @inheritdoc IHooks
    /// @dev Takes the fee when ETH is the unspecified currency (sell with exact TOKEN in; buy with exact TOKEN
    ///      out), then runs the buyback. `hookData` is ignored.
    function afterSwap(
        address,
        PoolKey calldata key,
        IPoolManager.SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata
    ) external returns (bytes4, int128) {
        _onlyPoolManager();
        _checkKey(key);

        int128 feeDelta;
        bool exactInput = params.amountSpecified < 0;
        if (params.zeroForOne != exactInput) {
            uint256 f = currentFee();
            int256 eth = delta.amount0();
            uint256 fee;
            if (params.zeroForOne) {
                // Buy, exact TOKEN out: the pool took `in` ETH; the swapper pays g = ceil(in * 10000 / (10000 - f)).
                if (eth < 0) fee = _feeOnTop(uint256(-eth), f);
            } else {
                // Sell, exact TOKEN in: the pool delivered `out` ETH; fee = ceil(out * f / 10000).
                if (eth > 0) fee = (uint256(eth) * f + BPS - 1) / BPS;
            }
            if (fee != 0) {
                feeDelta = fee.toInt128();
                _takeFee(params.zeroForOne, fee);
            }
        }

        // The buyback must never be able to block somebody's trade: if it cannot complete (for example the
        // PoolManager does not yet hold the TOKEN it bought because the swapper settles later, or the
        // caller left an ERC-20 marked as synced), it is undone and skipped. The ETH stays queued.
        if (_queue != 0 && _spentInBlock < _capAt(_blockStartSqrt)) {
            try IHook(address(this)).buybackInSwap() {} catch {}
        }
        return (IHooks.afterSwap.selector, feeDelta);
    }

    // ------------------------------------------------------------------------------------------------
    // Buyback and burn (SPEC 15.6)
    // ------------------------------------------------------------------------------------------------

    /// @inheritdoc IHook
    function buyback() external nonReentrant {
        _openGate();
        _touchBlock();
        IPoolManager(POOL_MANAGER).unlock(abi.encode(ACTION_BUYBACK));
    }

    /// @inheritdoc IHook
    /// @dev Only callable by the hook itself, from `afterSwap`, so that a failing buyback can be undone
    ///      without undoing the swap around it. The PoolManager still sees the hook as the caller.
    function buybackInSwap() external {
        if (msg.sender != address(this)) revert NotAllowed();
        _buyback();
    }

    /// @dev On the first hook touch of a block: reset the per-block spend and record the pool price before
    ///      anything traded in this block. Every swap in the pool passes through `beforeSwap`, and nobody
    ///      else can change liquidity, so this is the price at the start of the block.
    function _touchBlock() private {
        if (block.number != _capBlock) {
            (uint160 sqrtPriceX96,,,) = IPoolManager(POOL_MANAGER).getSlot0(POOL_ID);
            _capBlock = uint64(block.number);
            _blockStartSqrt = sqrtPriceX96;
            _spentInBlock = 0;
        }
    }

    /// @dev The per-block ETH cap for a block whose first trade found the pool at `sqrtPriceX96`:
    ///      1/`CAP_DIVISOR` of the pool's ETH depth at that price, `liquidity * 2^96 / sqrtPriceX96`. Both
    ///      inputs are out of a single transaction's reach: the liquidity never changes after `openPool()`
    ///      and the price is the one recorded before the block's first trade. 0 while there is no pool;
    ///      at least 1 wei once there is one, so that a pool with almost no ETH left cannot stall the queue.
    function _capAt(uint256 sqrtPriceX96) private view returns (uint256 cap) {
        uint256 liquidity_ = _liquidity;
        if (liquidity_ == 0 || sqrtPriceX96 == 0) return 0;
        // liquidity < 2^112, so the shift cannot overflow
        cap = (liquidity_ << 96) / sqrtPriceX96 / CAP_DIVISOR;
        if (cap == 0) return 1;
        if (cap > type(uint96).max) cap = type(uint96).max;
    }

    /// @dev Must run while the PoolManager is unlocked. Buys TOKEN with at most
    ///      `min(queue, cap - spentInBlock)` ETH, never pushing the price beyond 1 % above the
    ///      block-start price, and burns what it bought. The swap is made by the hook itself, so no hook
    ///      callback runs for it: it pays no fee and cannot recurse.
    function _buyback() internal {
        uint256 queued = _queue;
        if (queued == 0 || !_launched) return;
        // Both callers touch the block first; a stale block record means there is nothing to measure against.
        if (block.number != _capBlock) return;
        uint256 spentBefore = _spentInBlock;
        uint256 startSqrt = _blockStartSqrt;
        uint256 cap = _capAt(startSqrt);
        if (spentBefore >= cap) return;
        uint256 budget = cap - spentBefore;
        if (budget > queued) budget = queued;

        uint256 limit = FullMath.mulDiv(startSqrt, SHIFT_Q96, Q96);
        (uint160 current,,,) = IPoolManager(POOL_MANAGER).getSlot0(POOL_ID);
        if (current <= limit || limit <= TickMath.MIN_SQRT_PRICE) return;

        BalanceDelta delta = IPoolManager(POOL_MANAGER)
            .swap(
                _key(),
                IPoolManager.SwapParams({
                    zeroForOne: true, amountSpecified: -int256(budget), sqrtPriceLimitX96: uint160(limit)
                }),
                ""
            );
        int256 eth = delta.amount0();
        int256 tok = delta.amount1();
        uint256 spent = eth < 0 ? uint256(-eth) : 0;
        uint256 bought = tok > 0 ? uint256(tok) : 0;
        if (spent == 0 && bought == 0) return;

        // An exact-input swap never takes more than its input; `spent <= budget <= queue`.
        uint128 newQueue = _queue - uint128(spent);
        _queue = newQueue;
        _spentInBlock = uint96(spentBefore + spent);
        _totalSpent += uint128(spent);
        _totalTokenBurned += bought;

        if (spent != 0) IPoolManager(POOL_MANAGER).settle{value: spent}();
        if (bought != 0) {
            IPoolManager(POOL_MANAGER).take(Currency.wrap(TOKEN), address(this), bought);
            IToken(TOKEN).burn(bought);
        }
        emit BoughtAndBurned(spent, bought, newQueue);
    }

    // ------------------------------------------------------------------------------------------------
    // Liquidity and initialisation callbacks (SPEC 15.3)
    // ------------------------------------------------------------------------------------------------

    /// @inheritdoc IHooks
    /// @dev Only the hook may create a pool that uses it. The PoolManager skips this callback for the hook's
    ///      own `initialize` call, so in practice every call that arrives here is refused.
    function beforeInitialize(address sender, PoolKey calldata key, uint160) external view returns (bytes4) {
        _onlyPoolManager();
        _checkKey(key);
        if (sender != address(this)) revert NotAllowed();
        return IHooks.beforeInitialize.selector;
    }

    /// @inheritdoc IHooks
    /// @dev Only the hook, only during `openPool`. As above, the hook's own call does not arrive here.
    function beforeAddLiquidity(
        address sender,
        PoolKey calldata key,
        IPoolManager.ModifyLiquidityParams calldata,
        bytes calldata
    ) external view returns (bytes4) {
        _onlyPoolManager();
        _checkKey(key);
        if (sender != address(this) || _launching() == 0) revert NotAllowed();
        return IHooks.beforeAddLiquidity.selector;
    }

    /// @inheritdoc IHooks
    /// @dev Always reverts: liquidity can never be withdrawn. Also reached by a zero-liquidity "poke".
    function beforeRemoveLiquidity(
        address,
        PoolKey calldata key,
        IPoolManager.ModifyLiquidityParams calldata,
        bytes calldata
    ) external view returns (bytes4) {
        _onlyPoolManager();
        _checkKey(key);
        revert LiquidityLocked();
    }

    // ------------------------------------------------------------------------------------------------
    // Callbacks without a permission flag
    // ------------------------------------------------------------------------------------------------

    /// @inheritdoc IHooks
    function afterInitialize(address, PoolKey calldata, uint160, int24) external view returns (bytes4) {
        _onlyPoolManager();
        revert HookNotImplemented();
    }

    /// @inheritdoc IHooks
    function afterAddLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external view returns (bytes4, BalanceDelta) {
        _onlyPoolManager();
        revert HookNotImplemented();
    }

    /// @inheritdoc IHooks
    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external view returns (bytes4, BalanceDelta) {
        _onlyPoolManager();
        revert HookNotImplemented();
    }

    /// @inheritdoc IHooks
    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external view returns (bytes4) {
        _onlyPoolManager();
        revert HookNotImplemented();
    }

    /// @inheritdoc IHooks
    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external view returns (bytes4) {
        _onlyPoolManager();
        revert HookNotImplemented();
    }

    // ------------------------------------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------------------------------------

    /// @inheritdoc IHook
    function launched() external view returns (bool) {
        return _launched;
    }

    /// @inheritdoc IHook
    function tradingSince() external view returns (uint64) {
        return _tradingSince;
    }

    /// @inheritdoc IHook
    function queue() external view returns (uint256) {
        return _launched ? _queue : 0;
    }

    /// @inheritdoc IHook
    function launchReserve() external view returns (uint256) {
        return _launched ? 0 : _queue;
    }

    /// @inheritdoc IHook
    function launchEthUsed() external view returns (uint256) {
        return _launchEthUsed;
    }

    /// @inheritdoc IHook
    function projectDue() external view returns (uint256) {
        return _projectDue;
    }

    /// @inheritdoc IHook
    function launchLiquidity() external view returns (uint128) {
        return _liquidity;
    }

    /// @inheritdoc IHook
    /// @dev Uses the recorded block-start price if the hook was already touched in this block, otherwise the
    ///      pool's current price (which the first touch of this block would record).
    function capNow() external view returns (uint256) {
        if (!_launched) return 0;
        if (block.number == _capBlock) return _capAt(_blockStartSqrt);
        (uint160 sqrtPriceX96,,,) = IPoolManager(POOL_MANAGER).getSlot0(POOL_ID);
        return _capAt(sqrtPriceX96);
    }

    /// @inheritdoc IHook
    /// @dev The stored values of the last block the hook was touched in; they are reset at the first swap or
    ///      `buyback()` of a later block.
    function capState() external view returns (uint256 capBlock, uint256 spentInBlock, uint160 blockStartSqrt) {
        return (_capBlock, _spentInBlock, _blockStartSqrt);
    }

    /// @inheritdoc IHook
    function poolKey()
        external
        view
        returns (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)
    {
        return (address(0), TOKEN, 0, TICK_SPACING, address(this));
    }

    /// @inheritdoc IHook
    /// @dev `funded` counts every accounted inflow (fees included); `tokenBurned` counts buyback burns only,
    ///      not the leftover burned when the pool opened. At all times
    ///      `funded == launchReserve + queue + projectDue + spentOnBuyback + projectPaid + launchEthUsed`.
    function totals()
        external
        view
        returns (uint256 funded, uint256 fees, uint256 spentOnBuyback, uint256 tokenBurned, uint256 projectPaid)
    {
        return (_totalFunded, _totalFees, _totalSpent, _totalTokenBurned, _totalProjectPaid);
    }
}
