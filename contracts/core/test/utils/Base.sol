// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Collection} from "../../src/Collection.sol";
import {ICollection} from "../../src/interfaces/ICollection.sol";
import {CollectionHarness} from "./Harness.sol";
import {MockHistory, MockHook, MockRenderer, MockToken} from "./Mocks.sol";
import {Test} from "forge-std/Test.sol";
import {SSTORE2} from "solady/utils/SSTORE2.sol";

/// Shared deployment and fixtures. The collection is always placed at the address the SPEC lock vectors
/// were generated for, on chain id 1, so that vectors and fixture locks verify unchanged.
abstract contract Base is Test {
    address internal constant COLLECTION = 0x00000000000000000000000000000000000C0117;
    address internal constant HISTORY_ADDRESS = 0x0000F90827F1C53a10cb7A02335B175320002935;
    uint64 internal constant T0 = 1_800_000_000; // MINT_START used by the tests
    uint256 internal constant B0 = 20_000_000; // first block number used by the tests
    uint8 internal constant PLAIN = 255; // deploy `Collection` itself rather than the harness

    Collection internal c;
    MockToken internal token;
    MockHook internal hook;
    MockRenderer internal renderer;
    MockHistory internal history;
    address internal primes;

    struct Fix {
        uint16 level;
        address miner;
        uint64 serial;
        uint64 counter;
        uint256 n;
        uint256 k;
        bytes32 commit;
    }

    Fix[] internal locks;
    uint64 private _freeSerial;

    function _setUpWorld() internal {
        vm.chainId(1);
        vm.warp(T0 - 1000);
        vm.roll(B0);
        token = new MockToken();
        hook = new MockHook();
        renderer = new MockRenderer();
        primes = SSTORE2.write(vm.readFileBinary("data/primes.bin"));
        vm.etch(HISTORY_ADDRESS, address(new MockHistory()).code);
        history = MockHistory(HISTORY_ADDRESS);
    }

    function _initcode(uint8 mode, uint16 startBits, uint16 launchBits, uint64 mintStart)
        internal
        view
        returns (bytes memory)
    {
        if (mode == PLAIN) {
            return abi.encodePacked(
                type(Collection).creationCode,
                abi.encode(
                    "PQuantum",
                    "PQUANTUM",
                    primes,
                    address(renderer),
                    address(token),
                    address(hook),
                    startBits,
                    launchBits,
                    mintStart
                )
            );
        }
        return abi.encodePacked(
            type(CollectionHarness).creationCode,
            abi.encode(
                "PQuantum",
                "PQUANTUM",
                primes,
                address(renderer),
                address(token),
                address(hook),
                startBits,
                launchBits,
                mintStart,
                mode
            )
        );
    }

    /// Runs the constructor at a throw-away address, then moves code and storage to COLLECTION.
    function _deploy(uint8 mode, uint16 startBits, uint16 launchBits) internal {
        bytes memory initcode = _initcode(mode, startBits, launchBits, T0);
        token.wire(address(0), address(hook));
        hook.wire(address(0), address(token));
        address tmp;
        assembly {
            tmp := create(0, add(initcode, 0x20), mload(initcode))
        }
        require(tmp != address(0), "deploy failed");
        vm.etch(COLLECTION, tmp.code);
        vm.copyStorage(tmp, COLLECTION);
        token.wire(COLLECTION, address(hook));
        hook.wire(COLLECTION, address(token));
        c = Collection(COLLECTION);
        if (mode != PLAIN) require(CollectionHarness(COLLECTION).mode() == mode, "harness mode");
        require(c.revealCursor() == 1 && c.totalMinted() == 0, "storage not moved");
        vm.warp(T0);
    }

    function _loadLocks() internal {
        string memory json = vm.readFile("test/fixtures/locks.json");
        uint256[] memory level = vm.parseJsonUintArray(json, ".level");
        address[] memory miner = vm.parseJsonAddressArray(json, ".miner");
        uint256[] memory serial = vm.parseJsonUintArray(json, ".serial");
        uint256[] memory counter = vm.parseJsonUintArray(json, ".counter");
        uint256[] memory n = vm.parseJsonUintArray(json, ".n");
        uint256[] memory k = vm.parseJsonUintArray(json, ".k");
        bytes32[] memory commit = vm.parseJsonBytes32Array(json, ".commit");
        for (uint256 i = 0; i < level.length; ++i) {
            locks.push(Fix(uint16(level[i]), miner[i], uint64(serial[i]), uint64(counter[i]), n[i], k[i], commit[i]));
        }
    }

    function _advance(uint256 secs) internal {
        vm.warp(vm.getBlockTimestamp() + secs);
        vm.roll(vm.getBlockNumber() + 1);
    }

    function _mintAs(Fix memory f) internal returns (uint256 id) {
        uint256 price = c.mintPrice();
        vm.deal(f.miner, f.miner.balance + price);
        vm.prank(f.miner);
        id = c.mint{value: price}(f.level, f.serial, f.counter, f.n, f.k);
    }

    /// Mints token `totalMinted + 1` with its fixture lock after an idle period long enough for the floor
    /// relief to be complete (so the fixture's level is accepted) and for older tokens to be burnable.
    function _mintNext() internal returns (uint256 id) {
        _advance(5000);
        id = _mintAs(locks[c.totalMinted()]);
    }

    function _mintMany(uint256 count) internal {
        for (uint256 i = 0; i < count; ++i) {
            _mintNext();
        }
    }

    /// Harness mode 1 only: a mint that needs no solution.
    function _mintFree(address miner, uint16 level) internal returns (uint256 id) {
        uint256 price = c.mintPrice();
        vm.deal(miner, miner.balance + price);
        vm.prank(miner);
        id = c.mint{value: price}(level, _freeSerial++, 0, 1, 1);
    }
}
