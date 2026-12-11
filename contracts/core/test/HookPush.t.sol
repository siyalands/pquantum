// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ICollection} from "../src/interfaces/ICollection.sol";
import {Base} from "./utils/Base.sol";

interface IERC721Owner {
    function ownerOf(uint256 id) external view returns (address);
}

/// A hook double that reads the collection inside `receive()` and records what it saw and how much gas it was
/// given. (The real hook did this in v1.1 for its lazy pool opening; since v1.2 its `receive()` is accounting
/// only and the pool is opened by `openPool()` alone. The collection's side of the push is unchanged.) Its variables live
/// behind a gap so that the code can be etched over the address of the fixture's `MockHook`.
contract ProbeHook {
    uint256[64] private _gap;
    uint256 public calls;
    uint256 public seenTotalMinted;
    uint256 public seenGas;
    uint256 public seenValue;
    address public seenOwner;
    uint64 public seenMintedAt;
    bool public burnAllGas;

    function setBurnAllGas(bool on) external {
        burnAllGas = on;
    }

    receive() external payable {
        seenGas = gasleft();
        ++calls;
        seenValue = msg.value;
        uint256 minted = ICollection(msg.sender).totalMinted();
        seenTotalMinted = minted;
        seenOwner = IERC721Owner(msg.sender).ownerOf(minted);
        seenMintedAt = ICollection(msg.sender).mintedAt(minted);
        if (burnAllGas) {
            // the worst a receiver can do with the gas it is given: use up all of it
            while (true) {}
        }
    }
}

/// SPEC 11.4: two properties of the hook push (SPEC_CHANGES X-4, K-3). The push forwards all remaining gas
/// (no stipend, no constant), and when it happens `totalMinted` already counts the token being minted and that
/// token's record is final. Nothing in v1.2 depends on the amount of gas forwarded: the hook's `receive()`
/// is a fixed, small piece of accounting.
contract HookPushTest is Base {
    ProbeHook internal probe;
    address internal miner = address(0xA11CE);

    function setUp() public {
        _setUpWorld();
        _deploy(1, 40, 40); // harness mode 1: no lock check, everything else is the production code
        vm.etch(address(hook), address(new ProbeHook()).code);
        probe = ProbeHook(payable(address(hook)));
    }

    function test_push_totalMintedAlreadyCountsTheTokenBeingMinted() public {
        for (uint256 id = 1; id <= 40; ++id) {
            _advance(5000);
            uint256 price = c.mintPrice();
            assertEq(_mintFree(miner, 60), id);
            assertEq(probe.calls(), id, "one push per mint");
            assertEq(probe.seenTotalMinted(), id, "the hook sees the token being minted as minted");
            assertEq(probe.seenOwner(), miner, "the token exists and has its owner when the hook is called");
            assertEq(probe.seenMintedAt(), vm.getBlockTimestamp(), "its record is final");
            if (id <= 8) assertEq(probe.seenValue(), price, "epoch 0: the whole price goes to the hook");
            else assertGt(probe.seenValue(), 0);
        }
        assertEq(address(hook).balance + address(c).balance, _sumPrices(40));
    }

    function _sumPrices(uint256 n) internal view returns (uint256 sum) {
        for (uint256 id = 1; id <= n; ++id) {
            sum += c.priceOf(id);
        }
    }

    function test_push_forwardsAllRemainingGas() public {
        _advance(5000);
        _mintFree(miner, 60); // warm-up mint
        uint256[4] memory limits = [uint256(700_000), 1_500_000, 5_000_000, 20_000_000];
        for (uint256 i = 0; i < limits.length; ++i) {
            _advance(5000);
            uint256 price = c.mintPrice();
            vm.deal(miner, price);
            vm.prank(miner);
            c.mint{value: price, gas: limits[i]}(60, uint64(1000 + i), 0, 1, 1);
            // Everything the mint did not use itself (far below 200k here) reaches the hook, less the 1/64 the
            // EVM keeps back: no stipend, no fixed gas amount.
            assertGt(probe.seenGas(), (limits[i] - 200_000) * 63 / 64, "all remaining gas is forwarded");
        }
    }

    function test_push_hookThatUsesAllItsGasOnlyDefers() public {
        _advance(5000);
        _mintFree(miner, 60);
        probe.setBurnAllGas(true);
        _advance(5000);
        uint256 price = c.mintPrice();
        vm.deal(miner, price);
        vm.prank(miner);
        // The hook burns the 63/64 it is given; the 1/64 kept back is enough for the collection to finish.
        uint256 id = c.mint{value: price, gas: 3_000_000}(60, 7777, 0, 1, 1);
        assertEq(id, 2);
        assertEq(c.totalMinted(), 2);
        assertEq(c.hookDue(), price, "the share is deferred, the mint stands");
        probe.setBurnAllGas(false);
        c.flushToHook();
        assertEq(c.hookDue(), 0);
        assertEq(probe.seenValue(), price);
    }
}
