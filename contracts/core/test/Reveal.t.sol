// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Lock} from "../src/Lock.sol";
import {ICollection} from "../src/interfaces/ICollection.sol";
import {IRenderer} from "../src/interfaces/IRenderer.sol";
import {Base} from "./utils/Base.sol";

/// SPEC section 13 (and 16: what the renderer is given) with real mints.
contract RevealTest is Base {
    bytes32 internal constant HASH = keccak256("some block hash");

    function setUp() public {
        _setUpWorld();
        _deploy(PLAIN, 40, 40);
        _loadLocks();
    }

    /// Mints token 1 and returns its mint block.
    function _mintOne() internal returns (uint256 mintBlock) {
        _advance(12);
        _mintAs(locks[0]);
        mintBlock = vm.getBlockNumber();
    }

    function _seed(bytes32 h) internal view returns (bytes32) {
        return keccak256(abi.encode(Lock.TAG_SEED, locks[0].commit, h));
    }

    function test_reveal_tooEarly_thenNormal() public {
        uint256 b = _mintOne();
        assertEq(c.revealStatus(1), 0);
        vm.expectRevert(ICollection.RevealTooEarly.selector);
        c.reveal(1);
        vm.roll(b + 1); // the target block itself: its hash is not known inside it
        assertEq(c.revealStatus(1), 0);
        vm.expectRevert(ICollection.RevealTooEarly.selector);
        c.reveal(1);

        vm.roll(b + 2);
        vm.setBlockhash(b + 1, HASH);
        assertEq(c.revealStatus(1), 1);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.Revealed(1, _seed(HASH), false);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.MetadataUpdate(1);
        vm.prank(address(0xABCD)); // anyone
        c.reveal(1);

        (bytes32 seed, bool revealed, bool fb) = c.seedOf(1);
        assertEq(seed, _seed(HASH));
        assertTrue(revealed && !fb);
        assertEq(c.commitOf(1), 0, "the slot now holds the seed");
        assertEq(c.revealStatus(1), 2);
        assertEq(c.mintBlock(1), b);
        assertEq(c.levelOf(1), 40);
        vm.expectRevert(ICollection.AlreadyRevealed.selector);
        c.reveal(1);
    }

    function test_reveal_noSuchToken() public {
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.reveal(0);
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.reveal(1);
        _mintOne();
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.reveal(2);
        assertEq(c.revealStatus(0), 0);
        assertEq(c.revealStatus(2), 0);
    }

    function test_reveal_blockhashWindowEdge() public {
        uint256 b = _mintOne();
        // age 256: still BLOCKHASH
        vm.roll(b + 1 + 256);
        vm.setBlockhash(b + 1, HASH);
        history.setMode(1);
        uint256 snap = vm.snapshotState();
        c.reveal(1);
        (bytes32 seed,,) = c.seedOf(1);
        assertEq(seed, _seed(HASH));
        vm.revertToState(snap);
        // age 257: the history contract
        vm.roll(b + 1 + 257);
        vm.expectRevert(ICollection.HashUnavailable.selector);
        c.reveal(1);
        history.setMode(0);
        bytes32 other = keccak256("from history");
        history.set(b + 1, other);
        assertEq(c.revealStatus(1), 1);
        c.reveal(1);
        bool fb;
        (seed,, fb) = c.seedOf(1);
        assertEq(seed, _seed(other));
        assertFalse(fb);
    }

    function test_reveal_zeroBlockhashInsideWindowIsUnavailable() public {
        uint256 b = _mintOne();
        vm.roll(b + 5);
        vm.setBlockhash(b + 1, bytes32(0));
        assertEq(c.revealStatus(1), 0);
        vm.expectRevert(ICollection.HashUnavailable.selector);
        c.reveal(1);
    }

    /// Inside the history window a failing read reverts: the fallback cannot be forced.
    function test_reveal_historyFailuresRevert() public {
        uint256 b = _mintOne();
        vm.roll(b + 1 + 5000);
        for (uint8 mode = 1; mode <= 3; ++mode) {
            history.setMode(mode);
            history.set(b + 1, HASH);
            assertEq(c.revealStatus(1), 0);
            vm.expectRevert(ICollection.HashUnavailable.selector);
            c.reveal(1);
        }
        history.setMode(0);
        history.set(b + 1, bytes32(0));
        vm.expectRevert(ICollection.HashUnavailable.selector);
        c.reveal(1);
        // no code at the history address at all
        vm.etch(HISTORY_ADDRESS, "");
        vm.expectRevert(ICollection.HashUnavailable.selector);
        c.reveal(1);
        // starving the call of gas does not produce a fallback seed either
        (bool ok,) = address(c).call{gas: 40_000}(abi.encodeCall(ICollection.reveal, (1)));
        assertFalse(ok);
        (, bool revealed,) = c.seedOf(1);
        assertFalse(revealed);
    }

    function test_reveal_fallbackOnlyAfterHistoryWindow() public {
        uint256 b = _mintOne();
        history.setMode(1);
        vm.roll(b + 1 + 8191); // last block of the window
        vm.expectRevert(ICollection.HashUnavailable.selector);
        c.reveal(1);
        uint256 snap = vm.snapshotState();
        history.setMode(0);
        history.set(b + 1, HASH);
        c.reveal(1);
        (bytes32 seed,, bool fb) = c.seedOf(1);
        assertEq(seed, _seed(HASH));
        assertFalse(fb);
        vm.revertToState(snap);

        vm.roll(b + 1 + 8192);
        history.setMode(0);
        history.set(b + 1, HASH); // ignored: the window is over by block arithmetic
        assertEq(c.revealStatus(1), 1);
        bytes32 fallbackSeed = keccak256(abi.encode(Lock.TAG_SEED_FALLBACK, locks[0].commit));
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.Revealed(1, fallbackSeed, true);
        c.reveal(1);
        (seed,, fb) = c.seedOf(1);
        assertEq(seed, fallbackSeed);
        assertTrue(fb);
    }

    function test_revealMany() public {
        _mintMany(4);
        // tokens 1 and 2 were revealed by later mints; one block on, 3 is revealable and 4 is too early
        vm.roll(vm.getBlockNumber() + 1);
        assertEq(c.revealStatus(1), 2);
        assertEq(c.revealStatus(2), 2);
        assertEq(c.revealStatus(3), 1);
        assertEq(c.revealStatus(4), 0);
        uint256[] memory ids = new uint256[](3);
        ids[0] = 1;
        ids[1] = 3;
        ids[2] = 3;
        c.revealMany(ids);
        assertEq(c.revealStatus(3), 2);
        ids[2] = 4;
        vm.expectRevert(ICollection.RevealTooEarly.selector);
        c.revealMany(ids);
        ids[2] = 5;
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.revealMany(ids);
        vm.roll(vm.getBlockNumber() + 2);
        ids[2] = 4;
        c.revealMany(ids);
        assertEq(c.revealStatus(4), 2);
        c.revealMany(new uint256[](0));
    }

    // ------------------------------------------------------------------------------------------ auto-reveal

    function test_autoReveal_consecutiveBlocks() public {
        assertEq(c.revealCursor(), 1);
        _mintMany(1);
        assertEq(c.revealCursor(), 1);
        _mintMany(1); // token 1 was minted in the previous block: its target block is this one
        assertEq(c.revealCursor(), 1);
        assertEq(c.revealStatus(1), 0);
        _mintMany(1);
        assertEq(c.revealCursor(), 2);
        assertEq(c.revealStatus(1), 2);
        _mintMany(5);
        assertEq(c.revealCursor(), 7);
        for (uint256 id = 1; id <= 6; ++id) {
            assertEq(c.revealStatus(id), 2);
        }
        assertEq(c.revealStatus(7), 0, "its target block is the current one");
        vm.roll(vm.getBlockNumber() + 1);
        assertEq(c.revealStatus(7), 1);
        assertEq(c.revealStatus(8), 0);
    }

    function test_autoReveal_twoPerMint_clearsBacklog() public {
        // six mints 300 blocks apart while the history contract is broken: nothing can be revealed,
        // and the mints go through regardless
        history.setMode(1);
        for (uint256 j = 0; j < 6; ++j) {
            vm.warp(vm.getBlockTimestamp() + 5000);
            vm.roll(vm.getBlockNumber() + 300);
            _mintAs(locks[j]);
        }
        assertEq(c.revealCursor(), 1);
        history.setMode(0);
        for (uint256 id = 1; id <= 6; ++id) {
            history.set(c.mintBlock(id) + 1, keccak256(abi.encode(id)));
        }
        vm.warp(vm.getBlockTimestamp() + 5000);
        vm.roll(vm.getBlockNumber() + 300);
        _mintAs(locks[6]);
        assertEq(c.revealCursor(), 3, "two reveals per mint");
        _mintNext();
        assertEq(c.revealCursor(), 5);
        (bytes32 seed,,) = c.seedOf(4);
        assertEq(seed, keccak256(abi.encode(Lock.TAG_SEED, locks[3].commit, keccak256(abi.encode(uint256(4))))));
        _mintNext();
        assertEq(c.revealCursor(), 7);
        _mintNext();
        assertEq(c.revealCursor(), 9);
    }

    function test_autoReveal_scanLimit_skipsManuallyRevealed() public {
        history.setMode(1);
        for (uint256 j = 0; j < 12; ++j) {
            vm.warp(vm.getBlockTimestamp() + 5000);
            vm.roll(vm.getBlockNumber() + 300);
            _mintAs(locks[j]);
        }
        history.setMode(0);
        uint256[] memory ids = new uint256[](10);
        for (uint256 id = 1; id <= 12; ++id) {
            history.set(c.mintBlock(id) + 1, keccak256(abi.encode(id)));
            if (id <= 10) ids[id - 1] = id;
        }
        vm.roll(vm.getBlockNumber() + 300);
        c.revealMany(ids);
        assertEq(c.revealCursor(), 1, "manual reveals do not move the cursor");
        // the next mint spends its 8 scan steps on tokens that are already revealed
        vm.warp(vm.getBlockTimestamp() + 5000);
        vm.roll(vm.getBlockNumber() + 1);
        _mintAs(locks[12]);
        assertEq(c.revealCursor(), 9);
        assertEq(c.revealStatus(11), 1);
        _mintNext();
        assertEq(c.revealCursor(), 13, "skips 9 and 10, reveals 11 and 12");
        assertEq(c.revealStatus(11), 2);
        assertEq(c.revealStatus(12), 2);
    }

    // ------------------------------------------------------------------------------------------ renderer

    function test_tokenURI_passesTheRecord() public {
        uint256 b = _mintOne();
        uint256 t = vm.getBlockTimestamp();
        IRenderer.TokenData memory d = abi.decode(bytes(c.tokenURI(1)), (IRenderer.TokenData));
        assertEq(d.tokenId, 1);
        assertEq(d.seed, 0);
        assertFalse(d.revealed);
        assertFalse(d.fallbackSeed);
        assertEq(d.level, 40);
        assertEq(d.epoch, 0);
        assertEq(d.mintedAt, t);
        assertEq(d.mintBlock, b);

        vm.roll(b + 2);
        vm.setBlockhash(b + 1, HASH);
        c.reveal(1);
        d = abi.decode(bytes(c.tokenURI(1)), (IRenderer.TokenData));
        assertEq(d.seed, _seed(HASH));
        assertTrue(d.revealed && !d.fallbackSeed);

        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.tokenURI(0);
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.tokenURI(2);
        assertEq(c.contractURI(), "contract-uri");
    }

    function test_tokenURI_epochAndFallbackFlag() public {
        _mintMany(9);
        IRenderer.TokenData memory d = abi.decode(bytes(c.tokenURI(9)), (IRenderer.TokenData));
        assertEq(d.epoch, 1);
        assertEq(d.tokenId, 9);
        vm.roll(vm.getBlockNumber() + 9000);
        c.reveal(9);
        d = abi.decode(bytes(c.tokenURI(9)), (IRenderer.TokenData));
        assertTrue(d.revealed && d.fallbackSeed);
        assertEq(d.seed, keccak256(abi.encode(Lock.TAG_SEED_FALLBACK, locks[8].commit)));
    }
}
