// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Collection} from "../src/Collection.sol";
import {ICollection} from "../src/interfaces/ICollection.sol";
import {Base} from "./utils/Base.sol";
import {MockRenderer} from "./utils/Mocks.sol";

/// SPEC section 8 with real solved locks (START_BITS = LAUNCH_BITS = 40).
contract MintTest is Base {
    event Transfer(address indexed from, address indexed to, uint256 indexed id);

    function setUp() public {
        _setUpWorld();
        _deploy(PLAIN, 40, 40);
        _loadLocks();
    }

    function _tryMint(Fix memory f, address sender, uint256 value) internal returns (uint256) {
        vm.deal(sender, value);
        vm.prank(sender);
        return c.mint{value: value}(f.level, f.serial, f.counter, f.n, f.k);
    }

    function _expectMintRevert(Fix memory f, address sender, uint256 value, bytes4 selector) internal {
        vm.deal(sender, value);
        vm.prank(sender);
        vm.expectRevert(selector);
        c.mint{value: value}(f.level, f.serial, f.counter, f.n, f.k);
    }

    // ------------------------------------------------------------------------------------------ happy path

    function test_selectorAndCalldata() public pure {
        assertEq(ICollection.mint.selector, bytes4(0x20895295));
        assertEq(abi.encodeCall(ICollection.mint, (54, 1, 2, 3, 4)).length, 164);
    }

    function test_mint_first() public {
        Fix memory f = locks[0];
        _advance(12);
        assertEq(c.mintPrice(), 69e12);
        assertEq(c.requiredBits(), 40);
        vm.expectEmit(true, true, true, true, address(c));
        emit Transfer(address(0), f.miner, 1);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.HookFunded(69e12);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.Mined(1, f.miner, f.level, f.serial, f.counter, f.n, f.k, f.commit, 69e12, 9660);
        assertEq(_tryMint(f, f.miner, 69e12), 1);

        assertEq(c.ownerOf(1), f.miner);
        assertEq(c.balanceOf(f.miner), 1);
        assertEq(c.totalMinted(), 1);
        assertEq(c.totalSupply(), 1);
        assertEq(c.totalBurned(), 0);
        assertEq(c.mintedAt(1), vm.getBlockTimestamp());
        assertEq(c.mintBlock(1), vm.getBlockNumber());
        assertEq(c.levelOf(1), 40);
        assertEq(c.commitOf(1), f.commit);
        (bytes32 seed, bool revealed, bool fb) = c.seedOf(1);
        assertTrue(seed == 0 && !revealed && !fb);
        assertTrue(c.serialUsed(f.miner, f.serial));
        assertFalse(c.serialUsed(f.miner, f.serial + 1));
        assertFalse(c.serialUsed(address(this), f.serial));
        (uint32 stored, uint64 t, uint64 b) = c.levelState();
        assertEq(stored, 9660);
        assertEq(t, vm.getBlockTimestamp());
        assertEq(b, vm.getBlockNumber());
        // epoch 0: everything goes to the hook
        assertEq(address(hook).balance, 69e12);
        assertEq(address(c).balance, 0);
        assertEq(f.miner.balance, 0);
        assertEq(c.currentEpoch(), 0);
    }

    function test_mint_opensExactlyAtMintStart() public {
        vm.warp(T0 - 1);
        vm.roll(B0 + 1);
        _expectMintRevert(locks[0], locks[0].miner, 69e12, ICollection.NotStarted.selector);
        vm.warp(T0);
        assertEq(_tryMint(locks[0], locks[0].miner, 69e12), 1);
    }

    function test_mint_oneMintPerBlock() public {
        _advance(12);
        _tryMint(locks[0], locks[0].miner, 69e12);
        // same block, later timestamp is impossible on chain; here: same block, level satisfied
        vm.warp(vm.getBlockTimestamp() + 5000);
        _expectMintRevert(locks[1], locks[1].miner, 69e12, ICollection.OneMintPerBlock.selector);
        _expectMintRevert(locks[4], locks[4].miner, 69e12, ICollection.OneMintPerBlock.selector);
        vm.roll(vm.getBlockNumber() + 1);
        assertEq(_tryMint(locks[1], locks[1].miner, 69e12), 2);
    }

    function test_mint_wrongPayment() public {
        _advance(12);
        Fix memory f = locks[0];
        _expectMintRevert(f, f.miner, 69e12 - 1, ICollection.WrongPayment.selector);
        _expectMintRevert(f, f.miner, 69e12 + 1, ICollection.WrongPayment.selector);
        _expectMintRevert(f, f.miner, 0, ICollection.WrongPayment.selector);
        _expectMintRevert(f, f.miner, 160e12, ICollection.WrongPayment.selector);
        _tryMint(f, f.miner, 69e12);
    }

    function test_mint_priceFollowsEpochs() public {
        _mintMany(8);
        assertEq(c.mintPrice(), 160e12);
        _advance(5000);
        _expectMintRevert(locks[8], locks[8].miner, 69e12, ICollection.WrongPayment.selector);
        _mintMany(16);
        assertEq(c.mintPrice(), 480e12);
        assertEq(c.currentEpoch(), 2);
        assertEq(c.totalMinted(), 24);
    }

    function test_mint_badLevel() public {
        _advance(12);
        Fix memory f = locks[0];
        f.level = 39;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadLevel.selector);
        f.level = 257;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadLevel.selector);
    }

    function test_mint_levelTooLow_thenAcceptedLater() public {
        _advance(12);
        _tryMint(locks[0], locks[0].miner, 69e12);
        _advance(12);
        // 9600 + 60 - 12 = 9648 units: 41 bits required
        assertEq(c.currentLevel(), 9648);
        assertEq(c.requiredBits(), 41);
        _expectMintRevert(locks[1], locks[1].miner, 69e12, ICollection.LevelTooLow.selector);
        // the same solution is accepted once the level has decayed: solutions never expire
        _advance(48);
        assertEq(c.requiredBits(), 40);
        assertEq(_tryMint(locks[1], locks[1].miner, 69e12), 2);
    }

    function test_mint_higherLevelThanRequired() public {
        _advance(12);
        Fix memory f = locks[130]; // a 46-bit lock while 40 bits are required
        assertEq(f.level, 46);
        assertEq(_tryMint(f, f.miner, 69e12), 1);
        assertEq(c.levelOf(1), 46);
        (uint32 stored,,) = c.levelState();
        assertEq(stored, 9660, "the controller moves by the same step");
    }

    function test_mint_serialsInAnyOrder_andHoards() public {
        // one miner holds several solved locks and submits them in reverse order, one per block
        uint256[4] memory picks = [uint256(20), 12, 4, 0]; // actor 0, serials 5, 3, 1, 0
        for (uint256 i = 0; i < 4; ++i) {
            _advance(60);
            Fix memory f = locks[picks[i]];
            assertEq(f.miner, locks[0].miner);
            assertEq(_tryMint(f, f.miner, 69e12), i + 1);
        }
        assertEq(c.balanceOf(locks[0].miner), 4);
    }

    function test_mint_solutionSurvivesEpochs() public {
        // lock 3 is held back while 30 other tokens are minted, then used in epoch 2 at its old level
        Fix memory held = locks[130];
        for (uint256 j = 0; j < 30; ++j) {
            _advance(5000);
            _mintAs(locks[j]);
        }
        assertEq(c.currentEpoch(), 2);
        _advance(5000);
        uint256 price = c.mintPrice();
        assertEq(_tryMint(held, held.miner, price), 31);
    }

    function test_mint_toContractWithoutReceiver() public {
        // the miner is a contract that does not implement onERC721Received: no receiver callback is made
        Fix memory f = locks[0];
        vm.etch(f.miner, address(new MockRenderer()).code);
        _advance(12);
        assertEq(_tryMint(f, f.miner, 69e12), 1);
        assertEq(c.ownerOf(1), f.miner);
    }

    // ------------------------------------------------------------------------------------------ replay and theft

    function test_mint_replay_serialUsed() public {
        _advance(12);
        Fix memory f = locks[0];
        _tryMint(f, f.miner, 69e12);
        _advance(5000);
        _expectMintRevert(f, f.miner, 69e12, ICollection.SerialUsed.selector);
        // the serial is spent for every level and counter
        f.level = 41;
        _expectMintRevert(f, f.miner, 69e12, ICollection.SerialUsed.selector);
        f.counter += 1;
        _expectMintRevert(f, f.miner, 69e12, ICollection.SerialUsed.selector);
    }

    function test_mint_failedMintDoesNotSpendSerial() public {
        _advance(12);
        Fix memory f = locks[0];
        uint256 k = f.k;
        f.k = k + 1;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadSolution.selector);
        assertFalse(c.serialUsed(f.miner, f.serial));
        f.k = k;
        assertEq(_tryMint(f, f.miner, 69e12), 1);
    }

    function test_mint_stolenCalldata() public {
        _advance(12);
        for (uint256 j = 0; j < 12; ++j) {
            Fix memory f = locks[j];
            // any other sender derives a different curve
            _expectMintRevert(f, locks[j + 1].miner, 69e12, ICollection.BadOrder.selector);
            _expectMintRevert(f, address(this), 69e12, ICollection.BadOrder.selector);
        }
    }

    function test_mint_boundToChainAndCollection() public {
        _advance(12);
        Fix memory f = locks[0];
        uint256 snap = vm.snapshotState();
        vm.chainId(5);
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadOrder.selector);
        vm.revertToState(snap);
        // the same code and storage at another address
        address other = address(0xC0FFEE);
        vm.etch(other, address(c).code);
        vm.copyStorage(address(c), other);
        vm.deal(f.miner, 69e12);
        vm.prank(f.miner);
        vm.expectRevert(ICollection.BadOrder.selector);
        Collection(other).mint{value: 69e12}(f.level, f.serial, f.counter, f.n, f.k);
        assertEq(_tryMint(f, f.miner, 69e12), 1);
    }

    function test_mint_badSolution() public {
        _advance(12);
        Fix memory f = locks[0];
        uint256 k = f.k;
        f.k = 0;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadSolution.selector);
        f.k = f.n;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadSolution.selector);
        f.k = k + f.n;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadSolution.selector);
        f.k = f.n - k; // -P
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadSolution.selector);
        f.k = k ^ 1;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadSolution.selector);
        f.k = type(uint256).max;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadSolution.selector);
    }

    function test_mint_badOrder() public {
        _advance(12);
        Fix memory f = locks[0];
        uint256 n = f.n;
        uint256 p = c.primeOf(f.level);
        f.n = n + 1;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadOrder.selector);
        f.n = n + 2;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadOrder.selector);
        f.n = p;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadOrder.selector);
        f.n = p + 1;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadOrder.selector);
        f.n = 0;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadOrder.selector);
        f.n = 1;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadOrder.selector);
        f.n = 3 * n; // a multiple of the order: n*G = O but outside the Hasse interval
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadOrder.selector);
        f.n = type(uint256).max;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadOrder.selector);
        // wrong counter or level: another curve
        f.n = n;
        f.counter += 1;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadOrder.selector);
        f.counter -= 1;
        f.level = 41;
        _expectMintRevert(f, f.miner, 69e12, ICollection.BadOrder.selector);
    }

    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_mint_onlyTheSolutionIsAccepted(uint256 lockSeed, uint256 n, uint256 k, uint8 shape) public {
        _advance(12);
        Fix memory f = locks[bound(lockSeed, 0, 23)];
        if (shape % 3 == 0) n = f.n; // right order, random k
        else if (shape % 3 == 1) k = f.k; // right k, random n
        if (shape % 3 != 0 && shape % 2 == 0) n = f.n + (n % 4096) - 2048; // n close to the order
        vm.assume(n != f.n || k != f.k);
        vm.deal(f.miner, 69e12);
        vm.prank(f.miner);
        (bool ok, bytes memory ret) =
            address(c).call{value: 69e12}(abi.encodeCall(ICollection.mint, (f.level, f.serial, f.counter, n, k)));
        assertFalse(ok);
        bytes4 selector = bytes4(ret);
        assertTrue(selector == ICollection.BadOrder.selector || selector == ICollection.BadSolution.selector);
        if (n == f.n) assertEq(selector, ICollection.BadSolution.selector);
        assertEq(c.totalMinted(), 0);
    }

    // ------------------------------------------------------------------------------------------ hook funding

    function test_hook_failureDefersAndNeverBlocksMint() public {
        hook.setRejecting(true);
        _advance(12);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.HookDeferred(69e12);
        _tryMint(locks[0], locks[0].miner, 69e12);
        assertEq(c.hookDue(), 69e12);
        assertEq(address(c).balance, 69e12);
        assertEq(address(hook).balance, 0);

        _advance(60);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.HookDeferred(138e12);
        _tryMint(locks[1], locks[1].miner, 69e12);
        assertEq(c.hookDue(), 138e12);

        vm.expectRevert(ICollection.TransferFailed.selector);
        c.flushToHook();
        assertEq(c.hookDue(), 138e12);

        hook.setRejecting(false);
        _advance(60);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.HookFunded(207e12);
        _tryMint(locks[2], locks[2].miner, 69e12);
        assertEq(c.hookDue(), 0);
        assertEq(address(c).balance, 0);
        assertEq(address(hook).balance, 207e12);
    }

    function test_flushToHook() public {
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.flushToHook();
        hook.setRejecting(true);
        _advance(12);
        _tryMint(locks[0], locks[0].miner, 69e12);
        hook.setRejecting(false);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.HookFunded(69e12);
        vm.prank(address(0xABCD)); // anyone
        c.flushToHook();
        assertEq(c.hookDue(), 0);
        assertEq(address(hook).balance, 69e12);
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.flushToHook();
    }

    // ------------------------------------------------------------------------------------------ reentrancy

    /// The hook is called last in `mint`; whatever it tries to re-enter fails with `Reentrancy`.
    function test_reentrancy_fromHookDuringMint() public {
        _mintMany(10);
        uint256[] memory ids = new uint256[](1);
        ids[0] = 1;
        Fix memory f = locks[11];
        bytes[7] memory calls = [
            abi.encodeCall(ICollection.mint, (f.level, f.serial, f.counter, f.n, f.k)),
            abi.encodeCall(ICollection.claim, (1)),
            abi.encodeCall(ICollection.claimMany, (ids)),
            abi.encodeCall(ICollection.burn, (1)),
            abi.encodeCall(ICollection.reveal, (1)),
            abi.encodeCall(ICollection.revealMany, (ids)),
            abi.encodeCall(ICollection.flushToHook, ())
        ];
        uint256 snap = vm.snapshotState();
        for (uint256 i = 0; i < 7; ++i) {
            hook.setReenter(calls[i]);
            _advance(5000);
            _mintAs(locks[10]);
            assertFalse(hook.reenterOk());
            assertEq(bytes4(hook.reenterResult()), ICollection.Reentrancy.selector);
            assertEq(c.totalMinted(), 11);
            vm.revertToState(snap);
        }
    }
}
