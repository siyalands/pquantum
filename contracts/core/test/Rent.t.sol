// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ICollection} from "../src/interfaces/ICollection.sol";
import {Base} from "./utils/Base.sol";
import {Holder} from "./utils/Mocks.sol";

/// SPEC section 11 with real mints.
contract RentTest is Base {
    uint256 internal constant RENT_STEP = 14e12;

    function setUp() public {
        _setUpWorld();
        _deploy(PLAIN, 40, 40);
        _loadLocks();
    }

    function _owner(uint256 id) internal view returns (address) {
        return locks[id - 1].miner;
    }

    function test_epochZero_paysNoRent() public {
        _mintMany(8);
        assertEq(address(c).balance, 0);
        assertEq(address(hook).balance, 8 * 69e12);
        assertEq(c.liveEligible(), 0);
        for (uint256 id = 1; id <= 8; ++id) {
            assertEq(c.claimable(id), 0);
        }
        vm.prank(_owner(1));
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.claim(1);
    }

    function test_join_andExactRentPerMint() public {
        _mintMany(8);
        _advance(5000);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.EpochJoined(0, 0, 8);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.HookFunded(6e12 * 8);
        _mintAs(locks[8]);
        assertEq(c.liveEligible(), 8);
        assertEq(c.joinAcc(0), 0);
        assertEq(address(c).balance, RENT_STEP * 8);
        assertEq(c.accPerToken(), RENT_STEP * 1e18);
        // while nobody has burned, every eligible token earns exactly RENT_STEP per later mint
        _mintMany(15);
        for (uint256 id = 1; id <= 8; ++id) {
            assertEq(c.claimable(id), 16 * RENT_STEP);
        }
        // a token earns nothing in its own epoch
        for (uint256 id = 9; id <= 24; ++id) {
            assertEq(c.claimable(id), 0);
        }
        uint256 accAtJoin = c.accPerToken();
        _advance(5000);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.EpochJoined(1, accAtJoin, 24);
        _mintAs(locks[24]);
        assertEq(c.joinAcc(1), accAtJoin);
        assertEq(c.liveEligible(), 24);
        // epoch 1 tokens earn from the mint that made them eligible, not from earlier ones
        for (uint256 id = 9; id <= 24; ++id) {
            assertEq(c.claimable(id), RENT_STEP);
        }
        assertEq(c.claimable(1), 17 * RENT_STEP);
        assertEq(c.claimable(25), 0);
        assertEq(address(c).balance, 16 * 8 * RENT_STEP + 24 * RENT_STEP);
    }

    function test_claim_paysOwner_andResets() public {
        _mintMany(12);
        address owner = _owner(3);
        uint256 amount = c.claimable(3);
        assertEq(amount, 4 * RENT_STEP);
        uint256 before = owner.balance;
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.RentClaimed(3, owner, amount);
        vm.prank(owner);
        assertEq(c.claim(3), amount);
        assertEq(owner.balance - before, amount);
        assertEq(c.claimable(3), 0);
        vm.prank(owner);
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.claim(3);
        _mintNext();
        assertEq(c.claimable(3), RENT_STEP);
        assertEq(c.claimable(4), 5 * RENT_STEP);
    }

    function test_claim_authorisation() public {
        _mintMany(12);
        address owner = _owner(2);
        address stranger = address(0x5712);
        address approved = address(0xA9);
        address operator = address(0x09);

        vm.prank(stranger);
        vm.expectRevert(ICollection.NotOwnerOrApproved.selector);
        c.claim(2);

        vm.prank(owner);
        c.approve(approved, 2);
        uint256 before = owner.balance;
        vm.prank(approved);
        uint256 paid = c.claim(2);
        assertEq(owner.balance - before, paid, "proceeds go to the owner");
        assertEq(approved.balance, 0);

        _mintNext();
        vm.prank(owner);
        c.setApprovalForAll(operator, true);
        before = owner.balance;
        vm.prank(operator);
        paid = c.claim(2);
        assertEq(paid, RENT_STEP);
        assertEq(owner.balance - before, paid);

        // tokens that do not exist
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.claim(0);
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.claim(999);
        assertEq(c.claimable(0), 0);
        assertEq(c.claimable(999), 0);
    }

    function test_rentTravelsWithTheToken() public {
        _mintMany(12);
        address seller = _owner(1);
        address buyer = address(0xB0B);
        uint256 accrued = c.claimable(1);
        assertGt(accrued, 0);
        vm.prank(seller);
        c.transferFrom(seller, buyer, 1);
        assertEq(c.claimable(1), accrued, "a transfer does not touch rent");
        vm.prank(seller);
        vm.expectRevert(ICollection.NotOwnerOrApproved.selector);
        c.claim(1);
        vm.prank(buyer);
        assertEq(c.claim(1), accrued);
        assertEq(buyer.balance, accrued);
    }

    function test_claimMany() public {
        _mintMany(12);
        address owner = _owner(1); // actor 0 owns 1, 5, 9
        assertEq(_owner(5), owner);
        assertEq(_owner(9), owner);
        uint256[] memory ids = new uint256[](4);
        ids[0] = 5;
        ids[1] = 9; // own epoch: nothing to claim, skipped
        ids[2] = 1;
        ids[3] = 5; // repeated: skipped
        uint256 before = owner.balance;
        vm.recordLogs();
        vm.prank(owner);
        uint256 total = c.claimMany(ids);
        assertEq(total, 8 * RENT_STEP);
        assertEq(owner.balance - before, total);
        assertEq(vm.getRecordedLogs().length, 2, "one event per paid id");
        assertEq(c.claimable(1), 0);
        assertEq(c.claimable(5), 0);

        vm.prank(owner);
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.claimMany(ids);
        vm.prank(owner);
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.claimMany(new uint256[](0));

        _mintNext();
        ids[1] = 2; // someone else's token
        vm.prank(owner);
        vm.expectRevert(ICollection.NotOwnerOrApproved.selector);
        c.claimMany(ids);
        ids[1] = 777;
        vm.prank(owner);
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.claimMany(ids);
        assertEq(c.claimable(1), RENT_STEP, "nothing was paid by the failed calls");
    }

    function test_claimMany_paysEachOwner() public {
        _mintMany(12);
        address operator = address(0x09);
        vm.prank(_owner(1));
        c.setApprovalForAll(operator, true);
        vm.prank(_owner(2));
        c.setApprovalForAll(operator, true);
        uint256[] memory ids = new uint256[](2);
        ids[0] = 1;
        ids[1] = 2;
        uint256 b1 = _owner(1).balance;
        uint256 b2 = _owner(2).balance;
        vm.prank(operator);
        assertEq(c.claimMany(ids), 8 * RENT_STEP);
        assertEq(_owner(1).balance - b1, 4 * RENT_STEP);
        assertEq(_owner(2).balance - b2, 4 * RENT_STEP);
    }

    /// SPEC 11.6 (v1.2): a failed rent payment is credited to the owner instead of reverting the call.
    function test_claim_ownerRefusingEthIsCredited() public {
        _mintMany(12);
        Holder holder = new Holder();
        vm.prank(_owner(1));
        c.transferFrom(_owner(1), address(holder), 1);
        vm.prank(_owner(2));
        c.transferFrom(_owner(2), address(holder), 2);
        holder.setRejecting(true);
        uint256 rent1 = c.claimable(1);
        uint256 rent2 = c.claimable(2);
        uint256 balance = address(c).balance;

        vm.expectEmit(address(c));
        emit ICollection.RentClaimed(1, address(holder), rent1);
        vm.expectEmit(address(c));
        emit ICollection.RentDeferred(address(holder), rent1);
        bytes memory ret = holder.exec(address(c), abi.encodeCall(ICollection.claim, (1)));
        assertEq(abi.decode(ret, (uint256)), rent1);
        assertEq(c.claimable(1), 0, "the rent left the token");
        assertEq(c.owed(address(holder)), rent1);

        uint256[] memory ids = new uint256[](2);
        ids[0] = 1; // nothing left: skipped
        ids[1] = 2;
        ret = holder.exec(address(c), abi.encodeCall(ICollection.claimMany, (ids)));
        assertEq(abi.decode(ret, (uint256)), rent2);
        assertEq(c.owed(address(holder)), rent1 + rent2, "credits add up");
        assertEq(c.totalOwed(), rent1 + rent2);
        assertEq(address(c).balance, balance);
        assertEq(address(holder).balance, 0);

        // a second claim finds nothing: the credit is not claimable rent any more
        vm.expectRevert(ICollection.NothingToClaim.selector);
        holder.exec(address(c), abi.encodeCall(ICollection.claim, (1)));

        // the credit belongs to the address, not to the token: it stays when the token moves
        holder.exec(
            address(c), abi.encodeWithSignature("transferFrom(address,address,uint256)", address(holder), _owner(3), 1)
        );
        assertEq(c.owed(address(holder)), rent1 + rent2);
        assertEq(c.owed(_owner(3)), 0);

        holder.setRejecting(false);
        vm.expectEmit(address(c));
        emit ICollection.OwedWithdrawn(address(holder), address(holder), rent1 + rent2);
        ret = holder.exec(address(c), abi.encodeCall(ICollection.withdrawOwed, ()));
        assertEq(abi.decode(ret, (uint256)), rent1 + rent2);
        assertEq(address(holder).balance, rent1 + rent2);
        assertEq(c.owed(address(holder)), 0);
        assertEq(c.totalOwed(), 0);
        assertEq(address(c).balance, balance - rent1 - rent2);
    }

    /// The owner is paid after the cursor moved; re-entering any guarded function fails.
    function test_reentrancy_fromOwnerDuringClaimAndBurn() public {
        _mintMany(12);
        Holder holder = new Holder();
        vm.prank(_owner(1));
        c.transferFrom(_owner(1), address(holder), 1);
        vm.prank(_owner(2));
        c.transferFrom(_owner(2), address(holder), 2);
        uint256[] memory ids = new uint256[](1);
        ids[0] = 2;
        bytes[4] memory inner = [
            abi.encodeCall(ICollection.claim, (2)),
            abi.encodeCall(ICollection.claimMany, (ids)),
            abi.encodeCall(ICollection.burn, (2)),
            abi.encodeCall(ICollection.flushToHook, ())
        ];
        bytes[3] memory outer = [
            abi.encodeCall(ICollection.claim, (1)),
            abi.encodeCall(ICollection.burn, (1)),
            abi.encodeCall(ICollection.claimMany, (_one(1)))
        ];
        uint256 snap = vm.snapshotState();
        for (uint256 i = 0; i < 4; ++i) {
            for (uint256 j = 0; j < 3; ++j) {
                holder.setReenter(inner[i]);
                holder.exec(address(c), outer[j]);
                assertFalse(holder.reenterOk());
                assertEq(bytes4(holder.reenterResult()), ICollection.Reentrancy.selector);
                assertEq(address(holder).balance, 4 * RENT_STEP, "paid exactly once");
                vm.revertToState(snap);
            }
        }
    }

    function _one(uint256 id) internal pure returns (uint256[] memory ids) {
        ids = new uint256[](1);
        ids[0] = id;
    }

    /// Dead tokens: 30 % of their share goes to the hook, 70 % to the living (SPEC 11.2).
    function test_deadTokensShare() public {
        _mintMany(9);
        // burn tokens 1 and 2 (joined epoch): liveEligible 8 -> 6
        vm.prank(_owner(1));
        c.burn(1);
        vm.prank(_owner(2));
        c.burn(2);
        assertEq(c.liveEligible(), 6);
        uint256 acc = c.accPerToken();
        uint256 hookBefore = address(hook).balance;
        uint256 balBefore = address(c).balance;
        _mintNext();
        uint256 deadCut = RENT_STEP * 2 * 3000 / 10000;
        assertEq(deadCut, 2 * 4.2e12);
        assertEq(address(hook).balance - hookBefore, 6e12 * 8 + deadCut);
        assertEq(address(c).balance - balBefore, RENT_STEP * 8 - deadCut);
        assertEq(c.accPerToken() - acc, (RENT_STEP * 8 - deadCut) * 1e18 / 6);
        assertEq(c.claimable(3), RENT_STEP + (RENT_STEP * 8 - deadCut) / 6);
    }

    /// Nobody alive to pay: the whole payment goes to the hook.
    function test_noLiveEligible_allToHook() public {
        _mintMany(8);
        for (uint256 id = 1; id <= 7; ++id) {
            vm.prank(_owner(id));
            c.burn(id);
        }
        assertEq(c.burnedInEpoch(0), 7);
        _mintNext(); // token 9: epoch 0 joins with one living token
        assertEq(c.liveEligible(), 1);
        assertEq(c.claimable(8), 8 * RENT_STEP - 7 * 4.2e12);
        vm.prank(_owner(8));
        c.burn(8);
        assertEq(c.liveEligible(), 0);
        assertEq(address(c).balance, 0);
        uint256 acc = c.accPerToken();
        uint256 hookBefore = address(hook).balance;
        _advance(5000);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.HookFunded(160e12);
        _mintAs(locks[9]);
        assertEq(address(hook).balance - hookBefore, 160e12);
        assertEq(c.accPerToken(), acc);
        assertEq(address(c).balance, 0);
    }

    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_solvency_realMints(uint256 seed) public {
        uint256 mints = 9 + seed % 24;
        uint256 paidIn;
        uint256 paidOut;
        for (uint256 i = 0; i < mints; ++i) {
            uint256 hookBefore = address(hook).balance;
            uint256 price = c.mintPrice();
            uint256 id = _mintNext();
            paidIn += price - (address(hook).balance - hookBefore);
            seed = uint256(keccak256(abi.encode(seed)));
            uint256 target = 1 + seed % id;
            if (c.claimable(target) > 0 && seed & 0x100 != 0) {
                vm.prank(c.ownerOf(target));
                paidOut += c.claim(target);
            } else if (seed & 0x200 != 0 && target < id) {
                (bool ok,,) = c.canBurn(target);
                if (ok) {
                    uint256 rent = c.claimable(target);
                    vm.prank(c.ownerOf(target));
                    c.burn(target);
                    paidOut += rent;
                }
            }
            uint256 owed;
            for (uint256 t = 1; t <= id; ++t) {
                owed += c.claimable(t);
            }
            assertEq(address(c).balance, paidIn - paidOut);
            assertLe(owed, address(c).balance);
        }
    }
}
