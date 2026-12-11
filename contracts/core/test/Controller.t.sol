// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ICollection} from "../src/interfaces/ICollection.sol";
import {Base} from "./utils/Base.sol";
import {CollectionHarness} from "./utils/Harness.sol";

/// SPEC section 9. Uses the harness in mode 1 (no lock check) so that mints at 54-256 bits can be made.
contract ControllerTest is Base {
    address internal constant MINER = address(0xBEEF);

    function setUp() public {
        _setUpWorld();
    }

    function _at(uint256 t) internal {
        vm.warp(T0 + t);
        vm.roll(vm.getBlockNumber() + 1);
    }

    function _expectState(uint256 stored, uint256 lastTime) internal view {
        (uint32 s, uint64 t, uint64 b) = c.levelState();
        assertEq(s, stored, "storedLevel");
        assertEq(t, lastTime, "lastMintTime");
        assertEq(b, vm.getBlockNumber(), "lastMintBlock");
    }

    function _tooLow(uint16 level) internal {
        uint256 price = c.mintPrice();
        vm.deal(MINER, price);
        vm.prank(MINER);
        vm.expectRevert(ICollection.LevelTooLow.selector);
        c.mint{value: price}(level, 999_999, 0, 1, 1);
    }

    // ------------------------------------------------------------------------------------------ SPEC tables

    function test_initialState() public {
        _deploy(1, 54, 86);
        (uint32 s, uint64 t, uint64 b) = c.levelState();
        assertEq(s, 20640);
        assertEq(t, T0);
        assertEq(b, 0);
        assertEq(c.START_BITS(), 54);
        assertEq(c.LAUNCH_BITS(), 86);
        assertEq(c.MINT_START(), T0);
        // before MINT_START the view shows the launch level
        vm.warp(T0 - 500);
        assertEq(c.currentLevel(), 20640);
        assertEq(c.levelAt(T0 - 1), 20640);
        assertEq(c.levelAt(0), 20640);
    }

    function test_workedTable_launch() public {
        _deploy(1, 54, 86);
        assertEq(c.currentLevel(), 20640);
        assertEq(c.requiredBits(), 86);
        assertEq(c.levelAt(T0 + 600), 20040);

        _at(600);
        assertEq(c.currentLevel(), 20040);
        assertEq(c.requiredBits(), 84);

        _at(960);
        assertEq(c.currentLevel(), 19680);
        assertEq(c.requiredBits(), 82);
        _tooLow(81);
        _mintFree(MINER, 82);
        _expectState(19740, T0 + 960);

        _at(972);
        assertEq(c.currentLevel(), 19728);
        assertEq(c.requiredBits(), 83);
        _tooLow(82);
        _mintFree(MINER, 83);
        _expectState(19788, T0 + 972);

        _at(1200);
        assertEq(c.currentLevel(), 19560);
        assertEq(c.requiredBits(), 82);
        _mintFree(MINER, 82);
        _expectState(19620, T0 + 1200);

        _at(1212);
        assertEq(c.currentLevel(), 19608);
        assertEq(c.requiredBits(), 82);
        _mintFree(MINER, 82);
        _expectState(19668, T0 + 1212);

        _at(1224);
        assertEq(c.currentLevel(), 19656);
        assertEq(c.requiredBits(), 82);
        _mintFree(MINER, 83); // higher than required
        _expectState(19716, T0 + 1224);

        assertEq(c.levelAt(T0 + 10224), 12960);
        _at(10224);
        assertEq(c.currentLevel(), 12960);
        assertEq(c.requiredBits(), 54);
        assertEq(c.floorBits(0), 54);
    }

    /// Relief table: epoch 3 (floor 60 bits = 14400), storedLevel = 14437, last mint at T.
    function test_workedTable_relief() public {
        _deploy(1, 54, 86);
        // 57 tokens at the floor of their epochs, far apart
        for (uint256 i = 0; i < 57; ++i) {
            _advance(100_000);
            _mintFree(MINER, 60);
        }
        assertEq(c.currentEpoch(), 3);
        assertEq(c.floorBits(3), 60);
        // 23 units of relief are in force when token 58 is minted, so the level becomes 14377 + 60
        _advance(3623);
        assertEq(c.currentLevel(), 14377);
        _mintFree(MINER, 60);
        uint256 T = vm.getBlockTimestamp();
        _expectState(14437, T);

        uint256[6] memory dt = [uint256(12), 3600, 3601, 3840, 3841, 4080];
        uint256[6] memory level = [uint256(14425), 14400, 14399, 14160, 14159, 13920];
        uint256[6] memory bits_ = [uint256(61), 60, 60, 59, 59, 58];
        for (uint256 i = 0; i < 6; ++i) {
            assertEq(c.levelAt(T + dt[i]), level[i]);
            vm.warp(T + dt[i]);
            assertEq(c.currentLevel(), level[i]);
            assertEq(c.requiredBits(), bits_[i]);
        }
        assertEq(c.levelAt(T + 50000), 13920, "relief is complete and stays");
        assertEq(c.levelAt(T + 5_000_000), 13920);

        uint256 snap = vm.snapshotState();
        vm.warp(T + 3841);
        vm.roll(vm.getBlockNumber() + 1);
        _tooLow(58);
        _mintFree(MINER, 59);
        _expectState(14219, T + 3841);
        // the relief ends with the mint that used it
        _advance(12);
        assertEq(c.currentLevel(), 14400);
        assertEq(c.requiredBits(), 60);
        _tooLow(59);
        _mintFree(MINER, 60);
        _expectState(14460, T + 3853);

        vm.revertToState(snap);
        vm.warp(T + 50000);
        vm.roll(vm.getBlockNumber() + 1);
        _tooLow(57);
        _mintFree(MINER, 58);
        _expectState(13980, T + 50000);
    }

    function test_floor_perEpoch_andCap() public {
        _deploy(1, 54, 86);
        assertEq(c.floorBits(0), 54);
        assertEq(c.floorBits(1), 56);
        assertEq(c.floorBits(10), 74);
        assertEq(c.floorBits(100), 254);
        assertEq(c.floorBits(101), 256);
        assertEq(c.floorBits(102), 256);
        assertEq(c.floorBits(255), 256);
        assertEq(c.floorBits(256), 256);
        assertEq(c.floorBits(type(uint256).max), 256);
    }

    /// The first mint of an epoch is checked against the higher floor without any state change.
    function test_floor_risesAtEpochBorder() public {
        _deploy(1, 54, 54);
        for (uint256 i = 0; i < 8; ++i) {
            _advance(1000);
            assertEq(c.requiredBits(), 54);
            _mintFree(MINER, 54);
        }
        _advance(1000);
        assertEq(c.currentEpoch(), 1);
        assertEq(c.currentLevel(), 240 * 56);
        _tooLow(55);
        _mintFree(MINER, 56);
    }

    /// Relief never goes below START_BITS: in epoch 0 there is none.
    function test_relief_neverBelowStart() public {
        _deploy(1, 54, 54);
        assertEq(c.levelAt(T0 + 1_000_000), 240 * 54);
        _advance(1_000_000);
        _tooLow(53);
        _mintFree(MINER, 54);
    }

    /// SPEC 22 A24: a level above the table simply waits for decay.
    function test_levelAboveTable() public {
        _deploy(1, 256, 256);
        _advance(12);
        assertEq(c.requiredBits(), 256);
        _mintFree(MINER, 256);
        _expectState(61500, vm.getBlockTimestamp());
        _advance(12);
        assertEq(c.currentLevel(), 61488);
        assertEq(c.requiredBits(), 257);
        _tooLow(256);
        _advance(48);
        assertEq(c.requiredBits(), 256);
        _mintFree(MINER, 256);
    }

    function test_badLevel() public {
        _deploy(1, 40, 40);
        _advance(12);
        uint256 price = c.mintPrice();
        vm.deal(MINER, 2 * price);
        vm.startPrank(MINER);
        vm.expectRevert(ICollection.BadLevel.selector);
        c.mint{value: price}(39, 0, 0, 1, 1);
        vm.expectRevert(ICollection.BadLevel.selector);
        c.mint{value: price}(257, 0, 0, 1, 1);
        vm.expectRevert(ICollection.BadLevel.selector);
        c.mint{value: price}(0, 0, 0, 1, 1);
        vm.expectRevert(ICollection.BadLevel.selector);
        c.mint{value: price}(type(uint16).max, 0, 0, 1, 1);
        vm.stopPrank();
        vm.expectRevert(ICollection.BadLevel.selector);
        c.primeOf(39);
        vm.expectRevert(ICollection.BadLevel.selector);
        c.primeOf(257);
        vm.expectRevert(ICollection.BadLevel.selector);
        c.lockOf(MINER, 257, 0, 0);
    }

    // ------------------------------------------------------------------------------------------ transcription of the pseudocode

    function _min(uint256 a, uint256 b) internal pure returns (uint256) {
        return a < b ? a : b;
    }

    function _max(uint256 a, uint256 b) internal pure returns (uint256) {
        return a > b ? a : b;
    }

    function _floorUnits(uint256 start, uint256 e) internal pure returns (uint256) {
        // e is bounded by the callers so that nothing overflows
        return 240 * _min(start + 2 * e, 256);
    }

    function _effFloor(uint256 start, uint256 e, uint256 idle) internal pure returns (uint256) {
        uint256 relief = _min(480, idle > 3600 ? idle - 3600 : 0);
        return _max(240 * start, _floorUnits(start, e) - relief);
    }

    function _model(uint256 start, uint256 stored, uint256 last, uint256 e, uint256 t) internal pure returns (uint256) {
        uint256 idle = t - last;
        uint256 decayed = stored > idle ? stored - idle : 0;
        return _max(_effFloor(start, e, idle), decayed);
    }

    /// forge-config: default.fuzz.runs = 5000
    function testFuzz_currentLevel_matchesPseudocode(
        uint8 startSeed,
        uint32 stored,
        uint64 last,
        uint64 idle,
        uint256 e,
        uint8 shape
    ) public {
        uint16 start = [uint16(40), 54, 100, 255, 256][startSeed % 5];
        _deploy(1, start, start);
        CollectionHarness h = CollectionHarness(address(c));
        e = shape % 2 == 0 ? bound(e, 0, 140) : bound(e, 0, 1 << 200);
        if (shape % 3 == 0) idle = uint64(bound(idle, 0, 5000));
        else if (shape % 3 == 1) stored = uint32(bound(stored, 9600, 62000));
        uint256 t = uint256(last) + idle;
        uint256 got = h.exposedCurrentLevel(stored, last, e, t);
        assertEq(got, _model(start, stored, last, e, t));
        // bounds
        assertGe(got, 240 * uint256(start));
        assertGe(got + 480, _floorUnits(start, e));
        assertLe(got, _max(stored, _floorUnits(start, e)));
        // non-increasing in time
        assertGe(got, h.exposedCurrentLevel(stored, last, e, t + 1));
        assertLe(got - h.exposedCurrentLevel(stored, last, e, t + 1), 1, "decays by at most 1 unit per second");
    }

    /// Random mint sequences through the real `mint`: the stored state and every view follow the model.
    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_controller_sequence(uint16[20] memory gaps, uint8[20] memory picks, uint8 startSeed) public {
        uint16 start = [uint16(40), 54, 60][startSeed % 3];
        uint16 launch = start + uint16(startSeed % 5) * 8;
        _deploy(1, start, launch);
        uint256 stored = 240 * uint256(launch);
        uint256 last = T0;
        uint256 minted;
        for (uint256 i = 0; i < 20; ++i) {
            uint256 gap = picks[i] % 7 == 0 ? uint256(gaps[i]) : (picks[i] % 7 == 1 ? 12 : uint256(gaps[i]) % 600);
            _advance(gap);
            uint256 e = c.epochOf(minted + 1);
            uint256 cur = _model(start, stored, last, e, vm.getBlockTimestamp());
            assertEq(c.currentLevel(), cur, "currentLevel");
            assertEq(
                c.levelAt(vm.getBlockTimestamp() + 77),
                _model(start, stored, last, e, vm.getBlockTimestamp() + 77),
                "levelAt"
            );
            uint256 required = (cur + 239) / 240;
            assertEq(c.requiredBits(), required, "requiredBits");
            if (required > 256) continue;
            uint256 level = required;
            uint8 pick = picks[i] / 7;
            if (pick % 4 == 1 && required > 40) level = required - 1;
            else if (pick % 4 == 2) level = _min(256, required + pick % 9);
            if (240 * level < cur) {
                _tooLow(uint16(level));
                continue;
            }
            _mintFree(MINER, uint16(level));
            stored = cur + 60;
            last = vm.getBlockTimestamp();
            ++minted;
            _expectState(stored, last);
            assertEq(c.totalMinted(), minted);
        }
    }
}
