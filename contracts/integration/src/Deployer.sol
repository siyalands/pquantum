// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ICollectionLike, IHookLike, IPoolManagerLike, IRendererLike, ITokenLike, TokenData} from "./Interfaces.sol";
import {CommonBase} from "forge-std/Base.sol";

/// @title Deployer
/// @notice The deployment procedure of SPEC section 27, executable: address prediction, hook salt mining,
///         the five transactions in order with the check after each, and the post-deployment checklist.
///         Scripts run it under `vm.startBroadcast`, tests under `vm.startPrank`; it is the same code.
///
///         HOW THE ARTIFACTS ARE COMBINED. Nothing is compiled here. `contracts/core` is built with solc 0.8.35
///         (osaka, 200 runs) and `contracts/market` with solc 0.8.26 (cancun, 44 444 444 runs, the settings of
///         Uniswap v4-core); they cannot share one build. This contract reads the creation code of every
///         contract from the artifact its own project wrote (`../core/out`, `../market/out`, through
///         `vm.getCode` and the read-only `fs_permissions` of foundry.toml), appends the ABI-encoded constructor
///         arguments and deploys the result with CREATE (or through the CREATE2 deployer for the hook). The
///         bytecode that goes on chain is therefore exactly the bytecode each project's own tests ran on.
///         Both projects must have been built (`forge build` in each) before anything here runs.
abstract contract Deployer is CommonBase {
    // ------------------------------------------------------------------------------------------ constants

    /// @dev Canonical CREATE2 deployer (SPEC 27.3 step 4); calldata = salt ++ initCode, returns the address.
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    /// @dev EIP-2935 history contract; the collection reads old block hashes from it.
    address internal constant HISTORY_ADDRESS = 0x0000F90827F1C53a10cb7A02335B175320002935;
    bytes32 internal constant PRIMES_CODEHASH = 0xe0f16b1a85d22e366bfff0b46e3cc30e42e723c7a54ce761c67ee3b2b6240ef3;
    uint256 internal constant PRIMES_CODE_LENGTH = 6945;
    uint160 internal constant HOOK_FLAGS = 0x2ACC;
    uint160 internal constant FLAG_MASK = 0x3FFF;
    uint160 internal constant INIT_SQRT_PRICE_X96 = 0x1bf36ae31d6e461e24ca4ec9691;
    uint256 internal constant LAUNCH_PRICE = 0.000005 ether;
    uint256 internal constant TRADING_OPENS_AT = 1016;
    uint256 internal constant PRICE_EPOCH0 = 0.000069 ether;
    uint256 internal constant PRIME_54 = 0x2957b14c85a63f;

    // Final names (owner decision; SPEC 3.4).
    string internal constant TOKEN_NAME = "PQuantum";
    string internal constant TOKEN_SYMBOL = "PQ";
    string internal constant COLLECTION_NAME = "PQuantum";
    string internal constant COLLECTION_SYMBOL = "PQUANTUM";

    // Networks (SPEC 27.6). Uniswap addresses: developers.uniswap.org/contracts/v4/deployments, read 2026-12-11.
    uint256 internal constant CHAIN_MAINNET = 1;
    uint256 internal constant CHAIN_SEPOLIA = 11155111;
    uint256 internal constant CHAIN_ANVIL = 31337;
    address internal constant MAINNET_POOL_MANAGER = 0x000000000004444c5dc75cB358380D2e3dE08A90;
    address internal constant MAINNET_WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
    address internal constant SEPOLIA_POOL_MANAGER = 0xE03A1074c86CFeDd5C142C4F04F1a1536e203543;
    address internal constant SEPOLIA_WETH = 0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14;

    // Artifacts, relative to this project's root.
    string internal constant ART_COLLECTION = "../core/out/Collection.sol/Collection.json";
    string internal constant ART_TESTNET_COLLECTION = "../core/out/TestnetCollection.sol/TestnetCollection.json";
    string internal constant ART_RENDERER = "../core/out/Renderer.sol/Renderer.json";
    string internal constant ART_PLACEHOLDER_RENDERER = "../core/out/PlaceholderRenderer.sol/PlaceholderRenderer.json";
    string internal constant ART_TOKEN = "../market/out/Token.sol/Token.json";
    string internal constant ART_HOOK = "../market/out/Hook.sol/Hook.json";
    string internal constant ART_TESTNET_HOOK = "../market/out/TestnetHook.sol/TestnetHook.json";
    string internal constant ART_POOL_MANAGER = "../market/out/PoolManager.sol/PoolManager.json";
    string internal constant PRIMES_BIN = "../core/data/primes.bin";
    /// @dev Reference outputs of the renderer, computed by the JS reference (art/terminal/generator.js) and
    ///      committed in contracts/core; the entries listed under `samples` are checked on the deployed renderer.
    string internal constant RENDERER_VECTORS = "../core/test/fixtures/renderer.json";

    // ------------------------------------------------------------------------------------------ types

    struct Config {
        /// true: TestnetCollection / TestnetHook (sweepable, refuse chain id 1); false: the ownerless contracts.
        bool testnet;
        address poolManager;
        address weth;
        address project;
        /// testnet variants only; must be zero for the ownerless contracts
        address sweeper;
        uint16 startBits;
        uint16 launchBits;
        uint64 mintStart;
        /// an already deployed Primes contract to reuse, or zero to deploy one (transaction 1)
        address primes;
        /// an already deployed renderer to use, or zero to deploy one (transaction 2): the real `Renderer` of
        /// contracts/core, with the Primes address as its constructor argument
        address renderer;
        /// TESTNETS ONLY, and only when asked for explicitly: use `PlaceholderRenderer` (which refuses chain id 1)
        /// instead of the real renderer, either deployed here or already at `renderer`
        bool placeholderRenderer;
        /// LOCAL CHAINS ONLY (anvil, chain id 31337, and the local test layers): the PoolManager and WETH are
        /// stand-ins and the EIP-2935 history contract may be missing, so checklist point 4 is not applied.
        /// The deploy script sets this on chain id 31337 and nowhere else.
        bool standIns;
    }

    /// @dev Everything known before the first transaction (SPEC 27.3 step 3, done first because it needs no
    ///      transaction): the nonce plan, the predicted addresses, the hook init code and its mined salt.
    struct Plan {
        address deployer;
        uint256 firstNonce;
        uint256 hookNonce;
        address primes;
        address renderer;
        address hook;
        address token;
        address collection;
        bytes32 salt;
        bytes hookInitCode;
        bytes tokenInitCode;
        bytes collectionInitCode;
    }

    struct Deployment {
        address deployer;
        uint256 firstNonce;
        uint256 blockNumber;
        address primes;
        address renderer;
        address hook;
        address token;
        address collection;
        bytes32 hookSalt;
        bytes32 hookInitCodeHash;
        bytes32 hookCreationCodeHash;
        bytes32 tokenCreationCodeHash;
        bytes32 collectionCreationCodeHash;
        /// zero when an already deployed renderer was used
        bytes32 rendererCreationCodeHash;
        bool rendererIsPlaceholder;
        /// how many reference outputs the renderer reproduced (0 for the placeholder)
        uint256 rendererVectorsChecked;
    }

    error DeployFailed(string what);
    error CheckFailed(string what);

    function _require(bool ok, string memory what) internal pure {
        if (!ok) revert CheckFailed(what);
    }

    // ------------------------------------------------------------------------------------------ artifacts

    function _hookArtifact(Config memory cfg) internal pure returns (string memory) {
        return cfg.testnet ? ART_TESTNET_HOOK : ART_HOOK;
    }

    function _collectionArtifact(Config memory cfg) internal pure returns (string memory) {
        return cfg.testnet ? ART_TESTNET_COLLECTION : ART_COLLECTION;
    }

    /// @dev Init code of Primes: `PUSH2 6945, DUP1, PUSH1 10, PUSH0, CODECOPY, PUSH0, RETURN` followed by the
    ///      runtime code `0x00 || primes.bin` (SPEC 4.3, 27.3 step 1).
    function _primesInitCode() internal view returns (bytes memory) {
        bytes memory table = vm.readFileBinary(PRIMES_BIN);
        require(table.length == PRIMES_CODE_LENGTH - 1, "primes.bin: wrong length");
        return abi.encodePacked(hex"611b2180600a5f395ff3", hex"00", table);
    }

    /// @dev The real renderer takes the Primes address; the placeholder takes nothing.
    function _rendererInitCode(Config memory cfg, address primes) internal view returns (bytes memory) {
        if (cfg.placeholderRenderer) return vm.getCode(ART_PLACEHOLDER_RENDERER);
        return abi.encodePacked(vm.getCode(ART_RENDERER), abi.encode(primes));
    }

    function _isPlaceholderRenderer(address renderer) internal view returns (bool) {
        (bool ok, bytes memory ret) = renderer.staticcall(abi.encodeWithSignature("IS_PLACEHOLDER()"));
        return ok && ret.length == 32 && abi.decode(ret, (bool));
    }

    /// @notice SPEC 27.3 step 2 and 27.5 point 1 for the renderer. The placeholder is accepted only on a testnet
    ///         and only with the explicit flag. Anything else must be the real renderer: runtime code equal to
    ///         the artifact of contracts/core, reading its primes from a genuine prime table, and reproducing
    ///         the JS reference byte for byte on the sample vectors (sealed and revealed, every tier) and for
    ///         `contractURI`. Returns the number of vectors compared.
    function _checkRenderer(Config memory cfg, address renderer)
        internal
        view
        returns (bool placeholder, uint256 checked)
    {
        _require(renderer.code.length != 0, "renderer: no code");
        if (_isPlaceholderRenderer(renderer)) {
            _require(cfg.testnet && block.chainid != CHAIN_MAINNET, "renderer: the placeholder is for testnets only");
            _require(cfg.placeholderRenderer, "renderer: this is the testnet placeholder; ask for it explicitly");
            return (true, 0);
        }
        _require(!cfg.placeholderRenderer, "renderer: the placeholder was asked for, this is not it");
        _require(_runtimeMatchesArtifact(renderer, ART_RENDERER), "renderer: runtime code is not the artifact");
        _require(IRendererLike(renderer).PRIMES().codehash == PRIMES_CODEHASH, "renderer: PRIMES code hash");

        string memory json = vm.readFile(RENDERER_VECTORS);
        _require(
            keccak256(bytes(IRendererLike(renderer).contractURI()))
                == keccak256(bytes(vm.parseJsonString(json, ".contractURI"))),
            "renderer: contractURI differs from the JS reference"
        );
        uint256[] memory samples = vm.parseJsonUintArray(json, ".samples");
        bool sealedSeen;
        bool revealedSeen;
        for (uint256 i = 0; i < samples.length; ++i) {
            string memory at = string.concat("[", vm.toString(samples[i]), "]");
            TokenData memory t = TokenData({
                tokenId: vm.parseJsonUint(json, string.concat(".tokenId", at)),
                seed: vm.parseJsonBytes32(json, string.concat(".seed", at)),
                revealed: vm.parseJsonBool(json, string.concat(".revealed", at)),
                fallbackSeed: vm.parseJsonBool(json, string.concat(".fallbackSeed", at)),
                level: uint16(vm.parseJsonUint(json, string.concat(".level", at))),
                epoch: uint16(vm.parseJsonUint(json, string.concat(".epoch", at))),
                mintedAt: uint64(vm.parseJsonUint(json, string.concat(".mintedAt", at))),
                mintBlock: uint64(vm.parseJsonUint(json, string.concat(".mintBlock", at)))
            });
            _require(
                sha256(bytes(IRendererLike(renderer).tokenURI(t)))
                    == vm.parseJsonBytes32(json, string.concat(".uriHash", at)),
                "renderer: tokenURI differs from the JS reference"
            );
            if (t.revealed) revealedSeen = true;
            else sealedSeen = true;
        }
        _require(sealedSeen && revealedSeen, "renderer: the samples must hold a sealed and a revealed token");
        return (false, samples.length);
    }

    function _hookInitCode(Config memory cfg, address tokenPred, address collectionPred)
        internal
        view
        returns (bytes memory)
    {
        bytes memory creation = vm.getCode(_hookArtifact(cfg));
        if (cfg.testnet) {
            return abi.encodePacked(
                creation, abi.encode(cfg.poolManager, tokenPred, collectionPred, cfg.weth, cfg.project, cfg.sweeper)
            );
        }
        return abi.encodePacked(creation, abi.encode(cfg.poolManager, tokenPred, collectionPred, cfg.weth, cfg.project));
    }

    function _tokenInitCode(address hook, address collectionPred) internal view returns (bytes memory) {
        return abi.encodePacked(vm.getCode(ART_TOKEN), abi.encode(TOKEN_NAME, TOKEN_SYMBOL, hook, collectionPred));
    }

    function _collectionInitCode(Config memory cfg, address primes, address renderer, address token, address hook)
        internal
        view
        returns (bytes memory)
    {
        bytes memory creation = vm.getCode(_collectionArtifact(cfg));
        if (cfg.testnet) {
            return abi.encodePacked(
                creation,
                abi.encode(
                    COLLECTION_NAME,
                    COLLECTION_SYMBOL,
                    primes,
                    renderer,
                    token,
                    hook,
                    cfg.startBits,
                    cfg.launchBits,
                    cfg.mintStart,
                    cfg.sweeper
                )
            );
        }
        return abi.encodePacked(
            creation,
            abi.encode(
                COLLECTION_NAME,
                COLLECTION_SYMBOL,
                primes,
                renderer,
                token,
                hook,
                cfg.startBits,
                cfg.launchBits,
                cfg.mintStart
            )
        );
    }

    // ------------------------------------------------------------------------------------------ salt mining

    /// @notice SPEC 27.4: the first salt 0, 1, 2, ... whose CREATE2 address carries exactly the hook's flag bits.
    function _mineSalt(bytes32 initCodeHash) internal pure returns (address hook, bytes32 salt) {
        bytes memory buffer = abi.encodePacked(bytes1(0xff), CREATE2_DEPLOYER, bytes32(0), initCodeHash);
        unchecked {
            for (uint256 i = 0; i < 2_000_000; ++i) {
                bytes32 digest;
                assembly ("memory-safe") {
                    mstore(add(buffer, 0x35), i)
                    digest := keccak256(add(buffer, 0x20), 85)
                }
                if (uint160(uint256(digest)) & FLAG_MASK == HOOK_FLAGS) {
                    return (address(uint160(uint256(digest))), bytes32(i));
                }
            }
        }
        revert DeployFailed("no salt found");
    }

    // ------------------------------------------------------------------------------------------ plan

    function _checkConfig(Config memory cfg) internal view {
        _require(cfg.poolManager.code.length != 0, "config: POOL_MANAGER has no code");
        _require(cfg.weth.code.length != 0, "config: WETH has no code");
        _require(CREATE2_DEPLOYER.code.length != 0, "config: the CREATE2 deployer has no code on this chain");
        _require(cfg.project != address(0), "config: PROJECT is zero");
        _require(cfg.mintStart >= block.timestamp, "config: MINT_START is in the past");
        _require(40 <= cfg.startBits && cfg.startBits <= cfg.launchBits && cfg.launchBits <= 256, "config: bits");
        if (cfg.testnet) {
            _require(block.chainid != CHAIN_MAINNET, "config: testnet variants on chain id 1");
            _require(cfg.sweeper != address(0), "config: SWEEPER is zero");
        } else {
            _require(cfg.sweeper == address(0), "config: the ownerless contracts have no sweeper");
        }
        if (cfg.primes != address(0)) _require(cfg.primes.codehash == PRIMES_CODEHASH, "config: PRIMES code hash");
        if (cfg.renderer != address(0)) _require(cfg.renderer.code.length != 0, "config: RENDERER has no code");
        if (cfg.placeholderRenderer) _require(cfg.testnet, "config: the placeholder renderer is for testnets only");
    }

    /// @notice SPEC 27.2 / 27.3 step 3. `nonce` is the deployer's next nonce. Transactions, in order:
    ///         Primes (unless reused), Renderer (unless reused; one contract, real or placeholder), Hook (a call
    ///         to the CREATE2 deployer), Token, Collection. The two predictions depend only on the deployer and the nonces, so the hook's init
    ///         code, which contains them, can be built and its salt mined before anything is sent.
    function _plan(Config memory cfg, address deployer, uint256 nonce) internal view returns (Plan memory p) {
        p.deployer = deployer;
        p.firstNonce = nonce;
        if (cfg.primes == address(0)) p.primes = vm.computeCreateAddress(deployer, nonce++);
        else p.primes = cfg.primes;
        if (cfg.renderer == address(0)) p.renderer = vm.computeCreateAddress(deployer, nonce++);
        else p.renderer = cfg.renderer;
        p.hookNonce = nonce;
        p.token = vm.computeCreateAddress(deployer, nonce + 1);
        p.collection = vm.computeCreateAddress(deployer, nonce + 2);
        p.hookInitCode = _hookInitCode(cfg, p.token, p.collection);
        (p.hook, p.salt) = _mineSalt(keccak256(p.hookInitCode));
        p.tokenInitCode = _tokenInitCode(p.hook, p.collection);
        p.collectionInitCode = _collectionInitCode(cfg, p.primes, p.renderer, p.token, p.hook);
    }

    // ------------------------------------------------------------------------------------------ transactions

    function _create(bytes memory initCode, string memory what) internal returns (address deployed) {
        assembly ("memory-safe") {
            deployed := create(0, add(initCode, 0x20), mload(initCode))
        }
        if (deployed == address(0)) revert DeployFailed(what);
    }

    /// @notice SPEC 27.3, transactions 1 to 6 with the check after each one. The caller must have made the
    ///         deployer the sender of this contract's calls and creates (`vm.startBroadcast` or
    ///         `vm.startPrank`) and must send nothing else from the deployer in between.
    function _execute(Config memory cfg, Plan memory p) internal returns (Deployment memory d) {
        d.deployer = p.deployer;
        d.firstNonce = p.firstNonce;
        d.hookSalt = p.salt;
        d.hookInitCodeHash = keccak256(p.hookInitCode);
        d.hookCreationCodeHash = keccak256(vm.getCode(_hookArtifact(cfg)));
        d.tokenCreationCodeHash = keccak256(vm.getCode(ART_TOKEN));
        d.collectionCreationCodeHash = keccak256(vm.getCode(_collectionArtifact(cfg)));
        _require(p.hook.code.length == 0, "plan: the hook address already has code");
        _require(p.token.code.length == 0 && p.collection.code.length == 0, "plan: a predicted address has code");

        // 1. Primes
        if (cfg.primes == address(0)) {
            d.primes = _create(_primesInitCode(), "Primes");
            _require(d.primes == p.primes, "step 1: Primes address");
        } else {
            d.primes = cfg.primes;
        }
        _require(d.primes.codehash == PRIMES_CODEHASH, "step 1: Primes code hash");
        _require(d.primes.code.length == PRIMES_CODE_LENGTH, "step 1: Primes code length");

        // 2. Renderer: the real one unless the placeholder was asked for; its output is compared with the JS
        //    reference before anything that depends on it is sent
        if (cfg.renderer == address(0)) {
            bytes memory rendererInit = _rendererInitCode(cfg, d.primes);
            d.rendererCreationCodeHash =
                keccak256(vm.getCode(cfg.placeholderRenderer ? ART_PLACEHOLDER_RENDERER : ART_RENDERER));
            d.renderer = _create(rendererInit, "Renderer");
            _require(d.renderer == p.renderer, "step 2: Renderer address");
        } else {
            d.renderer = cfg.renderer;
        }
        (d.rendererIsPlaceholder, d.rendererVectorsChecked) = _checkRenderer(cfg, d.renderer);

        // 3. (off-chain, already in the plan) 4. Hook through the CREATE2 deployer
        _require(vm.getNonce(p.deployer) == p.hookNonce, "step 4: deployer nonce differs from the plan");
        (bool ok, bytes memory ret) = CREATE2_DEPLOYER.call(abi.encodePacked(p.salt, p.hookInitCode));
        if (!ok || ret.length != 20) revert DeployFailed("Hook (CREATE2)");
        d.hook = address(bytes20(ret));
        // On chain this call is a transaction and consumes the hook nonce. A pranked call in a test does not,
        // so the nonce is advanced by hand there; under broadcast forge has already done it.
        if (vm.getNonce(p.deployer) == p.hookNonce) vm.setNonce(p.deployer, uint64(p.hookNonce + 1));
        _require(d.hook == p.hook, "step 4: Hook address");
        _require(uint160(d.hook) & FLAG_MASK == HOOK_FLAGS, "step 4: hook flag bits");
        _require(d.hook.code.length != 0, "step 4: Hook has no code");
        IHookLike hook = IHookLike(d.hook);
        _require(hook.TOKEN() == p.token && hook.COLLECTION() == p.collection, "step 4: Hook predictions");
        _require(hook.PROJECT() == cfg.project && hook.WETH() == cfg.weth, "step 4: Hook PROJECT / WETH");
        _require(hook.POOL_MANAGER() == cfg.poolManager, "step 4: Hook POOL_MANAGER");
        _require(hook.CAP_DIVISOR() == 125 && hook.LAUNCH_PRICE() == LAUNCH_PRICE, "step 4: Hook constants");
        _require(hook.INIT_SQRT_PRICE_X96() == INIT_SQRT_PRICE_X96, "step 4: Hook opening price");

        // 5. Token
        d.token = _create(p.tokenInitCode, "Token");
        _require(d.token == p.token, "step 5: Token address");
        _require(ITokenLike(d.token).totalSupply() == 0, "step 5: Token supply");
        _require(!ITokenLike(d.token).launchMinted(), "step 5: Token launch flag");

        // 6. Collection
        d.collection = _create(p.collectionInitCode, "Collection");
        _require(d.collection == p.collection, "step 6: Collection address");
        d.blockNumber = block.number;
    }

    // ------------------------------------------------------------------------------------------ checklist

    function _contains(bytes memory code, bytes4 needle) internal pure returns (bool) {
        for (uint256 i = 0; i + 4 <= code.length; ++i) {
            if (
                code[i] == needle[0] && code[i + 1] == needle[1] && code[i + 2] == needle[2] && code[i + 3] == needle[3]
            ) return true;
        }
        return false;
    }

    /// @notice The runtime code at `target` is the artifact's runtime code. Immutables are zero in the artifact
    ///         and filled in on chain, so the bytes at the artifact's `immutableReferences` are skipped (each
    ///         immutable is checked through its getter in the wiring part of the checklist); every other byte
    ///         must be equal.
    function _runtimeMatchesArtifact(address target, string memory artifact) internal view returns (bool) {
        string memory json = vm.readFile(artifact);
        bytes memory expected = vm.parseJsonBytes(json, ".deployedBytecode.object");
        bytes memory actual = target.code;
        if (expected.length != actual.length || actual.length == 0) return false;
        string[] memory ids = vm.parseJsonKeys(json, ".deployedBytecode.immutableReferences");
        for (uint256 i = 0; i < ids.length; ++i) {
            string memory base = string.concat(".deployedBytecode.immutableReferences['", ids[i], "']");
            for (uint256 j = 0; vm.keyExistsJson(json, string.concat(base, "[", vm.toString(j), "]")); ++j) {
                string memory item = string.concat(base, "[", vm.toString(j), "]");
                uint256 start = vm.parseJsonUint(json, string.concat(item, ".start"));
                uint256 length = vm.parseJsonUint(json, string.concat(item, ".length"));
                for (uint256 k = start; k < start + length; ++k) {
                    actual[k] = expected[k];
                }
            }
        }
        return keccak256(actual) == keccak256(expected);
    }

    /// @dev `StateLibrary.getSlot0`: pools live in mapping slot 6 of the PoolManager; slot0's low 160 bits are
    ///      the sqrt price.
    function _poolSqrtPrice(address poolManager, bytes32 poolId) internal view returns (uint160) {
        bytes32 stateSlot = keccak256(abi.encodePacked(poolId, uint256(6)));
        return uint160(uint256(IPoolManagerLike(poolManager).extsload(stateSlot)));
    }

    function _poolLiquidity(address poolManager, bytes32 poolId) internal view returns (uint128) {
        bytes32 stateSlot = keccak256(abi.encodePacked(poolId, uint256(6)));
        return uint128(uint256(IPoolManagerLike(poolManager).extsload(bytes32(uint256(stateSlot) + 3))));
    }

    function _poolId(address token, address hook) internal pure returns (bytes32) {
        return keccak256(abi.encode(address(0), token, uint24(0), int24(60), hook));
    }

    /// @notice SPEC 27.5 on the script's own simulation, before anything is sent: see the three-argument form.
    function _checklist(Config memory cfg, Deployment memory d) internal {
        _checklist(cfg, d, false);
    }

    /// @notice SPEC 27.5, every point that can be checked from inside the EVM, as assertions. Not covered here,
    ///         by nature: explorer source verification (point 1, second half) and the comparison with the
    ///         miner's own lock derivation (point 7).
    /// @param onChain false: the script's simulation of a fresh deployment, where every bucket of the hook is
    ///        exactly zero. true: the deployed contracts, read back from the chain after the broadcast
    ///        (`Deploy.verify()`). Two points then allow for what the outside world may already have done:
    ///        anyone can send the hook ETH (point 6 asks for `balance >= launchReserve + projectDue` and nothing
    ///        spent, instead of empty buckets), and after `MINT_START` mints may exist (the "nothing minted yet"
    ///        part of point 5 is checked only before `MINT_START`). Everything else is identical.
    function _checklist(Config memory cfg, Deployment memory d, bool onChain) internal {
        ICollectionLike collection = ICollectionLike(d.collection);
        IHookLike hook = IHookLike(d.hook);
        ITokenLike token = ITokenLike(d.token);

        // 1. Code
        _require(d.primes.codehash == PRIMES_CODEHASH, "1: Primes code hash");
        _require(d.primes.code.length == PRIMES_CODE_LENGTH, "1: Primes code length");
        _require(_runtimeMatchesArtifact(d.hook, _hookArtifact(cfg)), "1: Hook runtime code is not the artifact");
        _require(_runtimeMatchesArtifact(d.token, ART_TOKEN), "1: Token runtime code is not the artifact");
        _require(
            _runtimeMatchesArtifact(d.collection, _collectionArtifact(cfg)),
            "1: Collection runtime code is not the artifact"
        );
        (bool placeholder, uint256 vectors) = _checkRenderer(cfg, d.renderer);
        _require(placeholder == d.rendererIsPlaceholder && vectors == d.rendererVectorsChecked, "1: Renderer");
        if (!cfg.testnet) _require(!placeholder && vectors != 0, "1: the ownerless contracts need the real renderer");

        // 2. Admin surface: none in the ownerless contracts; exactly the sweep in the testnet variants
        bytes4 sweepSel = bytes4(keccak256("sweep()"));
        bytes4 sweeperSel = bytes4(keccak256("SWEEPER()"));
        bool hookHasSweep = _contains(d.hook.code, sweepSel) || _contains(d.hook.code, sweeperSel);
        bool collectionHasSweep = _contains(d.collection.code, sweepSel) || _contains(d.collection.code, sweeperSel);
        if (cfg.testnet) {
            _require(block.chainid != CHAIN_MAINNET, "2: testnet variants on chain id 1");
            _require(hookHasSweep && collectionHasSweep, "2: testnet variants expected");
            _require(hook.SWEEPER() == cfg.sweeper && collection.SWEEPER() == cfg.sweeper, "2: SWEEPER");
        } else {
            _require(!hookHasSweep && !collectionHasSweep, "2: sweep code in an ownerless contract");
            string[10] memory ownerSigs = [
                "removeLiquidity(int24,int24,uint128)",
                "withdrawQueue(address,uint256)",
                "setFee(uint16)",
                "setShift(uint16)",
                "setCap(uint256)",
                "setDevBps(uint16)",
                "setCollection(address)",
                "addLiquidity()",
                "createPool(int24,uint160)",
                "owner()"
            ];
            bytes memory hookCode = d.hook.code;
            for (uint256 i = 0; i < ownerSigs.length; ++i) {
                _require(!_contains(hookCode, bytes4(keccak256(bytes(ownerSigs[i])))), "2: owner selector in Hook");
            }
        }
        _require(!_contains(d.token.code, sweepSel), "2: sweep code in Token");

        // 3. Wiring
        _require(hook.TOKEN() == d.token && hook.COLLECTION() == d.collection, "3: Hook wiring");
        _require(hook.POOL_MANAGER() == cfg.poolManager && hook.WETH() == cfg.weth, "3: Hook externals");
        _require(hook.PROJECT() == cfg.project, "3: Hook PROJECT");
        _require(token.HOOK() == d.hook && token.COLLECTION() == d.collection, "3: Token wiring");
        _require(collection.HOOK() == d.hook && collection.TOKEN() == d.token, "3: Collection wiring");
        _require(collection.PRIMES() == d.primes && collection.RENDERER() == d.renderer, "3: Collection data");
        _require(uint160(d.hook) & FLAG_MASK == HOOK_FLAGS, "3: hook flag bits");
        (address receiver, uint256 royalty) = collection.royaltyInfo(1, 10_000);
        _require(receiver == d.hook && royalty == 500, "3: royaltyInfo");
        _require(keccak256(bytes(token.name())) == keccak256(bytes(TOKEN_NAME)), "3: token name");
        _require(keccak256(bytes(token.symbol())) == keccak256(bytes(TOKEN_SYMBOL)), "3: token symbol");
        _require(keccak256(bytes(collection.name())) == keccak256(bytes(COLLECTION_NAME)), "3: collection name");
        _require(keccak256(bytes(collection.symbol())) == keccak256(bytes(COLLECTION_SYMBOL)), "3: collection symbol");
        (address c0, address c1, uint24 fee, int24 spacing, address hooks) = hook.poolKey();
        _require(c0 == address(0) && c1 == d.token && fee == 0 && spacing == 60 && hooks == d.hook, "3: pool key");

        // 4. External addresses
        _require(cfg.poolManager.code.length != 0 && cfg.weth.code.length != 0, "4: PoolManager / WETH code");
        if (cfg.standIns) {
            // local test chain
        } else if (block.chainid == CHAIN_MAINNET) {
            _require(cfg.poolManager == MAINNET_POOL_MANAGER && cfg.weth == MAINNET_WETH, "4: mainnet addresses");
        } else if (block.chainid == CHAIN_SEPOLIA) {
            _require(cfg.poolManager == SEPOLIA_POOL_MANAGER && cfg.weth == SEPOLIA_WETH, "4: Sepolia addresses");
        }
        if (!cfg.standIns) _require(HISTORY_ADDRESS.code.length != 0, "4: EIP-2935 history contract has no code");

        // 5. Parameters
        _require(collection.START_BITS() == cfg.startBits && collection.LAUNCH_BITS() == cfg.launchBits, "5: bits");
        _require(collection.MINT_START() == cfg.mintStart, "5: MINT_START");
        bool unminted = !onChain || block.timestamp < cfg.mintStart;
        if (unminted) {
            (uint32 storedLevel, uint64 lastMintTime, uint64 lastMintBlock) = collection.levelState();
            _require(
                storedLevel == 240 * uint256(cfg.launchBits) && lastMintTime == cfg.mintStart && lastMintBlock == 0,
                "5: levelState"
            );
            _require(collection.mintPrice() == PRICE_EPOCH0, "5: mintPrice");
            _require(collection.totalMinted() == 0, "5: totalMinted");
            _require(collection.totalOwed() == 0 && collection.hookDue() == 0, "5: Collection ledger");
        }
        _require(collection.priceOf(1) == PRICE_EPOCH0, "5: priceOf(1)");
        bytes memory table = vm.readFileBinary(PRIMES_BIN);
        _require(collection.primeOf(40) == _word(table, 0), "5: primeOf(40)");
        _require(collection.primeOf(54) == PRIME_54 && _word(table, 14) == PRIME_54, "5: primeOf(54)");
        _require(collection.primeOf(256) == _word(table, 216), "5: primeOf(256)");
        _require(hook.CAP_DIVISOR() == 125, "5: CAP_DIVISOR");
        _require(hook.LAUNCH_PRICE() == LAUNCH_PRICE, "5: LAUNCH_PRICE");
        _require(hook.TRADING_OPENS_AT() == TRADING_OPENS_AT, "5: TRADING_OPENS_AT");
        // v1.2: no lazy opening and no gas constant in the hook
        _require(!_contains(d.hook.code, bytes4(keccak256("OPEN_GAS_FLOOR()"))), "5: OPEN_GAS_FLOOR in Hook");
        _require(hook.feeAt(0) == 500 && hook.FEE_BPS() == 500 && hook.DECAY_WINDOW() == 60, "5: fee");
        _require(hook.INIT_SQRT_PRICE_X96() == INIT_SQRT_PRICE_X96, "5: INIT_SQRT_PRICE_X96");

        // 6. Initial state
        if (unminted) _require(token.totalSupply() == 0, "6: Token supply");
        _require(!token.launchMinted(), "6: Token launch flag");
        _require(!hook.launched() && !hook.tradingOpen(), "6: Hook launched");
        if (onChain) {
            // Anyone can send the hook ETH at any time (it becomes launch reserve and project share), so the
            // buckets need not be zero on chain; they must be covered, and nothing can have been spent.
            _require(hook.queue() == 0, "6: Hook queue before the pool exists");
            _require(d.hook.balance >= hook.launchReserve() + hook.projectDue(), "6: Hook buckets not covered");
            (uint256 funded, uint256 fees, uint256 spent, uint256 burned,) = hook.totals();
            _require(fees == 0 && spent == 0 && burned == 0, "6: Hook has traded");
            _require(funded >= hook.launchReserve() + hook.projectDue(), "6: Hook totals");
        } else {
            _require(hook.launchReserve() == 0 && hook.queue() == 0 && hook.projectDue() == 0, "6: Hook buckets");
        }
        _require(hook.capNow() == 0 && hook.launchLiquidity() == 0, "6: Hook cap");
        _require(_poolSqrtPrice(cfg.poolManager, _poolId(d.token, d.hook)) == 0, "6: the pool is already initialised");
        try hook.openPool() {
            revert CheckFailed("6: openPool() succeeded");
        } catch (bytes memory reason) {
            _require(bytes4(reason) == IHookLike.TradingClosed.selector, "6: openPool() revert reason");
        }

        // 8. PROJECT can receive ETH (simulated, then undone)
        uint256 snapshot = vm.snapshotState();
        vm.deal(d.hook, 1 ether);
        vm.prank(d.hook);
        (bool paid,) = cfg.project.call{value: 1 ether}("");
        vm.revertToState(snapshot);
        _require(paid, "8: PROJECT cannot receive ETH");

        // 9. Before MINT_START a mint reverts NotStarted and for no other reason
        if (block.timestamp < cfg.mintStart) {
            snapshot = vm.snapshotState();
            address probe = address(uint160(uint256(keccak256("pquantum.checklist.probe"))));
            vm.deal(probe, PRICE_EPOCH0);
            vm.prank(probe);
            try collection.mint{value: PRICE_EPOCH0}(cfg.launchBits, 0, 0, 1, 1) {
                revert CheckFailed("9: mint before MINT_START succeeded");
            } catch (bytes memory reason) {
                _require(bytes4(reason) == ICollectionLike.NotStarted.selector, "9: mint revert reason");
            }
            vm.revertToState(snapshot);
        }
    }

    // ------------------------------------------------------------------------------------------ after the broadcast

    function _create2Address(bytes32 salt, bytes32 initCodeHash) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), CREATE2_DEPLOYER, salt, initCodeHash)))));
    }

    /// @notice The post-broadcast verification (SPEC 27.5, v1.2): everything is read back from the chain.
    ///         `cfg` and `d` are what the manifest of the broadcast says was deployed. Checked here:
    ///         (a) every address has code, and the hook's address is the CREATE2 address of the init code built
    ///             NOW from this checkout's artifact and the manifest's arguments, with the manifest's salt - so
    ///             the hook on chain is that artifact with those constructor arguments, whoever sent it;
    ///         (b) Token and Collection are the CREATE addresses of the manifest's deployer at the planned
    ///             nonces, and the creation code hashes of the manifest are those of this checkout;
    ///         (c) the whole checklist of 27.5 against chain state (`_checklist(cfg, d, true)`).
    ///         Read-only: run it without `--broadcast`; the probes of points 8 and 9 are simulated and undone.
    function _verifyDeployed(Config memory cfg, Deployment memory d) internal {
        _require(d.primes.code.length != 0, "verify: Primes has no code");
        _require(d.renderer.code.length != 0, "verify: Renderer has no code");
        _require(d.hook.code.length != 0, "verify: Hook has no code");
        _require(d.token.code.length != 0, "verify: Token has no code");
        _require(d.collection.code.length != 0, "verify: Collection has no code");

        bytes32 hookInitCodeHash = keccak256(_hookInitCode(cfg, d.token, d.collection));
        _require(hookInitCodeHash == d.hookInitCodeHash, "verify: hook init code differs from the manifest");
        _require(_create2Address(d.hookSalt, hookInitCodeHash) == d.hook, "verify: Hook is not at its CREATE2 address");
        _require(
            keccak256(vm.getCode(_hookArtifact(cfg))) == d.hookCreationCodeHash
                && keccak256(vm.getCode(ART_TOKEN)) == d.tokenCreationCodeHash
                && keccak256(vm.getCode(_collectionArtifact(cfg))) == d.collectionCreationCodeHash,
            "verify: the artifacts of this checkout are not the ones the manifest was written from"
        );

        // nonce plan: [Primes] [Renderer] Hook Token Collection, the first two only if this run deployed them
        uint256 nonce = d.firstNonce;
        if (vm.computeCreateAddress(d.deployer, nonce) == d.primes) ++nonce;
        if (vm.computeCreateAddress(d.deployer, nonce) == d.renderer) ++nonce;
        _require(vm.computeCreateAddress(d.deployer, nonce + 1) == d.token, "verify: Token address vs deployer nonce");
        _require(
            vm.computeCreateAddress(d.deployer, nonce + 2) == d.collection, "verify: Collection address vs deployer nonce"
        );
        _require(vm.getNonce(d.deployer) >= nonce + 3, "verify: the deployer's nonce is below the plan's end");

        _checklist(cfg, d, true);
    }

    function _word(bytes memory data, uint256 index) internal pure returns (uint256 value) {
        assembly ("memory-safe") {
            value := mload(add(add(data, 0x20), mul(index, 0x20)))
        }
    }
}
