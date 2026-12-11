// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ICollectionLike, IHookLike, IWETHLike} from "../src/Interfaces.sol";
import {Fixture} from "./utils/Fixture.sol";
import {Vault} from "./utils/Helpers.sol";

/// @notice Invariants over the REAL contracts wired together. Every run starts 5 real mints before the gate
///         and then takes random actions: real mints (crossing the gate, and going on while the pool is still
///         closed, with ample or with little gas), `openPool()`, rent claims, NFT transfers (also to a vault
///         that refuses ETH) and burns, withdrawals of credited rent, the four kinds of swap, buybacks, gifts,
///         ETH and WETH royalties, project withdrawals, TOKEN burns by holders, time.
///         The test contract is its own handler: the actions are the `act_*` functions.
abstract contract RealInvariants is Fixture {
    uint256 internal constant START_AT = 1011;
    uint128 internal liquidityAtOpening;
    uint256 internal calls;
    Vault internal vault; // a holder that cannot receive ETH unless told to (SPEC 11.6)
    uint256 internal reserveAtOpening; // the launch reserve read just before openPool()
    uint256 internal mintsInTheWindow; // mints between the gate and openPool()
    bool internal mintOpenedThePool; // must stay false (SPEC 15.3, v1.2)

    function setUp() public virtual override {
        super.setUp();
        if (address(collection) == address(0)) return;
        _mintTo(START_AT);
        vault = new Vault();
        bytes4[] memory selectors = new bytes4[](20);
        selectors[17] = this.act_toVault.selector;
        selectors[18] = this.act_vaultMood.selector;
        selectors[19] = this.act_withdrawOwed.selector;
        selectors[16] = this.act_mint.selector;
        selectors[0] = this.act_mint.selector;
        selectors[1] = this.act_mint.selector; // three times as likely
        selectors[2] = this.act_openPool.selector;
        selectors[3] = this.act_claim.selector;
        selectors[4] = this.act_transfer.selector;
        selectors[5] = this.act_burn.selector;
        selectors[6] = this.act_buy.selector;
        selectors[7] = this.act_buyExactOut.selector;
        selectors[8] = this.act_sell.selector;
        selectors[9] = this.act_buyback.selector;
        selectors[10] = this.act_gift.selector;
        selectors[11] = this.act_royalty.selector;
        selectors[12] = this.act_unwrap.selector;
        selectors[13] = this.act_withdrawProject.selector;
        selectors[14] = this.act_burnToken.selector;
        selectors[15] = this.act_time.selector;
        targetContract(address(this));
        targetSelector(FuzzSelector({addr: address(this), selectors: selectors}));
    }

    // ------------------------------------------------------------------------------------------ actions

    function _afterAction(uint256 supplyBefore, bool wasOpen) private {
        ++calls;
        if (!wasOpen && hook.launched()) {
            _noteOpening(supplyBefore);
            liquidityAtOpening = hook.launchLiquidity();
        }
    }

    function _pickToken(uint256 seed) private view returns (uint256 id, bool exists) {
        uint256 minted = collection.totalMinted();
        id = seed % minted + 1;
        try collection.ownerOf(id) returns (address owner) {
            exists = owner != address(0);
        } catch {}
    }

    function _holder(uint256 seed) private view returns (address) {
        uint256 pick = seed % (miners.length + 2);
        if (pick == 0) return alice;
        if (pick == 1) return bob;
        return miners[pick - 2];
    }

    /// @dev A real mint with the next lock, with all the gas there is or with little. No mint opens the pool,
    ///      at the gate or after it; while the pool is closed the hook's share goes 25 / 75 into the project
    ///      share and the launch reserve.
    function act_mint(bool lowGas) external {
        uint256 index = collection.totalMinted();
        if (index >= locks.length) return;
        bool wasOpen = hook.launched();
        uint256 reserveBefore = hook.launchReserve();
        uint256 dueBefore = hook.projectDue();
        (uint256 fundedBefore,,,,) = hook.totals();
        _advance(5000, 1);
        (bool ok,) = _tryMint(index, lowGas ? 400_000 : 0);
        require(ok, "a real mint failed");
        ++calls;
        if (!wasOpen) {
            if (hook.launched()) mintOpenedThePool = true;
            (uint256 funded,,,,) = hook.totals();
            uint256 toHook = funded - fundedBefore;
            require(hook.projectDue() - dueBefore == toHook * 2500 / 10_000, "pre-opening push: project share");
            require(
                hook.launchReserve() - reserveBefore == toHook - toHook * 2500 / 10_000, "pre-opening push: reserve"
            );
            if (index >= GATE) ++mintsInTheWindow;
        }
    }

    function act_openPool() external {
        if (hook.launched()) return;
        if (collection.totalMinted() < GATE) {
            vm.expectRevert(IHookLike.TradingClosed.selector);
            hook.openPool();
            return;
        }
        uint256 supplyBefore = token.totalSupply();
        reserveAtOpening = hook.launchReserve();
        vm.prank(opener);
        hook.openPool();
        _afterAction(supplyBefore, false);
    }

    /// @dev A token goes to the vault, which may refuse ETH: its rent is then credited instead of paid.
    function act_toVault(uint256 seed) external {
        (uint256 id, bool exists) = _pickToken(seed);
        if (!exists) return;
        address owner = collection.ownerOf(id);
        vm.prank(owner);
        collection.transferFrom(owner, address(vault), id);
        ++calls;
    }

    function act_vaultMood(bool rejecting) external {
        vault.setRejecting(rejecting);
    }

    /// @dev The vault takes its credit: to itself when it accepts ETH, otherwise to an account that does.
    function act_withdrawOwed(uint256 seed) external {
        uint256 credit = collection.owed(address(vault));
        if (credit == 0) {
            vm.prank(address(vault));
            vm.expectRevert(ICollectionLike.NothingToClaim.selector);
            collection.withdrawOwed();
            return;
        }
        if (vault.rejecting()) {
            vm.prank(address(vault));
            vm.expectRevert(ICollectionLike.TransferFailed.selector);
            collection.withdrawOwed();
            address to = _holder(seed);
            uint256 before = to.balance;
            _withdrawOwed(address(vault), to);
            // the receiver is outside the system: remove the ETH again, as for a seller's proceeds
            vm.deal(to, before);
        } else {
            _withdrawOwed(address(vault), address(vault));
            vm.deal(address(vault), 0);
        }
        ++calls;
    }

    function act_claim(uint256 seed) external {
        (uint256 id, bool exists) = _pickToken(seed);
        if (!exists || collection.claimable(id) == 0) return;
        _claim(id);
        ++calls;
    }

    function act_transfer(uint256 seed) external {
        (uint256 id, bool exists) = _pickToken(seed);
        if (!exists) return;
        address owner = collection.ownerOf(id);
        vm.prank(owner);
        collection.transferFrom(owner, _holder(seed >> 128), id);
        ++calls;
    }

    function act_burn(uint256 seed) external {
        (uint256 id, bool exists) = _pickToken(seed);
        if (!exists) return;
        (bool ok,,) = collection.canBurn(id);
        if (!ok) return;
        _burn(id);
        ++calls;
    }

    function act_buy(uint256 amount) external {
        if (!hook.launched()) return;
        _buyExactIn(alice, bound(amount, 1e9, 3 ether));
        ++calls;
    }

    function act_buyExactOut(uint256 amount) external {
        if (!hook.launched()) return;
        uint256 inPool = token.balanceOf(manager);
        if (inPool < 1000 ether) return;
        _buyExactOut(bob, bound(amount, 1e12, inPool / 20));
        ++calls;
    }

    function act_sell(uint256 seed, uint256 share) external {
        if (!hook.launched()) return;
        address who = _holder(seed);
        uint256 balance = token.balanceOf(who);
        if (balance < 1e12) return;
        _sellExactIn(who, balance * bound(share, 1, 100) / 100);
        ++calls;
    }

    function act_buyback() external {
        if (!hook.launched()) return;
        _buyback();
        ++calls;
    }

    function act_gift(uint256 amount) external {
        _gift(mallory, bound(amount, 1, 0.5 ether));
        vm.deal(mallory, 1_000_000 ether);
        ++calls;
    }

    function act_royalty(uint256 seed, uint256 price, bool inWeth) external {
        (uint256 id, bool exists) = _pickToken(seed);
        if (!exists) return;
        // the marketplace pays the seller directly: a seller that refuses ETH cannot sell there at all
        if (collection.ownerOf(id) == address(vault) && vault.rejecting()) return;
        price = bound(price, 1e6, 5 ether);
        if (inWeth) _royaltyWeth(id, price);
        else _royaltyEth(id, price);
        ++calls;
    }

    function act_unwrap() external {
        if (IWETHLike(weth).balanceOf(address(hook)) == 0) return;
        hook.unwrapRoyalties();
        ++calls;
    }

    function act_withdrawProject() external {
        if (hook.projectDue() == 0) return;
        hook.withdrawProject();
        ++calls;
    }

    function act_burnToken(uint256 seed, uint256 share) external {
        address who = _holder(seed);
        uint256 amount = token.balanceOf(who) * bound(share, 0, 100) / 100;
        if (amount == 0) return;
        vm.prank(who);
        token.burn(amount);
        gUserBurned += amount;
        ++calls;
    }

    function act_time(uint256 secs) external {
        _advance(bound(secs, 1, 900), 1);
    }

    /// @dev Shown with -vv: how far the run got.
    function afterInvariant() public {
        emit log_named_uint("minted at the end of the run", collection.totalMinted());
        emit log_named_uint("mints between the gate and openPool()", mintsInTheWindow);
        emit log_named_uint("rent credited and not yet withdrawn", collection.totalOwed());
        emit log_named_string("pool", hook.launched() ? "open" : "closed");
    }

    // ------------------------------------------------------------------------------------------ invariants

    /// @notice ETH is conserved in every contract and in the system; the hook's buckets equal its balance; the
    ///         per-block buyback spend is within the cap; TOKEN supply = burn mints + launch mint - burned.
    function invariant_booksBalance() public view {
        _checkBooks();
    }

    /// @notice The collection holds at least what it owes: every living token's rent, any deferred hook
    ///         share and every credited balance (SPEC 11.5, 11.6).
    function invariant_collectionHoldsWhatItOwes() public view {
        _checkSolvency();
        assertEq(collection.totalOwed(), collection.owed(address(vault)), "only the vault can have a credit");
        assertEq(collection.owed(address(hook)), 0);
        assertEq(collection.owed(alice) + collection.owed(bob) + collection.owed(mallory), 0);
    }

    /// @notice SPEC 15.3 (v1.2): no mint ever opens the pool; the opening used the whole reserve of its moment,
    ///         including the mints that landed between the gate and `openPool()`.
    function invariant_openingIsExplicitAndTakesTheWholeReserve() public view {
        assertFalse(mintOpenedThePool, "a mint opened the pool");
        if (hook.launched()) {
            assertEq(token.launchSupply(), reserveAtOpening * 1 ether / LAUNCH_PRICE, "T = reserve / LAUNCH_PRICE");
            assertGe(
                reserveAtOpening,
                1.536606 ether + mintsInTheWindow * 0.000006 ether * 1016 * 3 / 4,
                "the mints of the window are in the reserve"
            );
        } else {
            assertEq(reserveAtOpening, 0);
        }
    }

    /// @notice The gate: no pool and no TOKEN but burn rewards before the opening; afterwards the pool exists,
    ///         the launch mint happened once, and the hook's liquidity never changes.
    function invariant_gateAndLiquidity() public view {
        if (!hook.launched()) {
            assertEq(_sqrtPrice(), 0, "no pool before the opening");
            assertFalse(token.launchMinted());
            assertEq(token.totalSupply(), gBurnRewards - gUserBurned, "only burn rewards exist");
            assertEq(hook.queue(), 0);
            assertEq(hook.capNow(), 0);
            assertEq(manager.balance, pm0, "no ETH in the PoolManager");
        } else {
            assertGe(collection.totalMinted(), GATE, "opened only at the gate");
            assertTrue(token.launchMinted());
            assertEq(hook.launchReserve(), 0);
            assertEq(_liquidity(), liquidityAtOpening, "liquidity never changes");
            assertEq(hook.launchLiquidity(), liquidityAtOpening);
            assertEq(token.launchSupply(), (hook.launchEthUsed() + _launchDust()) * 1 ether / LAUNCH_PRICE);
            assertGt(hook.capNow(), 0, "a pool has a cap");
        }
        assertEq(token.balanceOf(address(collection)), 0);
        assertEq(dep.token.balance, 0, "the token never holds ETH");
    }

    /// @dev The reserve was `launchEthUsed` plus the rounding dust that became the first queue; the dust is
    ///      recovered from the launch mint itself, which is `floor(reserve * 1e18 / LAUNCH_PRICE)`.
    function _launchDust() private view returns (uint256) {
        uint256 reserve = token.launchSupply() * LAUNCH_PRICE / 1 ether;
        // floor twice: the true reserve is within one LAUNCH_PRICE unit above
        uint256 used = hook.launchEthUsed();
        return reserve >= used ? reserve - used : 0;
    }
}

contract LocalMainnetContractsInvariants is RealInvariants {
    function _env() internal override returns (bool) {
        return _localEnv(CHAIN_MAINNET, false);
    }
}

contract LocalTestnetVariantsInvariants is RealInvariants {
    function _env() internal override returns (bool) {
        return _localEnv(CHAIN_SEPOLIA, true);
    }
}
