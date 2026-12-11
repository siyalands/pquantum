// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Collection} from "../../src/Collection.sol";
import {ICollection} from "../../src/interfaces/ICollection.sol";
import {Base} from "../utils/Base.sol";
import {Holder, MockHook} from "../utils/Mocks.sol";
import {Test} from "forge-std/Test.sol";

/// Random actor for the solvency invariant. Uses the harness in mode 1 (no lock check).
contract AuditHandler is Test {
    Collection internal c;
    MockHook internal hook;
    address[] internal actors;
    Holder internal picky; // a holder that can refuse ETH
    uint64 internal serial = 1_000_000;

    uint256 public paidIn;
    uint256 public rentOut;
    uint256 public claims;
    uint256 public burns;
    uint256 public forcedIn;
    uint256 public credited; // rent that could not be paid and went to owed() (v1.2, L-3)
    uint256 public withdrawn; // credits paid out later

    constructor(Collection c_, MockHook hook_) {
        c = c_;
        hook = hook_;
        for (uint160 i = 1; i <= 5; ++i) {
            actors.push(address(0xAC7000 + i));
        }
        picky = new Holder();
        actors.push(address(picky));
    }

    function _actor(uint256 s) internal view returns (address) {
        return actors[s % actors.length];
    }

    function mint(uint256 actorSeed, uint256 dt, uint256 count) external {
        count = bound(count, 1, 12);
        for (uint256 i = 0; i < count; ++i) {
            vm.warp(vm.getBlockTimestamp() + bound(dt, 12, 9000));
            vm.roll(vm.getBlockNumber() + 1);
            address a = _actor(actorSeed % 97 + i);
            uint256 price = c.mintPrice();
            vm.deal(a, a.balance + price);
            vm.prank(a);
            c.mint{value: price}(256, serial++, 0, 1, 1);
            paidIn += price;
        }
    }

    function burn(uint256 idSeed) external {
        uint256 minted = c.totalMinted();
        if (minted == 0) return;
        uint256 id = 1 + idSeed % minted;
        address owner = _owner(id);
        if (owner == address(0)) return;
        uint256 owed = c.claimable(id);
        uint256 before = owner.balance;
        uint256 creditBefore = c.owed(owner);
        vm.prank(owner);
        try c.burn(id) {
            burns += 1;
            _settled(owner, before, creditBefore, owed, "burn paid != claimable");
        } catch (bytes memory err) {
            // v1.2 (L-3): an owner that refuses ETH can no longer be the reason
            assertTrue(bytes4(err) != ICollection.TransferFailed.selector, "burn blocked by the owner's receive");
        }
    }

    function claim(uint256 idSeed) external {
        uint256 minted = c.totalMinted();
        if (minted == 0) return;
        uint256 id = 1 + idSeed % minted;
        address owner = _owner(id);
        if (owner == address(0)) return;
        uint256 owed = c.claimable(id);
        uint256 before = owner.balance;
        uint256 creditBefore = c.owed(owner);
        vm.prank(owner);
        try c.claim(id) returns (uint256 amount) {
            claims += 1;
            assertEq(amount, owed);
            _settled(owner, before, creditBefore, owed, "claim paid != claimable");
            assertEq(c.claimable(id), 0, "claimable after claim");
        } catch (bytes memory err) {
            assertEq(bytes4(err), ICollection.NothingToClaim.selector, "claim failed for another reason");
        }
    }

    function claimManyOf(uint256 actorSeed, uint256 start, uint256 len) external {
        uint256 minted = c.totalMinted();
        if (minted == 0) return;
        address a = _actor(actorSeed);
        len = bound(len, 1, 40);
        start = start % minted;
        uint256[] memory ids = new uint256[](len);
        uint256 n;
        uint256 owed;
        for (uint256 i = 0; i < len; ++i) {
            uint256 id = 1 + (start + i * 7) % minted;
            if (_owner(id) == a) {
                bool seen = false;
                for (uint256 j = 0; j < n; ++j) {
                    if (ids[j] == id) seen = true;
                }
                if (!seen) owed += c.claimable(id);
                ids[n++] = id;
            }
        }
        // a duplicate on purpose
        if (n > 0 && n < len) {
            ids[n] = ids[0];
            ++n;
        }
        assembly {
            mstore(ids, n)
        }
        uint256 before = a.balance;
        uint256 creditBefore = c.owed(a);
        vm.prank(a);
        try c.claimMany(ids) returns (uint256 total) {
            claims += n;
            assertEq(total, owed, "claimMany total");
            _settled(a, before, creditBefore, owed, "claimMany paid");
        } catch (bytes memory err) {
            assertEq(bytes4(err), ICollection.NothingToClaim.selector, "claimMany failed for another reason");
        }
    }

    /// Every wei of `amount` was either paid to `who` or credited to it; credited only if `who` refuses ETH.
    function _settled(address who, uint256 balanceBefore, uint256 creditBefore, uint256 amount, string memory what)
        internal
    {
        uint256 paid = who.balance - balanceBefore;
        uint256 creditedNow = c.owed(who) - creditBefore;
        assertEq(paid + creditedNow, amount, what);
        if (who == address(picky) && picky.rejecting()) assertEq(creditedNow, amount, "refused rent not credited");
        else assertEq(paid, amount, what);
        rentOut += paid;
        credited += creditedNow;
    }

    /// A credited account takes its credit: to itself, or (the refusing holder) to somebody who can be paid.
    function withdrawOwed(uint256 actorSeed, uint256 toSeed) external {
        address a = _actor(actorSeed);
        uint256 amount = c.owed(a);
        if (amount == 0) {
            vm.prank(a);
            vm.expectRevert(ICollection.NothingToClaim.selector);
            c.withdrawOwed();
            return;
        }
        if (a == address(picky) && picky.rejecting()) {
            vm.prank(a);
            vm.expectRevert(ICollection.TransferFailed.selector);
            c.withdrawOwed();
            assertEq(c.owed(a), amount, "a failed withdrawal changed the credit");
            address to = actors[toSeed % 5];
            uint256 toBefore = to.balance;
            vm.prank(a);
            assertEq(c.withdrawOwedTo(to), amount);
            assertEq(to.balance - toBefore, amount);
        } else {
            uint256 before = a.balance;
            vm.prank(a);
            assertEq(c.withdrawOwed(), amount);
            assertEq(a.balance - before, amount);
        }
        assertEq(c.owed(a), 0);
        withdrawn += amount;
        rentOut += amount;
    }

    function sumOwed() external view returns (uint256 total) {
        for (uint256 i = 0; i < actors.length; ++i) {
            total += c.owed(actors[i]);
        }
    }

    function transfer(uint256 idSeed, uint256 toSeed) external {
        uint256 minted = c.totalMinted();
        if (minted == 0) return;
        uint256 id = 1 + idSeed % minted;
        address owner = _owner(id);
        if (owner == address(0)) return;
        uint256 owed = c.claimable(id);
        vm.prank(owner);
        c.transferFrom(owner, _actor(toSeed), id);
        assertEq(c.claimable(id), owed, "transfer changed rent");
    }

    function toggleHook(bool rejecting) external {
        hook.setRejecting(rejecting);
    }

    function togglePicky(bool rejecting) external {
        picky.setRejecting(rejecting);
    }

    function flush() external {
        try c.flushToHook() {} catch {}
    }

    function _owner(uint256 id) internal view returns (address o) {
        try c.ownerOf(id) returns (address a) {
            o = a;
        } catch {}
    }
}

contract AuditEconomyInvariant is Base {
    AuditHandler internal handler;

    function setUp() public {
        _setUpWorld();
        _deploy(1, 40, 40);
        handler = new AuditHandler(c, hook);
        targetContract(address(handler));
    }

    /// forge-config: default.invariant.runs = 40
    /// forge-config: default.invariant.depth = 220
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_audit_solvencyAndConservation() public view {
        uint256 minted = c.totalMinted();
        uint256 owed;
        uint256 liveJoined;
        uint256 living;
        uint256 e = c.epochOf(minted); // epochs below the last minted token's epoch have joined
        for (uint256 id = 1; id <= minted; ++id) {
            uint256 cl = c.claimable(id);
            owed += cl;
            bool alive = _alive(id);
            if (alive) ++living;
            if (alive && c.epochOf(id) < e) ++liveJoined;
            if (!alive) assertEq(cl, 0);
        }
        uint256 bal = address(c).balance;
        // SPEC 11.5 (v1.2): rent of living tokens + deferred hook share + credited rent
        uint256 creditTotal = c.totalOwed();
        assertEq(creditTotal, handler.sumOwed(), "totalOwed != sum of owed()");
        assertEq(creditTotal, handler.credited() - handler.withdrawn(), "credits");
        assertGe(bal, owed + c.hookDue() + creditTotal, "insolvent");
        // every wei that came in is at the hook, paid out as rent, or still here
        assertEq(handler.paidIn(), hook.received() + handler.rentOut() + bal, "conservation");
        // ledger counters
        assertEq(c.liveEligible(), liveJoined, "liveEligible");
        assertEq(c.totalSupply(), living, "supply");
        // dust: below one wei per claim, burn and living token (plus the accumulator's own floor)
        assertLe(
            bal - owed - c.hookDue() - creditTotal,
            handler.claims() + handler.burns() + living + minted,
            "more than dust left"
        );
    }

    function _alive(uint256 id) internal view returns (bool) {
        try c.ownerOf(id) returns (address) {
            return true;
        } catch {
            return false;
        }
    }
}

/// An owner that moves its token away while it is being paid, then asks the new owner to claim again.
contract Mover {
    Collection internal c;
    address internal friend;
    uint256 internal id;
    bool public moved;
    bytes4 public innerError;

    constructor(Collection c_, address friend_) {
        c = c_;
        friend = friend_;
    }

    function arm(uint256 id_) external {
        id = id_;
    }

    function claim(uint256 id_) external {
        c.claim(id_);
    }

    function burn(uint256 id_) external {
        c.burn(id_);
    }

    receive() external payable {
        if (id != 0 && !moved) {
            moved = true;
            // unguarded ERC-721 path during the payout
            try c.transferFrom(address(this), friend, id) {} catch {}
            // guarded paths must fail
            try c.claim(id) {}
            catch (bytes memory err) {
                innerError = bytes4(err);
            }
        }
    }
}

contract AuditEconomyTest is Base {
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);

    function setUp() public {
        _setUpWorld();
        _deploy(1, 40, 40);
    }

    function _mintTo(address who, uint256 count) internal {
        for (uint256 i = 0; i < count; ++i) {
            _advance(700);
            _mintFree(who, 256);
        }
    }

    // ------------------------------------------------------------------ epochs, price, split

    function test_audit_epochAndPriceBoundaries() public view {
        uint256[6] memory firsts = [uint256(1), 9, 25, 57, 121, 249];
        for (uint256 e = 0; e < 6; ++e) {
            uint256 first = firsts[e];
            assertEq(c.epochOf(first), e);
            assertEq(c.createdBefore(e) + 1, first);
            if (e > 0) {
                assertEq(c.epochOf(first - 1), e - 1);
                assertEq(c.priceOf(first), 20e12 * (first - 1));
                assertEq(c.priceOf(first - 1), e == 1 ? 69e12 : 20e12 * c.createdBefore(e - 1));
            }
            assertEq(c.epochOf(first + c.epochSize(e) - 1), e);
            assertEq(c.epochOf(first + c.epochSize(e)), e + 1);
        }
        assertEq(c.epochOf(1016), 6);
        assertEq(c.epochOf(1017), 7);
        assertEq(c.epochOf(8184), 9);
        assertEq(c.epochOf(8185), 10);
        assertEq(c.priceOf(8185), 0.16368 ether);
    }

    /// No burns: every joined token earns exactly RENT_STEP per later mint, and the books close to the wei.
    function test_audit_rentExactWithoutBurns() public {
        _mintTo(alice, 8);
        assertEq(address(c).balance, 0, "epoch 0 keeps nothing");
        assertEq(hook.received(), 8 * 69e12);
        _mintTo(bob, 1); // id 9: epoch 0 joins
        assertEq(c.liveEligible(), 8);
        for (uint256 id = 1; id <= 8; ++id) {
            assertEq(c.claimable(id), 14e12);
        }
        assertEq(c.claimable(9), 0, "own epoch earns nothing");
        _mintTo(bob, 15); // ids 10..24
        assertEq(c.claimable(1), 16 * 14e12);
        assertEq(c.claimable(24), 0);
        _mintTo(bob, 1); // id 25, epoch 1 joins before this mint's rent
        assertEq(c.liveEligible(), 24);
        assertEq(c.claimable(1), 17 * 14e12);
        assertEq(c.claimable(9), 14e12);
        assertEq(c.claimable(24), 14e12);
        assertEq(c.claimable(25), 0);
        assertEq(address(c).balance, 8 * 17 * 14e12 + 16 * 14e12);
    }

    /// Burned-before-join tokens never enter liveEligible; dead shares go 30 % hook / 70 % survivors.
    function test_audit_deadShareSplit() public {
        _mintTo(alice, 9);
        // burn three epoch-0 tokens after the join, and two epoch-1 tokens before their join
        _mintTo(bob, 3); // ids 10..12
        vm.startPrank(alice);
        c.burn(1);
        c.burn(2);
        c.burn(3);
        vm.stopPrank();
        vm.prank(bob);
        c.burn(10);
        vm.prank(bob);
        c.burn(11);
        assertEq(c.liveEligible(), 5);
        assertEq(c.burnedInEpoch(1), 2);
        uint256 hookBefore = hook.received();
        uint256 accBefore = c.accPerToken();
        _mintTo(bob, 1); // id 13, N = 8, live = 5, dead = 3
        uint256 deadCut = 14e12 * 3 * 3000 / 10000;
        assertEq(hook.received() - hookBefore, 6e12 * 8 + deadCut);
        assertEq(c.accPerToken() - accBefore, (14e12 * 8 - deadCut) * 1e18 / 5);
        // finish epoch 1 and join it: 16 - 2 burned
        _mintTo(bob, 12);
        assertEq(c.liveEligible(), 5 + 14);
    }

    /// With every eligible token dead the whole payment goes to the hook and nothing is stranded.
    function test_audit_allDeadEverythingToHook() public {
        _mintTo(alice, 9);
        vm.startPrank(alice);
        for (uint256 id = 1; id <= 8; ++id) {
            c.burn(id);
        }
        vm.stopPrank();
        assertEq(c.liveEligible(), 0);
        assertEq(address(c).balance, 0, "rent of id 9 paid out by the burns");
        uint256 before = hook.received();
        _mintTo(bob, 1);
        assertEq(hook.received() - before, c.priceOf(10));
        assertEq(address(c).balance, 0);
    }

    // ------------------------------------------------------------------ claims

    function test_audit_claimAfterTransferAndDoubleClaim() public {
        _mintTo(alice, 12);
        uint256 owed = c.claimable(1);
        assertEq(owed, 4 * 14e12);
        vm.prank(alice);
        c.transferFrom(alice, bob, 1);
        // the old owner cannot claim any more
        vm.prank(alice);
        vm.expectRevert(ICollection.NotOwnerOrApproved.selector);
        c.claim(1);
        vm.prank(bob);
        assertEq(c.claim(1), owed);
        assertEq(bob.balance, owed);
        vm.prank(bob);
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.claim(1);
        // claimMany with the same id many times pays once
        uint256[] memory ids = new uint256[](5);
        for (uint256 i = 0; i < 5; ++i) {
            ids[i] = 2;
        }
        vm.prank(alice);
        assertEq(c.claimMany(ids), owed);
        // burned token: nothing, for ever
        _mintTo(bob, 1);
        vm.prank(alice);
        c.burn(3);
        assertEq(c.claimable(3), 0);
        vm.prank(alice);
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.claim(3);
    }

    /// An owner contract that transfers the token away inside the payout cannot be paid twice.
    function test_audit_transferDuringPayoutNoDoublePay() public {
        Mover m = new Mover(c, bob);
        _mintTo(address(m), 1);
        _mintTo(alice, 11);
        uint256 owed = c.claimable(1);
        assertGt(owed, 0);
        m.arm(1);
        uint256 balBefore = address(c).balance;
        m.claim(1);
        assertTrue(m.moved());
        assertEq(m.innerError(), ICollection.Reentrancy.selector, "claim re-entered");
        assertEq(c.ownerOf(1), bob, "transfer inside the payout is possible (not guarded)");
        assertEq(balBefore - address(c).balance, owed);
        assertEq(c.claimable(1), 0);
        vm.prank(bob);
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.claim(1);
    }

    // ------------------------------------------------------------------ burn

    function test_audit_burnGates() public {
        _advance(700);
        _mintFree(alice, 256); // id 1
        vm.prank(alice);
        vm.expectRevert(ICollection.NoNextMintYet.selector);
        c.burn(1);
        _advance(12);
        _mintFree(bob, 256); // id 2 at +12 s
        vm.warp(uint256(c.mintedAt(1)) + 599);
        vm.prank(alice);
        vm.expectRevert(ICollection.TooFresh.selector);
        c.burn(1);
        vm.warp(uint256(c.mintedAt(1)) + 600);
        vm.prank(bob);
        vm.expectRevert(ICollection.NotOwnerOrApproved.selector);
        c.burn(1);
        vm.prank(alice);
        assertEq(c.burn(1), 1000e18);
        assertEq(token.balanceOf(alice), 1000e18);
        vm.prank(alice);
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.burn(1);
        // the record survives
        assertEq(c.levelOf(1), 256);
        assertGt(c.mintedAt(1), 0);
        assertGt(c.mintBlock(1), 0);
    }

    function test_audit_burnRewardCurve() public view {
        assertEq(c.burnRewardAt(1, 9), 1000e18);
        assertEq(c.burnRewardAt(1, 24), 500e18);
        assertEq(c.burnRewardAt(1, 25), 500e18);
        assertEq(c.burnRewardAt(1, 56), 250e18);
        assertEq(c.burnRewardAt(1, 8), 1000e18);
        // monotone in minted, continuous at epoch borders, never above BURN_BASE
        uint256 prev = type(uint256).max;
        for (uint256 minted = 2; minted < 3000; ++minted) {
            uint256 r = c.burnRewardAt(1, minted);
            assertLe(r, prev);
            assertLe(r, 1000e18);
            prev = r;
        }
        assertEq(c.burnRewardAt(1, type(uint256).max), 0);
        assertEq(c.burnRewardAt(type(uint256).max, 5), 0);
    }

    function testFuzz_audit_burnRewardBounds(uint256 id, uint256 minted) public view {
        id = bound(id, 1, 1 << 60);
        minted = bound(minted, id, 1 << 61);
        uint256 r = c.burnRewardAt(id, minted);
        assertLe(r, 1000e18);
        uint256 de = c.epochOf(minted) - c.epochOf(id);
        if (de == 0) assertEq(r, 1000e18);
        else if (de < 60) assertTrue(r <= (1000e18 >> (de - 1)) && r >= (1000e18 >> de));
    }

    /// L-3 regression (was: a token whose owner cannot take ETH cannot be burned or claimed while it has
    /// rent). Since v1.2 both go through: the rent is credited to the owner, the TOKEN reward is minted, and
    /// the owner directs the credit to an address that can be paid.
    function test_audit_poc_burnBlockedForOwnerRefusingEth() public {
        Holder vault = new Holder();
        vault.setRejecting(true);
        _mintTo(address(vault), 2);
        _mintTo(alice, 9);
        uint256 rent1 = c.claimable(1);
        uint256 rent2 = c.claimable(2);
        assertGt(rent1, 0);
        uint256 balBefore = address(c).balance;

        // claim: no revert, credited
        bytes memory ret = vault.exec(address(c), abi.encodeCall(ICollection.claim, (2)));
        assertEq(abi.decode(ret, (uint256)), rent2);
        assertEq(c.owed(address(vault)), rent2, "L-3: claim not credited");
        assertEq(c.claimable(2), 0);

        // burn: no revert, the reward is not blocked, the rent is credited
        ret = vault.exec(address(c), abi.encodeCall(ICollection.burn, (1)));
        assertEq(abi.decode(ret, (uint256)), c.burnRewardAt(1, c.totalMinted()));
        assertEq(token.balanceOf(address(vault)), abi.decode(ret, (uint256)), "L-3: reward blocked");
        vm.expectRevert();
        c.ownerOf(1);
        assertEq(c.owed(address(vault)), rent1 + rent2);
        assertEq(c.totalOwed(), rent1 + rent2);
        assertEq(address(c).balance, balBefore, "the credited ETH stays in the contract");
        assertEq(address(vault).balance, 0);

        // the vault cannot receive, so it sends its credit to bob; nobody else can take it
        vm.prank(bob);
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.withdrawOwedTo(bob);
        vm.expectRevert(ICollection.TransferFailed.selector);
        vault.exec(address(c), abi.encodeCall(ICollection.withdrawOwed, ()));
        assertEq(c.owed(address(vault)), rent1 + rent2, "a failed withdrawal keeps the credit");
        vault.exec(address(c), abi.encodeCall(ICollection.withdrawOwedTo, (bob)));
        assertEq(bob.balance, rent1 + rent2);
        assertEq(c.owed(address(vault)), 0);
        assertEq(c.totalOwed(), 0);
        assertEq(address(c).balance, balBefore - rent1 - rent2);
    }

    /// L-3 regression (was: one refusing owner makes a whole claimMany batch of an operator revert). Since
    /// v1.2 the batch completes: the others are paid, the refusing owner is credited.
    function test_audit_poc_claimManyBlockedByOneOwner() public {
        Holder vault = new Holder();
        _mintTo(address(vault), 1);
        _mintTo(alice, 9);
        address op = address(0x0907);
        vm.prank(alice);
        c.setApprovalForAll(op, true);
        vault.exec(address(c), abi.encodeWithSignature("setApprovalForAll(address,bool)", op, true));
        vault.setRejecting(true);
        uint256[] memory ids = new uint256[](3);
        ids[0] = 2;
        ids[1] = 1;
        ids[2] = 3;
        uint256 r1 = c.claimable(1);
        uint256 r2 = c.claimable(2);
        uint256 r3 = c.claimable(3);
        assertTrue(r1 > 0 && r2 > 0 && r3 > 0);
        uint256 aliceBefore = alice.balance;
        vm.prank(op);
        assertEq(c.claimMany(ids), r1 + r2 + r3, "L-3: the batch did not complete");
        assertEq(alice.balance - aliceBefore, r2 + r3, "the other owners are paid");
        assertEq(c.owed(address(vault)), r1, "the refusing owner is credited");
        assertEq(c.owed(op), 0, "nothing goes to the operator");
        assertEq(c.claimable(1) + c.claimable(2) + c.claimable(3), 0);
        // the operator cannot take the owner's credit
        vm.prank(op);
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.withdrawOwedTo(op);
        // once the vault accepts ETH again it withdraws to itself
        vault.setRejecting(false);
        vault.exec(address(c), abi.encodeCall(ICollection.withdrawOwed, ()));
        assertEq(address(vault).balance, r1);
    }

    // ------------------------------------------------------------------ stuck ETH

    /// L-2 regression (was: approve / transferFrom / safeTransferFrom are payable; the ETH can never leave).
    /// Since v1.2 all four refuse any value and nothing can be stranded through them.
    function test_audit_poc_payableTransfersStrandEth() public {
        _mintTo(alice, 3);
        vm.deal(alice, 4 ether);
        uint256 balBefore = address(c).balance;
        bytes[4] memory calls = [
            abi.encodeWithSignature("approve(address,uint256)", bob, 1),
            abi.encodeWithSignature("transferFrom(address,address,uint256)", alice, bob, 1),
            abi.encodeWithSignature("safeTransferFrom(address,address,uint256)", alice, bob, 2),
            abi.encodeWithSignature("safeTransferFrom(address,address,uint256,bytes)", alice, bob, 3, "")
        ];
        vm.startPrank(alice);
        for (uint256 i = 0; i < 4; ++i) {
            (bool ok, bytes memory err) = address(c).call{value: 1 ether}(calls[i]);
            assertFalse(ok, "L-2: a payable ERC-721 function accepted ETH");
            assertEq(bytes4(err), ICollection.WrongPayment.selector);
            (ok, err) = address(c).call{value: 1}(calls[i]);
            assertFalse(ok, "L-2: one wei accepted");
        }
        assertEq(alice.balance, 4 ether);
        assertEq(address(c).balance, balBefore, "L-2: ETH stranded");
        assertEq(c.ownerOf(1), alice);
        assertEq(c.getApproved(1), address(0));
        // without value all four work as before
        for (uint256 i = 0; i < 4; ++i) {
            (bool ok,) = address(c).call(calls[i]);
            assertTrue(ok, "plain call failed");
        }
        vm.stopPrank();
        assertEq(c.ownerOf(1), bob);
        assertEq(c.ownerOf(2), bob);
        assertEq(c.ownerOf(3), bob);
        assertEq(address(c).balance, balBefore);
        // plain sends are refused: there is no receive / fallback
        vm.deal(bob, 1 ether);
        vm.prank(bob);
        (bool sent,) = address(c).call{value: 1 ether}("");
        assertFalse(sent);
    }
}
