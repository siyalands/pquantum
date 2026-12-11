// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Collection} from "../src/Collection.sol";
import {ICollection} from "../src/interfaces/ICollection.sol";
import {TestnetCollection} from "../src/testnet/TestnetCollection.sol";
import {Base} from "./utils/Base.sol";
import {Holder, MockHook, MockToken} from "./utils/Mocks.sol";
import {SSTORE2} from "solady/utils/SSTORE2.sol";

/// SPEC 2.2 (constructor checks), ERC-165 / ERC-2981 / ERC-721 surface, the absence of privileged or
/// ETH-moving functions, and the testnet-only sweep variant.
contract DeployTest is Base {
    function setUp() public {
        _setUpWorld();
    }

    function _wire() internal {
        token.wire(address(0), address(hook));
        hook.wire(address(0), address(token));
    }

    function _new(address primes_, address renderer_, address token_, address hook_, uint16 s, uint16 l, uint64 t)
        internal
        returns (Collection)
    {
        _wire();
        return new Collection("PQuantum", "PQUANTUM", primes_, renderer_, token_, hook_, s, l, t);
    }

    function _expectBad(address primes_, address renderer_, address token_, address hook_, uint16 s, uint16 l, uint64 t)
        internal
    {
        _wire();
        vm.expectRevert(ICollection.BadDeployment.selector);
        new Collection("PQuantum", "PQUANTUM", primes_, renderer_, token_, hook_, s, l, t);
    }

    function test_constructor_ok() public {
        Collection d = _new(primes, address(renderer), address(token), address(hook), 54, 86, T0);
        assertEq(d.PRIMES(), primes);
        assertEq(d.RENDERER(), address(renderer));
        assertEq(d.TOKEN(), address(token));
        assertEq(d.HOOK(), address(hook));
        assertEq(d.START_BITS(), 54);
        assertEq(d.LAUNCH_BITS(), 86);
        assertEq(d.MINT_START(), T0);
        assertEq(d.name(), "PQuantum");
        assertEq(d.symbol(), "PQUANTUM");
        assertEq(d.revealCursor(), 1);
        assertEq(d.totalMinted(), 0);
        assertEq(d.currentLevel(), 86 * 240);
        // MINT_START == block.timestamp and the extreme levels are allowed
        _new(primes, address(renderer), address(token), address(hook), 40, 40, uint64(vm.getBlockTimestamp()));
        _new(primes, address(renderer), address(token), address(hook), 256, 256, T0);
        _new(primes, address(renderer), address(token), address(hook), 40, 256, T0);
    }

    function test_primesContract_isSpecEncoding() public view {
        bytes memory code = primes.code;
        assertEq(code.length, 6945);
        assertEq(uint8(code[0]), 0);
        assertEq(primes.codehash, 0xe0f16b1a85d22e366bfff0b46e3cc30e42e723c7a54ce761c67ee3b2b6240ef3);
    }

    function test_constructor_badDeployment() public {
        address r = address(renderer);
        address t = address(token);
        address h = address(hook);
        // wrong prime table
        address wrongPrimes = SSTORE2.write(hex"1234");
        _expectBad(wrongPrimes, r, t, h, 54, 86, T0);
        _expectBad(address(0xdead), r, t, h, 54, 86, T0);
        // level bounds
        _expectBad(primes, r, t, h, 39, 86, T0);
        _expectBad(primes, r, t, h, 87, 86, T0);
        _expectBad(primes, r, t, h, 54, 257, T0);
        // start in the past
        _expectBad(primes, r, t, h, 54, 86, uint64(vm.getBlockTimestamp() - 1));
        // addresses without code
        _expectBad(primes, address(0x1111), t, h, 54, 86, T0);
        _expectBad(primes, r, address(0x2222), h, 54, 86, T0);
        _expectBad(primes, r, t, address(0x3333), 54, 86, T0);
    }

    function test_constructor_wiringMismatch() public {
        address r = address(renderer);
        // hook wired to another collection
        MockHook otherHook = new MockHook();
        otherHook.wire(address(0xBAD), address(token));
        token.wire(address(0), address(otherHook));
        vm.expectRevert(ICollection.BadDeployment.selector);
        new Collection("C", "C", primes, r, address(token), address(otherHook), 54, 86, T0);
        // token wired to another collection
        MockToken otherToken = new MockToken();
        otherToken.wire(address(0xBAD), address(hook));
        hook.wire(address(0), address(otherToken));
        vm.expectRevert(ICollection.BadDeployment.selector);
        new Collection("C", "C", primes, r, address(otherToken), address(hook), 54, 86, T0);
        // token wired to another hook
        otherToken.wire(address(0), address(0xBAD));
        hook.wire(address(0), address(otherToken));
        vm.expectRevert(ICollection.BadDeployment.selector);
        new Collection("C", "C", primes, r, address(otherToken), address(hook), 54, 86, T0);
        // hook wired to another token
        token.wire(address(0), address(hook));
        hook.wire(address(0), address(0xBAD));
        vm.expectRevert(ICollection.BadDeployment.selector);
        new Collection("C", "C", primes, r, address(token), address(hook), 54, 86, T0);
        // and the same arguments with consistent wiring deploy
        _new(primes, r, address(token), address(hook), 54, 86, T0);
    }

    // ------------------------------------------------------------------------------------------ standards

    function test_supportsInterface() public {
        _deploy(PLAIN, 40, 40);
        assertTrue(c.supportsInterface(0x01ffc9a7)); // ERC-165
        assertTrue(c.supportsInterface(0x80ac58cd)); // ERC-721
        assertTrue(c.supportsInterface(0x5b5e139f)); // ERC-721 Metadata
        assertTrue(c.supportsInterface(0x2a55205a)); // ERC-2981
        assertTrue(c.supportsInterface(0x49064906)); // ERC-4906
        assertFalse(c.supportsInterface(0xffffffff));
        assertFalse(c.supportsInterface(0x780e9d63)); // ERC-721 Enumerable
        assertFalse(c.supportsInterface(0x00000000));
    }

    function testFuzz_royaltyInfo(uint256 tokenId, uint256 salePrice) public {
        _deploy(PLAIN, 40, 40);
        salePrice = bound(salePrice, 0, type(uint256).max / 500);
        (address receiver, uint256 amount) = c.royaltyInfo(tokenId, salePrice);
        assertEq(receiver, address(hook));
        assertEq(amount, salePrice * 500 / 10000);
    }

    function test_royaltyInfo_values() public {
        _deploy(PLAIN, 40, 40);
        (address receiver, uint256 amount) = c.royaltyInfo(1, 1 ether);
        assertEq(receiver, address(hook));
        assertEq(amount, 0.05 ether);
        (, amount) = c.royaltyInfo(1, 19);
        assertEq(amount, 0);
    }

    function test_erc721_transfersAndApprovals() public {
        _deploy(PLAIN, 40, 40);
        _loadLocks();
        _mintMany(2);
        address a = locks[0].miner;
        address b = address(0xB0B);
        vm.prank(a);
        c.safeTransferFrom(a, b, 1);
        assertEq(c.ownerOf(1), b);
        assertEq(c.balanceOf(a), 0);
        assertEq(c.balanceOf(b), 1);
        // the record does not move or change
        assertEq(c.levelOf(1), 40);
        assertEq(c.commitOf(1), locks[0].commit);
        vm.prank(a);
        vm.expectRevert();
        c.transferFrom(b, a, 1);
        // a contract without a receiver hook cannot receive a safe transfer (standard behaviour)
        Holder holder = new Holder();
        vm.prank(b);
        vm.expectRevert();
        c.safeTransferFrom(b, address(holder), 1);
        // plain ETH cannot be sent to the collection
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(c).call{value: 1}("");
        assertFalse(ok);
    }

    // ------------------------------------------------------------------------------------------ surface

    function _abiNames(string memory artifact) internal view returns (string[] memory) {
        string memory json = vm.readFile(artifact);
        return vm.parseJsonKeys(json, ".methodIdentifiers");
    }

    function _contains(string[] memory list, string memory item) internal pure returns (bool) {
        for (uint256 i = 0; i < list.length; ++i) {
            if (keccak256(bytes(list[i])) == keccak256(bytes(item))) return true;
        }
        return false;
    }

    /// The complete external surface of the mainnet contract: SPEC 17.1 plus the standard ERC-721 / ERC-165 /
    /// ERC-2981 functions. Nothing else exists: no owner, no setter, no sweep, no withdrawal.
    function _specSurface() internal pure returns (string[] memory s) {
        s = new string[](75);
        uint256 i;
        // mining
        s[i++] = "mint(uint16,uint64,uint64,uint256,uint256)";
        s[i++] = "mintPrice()";
        s[i++] = "priceOf(uint256)";
        s[i++] = "currentLevel()";
        s[i++] = "levelAt(uint256)";
        s[i++] = "requiredBits()";
        s[i++] = "floorBits(uint256)";
        s[i++] = "levelState()";
        s[i++] = "serialUsed(address,uint64)";
        s[i++] = "primeOf(uint16)";
        s[i++] = "lockRoot(address,uint16,uint64,uint64)";
        s[i++] = "lockOf(address,uint16,uint64,uint64)";
        s[i++] = "isPrime(uint256)";
        // epochs
        s[i++] = "totalMinted()";
        s[i++] = "totalBurned()";
        s[i++] = "totalSupply()";
        s[i++] = "epochOf(uint256)";
        s[i++] = "epochSize(uint256)";
        s[i++] = "createdBefore(uint256)";
        s[i++] = "currentEpoch()";
        // records
        s[i++] = "mintedAt(uint256)";
        s[i++] = "mintBlock(uint256)";
        s[i++] = "levelOf(uint256)";
        s[i++] = "commitOf(uint256)";
        s[i++] = "seedOf(uint256)";
        // reveal
        s[i++] = "reveal(uint256)";
        s[i++] = "revealMany(uint256[])";
        s[i++] = "revealCursor()";
        s[i++] = "revealStatus(uint256)";
        // rent and burn
        s[i++] = "claimable(uint256)";
        s[i++] = "claim(uint256)";
        s[i++] = "claimMany(uint256[])";
        s[i++] = "burnReward(uint256)";
        s[i++] = "burnRewardAt(uint256,uint256)";
        s[i++] = "canBurn(uint256)";
        s[i++] = "burn(uint256)";
        s[i++] = "accPerToken()";
        s[i++] = "liveEligible()";
        s[i++] = "joinAcc(uint256)";
        s[i++] = "burnedInEpoch(uint256)";
        s[i++] = "hookDue()";
        s[i++] = "flushToHook()";
        s[i++] = "owed(address)";
        s[i++] = "totalOwed()";
        s[i++] = "withdrawOwed()";
        s[i++] = "withdrawOwedTo(address)";
        // wiring
        s[i++] = "PRIMES()";
        s[i++] = "RENDERER()";
        s[i++] = "TOKEN()";
        s[i++] = "HOOK()";
        s[i++] = "START_BITS()";
        s[i++] = "LAUNCH_BITS()";
        s[i++] = "MINT_START()";
        s[i++] = "contractURI()";
        // ERC-721, ERC-721 Metadata, ERC-165, ERC-2981
        s[i++] = "name()";
        s[i++] = "symbol()";
        s[i++] = "tokenURI(uint256)";
        s[i++] = "balanceOf(address)";
        s[i++] = "ownerOf(uint256)";
        s[i++] = "approve(address,uint256)";
        s[i++] = "getApproved(uint256)";
        s[i++] = "setApprovalForAll(address,bool)";
        s[i++] = "isApprovedForAll(address,address)";
        s[i++] = "transferFrom(address,address,uint256)";
        s[i++] = "safeTransferFrom(address,address,uint256)";
        s[i++] = "safeTransferFrom(address,address,uint256,bytes)";
        s[i++] = "supportsInterface(bytes4)";
        s[i++] = "royaltyInfo(uint256,uint256)";
        assembly {
            mstore(s, i)
        }
    }

    function test_mainnetSurface_isExactlyTheSpec() public view {
        string[] memory actual = _abiNames("out/Collection.sol/Collection.json");
        string[] memory spec = _specSurface();
        assertEq(actual.length, spec.length, "function count");
        for (uint256 i = 0; i < actual.length; ++i) {
            assertTrue(_contains(spec, actual[i]), actual[i]);
        }
        for (uint256 i = 0; i < spec.length; ++i) {
            assertTrue(_contains(actual, spec[i]), spec[i]);
        }
        assertFalse(_contains(actual, "sweep()"));
        assertFalse(_contains(actual, "SWEEPER()"));
        assertFalse(_contains(actual, "owner()"));
    }

    /// The only functions of the mainnet contract that can move ETH out are mint (hook share), claim,
    /// claimMany, burn and flushToHook. Every other state-changing function is called here with the contract
    /// holding ETH, and its balance does not move. The sweep selector is not present in the bytecode.
    function test_mainnet_noOtherEthExit() public {
        _deploy(PLAIN, 40, 40);
        _loadLocks();
        _mintMany(12);
        vm.deal(address(c), address(c).balance + 5 ether); // forced ETH on top of the rent
        uint256 balance = address(c).balance;
        address a = locks[0].miner;
        vm.startPrank(a);
        c.approve(address(0xA9), 1);
        c.setApprovalForAll(address(0x09), true);
        c.transferFrom(a, address(0xB0B), 1);
        c.safeTransferFrom(a, address(0xB0B), 5);
        c.safeTransferFrom(a, address(0xB0B), 9, "");
        vm.stopPrank();
        vm.roll(vm.getBlockNumber() + 3);
        c.reveal(12);
        c.revealMany(new uint256[](0));
        assertEq(address(c).balance, balance);

        bytes4 sweep = TestnetCollection.sweep.selector;
        (bool ok,) = address(c).call(abi.encodeWithSelector(sweep));
        assertFalse(ok);
        assertEq(address(c).balance, balance);
        bytes memory code = address(c).code;
        for (uint256 i = 0; i + 4 <= code.length; ++i) {
            bytes4 word;
            assembly {
                word := mload(add(add(code, 32), i))
            }
            assertTrue(word != sweep, "sweep selector in mainnet bytecode");
        }
        assertEq(c.hookDue(), 0);
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.flushToHook(); // the forced ETH cannot be pushed anywhere
        // nor withdrawn as a credit: nobody is owed anything, and the ERC-721 functions take no value
        assertEq(c.totalOwed(), 0);
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.withdrawOwed();
        vm.expectRevert(ICollection.NothingToClaim.selector);
        c.withdrawOwedTo(address(this));
        vm.deal(address(0xB0B), 1 ether);
        vm.prank(address(0xB0B));
        vm.expectRevert(ICollection.WrongPayment.selector);
        c.approve{value: 1}(address(0xA9), 1);
        assertEq(address(c).balance, balance);
    }

    // ------------------------------------------------------------------------------------------ testnet variant

    function _newTestnet(address sweeper) internal returns (TestnetCollection) {
        _wire();
        return _createTestnet(sweeper);
    }

    function _createTestnet(address sweeper) internal returns (TestnetCollection) {
        return new TestnetCollection(
            "PQuantum", "PQUANTUM", primes, address(renderer), address(token), address(hook), 40, 40, T0, sweeper
        );
    }

    function test_testnet_cannotDeployOnMainnet() public {
        assertEq(block.chainid, 1);
        _wire();
        vm.expectRevert(TestnetCollection.MainnetForbidden.selector);
        _createTestnet(address(0x5EE9));
        // the same deployment succeeds on any other chain id
        vm.chainId(17000);
        _newTestnet(address(0x5EE9));
    }

    function test_testnet_sweep() public {
        vm.chainId(11155111);
        address sweeper = address(0x5EE9);
        TestnetCollection t = _newTestnet(sweeper);
        assertEq(t.SWEEPER(), sweeper);
        vm.deal(address(t), 3 ether);

        vm.expectRevert(TestnetCollection.NotSweeper.selector);
        t.sweep();
        vm.prank(address(hook));
        vm.expectRevert(TestnetCollection.NotSweeper.selector);
        t.sweep();

        vm.expectEmit(true, true, true, true, address(t));
        emit TestnetCollection.Swept(sweeper, 3 ether);
        vm.prank(sweeper);
        assertEq(t.sweep(), 3 ether);
        assertEq(sweeper.balance, 3 ether);
        assertEq(address(t).balance, 0);
        vm.prank(sweeper);
        assertEq(t.sweep(), 0);
    }

    function test_testnet_requiresSweeper_andKeepsSurface() public {
        vm.chainId(11155111);
        _wire();
        vm.expectRevert(ICollection.BadDeployment.selector);
        _createTestnet(address(0));
        // the variant adds exactly two functions to the mainnet surface
        string[] memory testnet = _abiNames("out/TestnetCollection.sol/TestnetCollection.json");
        string[] memory mainnet = _abiNames("out/Collection.sol/Collection.json");
        assertEq(testnet.length, mainnet.length + 2);
        assertTrue(_contains(testnet, "sweep()"));
        assertTrue(_contains(testnet, "SWEEPER()"));
    }

    function test_testnet_sweeperThatRejectsEth() public {
        vm.chainId(11155111);
        Holder holder = new Holder();
        TestnetCollection t = _newTestnet(address(holder));
        vm.deal(address(t), 1 ether);
        holder.setRejecting(true);
        vm.expectRevert(ICollection.TransferFailed.selector);
        holder.exec(address(t), abi.encodeCall(TestnetCollection.sweep, ()));
        holder.setRejecting(false);
        holder.setReenter(abi.encodeCall(TestnetCollection.sweep, ()));
        holder.exec(address(t), abi.encodeCall(TestnetCollection.sweep, ()));
        assertEq(address(holder).balance, 1 ether);
        assertFalse(holder.reenterOk());
        assertEq(bytes4(holder.reenterResult()), ICollection.Reentrancy.selector);
    }
}
