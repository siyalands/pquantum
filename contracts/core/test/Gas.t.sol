// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ICollection} from "../src/interfaces/ICollection.sol";
import {Base} from "./utils/Base.sol";

/// Gas measurements for SPEC section 20, written to snapshots/Collection.json by
/// `forge test --mc GasTest --isolate` (isolation makes every measured call its own transaction, so storage
/// and accounts are cold as on chain; the figures include the 21 000 intrinsic gas and the calldata).
///
/// State before each measured mint: epoch 1 (the accumulator is updated), mints in consecutive blocks (the
/// measured mint auto-reveals exactly one older token), the hook double writes two counters and one event.
/// 54 and 64 bits use the solved SPEC vectors. No 80-bit lock can be solved in a test run, so that figure is
/// taken with the harness in mode 2: the complete real check runs on the SPEC's 80-bit order-only vector with
/// a random k of full length, and only the final comparison k*G == P is not enforced.
contract GasTest is Base {
    string internal json;
    string internal constant GROUP = "Collection";

    function setUp() public {
        _setUpWorld();
        json = vm.readFile("../../sim/results/lock_vectors.json");
        _loadLocks();
    }

    function _vector(string memory list, uint256 i) internal view returns (Fix memory f) {
        string memory base = string.concat(".", list, "[", vm.toString(i), "].");
        f.level = uint16(vm.parseJsonUint(json, string.concat(base, "level")));
        f.miner = vm.parseJsonAddress(json, string.concat(base, "miner"));
        f.serial = uint64(vm.parseJsonUint(json, string.concat(base, "serial")));
        f.counter = uint64(vm.parseJsonUint(json, string.concat(base, "counter")));
        f.n = vm.parseJsonUint(json, string.concat(base, "n"));
        if (keccak256(bytes(list)) == keccak256("accepted")) f.k = vm.parseJsonUint(json, string.concat(base, "k"));
    }

    /// Ten fixture mints (into epoch 1), then optionally a 40-bit mint by the vector miner (anvil account 0,
    /// serial 1) so that the measured mint is a returning miner's.
    function _prepare(uint8 mode, bool returning) internal {
        _deploy(mode, 40, 40);
        _mintMany(10);
        if (returning) {
            _advance(5000);
            _mintAs(_vector("accepted", 2));
        }
        _advance(5000);
    }

    function _measureMint(Fix memory f, string memory name) internal {
        uint256 price = c.mintPrice();
        vm.deal(f.miner, price);
        vm.prank(f.miner);
        c.mint{value: price}(f.level, f.serial, f.counter, f.n, f.k);
        vm.snapshotGasLastCall(GROUP, name);
    }

    function test_gas_mint_54_returning() public {
        _prepare(PLAIN, true);
        Fix memory f = _vector("accepted", 6);
        assertEq(f.level, 54);
        _measureMint(f, "mint 54 bits, returning miner");
    }

    function test_gas_mint_54_firstMintOfAddress() public {
        _prepare(PLAIN, false);
        Fix memory f = _vector("accepted", 7);
        assertEq(f.level, 54);
        _measureMint(f, "mint 54 bits, first mint of the address");
    }

    function test_gas_mint_64_returning() public {
        _prepare(PLAIN, true);
        Fix memory f = _vector("accepted", 8);
        assertEq(f.level, 64);
        _measureMint(f, "mint 64 bits, returning miner");
    }

    function test_gas_mint_64_firstMintOfAddress() public {
        _prepare(PLAIN, false);
        Fix memory f = _vector("accepted", 8);
        _measureMint(f, "mint 64 bits, first mint of the address");
    }

    function _probe(uint256 index, uint16 level) internal view returns (Fix memory f) {
        f = _vector("orderOnly", index);
        assertEq(f.level, level);
        f.k = uint256(keccak256(abi.encode("gas probe", level))) % f.n;
    }

    function test_gas_mint_80_returning_probe() public {
        _prepare(2, true);
        _measureMint(_probe(1, 80), "mint 80 bits, returning miner (probe: k*G == P not enforced)");
    }

    function test_gas_mint_80_firstMintOfAddress_probe() public {
        _prepare(2, false);
        _measureMint(_probe(1, 80), "mint 80 bits, first mint of the address (probe)");
    }

    function test_gas_mint_128_probe() public {
        _prepare(2, true);
        _measureMint(_probe(4, 128), "mint 128 bits, returning miner (probe)");
    }

    function test_gas_mint_256_probe() public {
        _prepare(2, true);
        _measureMint(_probe(8, 256), "mint 256 bits, returning miner (probe)");
    }

    /// The probe method itself, checked where the truth is known: 54 bits, real k against random k.
    function test_gas_probeMethod_54() public {
        _prepare(2, true);
        Fix memory f = _vector("accepted", 6);
        f.k = uint256(keccak256("gas probe 54")) % f.n;
        _measureMint(f, "mint 54 bits, returning miner (probe, for comparison with the real one)");
    }

    function test_gas_mint_firstOfEpoch() public {
        _deploy(PLAIN, 40, 40);
        _mintMany(24);
        _advance(5000);
        _measureMint(locks[24], "mint 42 bits, first mint of an epoch (fixture lock)");
    }

    function test_gas_mint_40_fixture() public {
        _deploy(PLAIN, 40, 40);
        _mintMany(12);
        _advance(5000);
        _measureMint(locks[12], "mint 40 bits, returning miner (fixture lock)");
    }

    function test_gas_mint_failing() public {
        _deploy(PLAIN, 40, 40);
        _mintMany(12);
        Fix memory f = locks[12];
        uint256 price = c.mintPrice();
        vm.deal(f.miner, 3 * price);
        vm.prank(f.miner);
        (bool ok,) = address(c).call{value: price}(abi.encodeCall(c.mint, (f.level, f.serial, f.counter, f.n, f.k)));
        vm.snapshotGasLastCall(GROUP, "mint failing: OneMintPerBlock");
        assertFalse(ok);
        _advance(12);
        vm.prank(f.miner);
        (ok,) = address(c).call{value: price}(abi.encodeCall(c.mint, (f.level, f.serial, f.counter, f.n, f.k)));
        vm.snapshotGasLastCall(GROUP, "mint failing: LevelTooLow");
        assertFalse(ok);
        _advance(5000);
        vm.prank(f.miner);
        (ok,) = address(c).call{value: price - 1}(abi.encodeCall(c.mint, (f.level, f.serial, f.counter, f.n, f.k)));
        vm.snapshotGasLastCall(GROUP, "mint failing: WrongPayment");
        assertFalse(ok);
    }

    function test_gas_claim() public {
        _deploy(PLAIN, 40, 40);
        _mintMany(12);
        address owner = locks[0].miner;
        vm.prank(owner);
        c.claim(1);
        vm.snapshotGasLastCall(GROUP, "claim, first claim of the token");
        _mintNext();
        vm.prank(owner);
        c.claim(1);
        vm.snapshotGasLastCall(GROUP, "claim, later claim");
        _mintNext();
        uint256[] memory ids = new uint256[](3);
        ids[0] = 1;
        ids[1] = 5;
        ids[2] = 9;
        vm.prank(owner);
        c.claimMany(ids);
        vm.snapshotGasLastCall(GROUP, "claimMany, 3 ids (2 paid)");
    }

    function test_gas_burn() public {
        _deploy(PLAIN, 40, 40);
        _mintMany(12);
        vm.prank(locks[0].miner);
        c.burn(1);
        vm.snapshotGasLastCall(GROUP, "burn with rent (first TOKEN of the owner)");
        vm.prank(locks[4].miner);
        c.burn(5);
        vm.snapshotGasLastCall(GROUP, "burn with rent (owner already holds TOKEN)");
        vm.prank(locks[9].miner);
        c.burn(10);
        vm.snapshotGasLastCall(GROUP, "burn without rent (own epoch)");
    }

    function test_gas_reveal() public {
        _deploy(PLAIN, 40, 40);
        _mintMany(3);
        vm.roll(vm.getBlockNumber() + 2);
        c.reveal(3);
        vm.snapshotGasLastCall(GROUP, "reveal (BLOCKHASH)");
        vm.roll(vm.getBlockNumber() + 1000);
        history.set(c.mintBlock(2) + 1, keccak256("h"));
        c.reveal(2);
        vm.snapshotGasLastCall(GROUP, "reveal (history contract)");
    }

    function test_gas_flushToHook() public {
        _deploy(PLAIN, 40, 40);
        hook.setRejecting(true);
        _mintMany(1);
        hook.setRejecting(false);
        c.flushToHook();
        vm.snapshotGasLastCall(GROUP, "flushToHook");
    }
}
