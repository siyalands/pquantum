// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ICollection} from "../src/interfaces/ICollection.sol";
import {Base} from "./utils/Base.sol";

/// SPEC 11.5 / 19.2: the 191-step trace of sim/rent_reference.py, replayed with real mints (solved fixture
/// locks), real claims and real burns. Every amount must match to the wei.
contract EconomyVectorsTest is Base {
    string internal json;

    function setUp() public {
        _setUpWorld();
        _deploy(PLAIN, 40, 40);
        _loadLocks();
        json = vm.readFile("../../sim/results/economy_vectors.json");
    }

    function _u(uint256 i, string memory field) internal view returns (uint256) {
        return vm.parseJsonUint(json, string.concat(".ops[", vm.toString(i), "].", field));
    }

    function test_economyVectors() public {
        assertEq(vm.parseJsonString(json, ".format"), "economy-vectors");
        uint256 count;
        while (vm.keyExistsJson(json, string.concat(".ops[", vm.toString(count), "]"))) ++count;
        assertEq(count, 191);
        uint256[3] memory seen;
        uint256 paidOut;
        uint256 paidIn;
        for (uint256 i = 0; i < count; ++i) {
            bytes32 op = keccak256(bytes(vm.parseJsonString(json, string.concat(".ops[", vm.toString(i), "].op"))));
            uint256 id = _u(i, "tokenId");
            address owner = locks[id - 1].miner;
            if (op == keccak256("mint")) {
                ++seen[0];
                assertEq(id, c.totalMinted() + 1);
                _advance(5000);
                assertEq(c.mintPrice(), _u(i, "price"), "price");
                uint256 hookBefore = hook.received();
                assertEq(_mintAs(locks[id - 1]), id);
                assertEq(hook.received() - hookBefore, _u(i, "toHook"), "toHook");
                paidIn += _u(i, "price") - _u(i, "toHook");
            } else if (op == keccak256("claim")) {
                ++seen[1];
                uint256 amount = _u(i, "amount");
                assertEq(c.claimable(id), amount, "claimable");
                uint256 before = owner.balance;
                vm.expectEmit(true, true, true, true, address(c));
                emit ICollection.RentClaimed(id, owner, amount);
                vm.prank(owner);
                assertEq(c.claim(id), amount, "claim");
                assertEq(owner.balance - before, amount);
                assertEq(c.claimable(id), 0);
                paidOut += amount;
            } else {
                assertEq(op, keccak256("burn"));
                ++seen[2];
                uint256 reward = _u(i, "reward");
                uint256 rent = _u(i, "rent");
                assertEq(c.burnReward(id), reward, "burnReward");
                assertEq(c.claimable(id), rent, "rent");
                uint256 before = owner.balance;
                uint256 tokenBefore = token.balanceOf(owner);
                vm.expectEmit(true, true, true, true, address(c));
                emit ICollection.Burned(id, owner, reward, rent);
                vm.prank(owner);
                assertEq(c.burn(id), reward, "burn");
                assertEq(owner.balance - before, rent);
                assertEq(token.balanceOf(owner) - tokenBefore, reward);
                paidOut += rent;
            }
            assertEq(c.totalMinted(), _u(i, "totalMinted"), "totalMinted");
            assertEq(c.accPerToken(), _u(i, "accPerToken"), "accPerToken");
            assertEq(c.liveEligible(), _u(i, "liveEligible"), "liveEligible");
            assertEq(address(c).balance, _u(i, "balance"), "balance");
            assertEq(hook.received(), _u(i, "hookTotal"), "hookTotal");
            assertEq(address(c).balance, paidIn - paidOut);
        }
        assertEq(seen[0], 130);
        assertGt(seen[1], 20);
        assertGt(seen[2], 20);
        assertEq(c.totalSupply(), 130 - seen[2]);
        assertEq(c.totalBurned(), seen[2]);
        // solvency at the end of the trace
        uint256 owed;
        for (uint256 id = 1; id <= 130; ++id) {
            owed += c.claimable(id);
        }
        assertLe(owed + c.hookDue(), address(c).balance);
    }
}

/// SPEC 11.2 check value: the reference fork mint with N = 8184 and liveEligible = 4762.
contract EconomyForkValueTest is Base {
    function setUp() public {
        _setUpWorld();
        _deploy(1, 40, 40);
    }

    function test_forkMint_epoch10() public {
        address miner = address(0xA11CE);
        for (uint256 i = 0; i < 8184; ++i) {
            _advance(60);
            _mintFree(miner, 256);
        }
        _advance(600);
        vm.startPrank(miner);
        for (uint256 id = 1; id <= 3422; ++id) {
            c.burn(id);
        }
        vm.stopPrank();
        // epoch 9 has not joined yet: 4088 tokens of epochs 0-8, of which 3422 are dead
        assertEq(c.liveEligible(), 4088 - 3422);
        assertEq(c.mintPrice(), 0.16368 ether);

        uint256 accBefore = c.accPerToken();
        uint256 balBefore = address(c).balance;
        uint256 hookBefore = hook.received();
        _advance(12);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.EpochJoined(9, accBefore, 4762);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.HookFunded(0.0634764 ether);
        _mintFree(miner, 256);
        assertEq(c.liveEligible(), 4762);
        assertEq(hook.received() - hookBefore, 0.0634764 ether);
        assertEq(address(c).balance - balBefore, 0.1002036 ether);
        assertEq(c.accPerToken() - accBefore, uint256(0.1002036 ether) * 1e18 / 4762);
        assertEq(c.joinAcc(9), accBefore);
    }
}
