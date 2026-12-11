// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Lock} from "../src/Lock.sol";
import {ICollection} from "../src/interfaces/ICollection.sol";
import {Base} from "./utils/Base.sol";
import {LockHarness} from "./utils/Harness.sol";

/// SPEC 19.1: sim/results/lock_vectors.json against the library and against real `mint` calls.
contract LockVectorsTest is Base {
    LockHarness internal lib;
    string internal json;
    uint256 internal chainId;
    address internal collection;

    struct Vec {
        uint16 level;
        address miner;
        uint64 serial;
        uint64 counter;
        uint256 n;
        uint256 k;
    }

    function setUp() public {
        _setUpWorld();
        _deploy(PLAIN, 40, 40);
        lib = new LockHarness();
        json = vm.readFile("../../sim/results/lock_vectors.json");
        chainId = vm.parseJsonUint(json, ".chainId");
        collection = vm.parseJsonAddress(json, ".collection");
    }

    function _key(string memory list, uint256 i, string memory field) internal pure returns (string memory) {
        return string.concat(".", list, "[", vm.toString(i), "].", field);
    }

    function _u(string memory list, uint256 i, string memory field) internal view returns (uint256) {
        return vm.parseJsonUint(json, _key(list, i, field));
    }

    function _vec(string memory list, uint256 i, bool withK) internal view returns (Vec memory v) {
        v.level = uint16(_u(list, i, "level"));
        v.miner = vm.parseJsonAddress(json, _key(list, i, "miner"));
        v.serial = uint64(_u(list, i, "serial"));
        v.counter = uint64(_u(list, i, "counter"));
        v.n = _u(list, i, "n");
        if (withK) v.k = _u(list, i, "k");
    }

    function _count(string memory list) internal view returns (uint256 n) {
        while (vm.keyExistsJson(json, string.concat(".", list, "[", vm.toString(n), "]"))) ++n;
    }

    function _root(Vec memory v) internal view returns (bytes32) {
        return lib.root(chainId, collection, v.miner, v.level, v.serial, v.counter);
    }

    function _mint(Vec memory v) internal returns (uint256) {
        uint256 price = c.mintPrice();
        vm.deal(v.miner, price);
        vm.prank(v.miner);
        return c.mint{value: price}(v.level, v.serial, v.counter, v.n, v.k);
    }

    // ------------------------------------------------------------------------------------------ header

    function test_fileHeader() public view {
        assertEq(vm.parseJsonString(json, ".format"), "lock-vectors");
        assertEq(vm.parseJsonUint(json, ".version"), 1);
        assertEq(chainId, block.chainid);
        assertEq(collection, address(c));
        assertEq(vm.parseJsonUint(json, ".mrRounds"), 16);
        assertEq(vm.parseJsonUint(json, ".embedMax"), 32);
    }

    function test_tags() public view {
        bytes32[8] memory t = lib.tags();
        string[8] memory names =
            ["TAG_ROOT", "TAG_B", "TAG_G", "TAG_P", "TAG_MR", "TAG_COMMIT", "TAG_SEED", "TAG_SEED_FALLBACK"];
        string[8] memory strings = [
            "lock.v1.root",
            "lock.v1.b",
            "lock.v1.g",
            "lock.v1.p",
            "lock.v1.mr",
            "lock.v1.commit",
            "lock.v1.seed",
            "lock.v1.seed.fallback"
        ];
        for (uint256 i = 0; i < 8; ++i) {
            assertEq(t[i], keccak256(bytes(strings[i])), names[i]);
            assertEq(t[i], vm.parseJsonBytes32(json, string.concat(".tags.", names[i])), names[i]);
        }
    }

    function test_mrBasesExample() public view {
        uint256 n = vm.parseJsonUint(json, ".mrBasesExample.n");
        uint256[] memory bases = vm.parseJsonUintArray(json, ".mrBasesExample.bases");
        assertEq(bases.length, 16);
        for (uint256 i = 0; i < 16; ++i) {
            assertEq(lib.mrBase(n, i), bases[i]);
            assertTrue(bases[i] >= 2 && bases[i] <= n - 2);
        }
    }

    // ------------------------------------------------------------------------------------------ accepted

    function test_accepted_library() public view {
        uint256 count = _count("accepted");
        assertEq(count, 9);
        for (uint256 i = 0; i < count; ++i) {
            Vec memory v = _vec("accepted", i, true);
            uint256 p = _u("accepted", i, "p");
            assertEq(c.primeOf(v.level), p, "p");
            bytes32 root = _root(v);
            assertEq(root, vm.parseJsonBytes32(json, _key("accepted", i, "root")), "root");
            (uint256 b, bool ok) = lib.curveB(root, p);
            assertTrue(ok);
            assertEq(b, _u("accepted", i, "b"), "b");
            (uint256 gx, uint256 gy) = lib.hashToCurve(Lock.TAG_G, root, b, p);
            assertEq(gx, _u("accepted", i, "Gx"), "Gx");
            assertEq(gy, _u("accepted", i, "Gy"), "Gy");
            (uint256 px, uint256 py) = lib.hashToCurve(Lock.TAG_P, root, b, p);
            assertEq(px, _u("accepted", i, "Px"), "Px");
            assertEq(py, _u("accepted", i, "Py"), "Py");
            assertTrue(lib.orderShapeOk(v.n, p), "shape");
            assertTrue(lib.isPrime(v.n), "prime");
            (,, uint256 Z) = lib.mul(v.n, gx, gy, p);
            assertEq(Z, 0, "n*G");
            (bool inf, uint256 x, uint256 y) = lib.mulAffine(v.k, gx, gy, p);
            assertTrue(!inf && x == px && y == py, "k*G");
            assertEq(uint8(lib.check(p, root, v.n, v.k)), uint8(Lock.Status.Ok), "check");
            bytes32 commit = lib.commitOf(root, v.k);
            assertEq(commit, vm.parseJsonBytes32(json, _key("accepted", i, "commit")), "commit");
            bytes32 bh = vm.parseJsonBytes32(json, _key("accepted", i, "blockhash"));
            assertEq(
                keccak256(abi.encode(Lock.TAG_SEED, commit, bh)),
                vm.parseJsonBytes32(json, _key("accepted", i, "seed")),
                "seed"
            );
            assertEq(
                keccak256(abi.encode(Lock.TAG_SEED_FALLBACK, commit)),
                vm.parseJsonBytes32(json, _key("accepted", i, "seedFallback")),
                "fallback"
            );
        }
    }

    function test_accepted_lockOf() public view {
        for (uint256 i = 0; i < 9; ++i) {
            Vec memory v = _vec("accepted", i, true);
            (uint256 p, uint256 b, uint256 gx, uint256 gy, uint256 px, uint256 py) =
                c.lockOf(v.miner, v.level, v.serial, v.counter);
            assertEq(p, _u("accepted", i, "p"));
            assertEq(b, _u("accepted", i, "b"));
            assertEq(gx, _u("accepted", i, "Gx"));
            assertEq(gy, _u("accepted", i, "Gy"));
            assertEq(px, _u("accepted", i, "Px"));
            assertEq(py, _u("accepted", i, "Py"));
            assertEq(
                c.lockRoot(v.miner, v.level, v.serial, v.counter),
                vm.parseJsonBytes32(json, _key("accepted", i, "root"))
            );
            assertTrue(c.isPrime(v.n));
        }
    }

    /// Every accepted vector is minted for real (each in a fresh state: several share a (miner, serial)),
    /// then revealed with the vector's block hash and, separately, through the fallback rule.
    function test_accepted_mintAndSeed() public {
        uint256 snap = vm.snapshotState();
        for (uint256 i = 0; i < 9; ++i) {
            Vec memory v = _vec("accepted", i, true);
            bytes32 commit = vm.parseJsonBytes32(json, _key("accepted", i, "commit"));
            _advance(12);
            vm.expectEmit(true, true, true, true, address(c));
            emit ICollection.Mined(1, v.miner, v.level, v.serial, v.counter, v.n, v.k, commit, 69e12, 9600 + 60);
            assertEq(_mint(v), 1);
            assertEq(c.ownerOf(1), v.miner);
            assertEq(c.commitOf(1), commit);
            assertEq(c.levelOf(1), v.level);
            assertTrue(c.serialUsed(v.miner, v.serial));

            uint256 mid = vm.snapshotState();
            vm.roll(vm.getBlockNumber() + 2);
            vm.setBlockhash(vm.getBlockNumber() - 1, vm.parseJsonBytes32(json, _key("accepted", i, "blockhash")));
            c.reveal(1);
            (bytes32 seed, bool revealed, bool fb) = c.seedOf(1);
            assertEq(seed, vm.parseJsonBytes32(json, _key("accepted", i, "seed")));
            assertTrue(revealed && !fb);
            vm.revertToState(mid);

            vm.roll(vm.getBlockNumber() + 1 + 8192);
            c.reveal(1);
            (seed, revealed, fb) = c.seedOf(1);
            assertEq(seed, vm.parseJsonBytes32(json, _key("accepted", i, "seedFallback")));
            assertTrue(revealed && fb);
            vm.revertToState(snap);
        }
    }

    // ------------------------------------------------------------------------------------------ order only

    function test_orderOnly() public {
        uint256 count = _count("orderOnly");
        assertEq(count, 9);
        _advance(12);
        for (uint256 i = 0; i < count; ++i) {
            Vec memory v = _vec("orderOnly", i, false);
            uint256 p = _u("orderOnly", i, "p");
            assertEq(c.primeOf(v.level), p);
            bytes32 root = _root(v);
            assertEq(root, vm.parseJsonBytes32(json, _key("orderOnly", i, "root")));
            (uint256 p_, uint256 b, uint256 gx, uint256 gy, uint256 px, uint256 py) =
                c.lockOf(v.miner, v.level, v.serial, v.counter);
            assertEq(p_, p);
            assertEq(b, _u("orderOnly", i, "b"));
            assertEq(gx, _u("orderOnly", i, "Gx"));
            assertEq(gy, _u("orderOnly", i, "Gy"));
            assertEq(px, _u("orderOnly", i, "Px"));
            assertEq(py, _u("orderOnly", i, "Py"));
            assertTrue(lib.orderShapeOk(v.n, p) && lib.isPrime(v.n), "order");
            (,, uint256 Z) = lib.mul(v.n, gx, gy, p);
            assertEq(Z, 0, "n*G");
            // (n - 1) * G = -G, which is P only with negligible probability
            (bool inf, uint256 x, uint256 y) = lib.mulAffine(v.n - 1, gx, gy, p);
            assertTrue(!inf && x == gx && y == p - gy, "(n-1)*G");
            assertEq(uint8(lib.check(p, root, v.n, v.n - 1)), uint8(Lock.Status.BadSolution));
            v.k = v.n - 1;
            vm.expectRevert(ICollection.BadSolution.selector);
            this.mintExternal(v);
        }
    }

    function mintExternal(Vec memory v) external returns (uint256) {
        return _mint(v);
    }

    // ------------------------------------------------------------------------------------------ rejected

    function test_rejected() public {
        uint256 count = _count("rejected");
        assertEq(count, 20);
        _advance(12);
        uint256 badOrder;
        uint256 badSolution;
        for (uint256 i = 0; i < count; ++i) {
            Vec memory v = _vec("rejected", i, true);
            string memory expect = vm.parseJsonString(json, _key("rejected", i, "expect"));
            string memory name = vm.parseJsonString(json, _key("rejected", i, "name"));
            Lock.Status status = lib.check(c.primeOf(v.level), _root(v), v.n, v.k);
            bytes4 selector;
            if (keccak256(bytes(expect)) == keccak256("BadOrder")) {
                assertEq(uint8(status), uint8(Lock.Status.BadOrder), name);
                selector = ICollection.BadOrder.selector;
                ++badOrder;
            } else if (keccak256(bytes(expect)) == keccak256("BadSolution")) {
                assertEq(uint8(status), uint8(Lock.Status.BadSolution), name);
                selector = ICollection.BadSolution.selector;
                ++badSolution;
            } else {
                assertEq(expect, "BadCurve", name);
                assertEq(uint8(status), uint8(Lock.Status.BadCurve), name);
                selector = ICollection.BadCurve.selector;
            }
            vm.expectRevert(selector);
            this.mintExternal(v);
        }
        assertEq(badOrder, 14);
        assertEq(badSolution, 6);
        assertEq(c.totalMinted(), 0);
    }

    /// The composite-order vectors pass every order check except primality: the proof really rests on it.
    function test_rejected_compositeOrderIsTheTrueOrder() public view {
        for (uint256 i = 9; i < 20; i += 10) {
            Vec memory v = _vec("rejected", i, true);
            uint256 p = c.primeOf(v.level);
            (, uint256 b, uint256 gx, uint256 gy,,) = c.lockOf(v.miner, v.level, v.serial, v.counter);
            b;
            assertTrue(lib.orderShapeOk(v.n, p), "shape passes");
            (,, uint256 Z) = lib.mul(v.n, gx, gy, p);
            assertEq(Z, 0, "n*G = O");
            assertFalse(lib.isPrime(v.n), "composite");
        }
    }
}
