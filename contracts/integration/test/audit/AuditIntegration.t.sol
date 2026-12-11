// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ICollectionLike, IHookLike, ITokenLike} from "../../src/Interfaces.sol";
import {Fixture} from "../utils/Fixture.sol";

/// @notice Independent security-review tests (docs/AUDIT_MARKET.txt) over the REAL contracts wired together
///         (ownerless variants, chain id 1, local PoolManager built from v4-core v4.0.0).
contract AuditGateTest is Fixture {
    function _env() internal override returns (bool) {
        return _localEnv(CHAIN_MAINNET, false);
    }

    /// @notice M-1 regression (market review). The threshold mint through the real `Collection.mint`, for every
    ///         gas limit in a wide sweep: it fails as a whole, or it succeeds with the hook paid (never
    ///         deferred) and the pool CLOSED. Since v1.2 there is no lazy opening: no gas limit opens the pool,
    ///         no gas limit makes the mint more expensive (the old attempt burned up to 759k gas under
    ///         Glamsterdam rules when it could only fail), and `openPool()` alone opens the pool.
    function test_audit_gate_gasSweep_realCollection_noHalfState() public {
        _mintTo(GATE - 1);
        _advance(5000, 1);
        uint256 reserve = hook.launchReserve();
        uint256 toHook = 0.000006 ether * 504; // id 1016 is in epoch 6: N = createdBefore(6) = 504
        uint256 firstOk;
        uint256 minUsed = type(uint256).max;
        uint256 maxUsed;
        for (uint256 g = 150_000; g <= 3_000_000; g += 10_000) {
            uint256 snap = vm.snapshotState();
            (bool ok, uint256 id) = _tryMint(GATE - 1, g);
            assertFalse(hook.launched(), "M-1: a mint opened the pool");
            assertEq(_sqrtPrice(), 0, "no pool");
            assertEq(token.totalSupply(), 0, "no TOKEN");
            if (ok) {
                if (firstOk == 0) firstOk = g;
                assertEq(id, GATE);
                assertEq(collection.hookDue(), 0, "hook share deferred");
                assertEq(hook.launchReserve(), reserve + toHook * 3 / 4);
                if (lastMintGas < minUsed) minUsed = lastMintGas;
                if (lastMintGas > maxUsed) maxUsed = lastMintGas;
            } else {
                assertEq(firstOk, 0, "a larger gas limit failed after a smaller one succeeded");
                assertEq(collection.totalMinted(), GATE - 1);
                assertEq(hook.launchReserve(), reserve);
            }
            vm.revertToState(snap);
        }
        emit log_named_uint("lowest gas limit, mint 1016 succeeds", firstOk);
        emit log_named_uint("gas used by mint 1016, lowest over the sweep", minUsed);
        emit log_named_uint("gas used by mint 1016, highest over the sweep", maxUsed);
        assertGt(firstOk, 0);
        assertLt(maxUsed - minUsed, 2_000, "M-1: the gas used by the threshold mint depends on its gas limit");

        // the pool is opened by openPool(), by anyone, with the whole reserve
        _mintNext();
        _openPool();
        assertEq(hook.queue() + hook.launchEthUsed(), reserve + toHook * 3 / 4);
        assertGt(_liquidity(), 0);
        assertEq(token.launchSupply(), (reserve + toHook * 3 / 4) * 200_000);
        _checkBooks();
    }

    /// @notice Hook side of the collection boundary after the opening: mint pushes go to the queue 75/25, the
    ///         hook never calls the collection again (a push cannot re-open or re-enter anything).
    function test_audit_boundary_pushAfterOpening() public {
        _reachGate();
        assertTrue(hook.launched());
        uint256 q = hook.queue();
        uint256 due = hook.projectDue();
        uint256 minted = collection.totalMinted();
        _mintNext();
        uint256 toHook = 0.000006 ether * 1016; // first mint of epoch 7: N = 1016, nobody burned
        assertEq(collection.totalMinted(), minted + 1);
        assertEq(hook.queue() + hook.projectDue(), q + due + toHook);
        assertEq(hook.projectDue(), due + toHook / 4);
        assertEq(collection.hookDue(), 0);
        _checkBooks();
    }
}

/// @notice Deployment procedure (SPEC 27) under interference.
contract AuditDeployTest is Fixture {
    function _env() internal override returns (bool) {
        return _localEnv(CHAIN_MAINNET, false);
    }

    /// @dev No deployment in setUp: each test runs the procedure itself.
    function setUp() public override {
        _env();
        vm.txGasPrice(0);
        cfg.testnet = false;
        cfg.poolManager = manager;
        cfg.weth = weth;
        cfg.project = project;
        cfg.standIns = true;
        cfg.startBits = 40;
        cfg.launchBits = 40;
        cfg.mintStart = uint64(block.timestamp + 3600);
    }

    function executeAsDeployer(Plan memory p) external returns (Deployment memory d) {
        vm.startPrank(D);
        d = _execute(cfg, p);
        vm.stopPrank();
    }

    /// @notice The hook's CREATE2 transaction is public calldata to a public factory. A third party who sends
    ///         it first deploys the *same* hook at the *same* address (harmless for the wiring), but the
    ///         deployer's own transaction then fails (CREATE2 collision) and `Deployer._execute` refuses the
    ///         plan on a re-run. The remaining planned transactions would still have produced a correctly
    ///         wired system that passes the whole checklist: the procedure fails closed, at the price of one
    ///         wasted transaction and a fresh plan.
    function test_audit_deploy_frontRunHookCreate2() public {
        Plan memory p = _plan(cfg, D, vm.getNonce(D));
        assertEq(p.hook.code.length, 0);

        // the front-runner: same salt, same init code
        vm.prank(mallory);
        (bool ok, bytes memory ret) = CREATE2_DEPLOYER.call(abi.encodePacked(p.salt, p.hookInitCode));
        assertTrue(ok);
        assertEq(address(bytes20(ret)), p.hook);
        assertGt(p.hook.code.length, 0);

        // the deployer's own CREATE2 call now fails on chain ...
        vm.prank(D);
        (ok,) = CREATE2_DEPLOYER.call(abi.encodePacked(p.salt, p.hookInitCode));
        assertFalse(ok, "second CREATE2 of the same salt and init code must fail");

        // ... and the script refuses the plan
        try this.executeAsDeployer(p) {
            fail("the plan was executed over a front-run hook");
        } catch (bytes memory reason) {
            assertEq(bytes4(reason), CheckFailed.selector);
        }

        // What the front-runner deployed is exactly the planned hook: finishing the planned transactions by
        // hand gives the planned addresses and a deployment that passes the checklist.
        Deployment memory d;
        d.deployer = D;
        vm.startPrank(D);
        d.primes = _create(_primesInitCode(), "Primes");
        d.renderer = _create(_rendererInitCode(cfg, d.primes), "Renderer");
        vm.setNonce(D, uint64(p.hookNonce + 1)); // the failed CREATE2 call consumed the hook nonce
        d.hook = p.hook;
        d.token = _create(p.tokenInitCode, "Token");
        d.collection = _create(p.collectionInitCode, "Collection");
        vm.stopPrank();
        assertEq(d.primes, p.primes);
        assertEq(d.renderer, p.renderer);
        assertEq(d.token, p.token);
        assertEq(d.collection, p.collection);
        (d.rendererIsPlaceholder, d.rendererVectorsChecked) = _checkRenderer(cfg, d.renderer);
        _checklist(cfg, d);
    }

    /// @notice An abandoned hook (procedure stopped after the hook transaction) is inert: it can never open a
    ///         pool, and when the procedure is repeated from the same account the new contracts land at
    ///         addresses that do not complete the old hook's wiring.
    function test_audit_deploy_abandonedHookIsInert() public {
        Plan memory p1 = _plan(cfg, D, vm.getNonce(D));
        vm.startPrank(D);
        address primes = _create(_primesInitCode(), "Primes");
        address renderer = _create(_rendererInitCode(cfg, primes), "Renderer");
        (bool ok,) = CREATE2_DEPLOYER.call(abi.encodePacked(p1.salt, p1.hookInitCode));
        assertTrue(ok);
        vm.setNonce(D, uint64(p1.hookNonce + 1));
        vm.stopPrank();
        IHookLike old = IHookLike(p1.hook);

        // repeat from the same account, reusing Primes and Renderer (the documented way)
        cfg.primes = primes;
        cfg.renderer = renderer;
        Plan memory p2 = _plan(cfg, D, vm.getNonce(D));
        assertTrue(p2.hook != p1.hook);
        Deployment memory d = this.executeAsDeployer(p2);
        _checklist(cfg, d);

        // The new Token sits at the old hook's predicted COLLECTION address (CREATE(D, n+4) both times).
        assertEq(d.token, old.COLLECTION(), "nonce overlap: new Token == old hook's COLLECTION");
        // The old hook stays inert all the same: that address has no totalMinted(), never sends ETH, and the
        // old hook's TOKEN address (a nonce spent on a call) can never get code.
        assertEq(old.TOKEN().code.length, 0);
        vm.deal(address(this), 10 ether);
        (ok,) = address(old).call{value: 1 ether}("");
        assertTrue(ok);
        vm.expectRevert();
        old.openPool();
        assertFalse(old.launched());
        // the new token gives the old hook no rights
        assertEq(ITokenLike(d.token).HOOK(), d.hook);
        assertEq(ICollectionLike(d.collection).HOOK(), d.hook);
    }
}
