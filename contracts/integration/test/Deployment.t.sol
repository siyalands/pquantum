// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Deploy} from "../script/Deploy.s.sol";
import {ICollectionLike, IHookLike} from "../src/Interfaces.sol";
import {Fixture} from "./utils/Fixture.sol";

/// @notice The deployment procedure of SPEC 27 as changed in v1.2: the post-broadcast verification against
///         chain state (`Deployer._verifyDeployed`, the body of `script/Deploy.s.sol --sig "verify()"`), and
///         `MINT_START` as a required parameter on chain id 1 that must lie in the future.
abstract contract DeploymentChecks is Fixture {
    function verifyDeployed(Config memory c, Deployment memory d) external {
        _verifyDeployed(c, d);
    }

    /// @dev As the script runs it: a simulation on top of chain state, nothing of which is kept (the probes of
    ///      points 8 and 9 move the simulated clock and send simulated transactions).
    function _verified(Config memory c, Deployment memory d) internal {
        uint256 snap = vm.snapshotState();
        this.verifyDeployed(c, d);
        vm.revertToState(snap);
    }

    function _refused(Config memory c, Deployment memory d, string memory why) internal {
        uint256 snap = vm.snapshotState();
        try this.verifyDeployed(c, d) {
            fail(why);
        } catch (bytes memory reason) {
            assertEq(bytes4(reason), CheckFailed.selector, why);
        }
        vm.revertToState(snap);
    }

    /// @dev The fixture deployed through `_execute`; `dep` is what the manifest records. Verified before
    ///      MINT_START (every point, including "nothing minted yet" and the probes), at MINT_START, and after
    ///      real mints (the points about the fresh state are skipped, the wiring ones are not).
    function test_verify_passesAgainstTheDeployedState() public {
        _mintTo(3);
        _verified(cfg, dep);
        assertEq(collection.totalMinted(), 3);
        _checkBooks();
    }

    function test_verify_passesBeforeAndAtMintStart() public {
        _verified(cfg, dep);
        vm.warp(cfg.mintStart - 600);
        _verified(cfg, dep);
        assertEq(collection.totalMinted(), 0);
        assertFalse(hook.launched());
    }

    /// @dev A manifest that does not describe what is on chain is refused, field by field.
    function test_verify_refusesAManifestThatDoesNotFitTheChain() public {
        vm.warp(cfg.mintStart - 600);
        Deployment memory d = dep;
        d.hookSalt = bytes32(uint256(dep.hookSalt) + 1);
        _refused(cfg, d, "another salt");

        d = dep;
        d.hookInitCodeHash = keccak256("other init code");
        _refused(cfg, d, "another init code hash");

        d = dep;
        d.collectionCreationCodeHash = keccak256("other build");
        _refused(cfg, d, "another build of the collection");

        d = dep;
        d.collection = dep.token;
        _refused(cfg, d, "collection swapped");

        d = dep;
        d.deployer = mallory;
        _refused(cfg, d, "another deployer");

        d = dep;
        d.firstNonce = dep.firstNonce + 5;
        _refused(cfg, d, "another nonce plan");

        d = dep;
        d.renderer = address(0xdead);
        _refused(cfg, d, "renderer without code");

        // the configuration is part of the hook's init code: another project address is another hook
        Config memory c = cfg;
        c.project = mallory;
        _refused(c, dep, "another project address");
        c = cfg;
        c.mintStart = cfg.mintStart + 1;
        _refused(c, dep, "another MINT_START");
        c = cfg;
        c.startBits = cfg.startBits + 1;
        _refused(c, dep, "another START_BITS");

        _verified(cfg, dep);
    }

    /// @dev Anybody can send ETH to the hook between the broadcast and the verification. That must not make
    ///      the verification fail (it would be a free way to block the procedure): on chain the hook's books
    ///      are checked for consistency, not for being empty. A mint before MINT_START is impossible, and the
    ///      "nothing minted yet" points are checked for as long as MINT_START lies ahead.
    function test_verify_toleratesEthSentToTheHookMeanwhile() public {
        vm.warp(cfg.mintStart - 600);
        _gift(alice, 1 ether);
        assertEq(hook.launchReserve(), 0.75 ether);
        _verified(cfg, dep);
        // the strict form used on the simulation, where nobody else can have acted, does refuse it
        try this.strictChecklist() {
            fail("the simulation checklist accepted a funded hook");
        } catch (bytes memory reason) {
            assertEq(bytes4(reason), CheckFailed.selector);
        }
    }

    function strictChecklist() external {
        _checklist(cfg, dep);
    }

    /// @dev v1.2 surface, read from the deployed code: the lazy-opening constant is gone, the credit ledger is
    ///      there and empty.
    function test_verify_deployedSurfaceIsV12() public view {
        (bool ok,) = dep.hook.staticcall(abi.encodeWithSignature("OPEN_GAS_FLOOR()"));
        assertFalse(ok, "OPEN_GAS_FLOOR() still answers");
        assertEq(collection.totalOwed(), 0);
        assertEq(collection.owed(address(this)), 0);
        assertFalse(hook.launched());
    }
}

contract LocalMainnetContractsDeploymentTest is DeploymentChecks {
    function _env() internal override returns (bool) {
        return _localEnv(CHAIN_MAINNET, false);
    }

    function runScript(Deploy script) external {
        script.run();
    }

    /// @dev Chain id 1: `run()` stops before anything else when MINT_START is missing or not in the future, and refuses the relative
    ///      MINT_START_DELAY. (DRY_RUN, so no key is involved; the environment variables set here are read by
    ///      no other test.)
    function test_script_mainnetRequiresAnExplicitMintStart() public {
        if (vm.envExists("MINT_START") || vm.envExists("MINT_START_DELAY")) return; // not this test's to unset
        Deploy script = new Deploy();
        vm.setEnv("DRY_RUN", "true");
        vm.setEnv("DEPLOYER", vm.toString(D));
        vm.setEnv("PROJECT", vm.toString(project));
        assertEq(block.chainid, 1);
        vm.expectRevert(bytes("chain id 1: MINT_START must be set explicitly (unix time)"));
        script.run();

        // MINT_START must be in the future. One test function on purpose: the environment belongs to the whole
        // process and cannot be unset, so the steps must not run in parallel.
        string memory past = "chain id 1: MINT_START must be in the future (unix time)";
        vm.setEnv("MINT_START", vm.toString(block.timestamp - 1));
        vm.expectRevert(bytes(past));
        script.run();
        vm.setEnv("MINT_START", vm.toString(block.timestamp));
        vm.expectRevert(bytes(past));
        script.run();
        vm.setEnv("MINT_START", "18446744073709551616"); // 2^64
        vm.expectRevert(bytes("chain id 1: MINT_START does not fit 64 bits"));
        script.run();
        // one second ahead is accepted: the script goes on to the next check, which on this local layer is the
        // missing mainnet PoolManager (the layer builds its own at another address)
        vm.setEnv("MINT_START", vm.toString(block.timestamp + 1));
        vm.expectRevert(abi.encodeWithSelector(CheckFailed.selector, "config: POOL_MANAGER has no code"));
        script.run();
    }
}

contract LocalTestnetVariantsDeploymentTest is DeploymentChecks {
    function _env() internal override returns (bool) {
        return _localEnv(CHAIN_SEPOLIA, true);
    }
}

/// @notice The same verification against the real externals (see test/Fork.t.sol; the names carry
///         `MainnetForkTest` / `SepoliaForkTest` so that tools/fork-test.sh runs them with the fork layers).
contract MainnetForkTestDeployment is DeploymentChecks {
    function _env() internal override returns (bool) {
        return _forkEnv("MAINNET_RPC_URL", "MAINNET_FORK_BLOCK", CHAIN_MAINNET, false);
    }
}

contract SepoliaForkTestDeployment is DeploymentChecks {
    function _env() internal override returns (bool) {
        return _forkEnv("SEPOLIA_RPC_URL", "SEPOLIA_FORK_BLOCK", CHAIN_SEPOLIA, true);
    }
}
