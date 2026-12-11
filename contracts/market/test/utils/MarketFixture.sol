// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, Vm} from "forge-std/Test.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {CustomRevert} from "v4-core/src/libraries/CustomRevert.sol";
import {Position} from "v4-core/src/libraries/Position.sol";

import {Hook} from "../../src/Hook.sol";
import {Token} from "../../src/Token.sol";
import {IHook} from "../../src/interfaces/IHook.sol";
import {HookMiner} from "../../src/utils/HookMiner.sol";
import {MockCollection, CreateDeployer} from "./Mocks.sol";
import {TestRouter, Prober} from "./TestRouter.sol";

interface IWETHLike {
    function deposit() external payable;
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

/// @notice Deploys the market (collection mock, hook through the canonical CREATE2 deployer with a mined
///         salt, token) against whatever PoolManager and WETH the concrete test layer provides.
abstract contract MarketFixture is Test {
    using StateLibrary for IPoolManager;

    bytes internal constant CREATE2_DEPLOYER_CODE =
        hex"7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";

    uint256 internal constant CAP_DIVISOR = 125;
    uint256 internal constant GATE = 1016;
    uint256 internal constant Q96 = 1 << 96;
    uint160 internal constant REFERENCE_SQRT_PRICE = 0x1bf36ae31d6e461e24ca4ec9691;

    struct Market {
        Hook hook;
        Token token;
        MockCollection collection;
        PoolKey key;
        PoolId id;
        bytes32 salt;
    }

    /// @notice What one swap did, read from balances and from the events of the PoolManager and the hook.
    struct Res {
        int256 dEth; // swapper's ETH balance change
        int256 dTok; // swapper's TOKEN balance change
        int256 poolEth; // amount0 of the swapper's pool swap (negative: paid into the pool)
        int256 poolTok; // amount1 of the swapper's pool swap
        uint24 poolFee; // fee field of that Swap event
        uint256 userSwaps;
        uint256 fee;
        bool feeBuying;
        uint256 feeEvents;
        uint256 bbSpent;
        uint256 bbBurned;
        uint256 bbEvents;
        int256 bbPoolEth;
        int256 bbPoolTok;
        uint256 hookSwaps;
    }

    IPoolManager internal manager;
    address internal weth;
    bool internal onFork;

    Hook internal hook;
    Token internal token;
    MockCollection internal collection;
    PoolKey internal key;
    PoolId internal poolId;

    TestRouter internal router;
    Prober internal prober;

    address internal project = makeAddr("market.test.actor.project");
    address internal alice = makeAddr("market.test.actor.alice");
    address internal bob = makeAddr("market.test.actor.bob");
    address internal mallory = makeAddr("market.test.actor.mallory");

    /// @dev Sets `manager`, `weth` and `onFork`. Returns false when the layer cannot run (no RPC URL).
    function _env() internal virtual returns (bool);

    function setUp() public virtual {
        if (!_env()) {
            vm.skip(true);
            return;
        }
        if (HookMiner.CREATE2_DEPLOYER.code.length == 0) vm.etch(HookMiner.CREATE2_DEPLOYER, CREATE2_DEPLOYER_CODE);
        vm.txGasPrice(0);

        Market memory m = _deploy(project);
        hook = m.hook;
        token = m.token;
        collection = m.collection;
        key = m.key;
        poolId = m.id;

        router = new TestRouter(manager);
        prober = new Prober(manager);

        address[3] memory actors = [alice, bob, mallory];
        for (uint256 i = 0; i < actors.length; i++) {
            // Well-known test addresses carry code on mainnet (EIP-7702 sweepers); ours must be plain accounts.
            require(actors[i].code.length == 0, "actor has code");
            vm.deal(actors[i], 1_000_000 ether);
            vm.prank(actors[i]);
            token.approve(address(router), type(uint256).max);
        }
        vm.deal(address(this), 1_000_000 ether);
    }

    // ---------------------------------------------------------------------------------------------
    // Deployment
    // ---------------------------------------------------------------------------------------------

    function _hookInitCode(address token_, address collection_, address project_) internal view returns (bytes memory) {
        return
            abi.encodePacked(type(Hook).creationCode, abi.encode(address(manager), token_, collection_, weth, project_));
    }

    function _create2(bytes memory initCode) internal returns (address deployed, bytes32 salt) {
        address predicted;
        (predicted, salt) = HookMiner.find(HookMiner.CREATE2_DEPLOYER, 0x2ACC, keccak256(initCode), 0);
        (bool ok, bytes memory ret) = HookMiner.CREATE2_DEPLOYER.call(abi.encodePacked(salt, initCode));
        require(ok && ret.length == 20, "create2 failed");
        deployed = address(bytes20(ret));
        require(deployed == predicted, "create2 address mismatch");
    }

    function _deployToken(
        CreateDeployer deployer,
        string memory name,
        string memory symbol,
        address hook_,
        address collection_
    ) internal returns (address) {
        return deployer.deploy(abi.encodePacked(type(Token).creationCode, abi.encode(name, symbol, hook_, collection_)));
    }

    function _deploy(address project_) internal returns (Market memory m) {
        m.collection = new MockCollection();
        // SPEC 2.2: the token address is predicted, the hook is deployed first with a mined salt.
        CreateDeployer deployer = new CreateDeployer();
        address predictedToken = vm.computeCreateAddress(address(deployer), 1);
        (address hookAddr, bytes32 salt) = _create2(_hookInitCode(predictedToken, address(m.collection), project_));
        m.hook = Hook(payable(hookAddr));
        m.salt = salt;
        m.token = Token(_deployToken(deployer, "PQuantum", "PQ", hookAddr, address(m.collection)));
        require(address(m.token) == predictedToken, "token address mismatch");
        m.collection.wire(hookAddr, address(m.token));
        m.key = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(address(m.token)),
            fee: 0,
            tickSpacing: 60,
            hooks: IHooks(hookAddr)
        });
        m.id = PoolIdLibrary.toId(m.key);
    }

    // ---------------------------------------------------------------------------------------------
    // Scenario helpers
    // ---------------------------------------------------------------------------------------------

    /// @dev Pushes `mintEth` as mint income (75 % becomes the reserve), reaches the gate, opens the pool.
    function _open(uint256 mintEth) internal {
        collection.pushEth{value: mintEth}();
        collection.setTotalMinted(GATE);
        hook.openPool();
    }

    /// @dev Default scenario: 6 ETH reserve, pool open, launch fee decay over, a fresh block.
    function _openSteady() internal {
        _open(8 ether);
        _advance(50, 600);
    }

    function _advance(uint256 blocks, uint256 secs) internal {
        vm.roll(vm.getBlockNumber() + blocks);
        vm.warp(vm.getBlockTimestamp() + secs);
    }

    function _nextBlock() internal {
        _advance(1, 12);
    }

    function _sqrtPrice() internal view returns (uint160 sqrtPriceX96) {
        (sqrtPriceX96,,,) = manager.getSlot0(poolId);
    }

    function _limitFrom(uint160 start) internal pure returns (uint160) {
        return uint160(FullMath.mulDiv(start, 78834968213693974763009544974, Q96));
    }

    /// @dev The SPEC formula for the per-block cap, from the pool's own liquidity: ETH depth / 125, at least 1 wei.
    function _capFor(uint160 sqrtPriceX96) internal view returns (uint256 cap) {
        uint256 liq = manager.getLiquidity(poolId);
        if (liq == 0 || sqrtPriceX96 == 0) return 0;
        cap = FullMath.mulDiv(liq, Q96, sqrtPriceX96) / CAP_DIVISOR;
        if (cap == 0) cap = 1;
    }

    function _positionLiquidity(address owner) internal view returns (uint128) {
        return manager.getPositionLiquidity(poolId, Position.calculatePositionKey(owner, -887220, 887220, bytes32(0)));
    }

    function _giveTokens(address to, uint256 amount) internal {
        collection.mintToken(to, amount);
    }

    function _wrapped(address hook_, bytes4 callback, bytes memory reason) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector,
            hook_,
            callback,
            reason,
            abi.encodeWithSelector(Hooks.HookCallFailed.selector)
        );
    }

    function _sel(bytes4 selector) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(selector);
    }

    // ---------------------------------------------------------------------------------------------
    // Swaps
    // ---------------------------------------------------------------------------------------------

    function _params(bool zeroForOne, int256 amountSpecified) internal pure returns (IPoolManager.SwapParams memory) {
        return IPoolManager.SwapParams({
            zeroForOne: zeroForOne,
            amountSpecified: amountSpecified,
            sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
        });
    }

    function _swap(address who, IPoolManager.SwapParams memory params, uint256 value) internal returns (Res memory r) {
        uint256 ethBefore = who.balance;
        uint256 tokBefore = token.balanceOf(who);
        vm.recordLogs();
        vm.prank(who);
        router.swap{value: value}(key, params, "");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        r.dEth = int256(who.balance) - int256(ethBefore);
        r.dTok = int256(token.balanceOf(who)) - int256(tokBefore);
        _readLogs(logs, r);
    }

    function _readLogs(Vm.Log[] memory logs, Res memory r) internal view {
        for (uint256 i = 0; i < logs.length; i++) {
            Vm.Log memory l = logs[i];
            if (l.emitter == address(manager) && l.topics[0] == IPoolManager.Swap.selector) {
                if (l.topics[1] != PoolId.unwrap(poolId)) continue;
                (int128 a0, int128 a1,,,, uint24 fee) =
                    abi.decode(l.data, (int128, int128, uint160, uint128, int24, uint24));
                if (address(uint160(uint256(l.topics[2]))) == address(hook)) {
                    r.hookSwaps++;
                    r.bbPoolEth += a0;
                    r.bbPoolTok += a1;
                } else {
                    r.userSwaps++;
                    r.poolEth += a0;
                    r.poolTok += a1;
                    r.poolFee = fee;
                }
            } else if (l.emitter == address(hook) && l.topics[0] == IHook.FeeTaken.selector) {
                (bool buying, uint256 amount) = abi.decode(l.data, (bool, uint256));
                r.feeEvents++;
                r.fee += amount;
                r.feeBuying = buying;
            } else if (l.emitter == address(hook) && l.topics[0] == IHook.BoughtAndBurned.selector) {
                (uint256 spent, uint256 burned,) = abi.decode(l.data, (uint256, uint256, uint256));
                r.bbEvents++;
                r.bbSpent += spent;
                r.bbBurned += burned;
            }
        }
        // Logs of a call frame that reverted are still recorded: a buyback that was undone leaves a
        // PoolManager Swap log but no BoughtAndBurned.
        if (r.bbEvents == 0) {
            r.hookSwaps = 0;
            r.bbPoolEth = 0;
            r.bbPoolTok = 0;
        }
    }

    function _buyExactIn(address who, uint256 ethIn) internal returns (Res memory) {
        return _swap(who, _params(true, -int256(ethIn)), ethIn);
    }

    function _buyExactOut(address who, uint256 tokenOut) internal returns (Res memory) {
        return _swap(who, _params(true, int256(tokenOut)), who.balance);
    }

    function _sellExactIn(address who, uint256 tokenIn) internal returns (Res memory) {
        return _swap(who, _params(false, -int256(tokenIn)), 0);
    }

    function _sellExactOut(address who, uint256 ethOut) internal returns (Res memory) {
        return _swap(who, _params(false, int256(ethOut)), 0);
    }

    /// @dev `buyback()` with its events.
    function _buyback() internal returns (Res memory r) {
        vm.recordLogs();
        hook.buyback();
        _readLogs(vm.getRecordedLogs(), r);
    }

    // ---------------------------------------------------------------------------------------------
    // Accounting checks used after every scenario
    // ---------------------------------------------------------------------------------------------

    function _assertAccounting() internal view {
        (uint256 funded,, uint256 spent,, uint256 paid) = hook.totals();
        assertGe(
            address(hook).balance,
            hook.queue() + hook.launchReserve() + hook.projectDue(),
            "hook balance covers its debts"
        );
        assertEq(
            funded,
            hook.queue() + hook.launchReserve() + hook.projectDue() + spent + paid + hook.launchEthUsed(),
            "every funded wei is in exactly one bucket"
        );
        (uint256 capBlock, uint256 spentInBlock, uint160 blockStart) = hook.capState();
        if (capBlock == block.number) {
            assertLe(spentInBlock, hook.capNow(), "per-block cap");
            assertEq(hook.capNow(), _capFor(blockStart), "cap = ETH depth at the block-start price / 125");
        }
        assertEq(hook.launchLiquidity(), manager.getLiquidity(poolId), "the hook's record is the pool's liquidity");
    }
}
