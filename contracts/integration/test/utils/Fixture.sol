// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Deployer} from "../../src/Deployer.sol";
import {
    ICollectionLike,
    IHookLike,
    IPoolManagerLike,
    ITokenLike,
    IWETHLike,
    PoolKey,
    SwapParams
} from "../../src/Interfaces.sol";
import {Marketplace, MockHistory, Router} from "./Helpers.sol";
import {Test, Vm} from "forge-std/Test.sol";

/// @notice Deploys the REAL contracts together (creation code from the artifacts of contracts/core and
///         contracts/market) with the procedure of SPEC 27, exactly as the deploy script does, against whatever
///         PoolManager and WETH the concrete layer provides; loads the pre-solved real locks; keeps the books
///         every test checks after every step.
///
///         The deployer is a fixed fresh address with nonce 0, so the collection lands at the same address in
///         every layer and the locks in `fixtures/locks-<chain id>.json` (solved by the project's own miner for
///         exactly that chain id and address) are valid for it.
abstract contract Fixture is Test, Deployer {
    /// @dev address(uint160(uint256(keccak256("pquantum.integration.deployer")))): nobody holds its key.
    address internal constant D = 0xCDDbe2D1D9F589bc1dD2E1587d3f58854B54903f;
    /// @dev CREATE(D, 4): Primes, Renderer (one contract), the CREATE2 call for the hook and the Token come first.
    address internal constant EXPECTED_COLLECTION = 0x98300837F72392b4A16B5a7DB1996eec05021545;

    uint256 internal constant GATE = 1016;
    uint256 internal constant Q96 = 1 << 96;
    uint256 internal constant SHIFT_Q96 = 78834968213693974763009544974;
    uint160 internal constant MIN_SQRT_PRICE = 4295128739;
    uint160 internal constant MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342;
    uint256 internal constant BPS = 10_000;

    struct Lock {
        uint16 level;
        address miner;
        uint64 serial;
        uint64 counter;
        uint256 n;
        uint256 k;
        bytes32 commit;
    }

    /// @notice What one swap (or one `buyback()`) did: balances of the swapper, and the events of the
    ///         PoolManager and the hook.
    struct Res {
        int256 dEth;
        int256 dTok;
        int256 poolEth; // amount0 of the swapper's pool swap (negative: paid into the pool)
        int256 poolTok;
        uint256 fee;
        uint256 bbSpent;
        uint256 bbBurned;
        uint256 bbEvents;
    }

    // ---- layer, set by `_env`
    address internal manager;
    address internal weth;
    bool internal onFork;
    bool internal testnet;

    // ---- deployment
    Config internal cfg;
    Deployment internal dep;
    ICollectionLike internal collection;
    ITokenLike internal token;
    IHookLike internal hook;
    Router internal router;
    Marketplace internal market;
    PoolKey internal key;
    bytes32 internal poolId;
    Lock[] internal locks;
    address[] internal miners;

    address internal project = makeAddr("pquantum.integration.project");
    address internal sweeper = makeAddr("pquantum.integration.sweeper");
    address internal alice = makeAddr("pquantum.integration.alice");
    address internal bob = makeAddr("pquantum.integration.bob");
    address internal mallory = makeAddr("pquantum.integration.mallory");
    address internal opener = makeAddr("pquantum.integration.opener"); // sends openPool(); holds nothing

    // ---- books (ghosts)
    uint256 internal gMintPaid; // ETH paid to the collection by minters
    uint256 internal gRentPaid; // ETH the collection paid out as rent (claims, burns, credits withdrawn)
    uint256 internal gRentCredited; // rent credited to owners that could not be paid, not yet withdrawn
    uint256 internal gHookOther; // accounted hook inflows that are neither mint ETH nor fees (gifts, royalties)
    uint256 internal gHookUnaccounted; // ETH in the hook that never passed _fund (WETH not yet unwrapped is not ETH)
    int256 internal gUserPoolNet; // ETH user swaps left in the PoolManager, net
    uint256 internal gDonated; // ETH donated to the pool
    int256 internal gTraderNetIn; // ETH traders paid for swaps minus ETH they received, fees included
    uint256 internal gSwept; // ETH the sweeper received (testnet variants)
    uint256 internal gBurnRewards; // TOKEN minted by NFT burns
    uint256 internal gUserBurned; // TOKEN burned by holders
    uint256 internal gLaunchLeftover; // TOKEN the hook burned when it opened the pool
    uint256 internal pm0; // PoolManager ETH balance before anything happened
    uint256 internal lastMintGas; // gas the last mint call consumed, as seen by the caller
    bool internal booksVoid; // after a testnet sweep the books are meaningless by design

    /// @dev Sets `manager`, `weth`, `onFork`, `testnet` and the chain id. False: the layer cannot run (no RPC URL).
    function _env() internal virtual returns (bool);

    function setUp() public virtual {
        if (!_env()) {
            vm.skip(true);
            return;
        }
        vm.txGasPrice(0);
        address[5] memory fresh = [D, project, sweeper, alice, bob];
        for (uint256 i = 0; i < fresh.length; ++i) {
            require(fresh[i].code.length == 0 && fresh[i].balance == 0, "test address is not fresh");
        }
        require(vm.getNonce(D) == 0, "deployer nonce");

        cfg.testnet = testnet;
        cfg.poolManager = manager;
        cfg.weth = weth;
        cfg.project = project;
        cfg.standIns = !onFork;
        cfg.sweeper = testnet ? sweeper : address(0);
        cfg.startBits = 40;
        cfg.launchBits = 40;
        cfg.mintStart = uint64(block.timestamp + 3600);
        // cfg.renderer and cfg.placeholderRenderer stay unset: every layer deploys the real renderer

        Plan memory p = _plan(cfg, D, vm.getNonce(D));
        vm.startPrank(D);
        dep = _execute(cfg, p);
        vm.stopPrank();
        require(dep.collection == EXPECTED_COLLECTION, "collection is not at the address the locks were solved for");

        collection = ICollectionLike(dep.collection);
        token = ITokenLike(dep.token);
        hook = IHookLike(dep.hook);
        key = PoolKey({currency0: address(0), currency1: dep.token, fee: 0, tickSpacing: 60, hooks: dep.hook});
        poolId = _poolId(dep.token, dep.hook);
        router = new Router(manager);
        market = new Marketplace();
        // on a fork these well-known test addresses can hold dust that somebody once sent to them
        vm.deal(address(router), 0);
        vm.deal(address(market), 0);
        pm0 = manager.balance;

        _loadLocks();
        address[3] memory traders = [alice, bob, mallory];
        for (uint256 i = 0; i < traders.length; ++i) {
            vm.deal(traders[i], 1_000_000 ether);
            vm.prank(traders[i]);
            token.approve(address(router), type(uint256).max);
        }
        for (uint256 i = 0; i < miners.length; ++i) {
            require(miners[i].code.length == 0 && miners[i].balance == 0, "miner address is not fresh");
            vm.prank(miners[i]);
            token.approve(address(router), type(uint256).max);
        }
        // SPEC 27.5 on the fresh deployment, before MINT_START
        _checklist(cfg, dep);
        // minting opens at MINT_START
        vm.warp(cfg.mintStart);
        vm.roll(block.number + 300);
    }

    // ------------------------------------------------------------------------------------------ layers

    /// @dev Local chain: a PoolManager built by contracts/market from v4-core v4.0.0 (its artifact), a local
    ///      WETH, the canonical CREATE2 deployer and a stand-in for the EIP-2935 history contract.
    function _localEnv(uint256 chainId, bool testnet_) internal returns (bool) {
        vm.chainId(chainId);
        vm.warp(1_800_000_000);
        vm.roll(20_000_000);
        manager = deployCode(ART_POOL_MANAGER, abi.encode(address(this)));
        weth = deployCode("LocalWETH.sol:LocalWETH");
        vm.etch(
            CREATE2_DEPLOYER,
            hex"7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3"
        );
        vm.etch(HISTORY_ADDRESS, address(new MockHistory()).code);
        testnet = testnet_;
        return true;
    }

    function _forkEnv(string memory urlVar, string memory blockVar, uint256 chainId, bool testnet_)
        internal
        returns (bool)
    {
        string memory url = vm.envOr(urlVar, string(""));
        if (bytes(url).length == 0) return false;
        uint256 pinned = vm.envOr(blockVar, uint256(0));
        if (pinned == 0) vm.createSelectFork(url);
        else vm.createSelectFork(url, pinned);
        require(block.chainid == chainId, "the RPC endpoint is for another chain");
        manager = chainId == CHAIN_MAINNET ? MAINNET_POOL_MANAGER : SEPOLIA_POOL_MANAGER;
        weth = chainId == CHAIN_MAINNET ? MAINNET_WETH : SEPOLIA_WETH;
        onFork = true;
        testnet = testnet_;
        return true;
    }

    // ------------------------------------------------------------------------------------------ locks

    function _loadLocks() internal {
        string memory json = vm.readFile(string.concat("fixtures/locks-", vm.toString(block.chainid), ".json"));
        require(vm.parseJsonUint(json, ".chainId") == block.chainid, "fixtures: chain id");
        require(vm.parseJsonAddress(json, ".collection") == address(collection), "fixtures: collection address");
        miners = vm.parseJsonAddressArray(json, ".miners");
        uint256[] memory level = vm.parseJsonUintArray(json, ".level");
        address[] memory miner = vm.parseJsonAddressArray(json, ".miner");
        uint256[] memory serial = vm.parseJsonUintArray(json, ".serial");
        uint256[] memory counter = vm.parseJsonUintArray(json, ".counter");
        uint256[] memory n = vm.parseJsonUintArray(json, ".n");
        uint256[] memory k = vm.parseJsonUintArray(json, ".k");
        bytes32[] memory commit = vm.parseJsonBytes32Array(json, ".commit");
        for (uint256 i = 0; i < level.length; ++i) {
            locks.push(Lock(uint16(level[i]), miner[i], uint64(serial[i]), uint64(counter[i]), n[i], k[i], commit[i]));
        }
    }

    // ------------------------------------------------------------------------------------------ time

    /// @dev Moves time and blocks forward and gives the blocks that just passed a hash: rolled blocks have none
    ///      in forge, and on a fork they do not exist at all, while the collection's reveal reads them.
    function _advance(uint256 secs, uint256 blocks) internal {
        // read through the cheatcodes: with via-IR the optimiser may reuse an earlier `block.number` of the
        // same test function, which is stale after `vm.roll` / `vm.revertToState`
        uint256 from = vm.getBlockNumber();
        uint256 to = from + blocks;
        vm.roll(to);
        vm.warp(vm.getBlockTimestamp() + secs);
        uint256 first = to > from + 256 ? to - 256 : from;
        for (uint256 n = first; n < to; ++n) {
            vm.setBlockhash(n, keccak256(abi.encode("pquantum.integration.blockhash", n)));
        }
    }

    function _nextBlock() internal {
        _advance(12, 1);
    }

    // ------------------------------------------------------------------------------------------ collection

    function _mintArgs(Lock memory f, uint256 price, uint256 gasLimit) private returns (bool ok, bytes memory ret) {
        bytes memory data = abi.encodeCall(ICollectionLike.mint, (f.level, f.serial, f.counter, f.n, f.k));
        vm.prank(f.miner);
        uint256 g = gasleft();
        if (gasLimit == 0) (ok, ret) = address(collection).call{value: price}(data);
        else (ok, ret) = address(collection).call{value: price, gas: gasLimit}(data);
        lastMintGas = g - gasleft();
    }

    /// @dev Mints with lock `index` from its miner. `gasLimit == 0`: all the gas the test has.
    function _tryMint(uint256 index, uint256 gasLimit) internal returns (bool ok, uint256 id) {
        Lock memory f = locks[index];
        uint256 price = collection.mintPrice();
        vm.deal(f.miner, f.miner.balance + price);
        bytes memory ret;
        (ok, ret) = _mintArgs(f, price, gasLimit);
        if (ok) {
            id = abi.decode(ret, (uint256));
            gMintPaid += price;
        } else {
            vm.deal(f.miner, f.miner.balance - price);
        }
    }

    /// @dev The next token with its own lock (lock `id - 1`), after an idle period long enough for the floor
    ///      relief to be complete (so the lock's level is accepted) and for older tokens to be burnable.
    function _mintNext() internal returns (uint256 id) {
        _advance(5000, 1);
        bool ok;
        (ok, id) = _tryMint(collection.totalMinted(), 0);
        require(ok, "mint failed");
    }

    function _mintTo(uint256 total) internal {
        while (collection.totalMinted() < total) {
            _mintNext();
        }
    }

    function _ownerOfLock(uint256 id) internal view returns (address) {
        return locks[id - 1].miner;
    }

    function _claim(uint256 id) internal returns (uint256 amount) {
        address owner = collection.ownerOf(id);
        uint256 before = owner.balance;
        uint256 creditBefore = collection.owed(owner);
        vm.prank(owner);
        amount = collection.claim(id);
        _settled(owner, before, creditBefore, amount, "claim pays the owner");
    }

    /// @dev SPEC 11.6: rent is paid to the owner, or credited to it if it does not accept ETH; never lost and
    ///      never both. Only ETH that actually left the collection counts as paid.
    function _settled(address owner, uint256 balanceBefore, uint256 creditBefore, uint256 amount, string memory what)
        internal
    {
        uint256 paid = owner.balance - balanceBefore;
        uint256 credited = collection.owed(owner) - creditBefore;
        assertEq(paid + credited, amount, what);
        assertTrue(paid == 0 || credited == 0, "rent both paid and credited");
        if (owner.code.length == 0) assertEq(credited, 0, "an account without code was credited instead of paid");
        gRentPaid += paid;
        gRentCredited += credited;
    }

    /// @dev `account` takes its credit: to itself (`to == account`) or to another address.
    function _withdrawOwed(address account, address to) internal returns (uint256 amount) {
        uint256 before = to.balance;
        uint256 totalBefore = collection.totalOwed();
        vm.prank(account);
        amount = to == account ? collection.withdrawOwed() : collection.withdrawOwedTo(to);
        assertEq(to.balance - before, amount, "the credit is paid out in full");
        assertEq(collection.owed(account), 0, "the credit is cleared");
        assertEq(totalBefore - collection.totalOwed(), amount, "totalOwed follows");
        gRentPaid += amount;
        gRentCredited -= amount;
    }

    function _burn(uint256 id) internal returns (uint256 reward, uint256 rent) {
        address owner = collection.ownerOf(id);
        rent = collection.claimable(id);
        uint256 expected = collection.burnReward(id);
        uint256 ethBefore = owner.balance;
        uint256 tokBefore = token.balanceOf(owner);
        uint256 creditBefore = collection.owed(owner);
        vm.prank(owner);
        reward = collection.burn(id);
        assertEq(reward, expected, "burn reward");
        assertEq(token.balanceOf(owner) - tokBefore, reward, "the real Token minted the reward to the owner");
        _settled(owner, ethBefore, creditBefore, rent, "burn pays the unclaimed rent");
        gBurnRewards += reward;
    }

    // ------------------------------------------------------------------------------------------ pool

    function _sqrtPrice() internal view returns (uint160) {
        return _poolSqrtPrice(manager, poolId);
    }

    function _liquidity() internal view returns (uint128) {
        return _poolLiquidity(manager, poolId);
    }

    function _limitFrom(uint160 start) internal pure returns (uint160) {
        return uint160(uint256(start) * SHIFT_Q96 / Q96);
    }

    /// @dev ETH depth of the pool at `sqrtPriceX96`: liquidity * 2^96 / sqrtPrice.
    function _depthAt(uint160 sqrtPriceX96) internal view returns (uint256) {
        return uint256(_liquidity()) * Q96 / sqrtPriceX96;
    }

    function _params(bool zeroForOne, int256 amountSpecified) internal pure returns (SwapParams memory) {
        return SwapParams({
            zeroForOne: zeroForOne,
            amountSpecified: amountSpecified,
            sqrtPriceLimitX96: zeroForOne ? MIN_SQRT_PRICE + 1 : MAX_SQRT_PRICE - 1
        });
    }

    function _swap(address who, SwapParams memory params, uint256 value) internal returns (Res memory r) {
        uint256 ethBefore = who.balance;
        uint256 tokBefore = token.balanceOf(who);
        vm.recordLogs();
        vm.prank(who);
        router.swap{value: value}(key, params);
        r.dEth = int256(who.balance) - int256(ethBefore);
        r.dTok = int256(token.balanceOf(who)) - int256(tokBefore);
        _readLogs(vm.getRecordedLogs(), r);
        gUserPoolNet -= r.poolEth;
        gTraderNetIn -= r.dEth;
    }

    function _trySwap(address who, SwapParams memory params, uint256 value) internal returns (bool ok) {
        vm.prank(who);
        try router.swap{value: value}(key, params) {
            ok = true;
        } catch {}
    }

    function _readLogs(Vm.Log[] memory logs, Res memory r) internal view {
        int256 hookPoolEth;
        for (uint256 i = 0; i < logs.length; ++i) {
            Vm.Log memory l = logs[i];
            if (l.emitter == manager && l.topics[0] == IPoolManagerLike.Swap.selector) {
                if (l.topics[1] != poolId) continue;
                (int128 a0, int128 a1) = abi.decode(l.data, (int128, int128));
                if (address(uint160(uint256(l.topics[2]))) == address(hook)) {
                    hookPoolEth += a0;
                } else {
                    r.poolEth += a0;
                    r.poolTok += a1;
                }
            } else if (l.emitter == address(hook) && l.topics[0] == IHookLike.FeeTaken.selector) {
                (, uint256 amount) = abi.decode(l.data, (bool, uint256));
                r.fee += amount;
            } else if (l.emitter == address(hook) && l.topics[0] == IHookLike.BoughtAndBurned.selector) {
                (uint256 spent, uint256 burned,) = abi.decode(l.data, (uint256, uint256, uint256));
                r.bbEvents++;
                r.bbSpent += spent;
                r.bbBurned += burned;
            }
        }
        // a buyback that was undone leaves a PoolManager Swap log but no BoughtAndBurned
        if (r.bbEvents != 0) require(hookPoolEth == -int256(r.bbSpent), "buyback: pool and books disagree");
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

    function _buyback() internal returns (Res memory r) {
        vm.recordLogs();
        hook.buyback();
        _readLogs(vm.getRecordedLogs(), r);
    }

    function _gift(address from, uint256 amount) internal {
        vm.deal(from, from.balance + amount);
        vm.prank(from);
        (bool ok,) = address(hook).call{value: amount}("");
        require(ok, "gift failed");
        gHookOther += amount;
    }

    /// @dev Royalties paid in WETH count as received when they are paid; until `unwrapRoyalties()` they sit in
    ///      the hook as WETH.
    function gHookWeth() internal view returns (uint256) {
        return IWETHLike(weth).balanceOf(address(hook));
    }

    function _royaltyEth(uint256 id, uint256 salePrice) internal returns (uint256 royalty) {
        (, royalty) = collection.royaltyInfo(id, salePrice);
        vm.deal(bob, bob.balance + salePrice);
        address seller = collection.ownerOf(id);
        uint256 sellerBefore = seller.balance;
        vm.prank(bob);
        market.settleSale{value: salePrice}(address(collection), id, seller, address(0));
        // the seller's proceeds are outside the system: remove them again
        vm.deal(seller, sellerBefore);
        gHookOther += royalty;
    }

    function _royaltyWeth(uint256 id, uint256 salePrice) internal returns (uint256 royalty) {
        (, royalty) = collection.royaltyInfo(id, salePrice);
        vm.deal(bob, bob.balance + salePrice);
        address seller = collection.ownerOf(id);
        uint256 sellerBefore = seller.balance;
        vm.prank(bob);
        market.settleSale{value: salePrice}(address(collection), id, seller, weth);
        vm.deal(seller, sellerBefore);
        gHookOther += royalty;
    }

    /// @dev Records what the opening did to the TOKEN supply; call right after the pool opened.
    function _noteOpening(uint256 supplyBefore) internal {
        gLaunchLeftover = supplyBefore + token.launchSupply() - token.totalSupply();
    }

    /// @dev `openPool()` sent by a stranger (anyone may), with the supply bookkeeping of the tests.
    function _openPool() internal {
        uint256 supplyBefore = token.totalSupply();
        vm.prank(opener);
        hook.openPool();
        require(hook.launched(), "openPool() did not open the pool");
        _noteOpening(supplyBefore);
    }

    /// @dev Mints up to the gate, then opens the pool with `openPool()`. No mint opens it (SPEC 15.3, v1.2):
    ///      the 1016th mint, sent with all the gas the test has, leaves it closed.
    function _reachGate() internal {
        _mintTo(GATE);
        require(!hook.launched(), "a mint opened the pool");
        _openPool();
    }

    /// @dev Pool open, launch fee decay over, a fresh block.
    function _reachSteady() internal {
        _reachGate();
        _advance(600, 50);
    }

    // ------------------------------------------------------------------------------------------ books

    /// @notice ETH conservation across the three contracts and the PoolManager, to the wei, and the TOKEN
    ///         supply equation. Cheap; called after every step of every scenario.
    function _checkBooks() internal view {
        // The whole system: every wei that entered (mint payments, gifts and royalties, what traders paid net)
        // is in one of the contracts, with the project, with the sweeper, or was paid out as rent.
        assertEq(
            int256(
                address(collection).balance + address(hook).balance + project.balance + gSwept + gRentPaid + gHookWeth()
            ) + int256(manager.balance) - int256(pm0),
            int256(gMintPaid + gHookOther + gHookUnaccounted + gDonated) + gTraderNetIn,
            "system: ETH is conserved"
        );
        if (booksVoid) return;
        (uint256 funded, uint256 fees, uint256 spent, uint256 buybackBurned, uint256 paid) = hook.totals();
        uint256 reserve = hook.launchReserve();
        uint256 queue = hook.queue();
        uint256 due = hook.projectDue();

        // Hook: every wei it holds is in exactly one bucket.
        assertEq(address(hook).balance, reserve + queue + due + gHookUnaccounted, "hook: balance = buckets");
        assertEq(funded, reserve + queue + due + spent + paid + hook.launchEthUsed(), "hook: funded is conserved");
        assertTrue(reserve == 0 || queue == 0, "hook: reserve before the opening, queue after it");

        // Collection: what minters paid = what it pushed to the hook + rent paid out + what it still holds.
        uint256 pushed = funded - fees - (gHookOther - gHookWeth());
        assertEq(address(collection).balance + pushed + gRentPaid, gMintPaid, "collection: mint ETH is conserved");
        assertGe(
            address(collection).balance,
            collection.hookDue() + collection.totalOwed(),
            "collection: covers the deferred hook share and the credited rent"
        );
        assertEq(collection.totalOwed(), gRentCredited, "collection: totalOwed = credited - withdrawn");

        // PoolManager: holds the launch liquidity, what the buyback paid in and what traders left, net.
        assertEq(
            int256(manager.balance) - int256(pm0),
            int256(hook.launchEthUsed() + spent + gDonated) + gUserPoolNet,
            "pool manager: ETH is conserved"
        );

        // Project: receives exactly what the hook says it paid.
        assertEq(project.balance, paid, "project: paid");

        // TOKEN: supply = burn mints + launch mint - burned.
        assertEq(
            token.totalSupply(),
            gBurnRewards + token.launchSupply() - gLaunchLeftover - buybackBurned - gUserBurned,
            "token: supply = burn mints + launch mint - burned"
        );
        assertEq(token.balanceOf(address(hook)), 0, "the hook keeps no TOKEN");

        // Buyback: never more per block than 1/125 of the pool's ETH depth at the block-start price.
        (uint256 capBlock, uint256 spentInBlock, uint160 blockStart) = hook.capState();
        if (capBlock == block.number && hook.launched()) {
            uint256 cap = _depthAt(blockStart) / 125;
            if (cap == 0) cap = 1;
            assertEq(hook.capNow(), cap, "cap = ETH depth at the block start / 125");
            assertLe(spentInBlock, cap, "buyback: per-block cap");
        }
    }

    /// @notice The collection holds at least everything it owes (SPEC 11.5): the rent of every living token,
    ///         the deferred hook share and the rent credited to owners that could not be paid (SPEC 11.6).
    ///         O(tokens); called at chosen points. Returns the unowed dust.
    function _checkSolvency() internal view returns (uint256 dust) {
        if (booksVoid) return 0;
        uint256 owed = collection.hookDue() + collection.totalOwed();
        uint256 minted = collection.totalMinted();
        for (uint256 id = 1; id <= minted; ++id) {
            owed += collection.claimable(id);
        }
        assertGe(address(collection).balance, owed, "collection: ETH held >= ETH owed");
        dust = address(collection).balance - owed;
    }
}
