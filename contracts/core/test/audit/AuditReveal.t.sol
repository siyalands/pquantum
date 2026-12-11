// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ICollection} from "../../src/interfaces/ICollection.sol";
import {Lock} from "../../src/Lock.sol";
import {Renderer} from "../../src/Renderer.sol";
import {IRenderer} from "../../src/interfaces/IRenderer.sol";
import {Base} from "../utils/Base.sol";
import {Base64} from "solady/utils/Base64.sol";
import {LibString} from "solady/utils/LibString.sol";

/// Seed and reveal (SPEC 13), reviewed against the EIP-2935 runtime code rather than a double.
contract AuditRevealTest is Base {
    /// Runtime code of the EIP-2935 history contract as published in the EIP (typed in from the EIP text by
    /// the reviewer; the test `test_audit_eip2935CodeBehaves` checks that it behaves as the EIP specifies).
    bytes internal constant EIP2935_CODE =
        hex"3373fffffffffffffffffffffffffffffffffffffffe14604657602036036042575f35600143038111604257611fff81430311604257611fff9006545f5260205ff35b5f5ffd5b5f35611fff60014303065500";
    address internal constant SYSTEM = 0xffffFFFfFFffffffffffffffFfFFFfffFFFfFFfE;

    function setUp() public {
        _setUpWorld();
        _deploy(PLAIN, 40, 40);
        _loadLocks();
        vm.etch(HISTORY_ADDRESS, EIP2935_CODE);
    }

    /// What the chain does at the start of block `number`: store the parent hash.
    function _systemWrite(uint256 number, bytes32 parentHash) internal {
        uint256 keep = vm.getBlockNumber();
        vm.roll(number);
        vm.prank(SYSTEM);
        (bool ok,) = HISTORY_ADDRESS.call(abi.encode(parentHash));
        require(ok, "system write");
        vm.roll(keep);
    }

    function _get(uint256 number) internal view returns (bool ok, bytes32 h) {
        bytes memory ret;
        (ok, ret) = HISTORY_ADDRESS.staticcall(abi.encode(number));
        if (ok && ret.length == 32) h = abi.decode(ret, (bytes32));
    }

    function test_audit_eip2935CodeBehaves() public {
        uint256 n = vm.getBlockNumber();
        _systemWrite(n + 1, bytes32(uint256(0xAA)));
        vm.roll(n + 1);
        (bool ok, bytes32 h) = _get(n);
        assertTrue(ok && h == bytes32(uint256(0xAA)));
        (ok,) = _get(n + 1);
        assertFalse(ok, "current block must revert");
        vm.roll(n + 8191);
        (ok, h) = _get(n);
        assertTrue(ok && h == bytes32(uint256(0xAA)), "served at age 8191");
        vm.roll(n + 8192);
        (ok,) = _get(n);
        assertFalse(ok, "age 8192 must revert");
        (ok,) = HISTORY_ADDRESS.staticcall(hex"00");
        assertFalse(ok, "short calldata must revert");
    }

    function _mintOne() internal returns (uint256 id, uint256 target, bytes32 commit) {
        Fix memory f = locks[c.totalMinted()];
        _advance(5000);
        id = _mintAs(f);
        target = vm.getBlockNumber() + 1;
        commit = f.commit;
        assertEq(c.commitOf(id), commit);
    }

    /// The collection's two windows line up exactly with BLOCKHASH and with the real history contract.
    function test_audit_windowsAgainstRealHistoryContract() public {
        (uint256 id, uint256 target, bytes32 commit) = _mintOne();
        bytes32 hBlock = keccak256("blockhash");
        bytes32 hHist = keccak256("history");
        _systemWrite(target + 1, hHist);
        bytes32 seedBlock = keccak256(abi.encode(Lock.TAG_SEED, commit, hBlock));
        bytes32 seedHist = keccak256(abi.encode(Lock.TAG_SEED, commit, hHist));
        bytes32 seedFallback = keccak256(abi.encode(Lock.TAG_SEED_FALLBACK, commit));

        uint256 snap = vm.snapshotState();
        // same block and target block: too early
        vm.expectRevert(ICollection.RevealTooEarly.selector);
        c.reveal(id);
        vm.roll(target);
        vm.expectRevert(ICollection.RevealTooEarly.selector);
        c.reveal(id);
        assertEq(c.revealStatus(id), 0);

        uint256[5] memory ages = [uint256(1), 256, 257, 8191, 8192];
        bytes32[5] memory want = [seedBlock, seedBlock, seedHist, seedHist, seedFallback];
        for (uint256 i = 0; i < ages.length; ++i) {
            vm.revertToState(snap);
            snap = vm.snapshotState();
            vm.roll(target + ages[i]);
            if (ages[i] <= 256) vm.setBlockhash(target, hBlock);
            assertEq(c.revealStatus(id), 1);
            c.reveal(id);
            (bytes32 seed, bool revealed, bool fb) = c.seedOf(id);
            assertTrue(revealed);
            assertEq(seed, want[i], "seed");
            assertEq(fb, ages[i] == 8192, "fallback flag");
            assertEq(c.commitOf(id), bytes32(0));
            vm.expectRevert(ICollection.AlreadyRevealed.selector);
            c.reveal(id);
        }
    }

    /// Inside the history window a caller cannot get the fallback by starving the history call of gas.
    function test_audit_gasStarvationCannotForceFallback() public {
        (uint256 id, uint256 target,) = _mintOne();
        _systemWrite(target + 1, keccak256("history"));
        vm.roll(target + 4000);
        uint256 okCount;
        for (uint256 g = 5_000; g <= 150_000; g += 200) {
            uint256 snap = vm.snapshotState();
            (bool ok,) = address(c).call{gas: g}(abi.encodeCall(ICollection.reveal, (id)));
            if (ok) {
                ++okCount;
                (, bool revealed, bool fb) = c.seedOf(id);
                assertTrue(revealed);
                assertFalse(fb, "fallback forced inside the window");
            }
            vm.revertToState(snap);
        }
        assertGt(okCount, 0);
    }

    /// A broken or missing history contract only delays: strict reveals revert, mints go on, no fallback
    /// before block 8192.
    function test_audit_unavailableHistoryDelaysOnly() public {
        (uint256 id, uint256 target,) = _mintOne();
        vm.etch(HISTORY_ADDRESS, hex""); // no code: call succeeds with empty return data
        vm.roll(target + 300);
        vm.expectRevert(ICollection.HashUnavailable.selector);
        c.reveal(id);
        assertEq(c.revealStatus(id), 0);
        // the next mints work and leave the cursor on the stuck token
        Fix memory f = locks[c.totalMinted()];
        vm.warp(vm.getBlockTimestamp() + 5000);
        _mintAs(f);
        assertEq(c.revealCursor(), id);
        (, bool revealed,) = c.seedOf(id);
        assertFalse(revealed);
        // history that reverts
        vm.etch(HISTORY_ADDRESS, hex"5f5ffd");
        vm.expectRevert(ICollection.HashUnavailable.selector);
        c.reveal(id);
        // history that returns 64 bytes
        vm.etch(HISTORY_ADDRESS, hex"60015f5260405ff3");
        vm.expectRevert(ICollection.HashUnavailable.selector);
        c.reveal(id);
        // history that returns a zero word
        vm.etch(HISTORY_ADDRESS, hex"60205ff3");
        vm.expectRevert(ICollection.HashUnavailable.selector);
        c.reveal(id);
    }

    /// L-1 regression (was: LOW, SPEC 13.5 residual choice 1). The fallback seed is still a function of the
    /// commit alone - that cannot change - but since v1.2 it draws no trait, so knowing it is worth nothing.
    /// Originally: the fallback seed is a function of the commit alone, so
    /// the miner knows it BEFORE minting, and the holder learns the block-hash seed one block after. If nobody
    /// reveals for 8192 blocks the holder has had the better of two draws, one of them pre-computed.
    function test_audit_poc_fallbackSeedKnownBeforeMint() public {
        Fix memory f = locks[0];
        // known off-chain, before the mint transaction exists
        bytes32 predictedFallback = keccak256(abi.encode(Lock.TAG_SEED_FALLBACK, f.commit));
        _advance(5000);
        uint256 id = _mintAs(f);
        uint256 target = vm.getBlockNumber() + 1;
        bytes32 h = keccak256("the hash of block B+1");
        bytes32 blockSeed = keccak256(abi.encode(Lock.TAG_SEED, f.commit, h));

        // branch A: the holder likes the block-hash seed and reveals at once
        uint256 snap = vm.snapshotState();
        vm.roll(target + 1);
        vm.setBlockhash(target, h);
        c.reveal(id);
        (bytes32 seedA,,) = c.seedOf(id);
        assertEq(seedA, blockSeed);
        vm.revertToState(snap);

        // branch B: the holder prefers the pre-computed fallback and simply waits (no mint, no reveal by others)
        vm.roll(target + 8192);
        c.reveal(id);
        (bytes32 seedB,, bool fb) = c.seedOf(id);
        assertTrue(fb);
        assertEq(seedB, predictedFallback);
        assertTrue(seedA != seedB);

        // FIXED in v1.2 (L-1): the pre-computed fallback is worth nothing. A token revealed through the
        // fallback renders the base value of every slot, whatever its seed, so waiting can only lose.
        Renderer r = new Renderer(primes);
        string memory json = _json(r, id);
        assertTrue(LibString.contains(json, '{"trait_type":"Seed","value":"Fallback"}'));
        assertTrue(LibString.contains(json, '{"trait_type":"Tier","value":"Slate"}'), "L-1: fallback tier is not the base tier");
        assertTrue(LibString.contains(json, '{"trait_type":"Readout","value":"Bits"}'));
        assertTrue(LibString.contains(json, '{"trait_type":"Chrome","value":"Bare"}'));
        assertTrue(LibString.contains(json, '{"trait_type":"Effect","value":"None"}'));
        assertTrue(LibString.contains(json, '{"trait_type":"Polarity","value":"Normal"}'));
        assertTrue(LibString.contains(json, '{"trait_type":"Cursor","value":"Block"}'));
        assertTrue(LibString.contains(json, '{"trait_type":"Prompt","value":"$"}'));
    }

    /// The same choice through auto-reveal: after a 8192-block gap the next mint fixes the fallback for the
    /// last token; nobody has to call reveal.
    function test_audit_autoRevealAppliesFallbackAfterGap() public {
        (uint256 id, uint256 target, bytes32 commit) = _mintOne();
        vm.roll(target + 8192 - 1); // _mintOne advances one more block
        _mintOne();
        (bytes32 seed, bool revealed, bool fb) = c.seedOf(id);
        assertTrue(revealed && fb);
        assertEq(seed, keccak256(abi.encode(Lock.TAG_SEED_FALLBACK, commit)));
    }

    /// Auto-reveal is bounded (2 reveals, 8 cursor steps) and never reverts a mint; burned tokens reveal too.
    function test_audit_autoRevealBoundedAndBurnedTokens() public {
        for (uint256 i = 0; i < 12; ++i) {
            Fix memory f = locks[c.totalMinted()];
            vm.warp(vm.getBlockTimestamp() + 5000);
            vm.roll(vm.getBlockNumber() + 1); // consecutive blocks: the previous token is "too early"
            _mintAs(f);
        }
        // token 12 was minted in the block after token 11: 11 could not be revealed by it
        assertEq(c.revealCursor(), 11);
        // burn 3 (revealed) and 11 (sealed), then reveal 11
        vm.warp(vm.getBlockTimestamp() + 700);
        vm.prank(locks[10].miner);
        c.burn(11);
        vm.roll(vm.getBlockNumber() + 5);
        vm.setBlockhash(uint256(c.mintBlock(11)) + 1, keccak256("x"));
        c.reveal(11);
        (, bool revealed,) = c.seedOf(11);
        assertTrue(revealed);
        assertEq(c.levelOf(11), locks[10].level);
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.tokenURI(11);
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.reveal(13);
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.reveal(0);
        // manual reveals far ahead of the cursor: the cursor skips them, at most 8 steps per mint
        uint256 gasBefore;
        uint256 worst;
        for (uint256 i = 0; i < 30; ++i) {
            Fix memory f = locks[c.totalMinted()];
            vm.warp(vm.getBlockTimestamp() + 5000);
            vm.roll(vm.getBlockNumber() + 3);
            vm.setBlockhash(vm.getBlockNumber() - 2, keccak256(abi.encode(i)));
            uint256 price = c.mintPrice();
            vm.deal(f.miner, price);
            vm.prank(f.miner);
            gasBefore = gasleft();
            c.mint{value: price}(f.level, f.serial, f.counter, f.n, f.k);
            uint256 used = gasBefore - gasleft();
            if (used > worst) worst = used;
        }
        emit log_named_uint("worst mint gas with reveals (40-46 bit locks)", worst);
        assertLe(c.revealCursor(), c.totalMinted());
        assertGe(c.revealCursor(), c.totalMinted() - 1);
    }

    // ------------------------------------------------------------------ who can choose the art

    /// Tier of a seed as Renderer._traits computes it (0 Slate ... 5 Spectrum, 0.5 %).
    function _tier(bytes32 seed) internal pure returns (uint256 t) {
        uint256 draw = ((uint256(seed) >> 240) * 40503) & 0xffff;
        uint16[5] memory th = [30147, 47842, 57672, 62915, 65209];
        for (uint256 i = 0; i < 5; ++i) {
            if (draw >= th[i]) ++t;
        }
    }

    function _json(Renderer r, uint256 id) internal view returns (string memory) {
        (bytes32 seed, bool revealed, bool fb) = c.seedOf(id);
        string memory uri = r.tokenURI(
            IRenderer.TokenData(id, seed, revealed, fb, c.levelOf(id), uint16(c.epochOf(id)), c.mintedAt(id), c.mintBlock(id))
        );
        return string(Base64.decode(LibString.slice(uri, 29)));
    }

    /// MEDIUM (SPEC 13.5 residual choice 2 / open point 26.1, demonstrated): whoever builds block B + 1
    /// chooses the seed of the token minted in block B. Trying header variants (here: 2000 candidate hashes,
    /// in practice the extra-data field) until the tier is Spectrum takes about 200 tries on average.
    function test_audit_poc_blockBuilderChoosesRarestTier() public {
        Renderer r = new Renderer(primes);
        Fix memory f = locks[0];
        _advance(5000);
        uint256 id = _mintAs(f);
        uint256 target = vm.getBlockNumber() + 1;
        bytes32 chosen;
        uint256 tries;
        for (uint256 i = 0; i < 2000; ++i) {
            bytes32 candidate = keccak256(abi.encode("header variant", i));
            ++tries;
            if (_tier(keccak256(abi.encode(Lock.TAG_SEED, f.commit, candidate))) == 5) {
                chosen = candidate;
                break;
            }
        }
        assertTrue(chosen != 0, "no Spectrum among 2000 variants");
        emit log_named_uint("header variants tried until Spectrum", tries);
        vm.roll(target + 1);
        vm.setBlockhash(target, chosen);
        c.reveal(id);
        assertTrue(LibString.contains(_json(r, id), '{"trait_type":"Tier","value":"Spectrum"}'));
    }

    /// LOW, continued: a miner holding a stock of solved locks knows every lock's fallback tier in advance
    /// and can keep the best one for a quiet period. Of the 200 fixture locks, counted by fallback tier.
    function test_audit_poc_stockOfLocksHasRareFallbacks() public {
        Renderer r = new Renderer(primes);
        uint256[6] memory count;
        uint256 best;
        uint256 bestTier;
        for (uint256 i = 0; i < locks.length; ++i) {
            uint256 t = _tier(keccak256(abi.encode(Lock.TAG_SEED_FALLBACK, locks[i].commit)));
            ++count[t];
            if (t > bestTier) {
                bestTier = t;
                best = i;
            }
        }
        for (uint256 t = 0; t < 6; ++t) {
            emit log_named_uint(string.concat("locks with fallback tier ", vm.toString(t)), count[t]);
        }
        assertGe(bestTier, 4, "no rare fallback in the stock");
        // mint that one (first mint, so its level is accepted after the idle wait) and let 8192 blocks pass
        Fix memory f = locks[best];
        vm.warp(vm.getBlockTimestamp() + 400_000);
        vm.roll(vm.getBlockNumber() + 1);
        if (240 * uint256(f.level) < c.currentLevel()) return; // cannot happen with START_BITS = 40
        uint256 id = _mintAs(f);
        vm.roll(vm.getBlockNumber() + 1 + 8192);
        c.reveal(id);
        string memory json = _json(r, id);
        assertTrue(LibString.contains(json, '{"trait_type":"Seed","value":"Fallback"}'));
        // FIXED in v1.2 (L-1): the stock is worthless. The lock whose fallback seed draws the rare tier renders
        // Slate, and so does every other lock of the stock.
        assertFalse(
            LibString.contains(json, '"value":"Spectrum"') || LibString.contains(json, '"value":"Cobalt"'),
            "L-1: the predicted rare tier is rendered"
        );
        assertTrue(LibString.contains(json, '{"trait_type":"Tier","value":"Slate"}'), "L-1: fallback is not Slate");
        for (uint256 i = 0; i < locks.length; i += 7) {
            IRenderer.TokenData memory d = IRenderer.TokenData({
                tokenId: i + 1,
                seed: keccak256(abi.encode(Lock.TAG_SEED_FALLBACK, locks[i].commit)),
                revealed: true,
                fallbackSeed: true,
                level: locks[i].level,
                epoch: 0,
                mintedAt: 1800000000,
                mintBlock: 25180000
            });
            string memory uri = r.tokenURI(d);
            string memory j = string(Base64.decode(LibString.slice(uri, 29)));
            assertTrue(LibString.contains(j, '{"trait_type":"Tier","value":"Slate"}'), "L-1: a stocked lock keeps a tier");
        }
    }
}
