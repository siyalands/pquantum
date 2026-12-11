// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Base} from "./utils/Base.sol";
import {stdError} from "forge-std/StdError.sol";

/// SPEC sections 10 and 12 (pure functions): epochs, price, burn reward curve.
contract EpochsTest is Base {
    function setUp() public {
        _setUpWorld();
        _deploy(PLAIN, 40, 40);
    }

    function test_epochOf_checkValues() public view {
        assertEq(c.epochOf(0), 0);
        uint256[9] memory ids = [uint256(1), 8, 9, 24, 25, 56, 8185, 16376, 16377];
        uint256[9] memory epochs = [uint256(0), 0, 1, 1, 2, 2, 10, 10, 11];
        for (uint256 i = 0; i < 9; ++i) {
            assertEq(c.epochOf(ids[i]), epochs[i]);
        }
        assertEq(c.epochOf(57), 3);
        assertEq(c.epochOf(120), 3);
        assertEq(c.epochOf(121), 4);
        assertEq(c.epochOf(1016), 6);
        assertEq(c.epochOf(1017), 7);
        assertEq(c.epochOf(type(uint256).max - 8), 252);
        assertEq(c.epochOf(type(uint256).max - 7), 252);
        assertEq(c.epochOf(type(uint256).max - 6), 253);
        assertEq(c.epochOf(type(uint256).max), 253);
    }

    function test_epochSize_createdBefore() public {
        assertEq(c.epochSize(0), 8);
        assertEq(c.epochSize(1), 16);
        assertEq(c.epochSize(10), 8192);
        assertEq(c.createdBefore(0), 0);
        assertEq(c.createdBefore(1), 8);
        assertEq(c.createdBefore(2), 24);
        assertEq(c.createdBefore(10), 8184);
        assertEq(c.createdBefore(11), 16376);
        assertEq(c.epochSize(252), 1 << 255);
        assertEq(c.createdBefore(253), type(uint256).max - 7);
        vm.expectRevert(stdError.arithmeticError);
        c.epochSize(253);
        vm.expectRevert(stdError.arithmeticError);
        c.createdBefore(254);
        vm.expectRevert(stdError.arithmeticError);
        c.epochSize(300);
    }

    function testFuzz_epochs_consistent(uint256 id) public view {
        id = bound(id, 1, type(uint128).max);
        uint256 e = c.epochOf(id);
        // the epoch is the one whose id range contains the token
        assertGt(id, c.createdBefore(e));
        assertLe(id, c.createdBefore(e + 1));
        assertEq(c.createdBefore(e + 1), c.createdBefore(e) + c.epochSize(e));
        // SPEC formula: bitLength(id + 7) - 4
        uint256 bitLength;
        for (uint256 v = id + 7; v != 0; v >>= 1) {
            ++bitLength;
        }
        assertEq(e, bitLength - 4);
    }

    function test_price_checkValues() public view {
        assertEq(c.mintPrice(), 0.000069 ether);
        for (uint256 id = 0; id <= 8; ++id) {
            assertEq(c.priceOf(id), 0.000069 ether);
        }
        assertEq(c.priceOf(9), 0.00016 ether);
        assertEq(c.priceOf(24), 0.00016 ether);
        assertEq(c.priceOf(25), 0.00048 ether);
        assertEq(c.priceOf(57), 0.00112 ether);
        assertEq(c.priceOf(8185), 0.16368 ether);
        assertEq(c.priceOf(16376), 0.16368 ether);
        assertEq(c.priceOf(16377), 0.32752 ether);
    }

    function testFuzz_price(uint64 id) public view {
        uint256 e = c.epochOf(id);
        uint256 want = e == 0 ? 69e12 : 20e12 * 8 * (2 ** e - 1);
        assertEq(c.priceOf(id), want);
        // 70 / 30 split of the step
        if (e > 0) assertEq(want, (14e12 + 6e12) * c.createdBefore(e));
    }

    // ------------------------------------------------------------------------------------------ burn reward

    function test_burnRewardAt_checkValues() public view {
        uint256 base = 1000e18;
        assertEq(c.burnRewardAt(1, 9), base);
        assertEq(c.burnRewardAt(1, 10), base * 29 / 30); // 966.666...
        assertEq(c.burnRewardAt(1, 16), base * 23 / 30); // 766.666...
        assertEq(c.burnRewardAt(1, 24), base / 2);
        assertEq(c.burnRewardAt(1, 25), base / 2);
        assertEq(c.burnRewardAt(1, 26), (base / 2) * 61 / 62); // 491.935...
        assertEq(c.burnRewardAt(1, 56), base / 4);
        assertEq(c.burnRewardAt(8185, 24568), base * (2 * 16383 - 8191) / (2 * 16383)); // 750.015...
        assertEq(c.burnRewardAt(1, 9796), (base >> 9) * (2 * 8191 - 1611) / (2 * 8191)); // 1.761...
        // the decimal figures of the SPEC
        assertApproxEqAbs(c.burnRewardAt(1, 10), 966.666666666666666666e18, 1e3);
        assertApproxEqAbs(c.burnRewardAt(1, 16), 766.666666666666666666e18, 1e3);
        assertApproxEqAbs(c.burnRewardAt(1, 26), 491.935483870967741935e18, 1e3);
        assertApproxEqRel(c.burnRewardAt(8185, 24568), 750.015e18, 1e13);
        assertApproxEqRel(c.burnRewardAt(1, 9796), 1.761e18, 1e15);
        // own epoch
        assertEq(c.burnRewardAt(1, 2), base);
        assertEq(c.burnRewardAt(7, 8), base);
        assertEq(c.burnRewardAt(9, 24), base);
        // the last token of an epoch, burned as soon as the next epoch begins
        assertEq(c.burnRewardAt(8, 9), base);
        assertEq(c.burnRewardAt(24, 25), base);
    }

    function _rewardRef(uint256 id, uint256 minted) internal view returns (uint256) {
        uint256 n = c.epochOf(minted);
        uint256 r = n - c.epochOf(id);
        if (r == 0) return 1000e18;
        uint256 i = c.epochSize(n) - 1;
        uint256 a = minted - c.createdBefore(n) - 1;
        if (a > i) a = i;
        return (uint256(1000e18) >> (r - 1)) * (2 * i - a) / (2 * i);
    }

    function testFuzz_burnRewardAt(uint64 id, uint64 minted) public view {
        id = uint64(bound(id, 1, type(uint64).max - 1));
        minted = uint64(bound(minted, id, type(uint64).max));
        uint256 got = c.burnRewardAt(id, minted);
        assertEq(got, _rewardRef(id, minted));
        assertLe(got, 1000e18);
        // never increases as more tokens are minted
        if (minted < type(uint64).max) assertGe(got, c.burnRewardAt(id, uint256(minted) + 1));
    }

    function testFuzz_burnReward_continuousAtEpochBorders(uint64 id, uint8 later) public view {
        id = uint64(bound(id, 1, type(uint48).max));
        uint256 n = c.epochOf(id) + 1 + later % 40;
        uint256 lastOfEpoch = c.createdBefore(n + 1);
        // halfway point reached exactly at the end of each later epoch, and carried into the next one
        assertEq(c.burnRewardAt(id, lastOfEpoch), uint256(1000e18) >> (n - c.epochOf(id)));
        assertEq(c.burnRewardAt(id, lastOfEpoch + 1), c.burnRewardAt(id, lastOfEpoch));
    }

    function test_burnReward_vanishes() public view {
        // 1000e18 < 2^70: the reward is zero from 71 epochs later on
        uint256 id = 1;
        assertGt(c.burnRewardAt(id, c.createdBefore(70) + 1), 0);
        assertEq(c.burnRewardAt(id, c.createdBefore(71) + 1), 0);
        assertEq(c.burnRewardAt(id, c.createdBefore(200) + 1), 0);
        assertEq(c.burnRewardAt(id, type(uint256).max), 0);
    }

    /// Outside the SPEC's domain (token in a later epoch than the supply): 0, not a revert.
    function test_burnReward_undefinedDomain() public view {
        assertEq(c.burnRewardAt(9, 8), 0);
        assertEq(c.burnRewardAt(1000, 3), 0);
        assertEq(c.burnRewardAt(5, 3), 1000e18); // same epoch: literal SPEC result
        assertEq(c.burnReward(1), 1000e18); // nothing minted yet
    }
}
