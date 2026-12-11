// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ICollection} from "../src/interfaces/ICollection.sol";
import {Base} from "./utils/Base.sol";
import {Holder} from "./utils/Mocks.sol";

/// A token owner with no way at all to receive ETH (no receive, no fallback): a vault, an escrow.
contract NoReceive {
    function exec(address target, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        return ret;
    }
}

/// An owner whose receive burns every unit of gas it is given.
contract BlackHole {
    receive() external payable {
        assembly {
            invalid()
        }
    }
}

/// An owner whose receive needs `need` gas (it writes fresh storage slots until it has used that much).
contract Hungry {
    uint256 public need;
    uint256 internal counter;
    mapping(uint256 => uint256) internal sink;

    function setNeed(uint256 n) external {
        need = n;
    }

    receive() external payable {
        uint256 start = gasleft();
        uint256 n = need;
        while (start - gasleft() < n) {
            sink[counter++] = 1;
        }
    }
}

/// SPEC 11.5 / 11.6 (v1.2, audit L-2 and L-3): the ERC-721 functions take no value, and a rent payment that
/// fails is credited to the owner and withdrawn later, by the credited address only.
contract OwedTest is Base {
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    address internal op = address(0x0907);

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

    function _claimableSum() internal view returns (uint256 sum) {
        uint256 minted = c.totalMinted();
        for (uint256 id = 1; id <= minted; ++id) {
            sum += c.claimable(id);
        }
    }

    function _assertSolvent() internal view {
        assertGe(address(c).balance, _claimableSum() + c.hookDue() + c.totalOwed(), "insolvent");
    }

    // ------------------------------------------------------------------------------------------ L-2: no value

    function test_noValue_erc721FunctionsRefuseEth() public {
        _mintTo(alice, 4);
        vm.deal(alice, 1 ether);
        vm.startPrank(alice);
        vm.expectRevert(ICollection.WrongPayment.selector);
        c.approve{value: 1}(bob, 1);
        vm.expectRevert(ICollection.WrongPayment.selector);
        c.transferFrom{value: 1}(alice, bob, 1);
        vm.expectRevert(ICollection.WrongPayment.selector);
        c.safeTransferFrom{value: 1}(alice, bob, 1);
        vm.expectRevert(ICollection.WrongPayment.selector);
        c.safeTransferFrom{value: 1}(alice, bob, 1, "x");
        assertEq(address(c).balance, 0);
        assertEq(alice.balance, 1 ether);

        c.approve(bob, 1);
        assertEq(c.getApproved(1), bob);
        c.transferFrom(alice, bob, 2);
        c.safeTransferFrom(alice, bob, 3);
        c.safeTransferFrom(alice, bob, 4, "x");
        vm.stopPrank();
        assertEq(c.balanceOf(bob), 3);
        // the approved address is held to the same rule
        vm.deal(bob, 1 ether);
        vm.prank(bob);
        vm.expectRevert(ICollection.WrongPayment.selector);
        c.transferFrom{value: 1 wei}(alice, bob, 1);
        vm.prank(bob);
        c.transferFrom(alice, bob, 1);
        assertEq(c.ownerOf(1), bob);
    }

    function testFuzz_noValue_neverStrands(uint96 value, uint8 which) public {
        _mintTo(alice, 9);
        uint256 balance = address(c).balance;
        vm.deal(alice, value);
        bytes memory data = which % 4 == 0
            ? abi.encodeWithSignature("approve(address,uint256)", bob, 1)
            : which % 4 == 1
                ? abi.encodeWithSignature("transferFrom(address,address,uint256)", alice, bob, 1)
                : which % 4 == 2
                    ? abi.encodeWithSignature("safeTransferFrom(address,address,uint256)", alice, bob, 1)
                    : abi.encodeWithSignature("safeTransferFrom(address,address,uint256,bytes)", alice, bob, 1, "");
        vm.prank(alice);
        (bool ok, bytes memory ret) = address(c).call{value: value}(data);
        assertEq(ok, value == 0, "accepted exactly when no value is sent");
        if (!ok) assertEq(bytes4(ret), ICollection.WrongPayment.selector);
        assertEq(address(c).balance, balance, "the balance never moves");
        assertEq(alice.balance, value);
    }

    // ------------------------------------------------------------------------------------------ L-3: credit

    function test_owed_startsEmpty() public {
        assertEq(c.totalOwed(), 0);
        assertEq(c.owed(alice), 0);
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.withdrawOwed();
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.withdrawOwedTo(alice);
    }

    function test_owed_normalOwnersAreNeverCredited() public {
        _mintTo(alice, 12);
        vm.startPrank(alice);
        uint256 a = c.claim(1);
        uint256[] memory ids = new uint256[](2);
        ids[0] = 2;
        ids[1] = 3;
        uint256 b = c.claimMany(ids);
        uint256 rent = c.claimable(4);
        c.burn(4);
        vm.stopPrank();
        assertEq(alice.balance, a + b + rent);
        assertEq(c.totalOwed(), 0);
        assertEq(c.owed(alice), 0);
        _assertSolvent();
    }

    /// A contract with no receive at all: claim and burn complete, the credit goes out through withdrawOwedTo.
    function test_owed_contractWithoutReceive() public {
        NoReceive vault = new NoReceive();
        _mintTo(address(vault), 2);
        _mintTo(alice, 10);
        uint256 r1 = c.claimable(1);
        uint256 r2 = c.claimable(2);
        assertTrue(r1 > 0 && r2 > 0);

        vm.expectEmit(address(c));
        emit ICollection.RentClaimed(1, address(vault), r1);
        vm.expectEmit(address(c));
        emit ICollection.RentDeferred(address(vault), r1);
        vault.exec(address(c), abi.encodeCall(ICollection.claim, (1)));

        uint256 reward = c.burnReward(2);
        vm.expectEmit(address(c));
        emit ICollection.Burned(2, address(vault), reward, r2);
        vm.expectEmit(address(c));
        emit ICollection.RentDeferred(address(vault), r2);
        vault.exec(address(c), abi.encodeCall(ICollection.burn, (2)));
        assertEq(token.balanceOf(address(vault)), reward, "the TOKEN reward is not blocked");
        assertEq(c.owed(address(vault)), r1 + r2);
        assertEq(c.totalOwed(), r1 + r2);
        _assertSolvent();

        // to itself: fails, the credit stays
        vm.expectRevert(ICollection.TransferFailed.selector);
        vault.exec(address(c), abi.encodeCall(ICollection.withdrawOwed, ()));
        vm.expectRevert(ICollection.TransferFailed.selector);
        vault.exec(address(c), abi.encodeCall(ICollection.withdrawOwedTo, (address(vault))));
        // to the zero address: refused
        vm.expectRevert(ICollection.TransferFailed.selector);
        vault.exec(address(c), abi.encodeCall(ICollection.withdrawOwedTo, (address(0))));
        assertEq(c.owed(address(vault)), r1 + r2);

        uint256 balance = address(c).balance;
        vm.expectEmit(address(c));
        emit ICollection.OwedWithdrawn(address(vault), bob, r1 + r2);
        bytes memory ret = vault.exec(address(c), abi.encodeCall(ICollection.withdrawOwedTo, (bob)));
        assertEq(abi.decode(ret, (uint256)), r1 + r2);
        assertEq(bob.balance, r1 + r2);
        assertEq(address(c).balance, balance - r1 - r2);
        assertEq(c.owed(address(vault)), 0);
        assertEq(c.totalOwed(), 0);
        vm.expectRevert(ICollection.NothingToClaim.selector);
        vault.exec(address(c), abi.encodeCall(ICollection.withdrawOwedTo, (bob)));
        _assertSolvent();
    }

    /// Only the credited address can move its credit: not the operator that claimed, not the new owner of the
    /// token, not a stranger naming the credited address as target.
    function test_owed_onlyTheCreditedAddress() public {
        Holder vault = new Holder();
        _mintTo(address(vault), 1);
        _mintTo(alice, 10);
        vault.exec(address(c), abi.encodeWithSignature("setApprovalForAll(address,bool)", op, true));
        vault.setRejecting(true);
        uint256 rent = c.claimable(1);
        vm.prank(op);
        c.claim(1);
        assertEq(c.owed(address(vault)), rent);
        assertEq(c.owed(op), 0);

        vm.prank(op);
        c.transferFrom(address(vault), bob, 1);
        address[3] memory others = [op, bob, alice];
        for (uint256 i = 0; i < 3; ++i) {
            vm.startPrank(others[i]);
            vm.expectRevert(ICollection.NothingToClaim.selector);
            c.withdrawOwed();
            vm.expectRevert(ICollection.NothingToClaim.selector);
            c.withdrawOwedTo(others[i]);
            vm.expectRevert(ICollection.NothingToClaim.selector);
            c.withdrawOwedTo(address(vault));
            vm.stopPrank();
        }
        assertEq(c.owed(address(vault)), rent);
        vault.exec(address(c), abi.encodeCall(ICollection.withdrawOwedTo, (alice)));
        assertEq(c.owed(address(vault)), 0);
    }

    /// claimMany over several owners, two of which cannot be paid (one refuses, one burns all gas): the
    /// batch completes, everyone else is paid, each failing owner gets its own credit.
    function test_owed_claimManyGoesOn() public {
        Holder refusing = new Holder();
        BlackHole hole = new BlackHole();
        _mintTo(alice, 1); // 1
        _mintTo(address(refusing), 2); // 2, 3
        _mintTo(bob, 1); // 4
        _mintTo(address(hole), 1); // 5
        _mintTo(alice, 12);
        refusing.exec(address(c), abi.encodeWithSignature("setApprovalForAll(address,bool)", op, true));
        vm.prank(address(hole));
        c.setApprovalForAll(op, true);
        vm.prank(alice);
        c.setApprovalForAll(op, true);
        vm.prank(bob);
        c.setApprovalForAll(op, true);
        refusing.setRejecting(true);

        uint256[] memory ids = new uint256[](6);
        uint256[6] memory rent;
        for (uint256 i = 0; i < 5; ++i) {
            ids[i] = i + 1;
            rent[i] = c.claimable(i + 1);
            assertGt(rent[i], 0);
        }
        ids[5] = 2; // a repeat
        uint256 aliceBefore = alice.balance;
        vm.prank(op);
        uint256 total = c.claimMany{gas: 3_000_000}(ids);
        assertEq(total, rent[0] + rent[1] + rent[2] + rent[3] + rent[4]);
        assertEq(alice.balance - aliceBefore, rent[0]);
        assertEq(bob.balance, rent[3]);
        assertEq(c.owed(address(refusing)), rent[1] + rent[2]);
        assertEq(c.owed(address(hole)), rent[4]);
        assertEq(c.totalOwed(), rent[1] + rent[2] + rent[4]);
        assertEq(op.balance, 0);
        _assertSolvent();
        // the black hole can only ever get its ETH by naming another address
        vm.prank(address(hole));
        vm.expectRevert(ICollection.TransferFailed.selector);
        c.withdrawOwed{gas: 500_000}();
        vm.prank(address(hole));
        c.withdrawOwedTo(bob);
        assertEq(bob.balance, rent[3] + rent[4]);
    }

    // ------------------------------------------------------------------------------------------ reentrancy

    /// The receiver of a withdrawal, and an owner being paid rent, cannot re-enter any guarded function,
    /// the two withdrawals included; the credit is cleared before the transfer.
    function test_owed_reentrancy() public {
        Holder vault = new Holder();
        Holder target = new Holder();
        _mintTo(address(vault), 2);
        _mintTo(alice, 10);
        vault.setRejecting(true);
        vault.exec(address(c), abi.encodeCall(ICollection.claim, (1)));
        uint256 credit = c.owed(address(vault));
        assertGt(credit, 0);

        bytes[6] memory inner = [
            abi.encodeCall(ICollection.withdrawOwed, ()),
            abi.encodeCall(ICollection.withdrawOwedTo, (address(target))),
            abi.encodeCall(ICollection.claim, (2)),
            abi.encodeCall(ICollection.burn, (2)),
            abi.encodeCall(ICollection.flushToHook, ()),
            abi.encodeCall(ICollection.mint, (256, 77, 0, 1, 1))
        ];
        for (uint256 i = 0; i < inner.length; ++i) {
            uint256 snap = vm.snapshotState();
            // (a) the target of withdrawOwedTo re-enters
            target.setReenter(inner[i]);
            vault.exec(address(c), abi.encodeCall(ICollection.withdrawOwedTo, (address(target))));
            assertFalse(target.reenterOk(), "re-entered from the withdrawal");
            assertEq(bytes4(target.reenterResult()), ICollection.Reentrancy.selector);
            assertEq(address(target).balance, credit, "paid exactly once");
            assertEq(c.owed(address(vault)), 0);
            assertEq(c.totalOwed(), 0);
            vm.revertToState(snap);

            // (b) the credited owner itself, paid to itself, re-enters
            snap = vm.snapshotState();
            vault.setRejecting(false);
            vault.setReenter(inner[i]);
            vault.exec(address(c), abi.encodeCall(ICollection.withdrawOwed, ()));
            assertFalse(vault.reenterOk());
            assertEq(bytes4(vault.reenterResult()), ICollection.Reentrancy.selector);
            assertEq(address(vault).balance, credit);

            // (c) and while it is paid rent by claim
            uint256 rent = c.claimable(2);
            vault.exec(address(c), abi.encodeCall(ICollection.claim, (2)));
            assertFalse(vault.reenterOk());
            assertEq(bytes4(vault.reenterResult()), ICollection.Reentrancy.selector);
            assertEq(address(vault).balance, credit + rent);
            vm.revertToState(snap);
        }
        _assertSolvent();
    }

    /// The guard is released after a credit and after a withdrawal: guarded calls in the same transaction work.
    function test_owed_guardReleased() public {
        Holder vault = new Holder();
        _mintTo(address(vault), 2);
        _mintTo(alice, 10);
        vault.setRejecting(true);
        vault.exec(address(c), abi.encodeCall(ICollection.claim, (1)));
        vault.exec(address(c), abi.encodeCall(ICollection.burn, (2)));
        vault.exec(address(c), abi.encodeCall(ICollection.withdrawOwedTo, (bob)));
        vm.prank(alice);
        c.claim(3);
        _mintTo(alice, 1);
    }

    // ------------------------------------------------------------------------------------------ gas

    /// With an owner whose receive is cheap (an EOA, a wallet that stores one word), no gas limit of the
    /// claim turns the payment into a credit: the call either fails as a whole or pays.
    function test_owed_gasLimitCannotForceACredit() public {
        Holder wallet = new Holder();
        _mintTo(address(wallet), 1);
        _mintTo(alice, 1);
        _mintTo(alice, 10);
        wallet.exec(address(c), abi.encodeWithSignature("setApprovalForAll(address,bool)", op, true));
        vm.prank(alice);
        c.setApprovalForAll(op, true);
        uint256 paid;
        for (uint256 id = 1; id <= 2; ++id) {
            address owner = c.ownerOf(id);
            uint256 rent = c.claimable(id);
            for (uint256 g = 5_000; g <= 400_000; g += 500) {
                uint256 snap = vm.snapshotState();
                vm.prank(op);
                try c.claim{gas: g}(id) {
                    assertEq(c.owed(owner), 0, "a gas limit forced a credit");
                    assertEq(owner.balance, rent);
                    ++paid;
                } catch {
                    assertEq(c.claimable(id), rent);
                }
                vm.revertToState(snap);
            }
        }
        assertGt(paid, 1000);
    }

    /// The threshold: a caller can turn a payment into a credit only if the owner's receive needs far more
    /// gas than the rest of the call (the 63/64 rule). The outcome is harmless either way: the ETH is the
    /// owner's credit. Logged for SPEC 11.6.
    function test_owed_creditThresholdOfReceiverGas() public {
        Hungry hungry = new Hungry();
        _mintTo(address(hungry), 1);
        _mintTo(alice, 10);
        vm.prank(address(hungry));
        c.setApprovalForAll(op, true);
        uint256 rent = c.claimable(1);
        uint256 lowestForced;
        uint256[6] memory needs = [uint256(100_000), 500_000, 1_000_000, 2_000_000, 4_000_000, 8_000_000];
        for (uint256 i = 0; i < needs.length; ++i) {
            hungry.setNeed(needs[i]);
            bool forced;
            for (uint256 g = 60_000; g <= needs[i] + 400_000 && !forced; g += 10_000) {
                uint256 snap = vm.snapshotState();
                vm.prank(op);
                try c.claim{gas: g}(1) {
                    uint256 credited = c.owed(address(hungry));
                    assertEq(credited + address(hungry).balance, rent, "paid or credited, never lost");
                    if (credited != 0) forced = true;
                } catch {}
                vm.revertToState(snap);
            }
            if (forced && lowestForced == 0) lowestForced = needs[i];
            emit log_named_uint(
                forced ? "credit can be forced when receive() needs" : "no credit can be forced when receive() needs",
                needs[i]
            );
        }
        assertGt(lowestForced, 500_000, "a credit was forced against a receiver needing 500k gas or less");
    }

    // ------------------------------------------------------------------------------------------ accounting

    /// Random sequence of mints, claims, batch claims, burns, transfers, refusals and withdrawals over three
    /// kinds of owner; after every step: balance >= rent of living tokens + hookDue + totalOwed, totalOwed is
    /// the sum of the credits, and every settled wei was paid or credited.
    function testFuzz_owed_solventAtEveryStep(uint256 seed) public {
        Holder picky = new Holder();
        NoReceive vault = new NoReceive();
        address[4] memory who = [alice, bob, address(picky), address(vault)];
        _mintTo(alice, 3);
        _mintTo(address(picky), 3);
        _mintTo(address(vault), 3);
        _mintTo(bob, 4);
        uint256 credited;
        uint256 withdrawn;
        for (uint256 step = 0; step < 60; ++step) {
            uint256 r = uint256(keccak256(abi.encode(seed, step)));
            uint256 action = r % 8;
            uint256 minted = c.totalMinted();
            uint256 id = 1 + (r >> 8) % minted;
            address owner = _ownerOrZero(id);
            if (action == 0) {
                _mintTo(who[(r >> 16) % 4], 1 + (r >> 24) % 3);
            } else if (action == 1 && owner != address(0)) {
                uint256 rent = c.claimable(id);
                uint256 before = owner.balance;
                uint256 creditBefore = c.owed(owner);
                vm.prank(owner);
                if (rent == 0) {
                    vm.expectRevert(ICollection.NothingToClaim.selector);
                    c.claim(id);
                } else {
                    c.claim(id);
                    credited += _check(owner, picky, before, creditBefore, rent);
                }
            } else if (action == 2 && owner != address(0) && id < minted) {
                uint256 rent = c.claimable(id);
                uint256 before = owner.balance;
                uint256 creditBefore = c.owed(owner);
                vm.warp(vm.getBlockTimestamp() + 601);
                vm.prank(owner);
                c.burn(id);
                credited += _check(owner, picky, before, creditBefore, rent);
            } else if (action == 3 && owner != address(0)) {
                vm.prank(owner);
                c.transferFrom(owner, who[(r >> 16) % 4], id);
            } else if (action == 4) {
                picky.setRejecting((r >> 16) % 2 == 0);
            } else if (action == 5) {
                address a = who[(r >> 16) % 4];
                uint256 amount = c.owed(a);
                bool selfPayable = a == alice || a == bob || (a == address(picky) && !picky.rejecting());
                vm.prank(a);
                if (amount == 0) {
                    vm.expectRevert(ICollection.NothingToClaim.selector);
                    c.withdrawOwed();
                } else if (selfPayable) {
                    assertEq(c.withdrawOwed(), amount);
                    withdrawn += amount;
                } else {
                    vm.expectRevert(ICollection.TransferFailed.selector);
                    c.withdrawOwed();
                    vm.prank(a);
                    assertEq(c.withdrawOwedTo(bob), amount);
                    withdrawn += amount;
                }
            } else if (action == 6) {
                // everything one owner holds, as an operator batch
                address a = who[(r >> 16) % 4];
                uint256[] memory ids = new uint256[](minted);
                uint256 n;
                uint256 want;
                for (uint256 t = 1; t <= minted; ++t) {
                    if (_ownerOrZero(t) == a) {
                        ids[n++] = t;
                        want += c.claimable(t);
                    }
                }
                assembly {
                    mstore(ids, n)
                }
                uint256 before = a.balance;
                uint256 creditBefore = c.owed(a);
                vm.prank(a);
                if (want == 0) {
                    vm.expectRevert(ICollection.NothingToClaim.selector);
                    c.claimMany(ids);
                } else {
                    assertEq(c.claimMany(ids), want);
                    credited += _check(a, picky, before, creditBefore, want);
                }
            } else {
                hook.setRejecting((r >> 16) % 3 == 0);
            }
            assertEq(c.totalOwed(), c.owed(alice) + c.owed(bob) + c.owed(address(picky)) + c.owed(address(vault)));
            assertEq(c.totalOwed(), credited - withdrawn, "credited - withdrawn");
            _assertSolvent();
        }
    }

    function _check(address owner, Holder picky, uint256 before, uint256 creditBefore, uint256 amount)
        internal
        view
        returns (uint256 creditedNow)
    {
        uint256 paid = owner.balance - before;
        creditedNow = c.owed(owner) - creditBefore;
        assertEq(paid + creditedNow, amount, "paid + credited");
        bool refuses = (owner == address(picky) && picky.rejecting()) || (owner != alice && owner != bob && owner != address(picky));
        if (refuses) assertEq(creditedNow, amount, "refused rent not credited");
        else assertEq(paid, amount, "rent not paid");
    }

    function _ownerOrZero(uint256 id) internal view returns (address o) {
        try c.ownerOf(id) returns (address a) {
            o = a;
        } catch {}
    }
}
