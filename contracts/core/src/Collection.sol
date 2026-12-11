// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Lock} from "./Lock.sol";
import {ICollection} from "./interfaces/ICollection.sol";
import {IHookWiring} from "./interfaces/IHookWiring.sol";
import {IRenderer} from "./interfaces/IRenderer.sol";
import {IToken} from "./interfaces/IToken.sol";
import {ERC2981} from "solady/tokens/ERC2981.sol";
import {ERC721} from "solady/tokens/ERC721.sol";
import {LibBit} from "solady/utils/LibBit.sol";

/// @title Collection
/// @notice ERC-721 whose tokens are minted by breaking an elliptic-curve discrete-log lock (SPEC sections 5-13).
/// The contract verifies the lock, runs the difficulty controller, prices mints by epoch, splits each payment
/// between the hook and the rent ledger, mints TOKEN on burns and fixes each token's seed from the block after
/// its mint.
/// @dev No owner, no admin, no pause, no upgrade path: every parameter is a constant or an immutable.
contract Collection is ERC721, ERC2981, ICollection {
    // ------------------------------------------------------------------------------------------ constants

    uint256 internal constant MIN_BITS = 40;
    uint256 internal constant MAX_BITS = 256;
    uint256 internal constant LEVEL_UNIT = 240;
    uint256 internal constant MINT_STEP = 60;
    uint256 internal constant FLOOR_STEP_BITS = 2;
    uint256 internal constant IDLE_GRACE = 3600;
    uint256 internal constant RELIEF_MAX = 480;
    uint256 internal constant REVEAL_PER_MINT = 2;
    uint256 internal constant REVEAL_SCAN = 8;
    uint256 internal constant BLOCKHASH_WINDOW = 256;
    uint256 internal constant HISTORY_WINDOW = 8191;
    address internal constant HISTORY_ADDRESS = 0x0000F90827F1C53a10cb7A02335B175320002935;
    bytes32 internal constant PRIMES_CODEHASH = 0xe0f16b1a85d22e366bfff0b46e3cc30e42e723c7a54ce761c67ee3b2b6240ef3;

    uint256 internal constant EPOCH0 = 8;
    uint256 internal constant PRICE_EPOCH0 = 69e12;
    uint256 internal constant PRICE_STEP = 20e12;
    uint256 internal constant RENT_STEP = 14e12;
    uint256 internal constant HOOK_STEP = 6e12;
    uint256 internal constant DEAD_TO_HOOK_BPS = 3000;
    uint256 internal constant ACC_SCALE = 1e18;
    uint256 internal constant BURN_BASE = 1000e18;
    uint256 internal constant BURN_DELAY = 600;
    uint96 internal constant ROYALTY_BPS = 500;

    // Layout of the 96 bits of per-token extra data kept next to the owner (they survive transfers and burns):
    // [0, 40) mintedAt, [40, 80) mintBlock, [80, 94) level, bit 94 revealed, bit 95 fallback seed.
    uint256 private constant _MASK_40 = (1 << 40) - 1;
    uint256 private constant _MASK_14 = (1 << 14) - 1;
    uint256 private constant _SHIFT_BLOCK = 40;
    uint256 private constant _SHIFT_LEVEL = 80;
    uint256 private constant _FLAG_REVEALED = 1 << 94;
    uint256 private constant _FLAG_FALLBACK = 1 << 95;

    // ------------------------------------------------------------------------------------------ immutables

    /// @inheritdoc ICollection
    address public immutable PRIMES;
    /// @inheritdoc ICollection
    address public immutable RENDERER;
    /// @inheritdoc ICollection
    address public immutable TOKEN;
    /// @inheritdoc ICollection
    address public immutable HOOK;
    /// @inheritdoc ICollection
    uint16 public immutable START_BITS;
    /// @inheritdoc ICollection
    uint16 public immutable LAUNCH_BITS;
    /// @inheritdoc ICollection
    uint64 public immutable MINT_START;

    // ------------------------------------------------------------------------------------------ storage

    /// @dev Controller and counters, one slot, written once per mint.
    struct Global {
        uint32 storedLevel; // units of 1/240 bit, value after the last mint
        uint64 lastMintTime;
        uint64 lastMintBlock;
        uint48 totalMinted;
        uint48 revealCursor; // every token below it is revealed
    }

    /// @dev Rent ledger counters, one slot.
    struct Ledger {
        uint64 liveEligible;
        uint64 totalBurned;
        uint128 hookDue;
    }

    string private _name;
    string private _symbol;
    Global private _g;
    Ledger private _ledger;

    /// @inheritdoc ICollection
    uint256 public accPerToken;
    /// @inheritdoc ICollection
    mapping(uint256 epoch => uint256) public joinAcc;
    /// @inheritdoc ICollection
    mapping(uint256 epoch => uint256) public burnedInEpoch;

    /// @inheritdoc ICollection
    mapping(address account => uint256) public owed;
    /// @inheritdoc ICollection
    uint256 public totalOwed;

    mapping(uint256 tokenId => uint256) private _cursor;
    /// @dev The commit until the reveal, the seed afterwards.
    mapping(uint256 tokenId => bytes32) private _commitOrSeed;
    /// @dev One bit per (miner, serial).
    mapping(address miner => mapping(uint256 word => uint256)) private _serialBits;

    bool private transient _entered;

    // ------------------------------------------------------------------------------------------ construction

    /// @param name_ ERC-721 name.
    /// @param symbol_ ERC-721 symbol.
    /// @param primes The prime table contract (runtime code `0x00 || primes.bin`).
    /// @param renderer The renderer; cannot be changed afterwards.
    /// @param token The ERC-20 minted on burns.
    /// @param hook The hook / treasury that receives mint ETH and royalties.
    /// @param startBits Level floor of epoch 0, in bits.
    /// @param launchBits Level at `mintStart`, in bits.
    /// @param mintStart Unix time at which minting opens.
    constructor(
        string memory name_,
        string memory symbol_,
        address primes,
        address renderer,
        address token,
        address hook,
        uint16 startBits,
        uint16 launchBits,
        uint64 mintStart
    ) {
        if (
            primes.codehash != PRIMES_CODEHASH || renderer.code.length == 0 || token.code.length == 0
                || hook.code.length == 0 || startBits < MIN_BITS || startBits > launchBits || launchBits > MAX_BITS
                || mintStart < block.timestamp
        ) revert BadDeployment();
        if (
            IHookWiring(hook).COLLECTION() != address(this) || IHookWiring(hook).TOKEN() != token
                || IToken(token).COLLECTION() != address(this) || IToken(token).HOOK() != hook
        ) revert BadDeployment();

        _name = name_;
        _symbol = symbol_;
        PRIMES = primes;
        RENDERER = renderer;
        TOKEN = token;
        HOOK = hook;
        START_BITS = startBits;
        LAUNCH_BITS = launchBits;
        MINT_START = mintStart;

        _g = Global({
            // launchBits <= 256, so the level is at most 61440
            // forge-lint: disable-next-line(unsafe-typecast)
            storedLevel: uint32(LEVEL_UNIT * launchBits),
            lastMintTime: mintStart,
            lastMintBlock: 0,
            totalMinted: 0,
            revealCursor: 1
        });
        _setDefaultRoyalty(hook, ROYALTY_BPS);
    }

    /// @dev Transient-storage reentrancy guard (EIP-1153) shared by every function that moves ETH or mints.
    modifier nonReentrant() {
        _enter();
        _;
        _leave();
    }

    function _enter() private {
        if (_entered) revert Reentrancy();
        _entered = true;
    }

    function _leave() private {
        _entered = false;
    }

    // ------------------------------------------------------------------------------------------ mining

    /// @inheritdoc ICollection
    /// @notice Mints the next token to the caller for a solved lock. `msg.value` must equal `mintPrice()`.
    /// @param level Lock size in bits (40-256); must satisfy `240 * level >= currentLevel()`.
    /// @param serial Miner-chosen number; each (miner, serial) can be minted once.
    /// @param counter The counter for which the derived curve has prime order.
    /// @param n The order of the curve.
    /// @param k The solution: `k * G = P`, `0 < k < n`.
    function mint(uint16 level, uint64 serial, uint64 counter, uint256 n, uint256 k)
        external
        payable
        nonReentrant
        returns (uint256 tokenId)
    {
        if (block.timestamp < MINT_START) revert NotStarted();
        Global memory g = _g;
        if (block.number == g.lastMintBlock) revert OneMintPerBlock();
        tokenId = uint256(g.totalMinted) + 1;
        uint256 e = epochOf(tokenId);
        if (msg.value != priceOf(tokenId)) revert WrongPayment();
        if (level < MIN_BITS || level > MAX_BITS) revert BadLevel();
        uint256 cur = _currentLevel(g.storedLevel, g.lastMintTime, e, block.timestamp);
        if (LEVEL_UNIT * level < cur) revert LevelTooLow();
        {
            mapping(uint256 => uint256) storage bits = _serialBits[msg.sender];
            uint256 word = bits[serial >> 8];
            // one bit per serial: 1 shifted by the low 8 bits of the serial
            // forge-lint: disable-next-line(incorrect-shift)
            uint256 bit = 1 << (serial & 0xff);
            if (word & bit != 0) revert SerialUsed();
            bits[serial >> 8] = word | bit;
        }
        bytes32 commit = _checkLock(msg.sender, level, serial, counter, n, k);

        uint256 newLevel = cur + MINT_STEP;
        // cur <= 240 * level <= 61440 here, so the casts cannot truncate
        // cur <= 240 * level <= 61440, so newLevel <= 61500
        // forge-lint: disable-next-line(unsafe-typecast)
        g.storedLevel = uint32(newLevel);
        // unix time
        // forge-lint: disable-next-line(unsafe-typecast)
        g.lastMintTime = uint64(block.timestamp);
        // block number
        // forge-lint: disable-next-line(unsafe-typecast)
        g.lastMintBlock = uint64(block.number);
        // one mint per block: 2^48 tokens are out of reach
        // forge-lint: disable-next-line(unsafe-typecast)
        g.totalMinted = uint48(tokenId);

        uint256 toHook = _split(tokenId, e, msg.value);

        _commitOrSeed[tokenId] = commit;
        _mintAndSetExtraDataUnchecked(
            msg.sender,
            tokenId,
            uint96(
                (block.timestamp & _MASK_40) | ((block.number & _MASK_40) << _SHIFT_BLOCK)
                    | (uint256(level) << _SHIFT_LEVEL)
            )
        );

        // the cursor never exceeds tokenId
        // forge-lint: disable-next-line(unsafe-typecast)
        g.revealCursor = uint48(_autoReveal(g.revealCursor, tokenId));
        _g = g;

        _fundHook(toHook);
        emit Mined(tokenId, msg.sender, level, serial, counter, n, k, commit, msg.value, newLevel);
    }

    /// @dev Sections 5-7 for the lock of `miner`. Reverts `BadCurve`, `BadOrder` or `BadSolution`; returns the
    /// commit. Virtual only so that test harnesses can exercise the economy without solving locks; the deployed
    /// contract is `Collection` itself.
    function _checkLock(address miner, uint256 level, uint256 serial, uint256 counter, uint256 n, uint256 k)
        internal
        view
        virtual
        returns (bytes32 commit)
    {
        bytes32 root = Lock.root(block.chainid, address(this), miner, level, serial, counter);
        Lock.Status status = Lock.check(_prime(level), root, n, k);
        if (status != Lock.Status.Ok) {
            if (status == Lock.Status.BadCurve) revert BadCurve();
            if (status == Lock.Status.BadOrder) revert BadOrder();
            revert BadSolution();
        }
        commit = Lock.commitOf(root, k);
    }

    /// @dev `p_level`; the caller has checked `MIN_BITS <= level <= MAX_BITS`.
    function _prime(uint256 level) private view returns (uint256 p) {
        address table = PRIMES;
        assembly ("memory-safe") {
            extcodecopy(table, 0x00, add(1, shl(5, sub(level, 40))), 0x20)
            p := mload(0x00)
        }
    }

    /// @inheritdoc ICollection
    function mintPrice() external view returns (uint256) {
        return priceOf(uint256(_g.totalMinted) + 1);
    }

    /// @inheritdoc ICollection
    function priceOf(uint256 tokenId) public pure returns (uint256) {
        uint256 e = epochOf(tokenId);
        return e == 0 ? PRICE_EPOCH0 : PRICE_STEP * createdBefore(e);
    }

    /// @inheritdoc ICollection
    function serialUsed(address miner, uint64 serial) external view returns (bool) {
        // one bit per serial: 1 shifted by the low 8 bits of the serial
        // forge-lint: disable-next-line(incorrect-shift)
        return _serialBits[miner][serial >> 8] & (1 << (serial & 0xff)) != 0;
    }

    /// @inheritdoc ICollection
    function primeOf(uint16 level) public view returns (uint256 p) {
        if (level < MIN_BITS || level > MAX_BITS) revert BadLevel();
        return _prime(level);
    }

    /// @inheritdoc ICollection
    function lockRoot(address miner, uint16 level, uint64 serial, uint64 counter) public view returns (bytes32) {
        return Lock.root(block.chainid, address(this), miner, level, serial, counter);
    }

    /// @inheritdoc ICollection
    /// @dev Reverts `BadLevel` for a level outside the table and `BadCurve` for a degenerate `b`.
    function lockOf(address miner, uint16 level, uint64 serial, uint64 counter)
        external
        view
        returns (uint256 p, uint256 b, uint256 gx, uint256 gy, uint256 px, uint256 py)
    {
        p = primeOf(level);
        bytes32 root = lockRoot(miner, level, serial, counter);
        bool ok;
        (b, ok) = Lock.curveB(root, p);
        if (!ok) revert BadCurve();
        (gx, gy) = Lock.hashToCurve(Lock.TAG_G, root, b, p);
        (px, py) = Lock.hashToCurve(Lock.TAG_P, root, b, p);
    }

    /// @inheritdoc ICollection
    function isPrime(uint256 n) external view returns (bool) {
        return Lock.isPrime(n);
    }

    // ------------------------------------------------------------------------------------------ controller

    /// @dev SPEC section 9. `e` is the epoch of the token about to be minted. `t < lastMintTime` (only possible
    /// in views before `MINT_START`) is treated as no time elapsed.
    function _currentLevel(uint256 storedLevel, uint256 lastMintTime, uint256 e, uint256 t)
        internal
        view
        returns (uint256)
    {
        unchecked {
            uint256 idle = t > lastMintTime ? t - lastMintTime : 0;
            uint256 decayed = storedLevel > idle ? storedLevel - idle : 0;
            uint256 relief = idle > IDLE_GRACE ? idle - IDLE_GRACE : 0;
            if (relief > RELIEF_MAX) relief = RELIEF_MAX;
            // floor >= 240 * START_BITS >= 9600 > RELIEF_MAX
            uint256 eff = LEVEL_UNIT * floorBits(e) - relief;
            uint256 lowest = LEVEL_UNIT * START_BITS;
            if (eff < lowest) eff = lowest;
            return eff > decayed ? eff : decayed;
        }
    }

    /// @inheritdoc ICollection
    function currentLevel() public view returns (uint256 units) {
        return levelAt(block.timestamp);
    }

    /// @inheritdoc ICollection
    function levelAt(uint256 timestamp) public view returns (uint256 units) {
        Global memory g = _g;
        return _currentLevel(g.storedLevel, g.lastMintTime, epochOf(uint256(g.totalMinted) + 1), timestamp);
    }

    /// @inheritdoc ICollection
    function requiredBits() external view returns (uint16) {
        // the level never exceeds 61500 units (257 bits)
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint16((currentLevel() + LEVEL_UNIT - 1) / LEVEL_UNIT);
    }

    /// @inheritdoc ICollection
    /// @dev The floor without idle relief: `min(START_BITS + 2 * epoch, MAX_BITS)`.
    function floorBits(uint256 epoch) public view returns (uint16) {
        unchecked {
            // MAX_BITS = 256
            // forge-lint: disable-next-line(unsafe-typecast)
            if (epoch >= MAX_BITS) return uint16(MAX_BITS);
            uint256 bits_ = START_BITS + FLOOR_STEP_BITS * epoch;
            // at most MAX_BITS = 256
            // forge-lint: disable-next-line(unsafe-typecast)
            return uint16(bits_ > MAX_BITS ? MAX_BITS : bits_);
        }
    }

    /// @inheritdoc ICollection
    function levelState() external view returns (uint32 storedLevel, uint64 lastMintTime, uint64 lastMintBlock) {
        Global memory g = _g;
        return (g.storedLevel, g.lastMintTime, g.lastMintBlock);
    }

    // ------------------------------------------------------------------------------------------ epochs

    /// @inheritdoc ICollection
    function totalMinted() public view returns (uint256) {
        return _g.totalMinted;
    }

    /// @inheritdoc ICollection
    function totalBurned() external view returns (uint256) {
        return _ledger.totalBurned;
    }

    /// @inheritdoc ICollection
    function totalSupply() external view returns (uint256) {
        return uint256(_g.totalMinted) - _ledger.totalBurned;
    }

    /// @inheritdoc ICollection
    /// @dev `bitLength(tokenId + 7) - 4`; 0 for token id 0. Ids so large that `tokenId + 7` needs 257 bits are in
    /// epoch 253.
    function epochOf(uint256 tokenId) public pure returns (uint256) {
        unchecked {
            if (tokenId == 0) return 0;
            if (tokenId > type(uint256).max - 7) return 253;
            return LibBit.fls(tokenId + 7) - 3;
        }
    }

    /// @inheritdoc ICollection
    /// @dev Reverts (arithmetic panic) for epochs whose size does not fit 256 bits.
    function epochSize(uint256 epoch) public pure returns (uint256) {
        return EPOCH0 * 2 ** epoch;
    }

    /// @inheritdoc ICollection
    /// @dev Reverts (arithmetic panic) for epochs beyond 253, whose result does not fit 256 bits.
    function createdBefore(uint256 epoch) public pure returns (uint256) {
        return EPOCH0 * (2 ** epoch - 1);
    }

    /// @inheritdoc ICollection
    function currentEpoch() external view returns (uint256) {
        return epochOf(uint256(_g.totalMinted) + 1);
    }

    /// @dev Whether the tokens of `epoch` earn rent: the first token of the next epoch exists.
    function _joined(uint256 epoch, uint256 minted) private pure returns (bool) {
        return minted > createdBefore(epoch + 1);
    }

    // ------------------------------------------------------------------------------------------ token records

    /// @inheritdoc ICollection
    function mintedAt(uint256 tokenId) public view returns (uint64) {
        // masked to 40 bits
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint64(_getExtraData(tokenId) & _MASK_40);
    }

    /// @inheritdoc ICollection
    function mintBlock(uint256 tokenId) public view returns (uint64) {
        // masked to 40 bits
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint64((_getExtraData(tokenId) >> _SHIFT_BLOCK) & _MASK_40);
    }

    /// @inheritdoc ICollection
    function levelOf(uint256 tokenId) public view returns (uint16) {
        // masked to 14 bits
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint16((_getExtraData(tokenId) >> _SHIFT_LEVEL) & _MASK_14);
    }

    /// @inheritdoc ICollection
    /// @dev Returns 0 once the token is revealed (the slot then holds the seed) and for ids never minted.
    function commitOf(uint256 tokenId) external view returns (bytes32) {
        return _getExtraData(tokenId) & _FLAG_REVEALED == 0 ? _commitOrSeed[tokenId] : bytes32(0);
    }

    /// @inheritdoc ICollection
    function seedOf(uint256 tokenId) public view returns (bytes32 seed, bool revealed, bool fallbackSeed) {
        uint256 data = _getExtraData(tokenId);
        revealed = data & _FLAG_REVEALED != 0;
        fallbackSeed = data & _FLAG_FALLBACK != 0;
        if (revealed) seed = _commitOrSeed[tokenId];
    }

    // ------------------------------------------------------------------------------------------ payment split

    /// @dev SPEC 11.2. Returns the hook's share of `price`; the rest stays here as rent.
    function _split(uint256 tokenId, uint256 e, uint256 price) private returns (uint256 toHook) {
        if (e == 0) return price;
        uint256 created = createdBefore(e);
        uint256 live = _ledger.liveEligible;
        uint256 acc = accPerToken;
        if (tokenId == created + 1) {
            // first mint of epoch e: epoch e - 1 joins before this mint's rent is distributed
            joinAcc[e - 1] = acc;
            live += epochSize(e - 1) - burnedInEpoch[e - 1];
            // live <= totalMinted < 2^48
            // forge-lint: disable-next-line(unsafe-typecast)
            _ledger.liveEligible = uint64(live);
            emit EpochJoined(e - 1, acc, live);
        }
        if (live == 0) return price;
        uint256 dead = created - live;
        uint256 deadCut = RENT_STEP * dead * DEAD_TO_HOOK_BPS / 10000;
        uint256 toLive = RENT_STEP * created - deadCut;
        accPerToken = acc + toLive * ACC_SCALE / live;
        toHook = HOOK_STEP * created + deadCut;
    }

    /// @dev SPEC 11.4. Pushes `toHook` plus anything deferred earlier; a failing hook defers again.
    function _fundHook(uint256 toHook) private {
        uint256 due = _ledger.hookDue;
        uint256 amount = toHook + due;
        if (due != 0) _ledger.hookDue = 0;
        if (_sendValue(HOOK, amount)) {
            emit HookFunded(amount);
        } else {
            // an amount of ETH: far below 2^128 wei
            // forge-lint: disable-next-line(unsafe-typecast)
            _ledger.hookDue = uint128(amount);
            emit HookDeferred(amount);
        }
    }

    /// @inheritdoc ICollection
    function hookDue() external view returns (uint256) {
        return _ledger.hookDue;
    }

    /// @inheritdoc ICollection
    /// @notice Retries the transfer of deferred mint ETH to the hook. Anyone may call.
    function flushToHook() external nonReentrant {
        uint256 amount = _ledger.hookDue;
        if (amount == 0) revert NothingToClaim();
        _ledger.hookDue = 0;
        if (!_sendValue(HOOK, amount)) revert TransferFailed();
        emit HookFunded(amount);
    }

    /// @dev Plain ETH transfer forwarding all gas; return data is ignored and never copied.
    function _sendValue(address to, uint256 amount) private returns (bool ok) {
        assembly ("memory-safe") {
            ok := call(gas(), to, amount, 0, 0, 0, 0)
        }
    }

    // ------------------------------------------------------------------------------------------ rent

    /// @inheritdoc ICollection
    function liveEligible() external view returns (uint256) {
        return _ledger.liveEligible;
    }

    /// @inheritdoc ICollection
    function claimable(uint256 tokenId) public view returns (uint256) {
        if (!_exists(tokenId)) return 0;
        uint256 e = epochOf(tokenId);
        if (!_joined(e, _g.totalMinted)) return 0;
        uint256 from = _cursor[tokenId];
        uint256 joinedAt = joinAcc[e];
        if (from < joinedAt) from = joinedAt;
        return (accPerToken - from) / ACC_SCALE;
    }

    /// @inheritdoc ICollection
    /// @notice Pays the rent accrued by `tokenId` to its owner. Callable by the owner or an approved address.
    /// If the owner does not accept the ETH it is credited to `owed(owner)` instead (see `withdrawOwed`).
    function claim(uint256 tokenId) external nonReentrant returns (uint256 amount) {
        address owner = _authorizedOwner(tokenId);
        amount = claimable(tokenId);
        if (amount == 0) revert NothingToClaim();
        _cursor[tokenId] = accPerToken;
        emit RentClaimed(tokenId, owner, amount);
        _payOrCredit(owner, amount);
    }

    /// @inheritdoc ICollection
    /// @notice `claim` for several tokens: one transfer and one event per token that has rent; tokens with
    /// nothing to claim (and repeated ids) are skipped. An owner that does not accept the ETH is credited in
    /// `owed` and the batch goes on.
    function claimMany(uint256[] calldata tokenIds) external nonReentrant returns (uint256 total) {
        uint256 count = tokenIds.length;
        address[] memory owners = new address[](count);
        uint256[] memory amounts = new uint256[](count);
        uint256 acc = accPerToken;
        // effects for every id first, transfers afterwards
        for (uint256 i = 0; i < count; ++i) {
            uint256 tokenId = tokenIds[i];
            address owner = _authorizedOwner(tokenId);
            uint256 amount = claimable(tokenId);
            if (amount == 0) continue;
            _cursor[tokenId] = acc;
            owners[i] = owner;
            amounts[i] = amount;
            total += amount;
            emit RentClaimed(tokenId, owner, amount);
        }
        if (total == 0) revert NothingToClaim();
        for (uint256 i = 0; i < count; ++i) {
            if (amounts[i] != 0) _payOrCredit(owners[i], amounts[i]);
        }
    }

    /// @dev SPEC 11.6. Pays `amount` of rent to `to`, forwarding all gas; if the transfer fails the amount is
    /// credited to `to` instead of reverting, so that an owner that cannot receive ETH can block neither its
    /// own burn nor somebody else's batch. Callers hold the reentrancy guard and have written all state.
    function _payOrCredit(address to, uint256 amount) private {
        if (!_sendValue(to, amount)) {
            owed[to] += amount;
            totalOwed += amount;
            emit RentDeferred(to, amount);
        }
    }

    /// @inheritdoc ICollection
    /// @notice Pays the caller's credited rent (`owed(msg.sender)`) to the caller.
    function withdrawOwed() external nonReentrant returns (uint256 amount) {
        return _withdrawOwed(msg.sender);
    }

    /// @inheritdoc ICollection
    /// @notice Pays the caller's credited rent to `to`: the way out for a contract that cannot receive ETH.
    /// Only the credited address itself can direct its credit.
    function withdrawOwedTo(address to) external nonReentrant returns (uint256 amount) {
        return _withdrawOwed(to);
    }

    /// @dev The whole credit of `msg.sender` to `to`. Reverts `NothingToClaim` without a credit and
    /// `TransferFailed` (credit unchanged) if `to` is the zero address or does not accept the ETH.
    function _withdrawOwed(address to) private returns (uint256 amount) {
        amount = owed[msg.sender];
        if (amount == 0) revert NothingToClaim();
        if (to == address(0)) revert TransferFailed();
        owed[msg.sender] = 0;
        totalOwed -= amount;
        emit OwedWithdrawn(msg.sender, to, amount);
        if (!_sendValue(to, amount)) revert TransferFailed();
    }

    /// @dev Owner of `tokenId` if the caller is the owner or approved. Reverts `NoSuchToken` for a token that
    /// does not exist (never minted or burned) and `NotOwnerOrApproved` otherwise.
    function _authorizedOwner(uint256 tokenId) private view returns (address owner) {
        owner = _ownerOf(tokenId);
        if (owner == address(0)) revert NoSuchToken();
        if (!_isApprovedOrOwner(msg.sender, tokenId)) revert NotOwnerOrApproved();
    }

    // ------------------------------------------------------------------------------------------ burn

    /// @inheritdoc ICollection
    /// @dev 0 when `tokenId` lies in a later epoch than `minted` (the SPEC formula is undefined there).
    function burnRewardAt(uint256 tokenId, uint256 minted) public pure returns (uint256) {
        uint256 n = epochOf(minted);
        uint256 own = epochOf(tokenId);
        if (own > n) return 0;
        uint256 r = n - own;
        if (r == 0) return BURN_BASE;
        uint256 top = BURN_BASE >> (r - 1);
        if (top == 0) return 0; // r - 1 >= 70
        uint256 i = epochSize(n) - 1;
        uint256 first = createdBefore(n) + 1;
        uint256 a = minted > first ? minted - first : 0;
        if (a > i) a = i;
        return top * (2 * i - a) / (2 * i);
    }

    /// @inheritdoc ICollection
    function burnReward(uint256 tokenId) external view returns (uint256) {
        return burnRewardAt(tokenId, _g.totalMinted);
    }

    /// @inheritdoc ICollection
    function canBurn(uint256 tokenId) external view returns (bool ok, bool hasNext, uint256 readyAt) {
        hasNext = _g.totalMinted > tokenId;
        readyAt = uint256(mintedAt(tokenId)) + BURN_DELAY;
        ok = hasNext && block.timestamp >= readyAt && _exists(tokenId);
    }

    /// @inheritdoc ICollection
    /// @notice Burns `tokenId`: mints its TOKEN reward and pays its unclaimed rent to the owner. Callable by the
    /// owner or an approved address once a later token exists and `BURN_DELAY` has passed since its mint. If the
    /// owner does not accept the ETH the rent is credited to `owed(owner)` and the burn completes.
    function burn(uint256 tokenId) external nonReentrant returns (uint256 reward) {
        address owner = _authorizedOwner(tokenId);
        uint256 minted = _g.totalMinted;
        if (minted <= tokenId) revert NoNextMintYet();
        if (block.timestamp < uint256(mintedAt(tokenId)) + BURN_DELAY) revert TooFresh();
        uint256 rent = claimable(tokenId);
        reward = burnRewardAt(tokenId, minted);
        uint256 e = epochOf(tokenId);
        if (_joined(e, minted)) _ledger.liveEligible -= 1;
        else burnedInEpoch[e] += 1;
        _ledger.totalBurned += 1;
        _burn(tokenId);
        emit Burned(tokenId, owner, reward, rent);
        if (reward > 0) IToken(TOKEN).mint(owner, reward);
        if (rent > 0) _payOrCredit(owner, rent);
    }

    // ------------------------------------------------------------------------------------------ reveal

    /// @inheritdoc ICollection
    function revealCursor() external view returns (uint256) {
        return _g.revealCursor;
    }

    /// @inheritdoc ICollection
    /// @notice Fixes the seed of `tokenId` from the hash of the block after its mint. Anyone may call, from the
    /// second block after the mint; burned tokens can be revealed too.
    function reveal(uint256 tokenId) external nonReentrant {
        if (tokenId == 0 || tokenId > _g.totalMinted) revert NoSuchToken();
        if (_getExtraData(tokenId) & _FLAG_REVEALED != 0) revert AlreadyRevealed();
        _reveal(tokenId, true);
    }

    /// @inheritdoc ICollection
    /// @notice `reveal` for several tokens; ids that are already revealed are skipped.
    function revealMany(uint256[] calldata tokenIds) external nonReentrant {
        uint256 minted = _g.totalMinted;
        for (uint256 i = 0; i < tokenIds.length; ++i) {
            uint256 tokenId = tokenIds[i];
            if (tokenId == 0 || tokenId > minted) revert NoSuchToken();
            if (_getExtraData(tokenId) & _FLAG_REVEALED != 0) continue;
            _reveal(tokenId, true);
        }
    }

    /// @inheritdoc ICollection
    /// @dev 0 also for ids never minted and while the target hash cannot be read inside the history window.
    function revealStatus(uint256 tokenId) external view returns (uint8) {
        if (tokenId == 0 || tokenId > _g.totalMinted) return 0;
        uint256 data = _getExtraData(tokenId);
        if (data & _FLAG_REVEALED != 0) return 2;
        (bool available,,) = _targetHash(((data >> _SHIFT_BLOCK) & _MASK_40) + 1);
        return available ? 1 : 0;
    }

    /// @dev Hash of block `target` for the seed (SPEC 13.3). `tooEarly`: the block does not exist yet or is the
    /// current one. `available` with `h == 0` means the fallback rule applies.
    function _targetHash(uint256 target) private view returns (bool available, bool tooEarly, bytes32 h) {
        if (block.number <= target) return (false, true, 0);
        uint256 age = block.number - target;
        if (age > HISTORY_WINDOW) return (true, false, 0);
        if (age <= BLOCKHASH_WINDOW) {
            h = blockhash(target);
        } else {
            address history = HISTORY_ADDRESS;
            assembly ("memory-safe") {
                mstore(0x00, target)
                // EIP-2935 "get": 32 bytes in, 32 bytes out; anything else counts as unavailable
                if and(eq(returndatasize(), 0x20), staticcall(gas(), history, 0x00, 0x20, 0x00, 0x20)) {
                    h := mload(0x00)
                }
            }
        }
        available = h != 0;
    }

    /// @dev SPEC 13.3 for a minted, unrevealed token. Returns false (non-strict) if it cannot be done now.
    function _reveal(uint256 tokenId, bool strict) private returns (bool) {
        uint256 data = _getExtraData(tokenId);
        (bool available, bool tooEarly, bytes32 h) = _targetHash(((data >> _SHIFT_BLOCK) & _MASK_40) + 1);
        if (!available) {
            if (!strict) return false;
            if (tooEarly) revert RevealTooEarly();
            revert HashUnavailable();
        }
        bool fallbackSeed = h == 0;
        bytes32 commit = _commitOrSeed[tokenId];
        bytes32 seed = fallbackSeed ? Lock.hash2(Lock.TAG_SEED_FALLBACK, commit) : Lock.hash3(Lock.TAG_SEED, commit, h);
        _commitOrSeed[tokenId] = seed;
        // data is the 96-bit extra data with two of its own bits set
        // forge-lint: disable-next-line(unsafe-typecast)
        _setExtraData(tokenId, uint96(data | _FLAG_REVEALED | (fallbackSeed ? _FLAG_FALLBACK : 0)));
        emit Revealed(tokenId, seed, fallbackSeed);
        emit MetadataUpdate(tokenId);
        return true;
    }

    /// @dev SPEC 13.4: every mint finalises up to `REVEAL_PER_MINT` older tokens.
    function _autoReveal(uint256 cursor, uint256 tokenId) private returns (uint256) {
        uint256 done;
        uint256 steps;
        while (cursor < tokenId && done < REVEAL_PER_MINT && steps < REVEAL_SCAN) {
            unchecked {
                ++steps;
                if (_getExtraData(cursor) & _FLAG_REVEALED == 0) {
                    if (!_reveal(cursor, false)) break;
                    ++done;
                }
                ++cursor;
            }
        }
        return cursor;
    }

    // ------------------------------------------------------------------------------------------ ERC-721, no value

    // The four functions below are payable in ERC-721 (and in Solady). ETH sent with them would stay here for
    // ever, in nobody's rent, so they refuse any value (SPEC 11.5). Otherwise they are Solady's.

    /// @notice ERC-721 `approve`. Reverts `WrongPayment` if any ETH is sent.
    function approve(address account, uint256 id) public payable override {
        _noValue();
        super.approve(account, id);
    }

    /// @notice ERC-721 `transferFrom`. Reverts `WrongPayment` if any ETH is sent.
    function transferFrom(address from, address to, uint256 id) public payable override {
        _noValue();
        super.transferFrom(from, to, id);
    }

    /// @notice ERC-721 `safeTransferFrom`. Reverts `WrongPayment` if any ETH is sent.
    function safeTransferFrom(address from, address to, uint256 id) public payable override {
        _noValue();
        super.safeTransferFrom(from, to, id);
    }

    /// @notice ERC-721 `safeTransferFrom` with data. Reverts `WrongPayment` if any ETH is sent.
    function safeTransferFrom(address from, address to, uint256 id, bytes calldata data) public payable override {
        _noValue();
        super.safeTransferFrom(from, to, id, data);
    }

    function _noValue() private view {
        if (msg.value != 0) revert WrongPayment();
    }

    // ------------------------------------------------------------------------------------------ metadata

    /// @notice ERC-721 name.
    function name() public view override returns (string memory) {
        return _name;
    }

    /// @notice ERC-721 symbol.
    function symbol() public view override returns (string memory) {
        return _symbol;
    }

    /// @notice Metadata URI built by the renderer. Reverts `NoSuchToken` for ids never minted or burned.
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        if (!_exists(tokenId)) revert NoSuchToken();
        (bytes32 seed, bool revealed, bool fallbackSeed) = seedOf(tokenId);
        return IRenderer(RENDERER)
            .tokenURI(
                IRenderer.TokenData({
                    tokenId: tokenId,
                    seed: seed,
                    revealed: revealed,
                    fallbackSeed: fallbackSeed,
                    level: levelOf(tokenId),
                    // epochs are at most 253
                    // forge-lint: disable-next-line(unsafe-typecast)
                    epoch: uint16(epochOf(tokenId)),
                    mintedAt: mintedAt(tokenId),
                    mintBlock: mintBlock(tokenId)
                })
            );
    }

    /// @inheritdoc ICollection
    function contractURI() external view returns (string memory) {
        return IRenderer(RENDERER).contractURI();
    }

    /// @notice ERC-165: ERC-721, ERC-721 Metadata, ERC-2981 and ERC-4906.
    function supportsInterface(bytes4 interfaceId) public view override(ERC721, ERC2981) returns (bool) {
        return
            ERC721.supportsInterface(interfaceId) || ERC2981.supportsInterface(interfaceId) || interfaceId == 0x49064906;
    }
}
