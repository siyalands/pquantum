// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Collection} from "../../src/Collection.sol";
import {ICollection} from "../../src/interfaces/ICollection.sol";
import {Base} from "../utils/Base.sol";
import {Holder} from "../utils/Mocks.sol";

/// Hook double whose receive() needs a configurable amount of gas before it accounts the ETH.
contract BurnHook {
    uint256 public need; // slot 0
    uint256 public pot; // slot 1

    function setNeed(uint256 n) external {
        need = n;
    }

    receive() external payable {
        uint256 target = need;
        uint256 g0 = gasleft();
        uint256 x;
        while (g0 - gasleft() < target) {
            unchecked {
                ++x;
            }
        }
        pot += msg.value;
    }
}

/// Hook double that eats every unit of gas it is given.
contract BlackHoleHook {
    receive() external payable {
        assembly {
            invalid()
        }
    }
}

/// Hook double that looks at the collection while it is being paid (what the real hook's openPool does).
contract ProbeHook {
    uint256 public seenMinted;
    address public seenOwner;
    uint256 public seenMintedAt;
    uint256 public seenBalance;
    uint256 public seenHookDue;
    bytes4[7] public errs;

    receive() external payable {
        Collection c = Collection(msg.sender);
        seenMinted = c.totalMinted();
        seenOwner = c.ownerOf(seenMinted);
        seenMintedAt = c.mintedAt(seenMinted);
        seenBalance = msg.sender.balance;
        seenHookDue = c.hookDue();
        uint256[] memory ids = new uint256[](1);
        ids[0] = 1;
        errs[0] = _err(abi.encodeCall(ICollection.mint, (256, 77, 0, 1, 1)));
        errs[1] = _err(abi.encodeCall(ICollection.claim, (1)));
        errs[2] = _err(abi.encodeCall(ICollection.claimMany, (ids)));
        errs[3] = _err(abi.encodeCall(ICollection.burn, (1)));
        errs[4] = _err(abi.encodeCall(ICollection.reveal, (1)));
        errs[5] = _err(abi.encodeCall(ICollection.revealMany, (ids)));
        errs[6] = _err(abi.encodeCall(ICollection.flushToHook, ()));
    }

    function _err(bytes memory data) internal returns (bytes4 e) {
        (bool ok, bytes memory ret) = msg.sender.call(data);
        if (ok) return bytes4(0xffffffff);
        return bytes4(ret);
    }
}

contract AuditHookTest is Base {
    address internal alice = address(0xA11CE);
    uint64 internal nextSerial = 5000;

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

    /// One mint attempt with an exact gas limit; state is rolled back. 0 revert, 1 funded, 2 deferred.
    function _attempt(uint256 gasLimit) internal returns (uint8 outcome) {
        uint256 snap = vm.snapshotState();
        uint256 price = c.mintPrice();
        vm.deal(alice, price);
        uint256 dueBefore = c.hookDue();
        vm.prank(alice);
        (bool ok,) = address(c).call{value: price, gas: gasLimit}(
            abi.encodeCall(ICollection.mint, (256, nextSerial, 0, 1, 1))
        );
        if (ok) outcome = c.hookDue() > dueBefore ? 2 : 1;
        vm.revertToState(snap);
    }

    function _scan(uint256 lo, uint256 hi, uint256 step) internal returns (uint256 firstOk, uint256 deferrals) {
        for (uint256 g = lo; g <= hi; g += step) {
            uint8 o = _attempt(g);
            if (o != 0 && firstOk == 0) firstOk = g;
            if (o == 2) ++deferrals;
        }
    }

    /// SPEC 11.4 / A36: with a hook whose receive() costs what `_fund` costs (the double writes three slots
    /// and an event, more than the real hook), no gas limit makes a mint succeed with the ETH deferred.
    function test_audit_noForcedDeferralByGasLimit() public {
        // (a) first mint ever: ledger slot and hook slots all zero
        _advance(700);
        (uint256 firstOk, uint256 deferrals) = _scan(60_000, 400_000, 250);
        emit log_named_uint("mint 1: smallest gas limit that succeeds", firstOk);
        assertEq(deferrals, 0, "deferral forced at mint 1");
        // (b) a plain epoch-1 mint, (c) the join mints 9 and 25, (d) mid-epoch 2
        uint256[4] memory at = [uint256(8), 9, 24, 30];
        for (uint256 i = 0; i < at.length; ++i) {
            _mintTo(alice, at[i] - c.totalMinted());
            _advance(700);
            (firstOk, deferrals) = _scan(60_000, 400_000, 250);
            emit log_named_uint("next id", c.totalMinted() + 1);
            emit log_named_uint("  smallest gas limit that succeeds", firstOk);
            assertGt(firstOk, 0);
            assertEq(deferrals, 0, "deferral forced");
        }
    }

    /// How much gas the hook's receive() would have to need before a minter could force a deferral.
    function test_audit_deferralThresholdOfHookGas() public {
        _mintTo(alice, 12);
        vm.etch(address(hook), address(new BurnHook()).code);
        BurnHook bh = BurnHook(payable(address(hook)));
        _advance(700);
        uint256 threshold;
        uint256[8] memory needs = [uint256(50_000), 100_000, 200_000, 300_000, 400_000, 500_000, 700_000, 1_000_000];
        for (uint256 i = 0; i < needs.length; ++i) {
            bh.setNeed(needs[i]);
            (, uint256 deferrals) = _scan(80_000, needs[i] + 300_000, 1000);
            if (deferrals != 0 && threshold == 0) threshold = needs[i];
        }
        emit log_named_uint("smallest tested hook gas need at which a deferral can be forced", threshold);
        // the real receive() needs about 30-50k outside the guarded openPool self-call
        assertTrue(threshold == 0 || threshold >= 200_000, "deferral forceable at realistic hook cost");
    }

    /// A hook that burns all gas cannot stop mints: the ETH is deferred; the minter pays for the burned gas.
    function test_audit_blackHoleHookOnlyDefers() public {
        _mintTo(alice, 12);
        vm.etch(address(hook), address(new BlackHoleHook()).code);
        _advance(700);
        (uint256 firstOk, uint256 deferrals) = _scan(100_000, 3_000_000, 20_000);
        emit log_named_uint("black-hole hook: smallest gas limit that mints (deferred)", firstOk);
        assertGt(firstOk, 0, "mint impossible");
        assertGt(deferrals, 0);
        // deferred amounts add up and stay covered
        uint256 owedBefore = _owed();
        _mintFree(alice, 256);
        _advance(700);
        _mintFree(alice, 256);
        assertEq(c.hookDue(), 2 * (6e12 * 8));
        assertGe(address(c).balance, _owed() + c.hookDue());
        assertGt(_owed(), owedBefore);
        vm.expectRevert(ICollection.TransferFailed.selector);
        c.flushToHook();
    }

    function _owed() internal view returns (uint256 owed) {
        for (uint256 id = 1; id <= c.totalMinted(); ++id) {
            owed += c.claimable(id);
        }
    }

    /// State seen by the hook during the push is final; every state-changing entry point is locked.
    function test_audit_hookSeesFinalStateAndCannotReenter() public {
        _mintTo(alice, 9);
        vm.etch(address(hook), address(new ProbeHook()).code);
        ProbeHook ph = ProbeHook(payable(address(hook)));
        _advance(700);
        uint256 id = _mintFree(alice, 256);
        assertEq(ph.seenMinted(), id);
        assertEq(ph.seenOwner(), alice);
        assertEq(ph.seenMintedAt(), vm.getBlockTimestamp());
        assertEq(ph.seenHookDue(), 0);
        for (uint256 i = 0; i < 7; ++i) {
            assertEq(ph.errs(i), ICollection.Reentrancy.selector, "entry point open during the hook push");
        }
        // what stayed behind during the push is exactly the rent
        assertEq(ph.seenBalance(), address(c).balance);
        assertEq(address(c).balance, _owed());
    }

    /// A rent receiver cannot re-enter any guarded function either.
    function test_audit_claimerCannotReenter() public {
        Holder hld = new Holder();
        _mintTo(address(hld), 2);
        _mintTo(alice, 8);
        bytes[5] memory datas = [
            abi.encodeCall(ICollection.claim, (2)),
            abi.encodeCall(ICollection.burn, (2)),
            abi.encodeCall(ICollection.flushToHook, ()),
            abi.encodeCall(ICollection.reveal, (2)),
            abi.encodeCall(ICollection.mint, (256, 99, 0, 1, 1))
        ];
        for (uint256 i = 0; i < datas.length; ++i) {
            uint256 snap = vm.snapshotState();
            hld.setReenter(datas[i]);
            hld.exec(address(c), abi.encodeCall(ICollection.claim, (1)));
            assertFalse(hld.reenterOk());
            assertEq(bytes4(hld.reenterResult()), ICollection.Reentrancy.selector);
            vm.revertToState(snap);
        }
        // same through burn's payout
        hld.setReenter(abi.encodeCall(ICollection.claim, (2)));
        hld.exec(address(c), abi.encodeCall(ICollection.burn, (1)));
        assertFalse(hld.reenterOk());
        assertEq(bytes4(hld.reenterResult()), ICollection.Reentrancy.selector);
    }

    /// The guard is released after a failed inner call and after a revert: no stuck lock.
    function test_audit_guardNeverSticks() public {
        _mintTo(alice, 10);
        hook.setRejecting(true);
        _advance(700);
        _mintFree(alice, 256);
        assertGt(c.hookDue(), 0);
        vm.expectRevert(ICollection.TransferFailed.selector);
        c.flushToHook();
        hook.setRejecting(false);
        c.flushToHook();
        assertEq(c.hookDue(), 0);
        vm.prank(alice);
        c.claim(1);
    }
}
