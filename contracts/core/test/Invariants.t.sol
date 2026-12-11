// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Collection} from "../src/Collection.sol";
import {ICollection} from "../src/interfaces/ICollection.sol";
import {Base} from "./utils/Base.sol";
import {Holder, MockHook, MockToken} from "./utils/Mocks.sol";
import {Test} from "forge-std/Test.sol";

/// Random mint / claim / claimMany / transfer / burn / reveal / hook-failure sequences. The handler keeps an
/// independent model of SPEC sections 9-12 (a transcription of the pseudocode) and ghost counters; every
/// unexpected revert fails the run (`fail_on_revert`).
contract Handler is Test {
    Collection internal immutable c;
    MockHook internal immutable hook;
    MockToken internal immutable token;
    bool internal immutable real; // true: solved fixture locks; false: harness without lock check
    uint256 internal immutable startBits;

    Base.Fix[] internal locks;
    address[] public actors;
    Holder internal immutable picky; // the last actor: a contract that can refuse ETH (SPEC 11.6)
    uint256 internal immutable payable_; // number of actors that always accept ETH
    uint64 internal freeSerial;

    // ---- model (SPEC 11, 12)
    uint256 public mAcc;
    uint256 public mLive;
    mapping(uint256 => uint256) public mJoinAcc;
    mapping(uint256 => uint256) public mBurnedInEpoch;
    mapping(uint256 => uint256) public mCursor;
    mapping(uint256 => bool) public mBurned;
    uint256 public mMinted;
    uint256 public mBurnedCount;
    uint256 public mStored;
    uint256 public mLastTime;

    // ---- ghosts
    uint256 public gPaid; // all mint payments
    uint256 public gRentIn; // the part of the payments that stayed as rent
    uint256 public gRentOut; // rent settled by claims and burns: paid to the owner or credited to it
    uint256 public gCredited; // the part of gRentOut that was credited (owner refused the ETH)
    uint256 public gWithdrawn; // credits paid out by withdrawOwed / withdrawOwedTo
    uint256 public gToHook; // the hook's share, pushed or deferred
    uint256 public gRewards; // TOKEN minted by burns
    uint256 public gLastMintBlock;
    uint256 public gSecondMintInBlockAccepted;
    uint256 public gReplayAccepted;
    uint256 public gStolenAccepted;
    uint256 public gOwnEpochRentPaid;
    mapping(bytes32 => uint256) public calls;

    constructor(Collection c_, MockHook hook_, MockToken token_, bool real_, address[] memory actors_) {
        c = c_;
        hook = hook_;
        token = token_;
        real = real_;
        actors = actors_;
        picky = Holder(payable(actors_[actors_.length - 1]));
        payable_ = actors_.length - 1;
        startBits = c_.START_BITS();
        (uint32 stored, uint64 last,) = c_.levelState();
        mStored = stored;
        mLastTime = last;
    }

    function addLock(Base.Fix memory f) external {
        locks.push(f);
    }

    // ------------------------------------------------------------------------------------------ model helpers

    function _epochOf(uint256 id) internal pure returns (uint256 e) {
        uint256 v = id + 7;
        while (v != 0) {
            ++e;
            v >>= 1;
        }
        e -= 4;
    }

    function _createdBefore(uint256 k) internal pure returns (uint256) {
        return 8 * ((1 << k) - 1);
    }

    function _joined(uint256 k) internal view returns (bool) {
        return mMinted > _createdBefore(k + 1);
    }

    function _claimable(uint256 id) internal view returns (uint256) {
        if (id == 0 || id > mMinted || mBurned[id]) return 0;
        uint256 k = _epochOf(id);
        if (!_joined(k)) return 0;
        uint256 from = mCursor[id] > mJoinAcc[k] ? mCursor[id] : mJoinAcc[k];
        return (mAcc - from) / 1e18;
    }

    function modelClaimable(uint256 id) external view returns (uint256) {
        return _claimable(id);
    }

    function _reward(uint256 id, uint256 minted) internal pure returns (uint256) {
        uint256 n = _epochOf(minted);
        uint256 r = n - _epochOf(id);
        if (r == 0) return 1000e18;
        uint256 i = (8 << n) - 1;
        uint256 a = minted - _createdBefore(n) - 1;
        if (a > i) a = i;
        return (uint256(1000e18) >> (r - 1)) * (2 * i - a) / (2 * i);
    }

    function _level(uint256 e, uint256 t) internal view returns (uint256) {
        uint256 idle = t - mLastTime;
        uint256 decayed = mStored > idle ? mStored - idle : 0;
        uint256 floorBits = startBits + 2 * e;
        if (floorBits > 256) floorBits = 256;
        uint256 relief = idle > 3600 ? idle - 3600 : 0;
        if (relief > 480) relief = 480;
        uint256 eff = 240 * floorBits - relief;
        if (eff < 240 * startBits) eff = 240 * startBits;
        return eff > decayed ? eff : decayed;
    }

    /// SPEC 11.2 on the model; returns the hook's share.
    function _modelSplit(uint256 id, uint256 price) internal returns (uint256 toHook) {
        uint256 e = _epochOf(id);
        if (e == 0) return price;
        uint256 n = _createdBefore(e);
        if (id == n + 1) {
            mJoinAcc[e - 1] = mAcc;
            mLive += (8 << (e - 1)) - mBurnedInEpoch[e - 1];
        }
        if (mLive == 0) return price;
        uint256 deadCut = 14e12 * (n - mLive) * 3000 / 10000;
        uint256 toLive = 14e12 * n - deadCut;
        mAcc += toLive * 1e18 / mLive;
        toHook = 6e12 * n + deadCut;
    }

    function _actor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    function _livingToken(uint256 seed) internal view returns (uint256 id) {
        if (mMinted == mBurnedCount) return 0;
        id = 1 + seed % mMinted;
        for (uint256 i = 0; i < mMinted; ++i) {
            if (!mBurned[id]) return id;
            id = id % mMinted + 1;
        }
        return 0;
    }

    // ------------------------------------------------------------------------------------------ actions

    function mint(uint256 seed) public {
        calls["mint"]++;
        uint256 id = mMinted + 1;
        if (real && id > locks.length) return;
        // sometimes a short gap (the level is then above the fixture's size and the mint is skipped in
        // real mode), mostly a gap long enough for any level to be acceptable
        uint256 gap = seed % 5 == 0 ? 12 + seed % 3000 : 5000 + seed % 2000;
        vm.warp(vm.getBlockTimestamp() + gap);
        vm.roll(vm.getBlockNumber() + 1 + (seed >> 8) % 3);

        uint256 e = _epochOf(id);
        uint256 cur = _level(e, vm.getBlockTimestamp());
        assertEq(c.currentLevel(), cur, "level model");
        uint256 price = c.mintPrice();
        assertEq(price, e == 0 ? 69e12 : 20e12 * _createdBefore(e), "price model");

        Base.Fix memory f;
        if (real) {
            f = locks[id - 1];
            if (240 * uint256(f.level) < cur) {
                vm.deal(f.miner, f.miner.balance + price);
                vm.prank(f.miner);
                vm.expectRevert(ICollection.LevelTooLow.selector);
                c.mint{value: price}(f.level, f.serial, f.counter, f.n, f.k);
                vm.deal(f.miner, f.miner.balance - price);
                return;
            }
        } else {
            uint256 required = (cur + 239) / 240;
            if (required > 256) return;
            f = Base.Fix(
                uint16(required + (seed >> 16) % 3 > 256 ? 256 : required + (seed >> 16) % 3),
                _actor(seed >> 24),
                freeSerial++,
                0,
                1,
                1,
                0
            );
        }

        uint256 hookBefore = hook.received() + c.hookDue();
        uint256 heldBefore = address(c).balance + hook.received();
        vm.deal(f.miner, f.miner.balance + price);
        vm.prank(f.miner);
        assertEq(c.mint{value: price}(f.level, f.serial, f.counter, f.n, f.k), id, "token id");

        mMinted = id;
        uint256 toHook = _modelSplit(id, price);
        mStored = cur + 60;
        mLastTime = vm.getBlockTimestamp();
        gLastMintBlock = vm.getBlockNumber();
        gPaid += price;
        gToHook += toHook;
        gRentIn += price - toHook;
        assertEq(hook.received() + c.hookDue() - hookBefore, toHook, "hook share");
        assertEq(address(c).balance + hook.received() - heldBefore, price, "ETH conserved");

        _afterMintAttacks(f, price);
    }

    /// Right after a mint: a second mint in the same block, a replay of the same solution, and the same
    /// calldata from another address must all fail.
    function _afterMintAttacks(Base.Fix memory f, uint256) internal {
        uint256 price = c.mintPrice();
        // (1) same block
        if (real && mMinted < locks.length) {
            Base.Fix memory g = locks[mMinted];
            vm.deal(g.miner, g.miner.balance + price);
            vm.prank(g.miner);
            try c.mint{value: price}(g.level, g.serial, g.counter, g.n, g.k) {
                gSecondMintInBlockAccepted++;
            } catch (bytes memory err) {
                assertEq(bytes4(err), ICollection.OneMintPerBlock.selector);
                vm.deal(g.miner, g.miner.balance - price);
            }
        } else if (!real) {
            address other = _actor(uint160(f.miner) + 1);
            vm.deal(other, other.balance + price);
            vm.prank(other);
            try c.mint{value: price}(256, freeSerial, 0, 1, 1) {
                gSecondMintInBlockAccepted++;
            } catch (bytes memory err) {
                assertEq(bytes4(err), ICollection.OneMintPerBlock.selector);
                vm.deal(other, other.balance - price);
            }
        }
        // (2) and (3) in a later block, at a time when the level is no obstacle. The state is restored
        // afterwards, so the outcome is carried in locals across the revert.
        uint256 snap = vm.snapshotState();
        vm.warp(vm.getBlockTimestamp() + 100_000);
        vm.roll(vm.getBlockNumber() + 1);
        price = c.mintPrice();
        bool replayed;
        bool stolen;
        // the exact calldata again: must fail (SerialUsed, or LevelTooLow first if the floor has moved on)
        vm.deal(f.miner, f.miner.balance + 2 * price);
        vm.prank(f.miner);
        try c.mint{value: price}(f.level, f.serial, f.counter, f.n, f.k) {
            replayed = true;
        } catch (bytes memory err) {
            bytes4 sel = bytes4(err);
            replayed = sel != ICollection.SerialUsed.selector && sel != ICollection.LevelTooLow.selector;
        }
        // the same serial at a level that is always high enough: SerialUsed and nothing else
        if (!replayed) {
            vm.prank(f.miner);
            try c.mint{value: price}(256, f.serial, f.counter, f.n, f.k) {
                replayed = true;
            } catch (bytes memory err) {
                replayed = bytes4(err) != ICollection.SerialUsed.selector;
            }
        }
        if (real && !replayed) {
            address thief = address(0x7E1EF);
            vm.deal(thief, price);
            vm.prank(thief);
            try c.mint{value: price}(f.level, f.serial, f.counter, f.n, f.k) {
                stolen = true;
            } catch (bytes memory err) {
                bytes4 sel = bytes4(err);
                stolen = sel != ICollection.BadOrder.selector && sel != ICollection.LevelTooLow.selector;
            }
        }
        vm.revertToState(snap);
        if (replayed) gReplayAccepted++;
        if (stolen) gStolenAccepted++;
    }

    function claim(uint256 seed) public {
        calls["claim"]++;
        uint256 id = _livingToken(seed);
        if (id == 0) return;
        address owner = c.ownerOf(id);
        uint256 want = _claimable(id);
        assertEq(c.claimable(id), want, "claimable model");
        uint256 creditBefore = c.owed(owner);
        vm.prank(owner);
        if (want == 0) {
            vm.expectRevert(ICollection.NothingToClaim.selector);
            c.claim(id);
            return;
        }
        uint256 before = owner.balance;
        assertEq(c.claim(id), want, "claim amount");
        _settled(owner, before, creditBefore, want, "claim payout");
        if (!_joined(_epochOf(id))) gOwnEpochRentPaid += want;
        mCursor[id] = mAcc;
        gRentOut += want;
    }

    function claimMany(uint256 seed) public {
        calls["claimMany"]++;
        if (mMinted == mBurnedCount) return;
        // all living tokens of one actor, with a repeat
        address owner = _actor(seed);
        uint256 count;
        uint256[] memory ids = new uint256[](mMinted + 1);
        uint256 want;
        for (uint256 id = 1; id <= mMinted && count < 40; ++id) {
            if (!mBurned[id] && c.ownerOf(id) == owner) {
                ids[count++] = id;
                want += _claimable(id);
                if (!_joined(_epochOf(id)) && _claimable(id) != 0) gOwnEpochRentPaid += 1;
            }
        }
        if (count != 0) ids[count++] = ids[0];
        assembly {
            mstore(ids, count)
        }
        uint256 creditBefore = c.owed(owner);
        vm.prank(owner);
        if (want == 0) {
            vm.expectRevert(ICollection.NothingToClaim.selector);
            c.claimMany(ids);
            return;
        }
        uint256 before = owner.balance;
        assertEq(c.claimMany(ids), want, "claimMany total");
        _settled(owner, before, creditBefore, want, "claimMany payout");
        for (uint256 i = 0; i < count; ++i) {
            if (_claimable(ids[i]) != 0) mCursor[ids[i]] = mAcc;
        }
        gRentOut += want;
    }

    function transfer(uint256 seed) public {
        calls["transfer"]++;
        uint256 id = _livingToken(seed);
        if (id == 0) return;
        address owner = c.ownerOf(id);
        address to = _actor(seed >> 16);
        uint256 before = c.claimable(id);
        vm.prank(owner);
        c.transferFrom(owner, to, id);
        assertEq(c.claimable(id), before, "transfer touched rent");
    }

    function burn(uint256 seed) public {
        calls["burn"]++;
        uint256 id = _livingToken(seed);
        if (id == 0) return;
        address owner = c.ownerOf(id);
        (bool ok, bool hasNext, uint256 readyAt) = c.canBurn(id);
        assertEq(hasNext, mMinted > id);
        if (!hasNext) {
            vm.prank(owner);
            vm.expectRevert(ICollection.NoNextMintYet.selector);
            c.burn(id);
            return;
        }
        if (vm.getBlockTimestamp() < readyAt) {
            vm.prank(owner);
            vm.expectRevert(ICollection.TooFresh.selector);
            c.burn(id);
            return;
        }
        assertTrue(ok);
        uint256 rent = _claimable(id);
        uint256 reward = _reward(id, mMinted);
        uint256 ethBefore = owner.balance;
        uint256 creditBefore = c.owed(owner);
        uint256 tokenBefore = token.balanceOf(owner);
        vm.prank(owner);
        assertEq(c.burn(id), reward, "burn reward off the curve");
        assertEq(token.balanceOf(owner) - tokenBefore, reward, "TOKEN minted");
        _settled(owner, ethBefore, creditBefore, rent, "burn rent");
        if (!_joined(_epochOf(id)) && rent != 0) gOwnEpochRentPaid += rent;
        if (_joined(_epochOf(id))) mLive -= 1;
        else mBurnedInEpoch[_epochOf(id)] += 1;
        mBurned[id] = true;
        mBurnedCount++;
        gRentOut += rent;
        gRewards += reward;
    }

    /// SPEC 11.6: every wei of `amount` was paid to `who` or credited to it, and credited only when `who`
    /// refuses ETH. (With `fail_on_revert` a claim or burn that reverts for that reason fails the run.)
    function _settled(address who, uint256 balanceBefore, uint256 creditBefore, uint256 amount, string memory what)
        internal
    {
        uint256 paid = who.balance - balanceBefore;
        uint256 credited = c.owed(who) - creditBefore;
        assertEq(paid + credited, amount, what);
        if (who == address(picky) && picky.rejecting()) assertEq(credited, amount, "refused rent not credited");
        else assertEq(paid, amount, what);
        gCredited += credited;
    }

    function togglePicky(uint256 seed) public {
        calls["togglePicky"]++;
        picky.setRejecting(seed % 2 == 0);
    }

    /// A credited account takes its credit; the refusing holder first fails to pay itself, then directs the
    /// credit to an account that accepts ETH. Nobody else can take it.
    function withdrawOwed(uint256 seed) public {
        calls["withdrawOwed"]++;
        address a = seed % 3 == 0 ? _actor(seed >> 8) : address(picky);
        uint256 amount = c.owed(a);
        if (amount == 0) {
            vm.prank(a);
            vm.expectRevert(ICollection.NothingToClaim.selector);
            c.withdrawOwed();
            return;
        }
        address stranger = actors[(seed >> 16) % payable_];
        if (stranger != a) {
            // a stranger with no credit of its own gets nothing, whatever target it names
            uint256 own = c.owed(stranger);
            vm.prank(stranger);
            if (own == 0) {
                vm.expectRevert(ICollection.NothingToClaim.selector);
                c.withdrawOwedTo(stranger);
            }
        }
        uint256 totalBefore = c.totalOwed();
        if (a == address(picky) && picky.rejecting()) {
            vm.prank(a);
            vm.expectRevert(ICollection.TransferFailed.selector);
            c.withdrawOwed();
            assertEq(c.owed(a), amount, "a failed withdrawal changed the credit");
            address to = actors[(seed >> 24) % payable_];
            uint256 toBefore = to.balance;
            vm.prank(a);
            assertEq(c.withdrawOwedTo(to), amount, "withdrawOwedTo amount");
            assertEq(to.balance - toBefore, amount, "withdrawOwedTo payout");
        } else {
            uint256 before = a.balance;
            vm.prank(a);
            assertEq(c.withdrawOwed(), amount, "withdrawOwed amount");
            assertEq(a.balance - before, amount, "withdrawOwed payout");
        }
        assertEq(c.owed(a), 0, "credit not cleared");
        assertEq(totalBefore - c.totalOwed(), amount, "totalOwed");
        gWithdrawn += amount;
    }

    function sumOwed() external view returns (uint256 total) {
        for (uint256 i = 0; i < actors.length; ++i) {
            total += c.owed(actors[i]);
        }
    }

    function reveal(uint256 seed) public {
        calls["reveal"]++;
        if (mMinted == 0) return;
        uint256 id = 1 + seed % mMinted;
        uint8 status = c.revealStatus(id);
        if (status == 2) {
            vm.expectRevert(ICollection.AlreadyRevealed.selector);
            c.reveal(id);
        } else if (status == 0) {
            vm.expectRevert(ICollection.RevealTooEarly.selector);
            c.reveal(id);
        } else {
            bytes32 commit = c.commitOf(id);
            c.reveal(id);
            (bytes32 s, bool revealed,) = c.seedOf(id);
            assertTrue(revealed && s != 0 && s != commit);
        }
    }

    function toggleHook(uint256 seed) public {
        calls["toggleHook"]++;
        hook.setRejecting(seed % 3 == 0);
    }

    function flush() public {
        calls["flush"]++;
        uint256 due = c.hookDue();
        if (due == 0) {
            vm.expectRevert(ICollection.NothingToClaim.selector);
            c.flushToHook();
        } else if (hook.rejecting()) {
            vm.expectRevert(ICollection.TransferFailed.selector);
            c.flushToHook();
        } else {
            c.flushToHook();
            assertEq(c.hookDue(), 0);
        }
    }

    /// Several mints in a row (reaches later epochs within one run).
    function mintBurst(uint256 seed) public {
        uint256 n = 1 + seed % (real ? 6 : 24);
        for (uint256 i = 0; i < n; ++i) {
            mint(uint256(keccak256(abi.encode(seed, i))) | 1);
        }
    }
}

abstract contract InvariantsBase is Base {
    Handler internal handler;
    address[] internal actorList;

    function _setUpInvariants(bool real) internal {
        _setUpWorld();
        _deploy(real ? PLAIN : 1, 40, 40);
        for (uint256 i = 1; i <= 4; ++i) {
            actorList.push(address(uint160(0xA0000 + i)));
        }
        // a fifth holder that can refuse ETH; it gets tokens by transfer (and by free mints in harness mode)
        actorList.push(address(new Holder()));
        handler = new Handler(c, hook, token, real, actorList);
        if (real) {
            _loadLocks();
            for (uint256 i = 0; i < locks.length; ++i) {
                assertEq(locks[i].miner, actorList[i % 4]);
                handler.addLock(locks[i]);
            }
        }
        targetContract(address(handler));
        bytes4[] memory selectors = new bytes4[](11);
        selectors[0] = Handler.mint.selector;
        selectors[1] = Handler.mintBurst.selector;
        selectors[2] = Handler.claim.selector;
        selectors[3] = Handler.claimMany.selector;
        selectors[4] = Handler.transfer.selector;
        selectors[5] = Handler.burn.selector;
        selectors[6] = Handler.reveal.selector;
        selectors[7] = Handler.toggleHook.selector;
        selectors[8] = Handler.flush.selector;
        selectors[9] = Handler.togglePicky.selector;
        selectors[10] = Handler.withdrawOwed.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
    }

    /// SPEC 11.5 (v1.2): ETH held >= rent owed to every living token + the deferred hook share + the rent
    /// credited to owners that could not be paid.
    function invariant_solvency() public view {
        uint256 minted = c.totalMinted();
        uint256 owed;
        for (uint256 id = 1; id <= minted; ++id) {
            owed += c.claimable(id);
        }
        assertGe(address(c).balance, owed + c.hookDue() + c.totalOwed(), "insolvent");
        // what was and can still be claimed never exceeds what was paid in as rent
        assertLe(handler.gRentOut() + owed, handler.gRentIn(), "claims exceed rent paid in");
    }

    /// Every wei of every payment is in exactly one place.
    function invariant_ethConservation() public view {
        assertEq(
            address(c).balance,
            handler.gRentIn() - handler.gRentOut() + c.hookDue() + c.totalOwed(),
            "collection balance"
        );
        assertEq(hook.received() + c.hookDue(), handler.gToHook(), "hook share");
        assertEq(handler.gRentIn() + handler.gToHook(), handler.gPaid(), "split");
        assertEq(address(hook).balance, hook.received());
    }

    /// SPEC 11.6: the credit ledger. `totalOwed` is the sum of every account's credit and equals what was
    /// credited minus what was withdrawn; a credit only ever belongs to an address that held a token.
    function invariant_creditLedger() public view {
        assertEq(c.totalOwed(), handler.sumOwed(), "totalOwed != sum of owed()");
        assertEq(c.totalOwed(), handler.gCredited() - handler.gWithdrawn(), "credited - withdrawn");
        assertLe(handler.gCredited(), handler.gRentOut(), "credited more than was settled");
        assertEq(c.owed(address(c)), 0);
        assertEq(c.owed(address(hook)), 0);
        assertEq(c.owed(address(handler)), 0);
    }

    function invariant_noRentInOwnEpoch() public view {
        uint256 minted = c.totalMinted();
        uint256 e = c.epochOf(minted);
        // tokens of the newest epoch (not yet joined) have nothing to claim
        for (uint256 id = c.createdBefore(e) + 1; id <= minted; ++id) {
            assertEq(c.claimable(id), 0, "rent in own epoch");
        }
        assertEq(handler.gOwnEpochRentPaid(), 0, "rent paid in own epoch");
    }

    function invariant_burnsMatchCurve() public view {
        assertEq(token.totalSupply(), handler.gRewards(), "TOKEN minted != sum of curve rewards");
        assertLe(token.totalSupply(), 1000e18 * c.totalBurned());
    }

    function invariant_oneMintPerBlock_noReplay_noTheft() public view {
        assertEq(handler.gSecondMintInBlockAccepted(), 0, "two mints in one block");
        assertEq(handler.gReplayAccepted(), 0, "solution replayed");
        assertEq(handler.gStolenAccepted(), 0, "solution used by another address");
        (,, uint64 lastBlock) = c.levelState();
        assertEq(lastBlock, handler.gLastMintBlock());
    }

    function invariant_ledgerMatchesModel() public view {
        assertEq(c.accPerToken(), handler.mAcc(), "accPerToken");
        assertEq(c.liveEligible(), handler.mLive(), "liveEligible");
        assertEq(c.totalMinted(), handler.mMinted());
        assertEq(c.totalBurned(), handler.mBurnedCount());
        assertEq(c.totalSupply(), handler.mMinted() - handler.mBurnedCount());
        (uint32 stored, uint64 last,) = c.levelState();
        assertEq(stored, handler.mStored(), "storedLevel");
        assertEq(last, handler.mLastTime(), "lastMintTime");
        assertLe(stored, 61500);
        uint256 minted = c.totalMinted();
        uint256 live;
        uint256 supply;
        uint256 e = c.epochOf(minted);
        for (uint256 id = 1; id <= minted; ++id) {
            assertEq(c.claimable(id), handler.modelClaimable(id), "claimable");
            if (!handler.mBurned(id)) {
                ++supply;
                if (c.epochOf(id) < e) ++live;
            }
        }
        assertEq(c.liveEligible(), live, "liveEligible != living tokens of joined epochs");
        uint256 held;
        for (uint256 i = 0; i < actorList.length; ++i) {
            held += c.balanceOf(actorList[i]);
        }
        assertEq(held, supply, "ERC-721 balances");
    }

    function invariant_revealCursor() public view {
        uint256 cursor = c.revealCursor();
        assertGe(cursor, 1);
        assertLe(cursor, c.totalMinted() + 1);
        for (uint256 id = 1; id < cursor; ++id) {
            assertEq(c.revealStatus(id), 2, "token below the cursor is not revealed");
        }
    }
}

/// Real solved locks end to end (up to 200 mints per run).
/// forge-config: default.invariant.runs = 48
/// forge-config: default.invariant.depth = 150
contract InvariantsRealLocksTest is InvariantsBase {
    function setUp() public {
        _setUpInvariants(true);
    }
}

/// Lock check bypassed (harness mode 1): the same handler reaches thousands of mints and later epochs.
/// forge-config: default.invariant.runs = 32
/// forge-config: default.invariant.depth = 250
contract InvariantsDeepTest is InvariantsBase {
    function setUp() public {
        _setUpInvariants(false);
    }
}
