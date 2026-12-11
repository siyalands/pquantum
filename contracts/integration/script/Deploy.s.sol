// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Deployer} from "../src/Deployer.sol";
import {ICollectionLike, IHookLike, IRendererLike} from "../src/Interfaces.sol";
import {LocalWETH} from "../src/local/LocalWETH.sol";
import {Script, console2} from "forge-std/Script.sol";

/// @title Deploy
/// @notice SPEC section 27 for a local anvil (chain id 31337), Sepolia (11155111) and Ethereum mainnet (1).
///         Chain id 1 gets the OWNERLESS contracts (`Collection`, `Hook`); every other chain gets the testnet
///         variants (`TestnetCollection`, `TestnetHook`, sweepable). Every chain gets the REAL renderer
///         (`Renderer` of contracts/core, deployed as transaction 2 unless `RENDERER` names one already
///         deployed); its output is compared with the JS reference before the hook is sent. The testnet
///         placeholder is used only with `PLACEHOLDER_RENDERER=true`, and never on chain id 1.
///         Everything is read from environment variables; nothing is read from a file and the key is never
///         printed.
///
///         Environment
///           DEPLOYER_PRIVATE_KEY  key of the deployer; required unless DRY_RUN=true
///           DEPLOYER              deployer address; required when DRY_RUN=true (no key is needed then)
///           DRY_RUN               true: simulate the whole procedure and the checklist, send nothing, write
///                                 deployments/<chain id>.dry-run.json. Default false
///           PROJECT               address that receives the project share (default: the deployer; on chain id 1
///                                 it must be given)
///           SWEEPER               testnet variants only: the address that may sweep (default: the deployer)
///           MINT_START            unix time at which minting opens (default: now + MINT_START_DELAY)
///           MINT_START_DELAY      seconds, default 3600; used only when MINT_START is not set
///           START_BITS            default 54 (SPEC 3.1)
///           LAUNCH_BITS           default 86 (SPEC 3.1)
///           RENDERER              address of an already deployed renderer to reuse (optional). It must be the
///                                 real renderer (code equal to the artifact, same output as the JS reference),
///                                 or, with PLACEHOLDER_RENDERER=true on a testnet, the placeholder
///           PLACEHOLDER_RENDERER  true: testnets only, use `PlaceholderRenderer` instead of the art. Default
///                                 false
///           PRIMES                address of an already deployed Primes contract to reuse (optional)
///           POOL_MANAGER, WETH    chain id 31337 only, optional: without them a PoolManager (v4-core v4.0.0,
///                                 the artifact of contracts/market) and a local WETH are deployed first
///           CONFIRM_MAINNET       must be exactly "PQuantum mainnet" to send anything on chain id 1
///
///         Run from contracts/integration after `forge build` in contracts/core and contracts/market:
///           forge script script/Deploy.s.sol --rpc-url <url> [--broadcast]
contract Deploy is Script, Deployer {
    function run() external returns (Deployment memory d) {
        bool dryRun = vm.envOr("DRY_RUN", false);
        uint256 chain = block.chainid;
        require(chain == CHAIN_MAINNET || chain == CHAIN_SEPOLIA || chain == CHAIN_ANVIL, "unsupported chain id");

        uint256 key;
        address deployer;
        if (dryRun) {
            deployer = vm.envAddress("DEPLOYER");
        } else {
            key = vm.envUint("DEPLOYER_PRIVATE_KEY");
            deployer = vm.addr(key);
        }

        Config memory cfg;
        cfg.testnet = chain != CHAIN_MAINNET;
        cfg.project = cfg.testnet ? vm.envOr("PROJECT", deployer) : vm.envAddress("PROJECT");
        cfg.sweeper = cfg.testnet ? vm.envOr("SWEEPER", deployer) : address(0);
        cfg.startBits = uint16(vm.envOr("START_BITS", uint256(54)));
        cfg.launchBits = uint16(vm.envOr("LAUNCH_BITS", uint256(86)));
        cfg.mintStart = uint64(vm.envOr("MINT_START", block.timestamp + vm.envOr("MINT_START_DELAY", uint256(3600))));
        cfg.primes = vm.envOr("PRIMES", address(0));
        cfg.renderer = vm.envOr("RENDERER", address(0));
        cfg.placeholderRenderer = vm.envOr("PLACEHOLDER_RENDERER", false);
        require(!cfg.placeholderRenderer || cfg.testnet, "chain id 1: the placeholder renderer is for testnets only");

        if (chain == CHAIN_MAINNET) {
            cfg.poolManager = MAINNET_POOL_MANAGER;
            cfg.weth = MAINNET_WETH;
            if (!dryRun) {
                require(
                    keccak256(bytes(vm.envOr("CONFIRM_MAINNET", string("")))) == keccak256("PQuantum mainnet"),
                    "chain id 1: set CONFIRM_MAINNET to send"
                );
            }
        } else if (chain == CHAIN_SEPOLIA) {
            cfg.poolManager = SEPOLIA_POOL_MANAGER;
            cfg.weth = SEPOLIA_WETH;
        } else {
            cfg.standIns = true;
            cfg.poolManager = vm.envOr("POOL_MANAGER", address(0));
            cfg.weth = vm.envOr("WETH", address(0));
        }

        if (dryRun) vm.startPrank(deployer);
        else vm.startBroadcast(key);

        // local chain only: stand-ins for the externals, before the nonce plan
        if (chain == CHAIN_ANVIL) {
            if (cfg.poolManager == address(0)) {
                cfg.poolManager =
                    _create(abi.encodePacked(vm.getCode(ART_POOL_MANAGER), abi.encode(deployer)), "PoolManager");
            }
            if (cfg.weth == address(0)) cfg.weth = address(new LocalWETH());
        }

        _checkConfig(cfg);
        Plan memory p = _plan(cfg, deployer, vm.getNonce(deployer));
        console2.log("chain id          ", chain);
        console2.log("mode              ", dryRun ? "DRY RUN (nothing is sent)" : "broadcast");
        console2.log("contracts         ", cfg.testnet ? "testnet variants (sweepable)" : "OWNERLESS (mainnet)");
        console2.log(
            "renderer          ", cfg.placeholderRenderer ? "PLACEHOLDER (testnet only)" : "Renderer (the art)"
        );
        console2.log("deployer          ", deployer);
        console2.log("first nonce       ", p.firstNonce);
        console2.log("predicted hook    ", p.hook);
        console2.log("hook salt         ", uint256(p.salt));
        console2.log("predicted token   ", p.token);
        console2.log("predicted collection", p.collection);

        d = _execute(cfg, p);

        if (dryRun) vm.stopPrank();
        else vm.stopBroadcast();

        // SPEC 27.5; a failure here reverts the script before anything is sent
        _checklist(cfg, d);
        console2.log("checklist 27.5     passed");
        console2.log("Primes            ", d.primes);
        console2.log("Renderer          ", d.renderer);
        console2.log("  kind            ", d.rendererIsPlaceholder ? "PlaceholderRenderer" : "Renderer");
        console2.log("  code size       ", d.renderer.code.length);
        console2.log("  vectors checked ", d.rendererVectorsChecked);
        console2.log("Hook              ", d.hook);
        console2.log("Token             ", d.token);
        console2.log("Collection        ", d.collection);

        _writeManifest(cfg, d, dryRun);
    }

    function _writeManifest(Config memory cfg, Deployment memory d, bool dryRun) internal {
        string memory path =
            string.concat("deployments/", vm.toString(block.chainid), dryRun ? ".dry-run.json" : ".json");
        IHookLike hook = IHookLike(d.hook);
        ICollectionLike collection = ICollectionLike(d.collection);

        string memory a = "addresses";
        vm.serializeAddress(a, "primes", d.primes);
        vm.serializeAddress(a, "renderer", d.renderer);
        vm.serializeAddress(a, "hook", d.hook);
        vm.serializeAddress(a, "token", d.token);
        vm.serializeAddress(a, "collection", d.collection);
        vm.serializeAddress(a, "poolManager", cfg.poolManager);
        vm.serializeAddress(a, "weth", cfg.weth);
        vm.serializeAddress(a, "project", cfg.project);
        vm.serializeAddress(a, "sweeper", cfg.sweeper);
        vm.serializeAddress(a, "create2Deployer", CREATE2_DEPLOYER);
        string memory addresses = vm.serializeAddress(a, "deployer", d.deployer);

        string memory k = "pool";
        vm.serializeBytes32(k, "poolId", _poolId(d.token, d.hook));
        vm.serializeAddress(k, "currency0", address(0));
        vm.serializeAddress(k, "currency1", d.token);
        vm.serializeUint(k, "fee", 0);
        vm.serializeInt(k, "tickSpacing", 60);
        vm.serializeAddress(k, "hooks", d.hook);
        vm.serializeInt(k, "tickLower", hook.TICK_LOWER());
        vm.serializeInt(k, "tickUpper", hook.TICK_UPPER());
        string memory pool = vm.serializeString(k, "initSqrtPriceX96", vm.toString(uint256(hook.INIT_SQRT_PRICE_X96())));

        string memory c = "constants";
        vm.serializeString(c, "tokenName", TOKEN_NAME);
        vm.serializeString(c, "tokenSymbol", TOKEN_SYMBOL);
        vm.serializeUint(c, "tokenDecimals", 18);
        vm.serializeString(c, "collectionName", COLLECTION_NAME);
        vm.serializeString(c, "collectionSymbol", COLLECTION_SYMBOL);
        vm.serializeUint(c, "startBits", cfg.startBits);
        vm.serializeUint(c, "launchBits", cfg.launchBits);
        vm.serializeUint(c, "mintStart", cfg.mintStart);
        vm.serializeUint(c, "tradingOpensAt", hook.TRADING_OPENS_AT());
        vm.serializeString(c, "launchPriceWei", vm.toString(hook.LAUNCH_PRICE()));
        vm.serializeString(c, "priceEpoch0Wei", vm.toString(collection.priceOf(1)));
        vm.serializeUint(c, "feeBps", hook.FEE_BPS());
        vm.serializeUint(c, "decayStartBps", hook.DECAY_START_BPS());
        vm.serializeUint(c, "decayWindowSeconds", hook.DECAY_WINDOW());
        vm.serializeUint(c, "priceLimitBps", hook.SHIFT_BPS());
        vm.serializeUint(c, "capDivisor", hook.CAP_DIVISOR());
        vm.serializeUint(c, "openGasFloor", hook.OPEN_GAS_FLOOR());
        vm.serializeUint(c, "projectBps", hook.PROJECT_BPS());
        vm.serializeUint(c, "royaltyBps", 500);
        string memory constants = vm.serializeUint(c, "hookFlags", uint256(hook.HOOK_FLAGS()));

        string memory n = "renderer";
        vm.serializeString(n, "contract", d.rendererIsPlaceholder ? "PlaceholderRenderer" : "Renderer");
        vm.serializeBool(n, "placeholder", d.rendererIsPlaceholder);
        vm.serializeAddress(n, "address", d.renderer);
        vm.serializeAddress(n, "primes", d.rendererIsPlaceholder ? address(0) : IRendererLike(d.renderer).PRIMES());
        vm.serializeBool(n, "deployedByThisRun", d.rendererCreationCodeHash != bytes32(0));
        vm.serializeUint(n, "codeSize", d.renderer.code.length);
        vm.serializeBytes32(n, "runtimeCodeHash", d.renderer.codehash);
        vm.serializeBytes32(n, "creationCodeHash", d.rendererCreationCodeHash);
        string memory rendererInfo = vm.serializeUint(n, "referenceVectorsChecked", d.rendererVectorsChecked);

        string memory h = "hashes";
        vm.serializeBytes32(h, "hookSalt", d.hookSalt);
        vm.serializeBytes32(h, "hookInitCodeHash", d.hookInitCodeHash);
        vm.serializeBytes32(h, "hookCreationCodeHash", d.hookCreationCodeHash);
        vm.serializeBytes32(h, "tokenCreationCodeHash", d.tokenCreationCodeHash);
        vm.serializeBytes32(h, "collectionCreationCodeHash", d.collectionCreationCodeHash);
        vm.serializeBytes32(h, "primesCodeHash", PRIMES_CODEHASH);
        string memory hashes = vm.serializeBytes32(h, "eip712DomainSeparator", _domainSeparator(d.token));

        string memory r = "manifest";
        vm.serializeString(r, "project", "PQuantum");
        vm.serializeUint(r, "chainId", block.chainid);
        vm.serializeBool(r, "dryRun", dryRun);
        vm.serializeBool(r, "testnetVariants", cfg.testnet);
        vm.serializeUint(r, "fromBlock", d.blockNumber); // head when the script ran: logs start at or after it
        vm.serializeUint(r, "deployTimestamp", block.timestamp);
        vm.serializeUint(r, "firstNonce", d.firstNonce);
        vm.serializeString(r, "abi", "../abi/<Contract>.json");
        vm.serializeString(r, "addresses", addresses);
        vm.serializeString(r, "pool", pool);
        vm.serializeString(r, "renderer", rendererInfo);
        vm.serializeString(r, "constants", constants);
        string memory out = vm.serializeString(r, "hashes", hashes);
        vm.writeJson(out, path);
        console2.log("manifest          ", path);
    }

    function _domainSeparator(address token) internal view returns (bytes32 separator) {
        (bool ok, bytes memory ret) = token.staticcall(abi.encodeWithSignature("DOMAIN_SEPARATOR()"));
        require(ok, "DOMAIN_SEPARATOR");
        separator = abi.decode(ret, (bytes32));
    }
}
