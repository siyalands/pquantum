// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ICollection} from "../../src/interfaces/ICollection.sol";
import {TestnetCollection} from "../../src/testnet/TestnetCollection.sol";
import {PlaceholderRenderer} from "../../src/testnet/PlaceholderRenderer.sol";
import {Base} from "../utils/Base.sol";
import {CollectionHarness} from "../utils/Harness.sol";

contract AuditControllerTest is Base {
    address internal alice = address(0xA11CE);

    function setUp() public {
        _setUpWorld();
    }

    /// The reviewer's own reading of SPEC 9.
    function _model(uint256 stored, uint256 last, uint256 e, uint256 t, uint256 startBits)
        internal
        pure
        returns (uint256)
    {
        uint256 idle = t > last ? t - last : 0;
        uint256 decayed = stored > idle ? stored - idle : 0;
        uint256 fb = startBits + 2 * e;
        if (fb > 256) fb = 256;
        uint256 relief = idle > 3600 ? idle - 3600 : 0;
        if (relief > 480) relief = 480;
        uint256 eff = 240 * fb - relief;
        if (eff < 240 * startBits) eff = 240 * startBits;
        return eff > decayed ? eff : decayed;
    }

    function testFuzz_audit_currentLevelMatchesModel(uint32 stored, uint64 last, uint256 e, uint64 t, uint8 sb)
        public
    {
        uint16 startBits = uint16(bound(sb, 40, 256));
        _deploy(1, startBits, 256);
        e = bound(e, 0, 400);
        uint256 got = CollectionHarness(address(c)).exposedCurrentLevel(stored, last, e, t);
        assertEq(got, _model(stored, last, e, t, startBits));
        assertGe(got, 240 * uint256(startBits));
    }

    /// Random mint schedules: the stored level follows the model, never leaves its range, and the accepted
    /// lock size is exactly ceil(level / 240).
    /// forge-config: default.fuzz.runs = 150
    function testFuzz_audit_controllerSequence(uint256 seed, uint8 sb, uint8 lb) public {
        uint16 startBits = uint16(bound(sb, 40, 250));
        uint16 launchBits = uint16(bound(lb, startBits, 256));
        _deploy(1, startBits, launchBits);
        uint256 stored = 240 * uint256(launchBits);
        uint256 last = T0;
        for (uint256 i = 0; i < 60; ++i) {
            seed = uint256(keccak256(abi.encode(seed)));
            uint256 dt = seed % 5 == 0 ? seed % 20000 : seed % 5 == 1 ? 0 : 12 * (1 + seed % 30);
            _advance(dt);
            uint256 t = vm.getBlockTimestamp();
            uint256 e = c.currentEpoch();
            uint256 cur = _model(stored, last, e, t, startBits);
            assertEq(c.currentLevel(), cur, "currentLevel");
            uint256 need = (cur + 239) / 240;
            assertEq(c.requiredBits(), need);
            uint256 price = c.mintPrice();
            vm.deal(alice, 2 * price);
            if (need > 40) {
                vm.prank(alice);
                vm.expectRevert(ICollection.LevelTooLow.selector);
                c.mint{value: price}(uint16(need - 1), uint64(1000 + i), 0, 1, 1);
            }
            if (need > 256) {
                // above the table: nothing can be minted until the level decays
                vm.prank(alice);
                vm.expectRevert(ICollection.BadLevel.selector);
                c.mint{value: price}(uint16(need), uint64(1000 + i), 0, 1, 1);
                continue;
            }
            vm.prank(alice);
            c.mint{value: price}(uint16(need), uint64(1000 + i), 0, 1, 1);
            stored = cur + 60;
            last = t;
            (uint32 s, uint64 lt, uint64 lbk) = c.levelState();
            assertEq(s, stored);
            assertEq(lt, t);
            assertEq(lbk, vm.getBlockNumber());
            assertLe(stored, 61500);
            // same block again
            vm.prank(alice);
            vm.expectRevert(ICollection.OneMintPerBlock.selector);
            c.mint{value: price}(256, uint64(5000 + i), 0, 1, 1);
        }
    }

    /// SPEC 9 worked values (START 54, LAUNCH 86) and the relief table.
    function test_audit_specWorkedValues() public {
        _deploy(1, 54, 86);
        assertEq(c.levelAt(T0), 20640);
        assertEq(c.levelAt(T0 + 600), 20040);
        assertEq(c.levelAt(T0 + 960), 19680);
        assertEq(c.levelAt(T0 + 10224), 12960);
        assertEq(c.levelAt(T0 + 1_000_000), 12960, "epoch 0 floor has no relief");
        // relief, epoch 3
        CollectionHarness hsn = CollectionHarness(address(c));
        assertEq(hsn.exposedCurrentLevel(14437, 0, 3, 12), 14425);
        assertEq(hsn.exposedCurrentLevel(14437, 0, 3, 3600), 14400);
        assertEq(hsn.exposedCurrentLevel(14437, 0, 3, 3841), 14159);
        assertEq(hsn.exposedCurrentLevel(14437, 0, 3, 4080), 13920);
        assertEq(hsn.exposedCurrentLevel(14437, 0, 3, 50000), 13920);
        // relief never goes below START_BITS (epoch 0) and the floor is capped at 256 bits
        assertEq(hsn.exposedCurrentLevel(0, 0, 0, 1 << 60), 240 * 54);
        assertEq(hsn.exposedCurrentLevel(0, 0, 200, 0), 240 * 256);
        assertEq(hsn.exposedCurrentLevel(0, 0, 200, 1 << 60), 240 * 256 - 480);
        assertEq(c.floorBits(101), 256);
        assertEq(c.floorBits(100), 254);
        assertEq(c.floorBits(type(uint256).max), 256);
    }

    /// The level can sit above the table (257 bits) for at most 60 s after a 256-bit mint: no permanent stall.
    function test_audit_levelAboveTableIsTransient() public {
        _deploy(1, 256, 256);
        vm.deal(alice, 1 ether);
        uint256 price = c.mintPrice();
        vm.prank(alice);
        c.mint{value: price}(256, 1, 0, 1, 1);
        _advance(12);
        assertEq(c.requiredBits(), 257);
        vm.prank(alice);
        vm.expectRevert(ICollection.LevelTooLow.selector);
        c.mint{value: price}(256, 2, 0, 1, 1);
        _advance(48);
        assertEq(c.requiredBits(), 256);
        vm.prank(alice);
        c.mint{value: price}(256, 2, 0, 1, 1);
    }

    function test_audit_notStartedAndPayment() public {
        _deploy(1, 40, 40);
        vm.warp(T0 - 1);
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        vm.expectRevert(ICollection.NotStarted.selector);
        c.mint{value: 69e12}(256, 1, 0, 1, 1);
        vm.warp(T0);
        vm.prank(alice);
        vm.expectRevert(ICollection.WrongPayment.selector);
        c.mint{value: 69e12 + 1}(256, 1, 0, 1, 1);
        vm.prank(alice);
        vm.expectRevert(ICollection.WrongPayment.selector);
        c.mint{value: 69e12 - 1}(256, 1, 0, 1, 1);
        vm.prank(alice);
        vm.expectRevert(ICollection.BadLevel.selector);
        c.mint{value: 69e12}(39, 1, 0, 1, 1);
        vm.prank(alice);
        vm.expectRevert(ICollection.BadLevel.selector);
        c.mint{value: 69e12}(257, 1, 0, 1, 1);
    }

    // ------------------------------------------------------------------ testnet variants

    /// The testnet variants refuse chain id 1; the mainnet contract's code has no sweep selector.
    function test_audit_testnetVariantsCannotReachMainnet() public {
        _deploy(PLAIN, 40, 40);
        // chain id is 1 in the test world
        vm.expectRevert(PlaceholderRenderer.MainnetForbidden.selector);
        new PlaceholderRenderer();
        bytes memory init = abi.encodePacked(
            type(TestnetCollection).creationCode,
            abi.encode("n", "s", primes, address(renderer), address(token), address(hook), uint16(40), uint16(40), T0 + 1, alice)
        );
        token.wire(address(0), address(hook));
        hook.wire(address(0), address(token));
        address tmp;
        assembly {
            tmp := create(0, add(init, 0x20), mload(init))
        }
        assertEq(tmp, address(0), "TestnetCollection deployed on chain id 1");
        vm.chainId(11155111);
        assembly {
            tmp := create(0, add(init, 0x20), mload(init))
        }
        assertTrue(tmp != address(0), "TestnetCollection must deploy on a testnet");
        vm.chainId(1);
        // selectors of sweep() and SWEEPER() must not be in the mainnet runtime code
        bytes memory code = address(c).code;
        bytes4[2] memory sel = [bytes4(keccak256("sweep()")), bytes4(keccak256("SWEEPER()"))];
        for (uint256 s = 0; s < 2; ++s) {
            for (uint256 i = 0; i + 4 <= code.length; ++i) {
                bytes4 w;
                assembly {
                    w := mload(add(add(code, 0x20), i))
                }
                assertTrue(w != sel[s], "testnet selector in mainnet code");
            }
        }
        // and it is in the testnet code (the scan works)
        bytes memory tcode = tmp.code;
        bool found;
        for (uint256 i = 0; i + 4 <= tcode.length; ++i) {
            bytes4 w;
            assembly {
                w := mload(add(add(tcode, 0x20), i))
            }
            if (w == sel[0]) found = true;
        }
        assertTrue(found);
    }
}
