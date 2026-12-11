// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ICollection} from "../src/interfaces/ICollection.sol";
import {Base} from "./utils/Base.sol";
import {Holder, MockToken} from "./utils/Mocks.sol";

/// SPEC section 12 with real mints.
contract BurnTest is Base {
    event Transfer(address indexed from, address indexed to, uint256 indexed id);

    function setUp() public {
        _setUpWorld();
        _deploy(PLAIN, 40, 40);
        _loadLocks();
    }

    function _owner(uint256 id) internal view returns (address) {
        return locks[id - 1].miner;
    }

    function test_burn_gates() public {
        _mintMany(2);
        address owner = _owner(2);
        // the newest token has no later mint yet
        (bool ok, bool hasNext, uint256 readyAt) = c.canBurn(2);
        assertTrue(!ok && !hasNext);
        assertEq(readyAt, vm.getBlockTimestamp() + 600);
        vm.warp(vm.getBlockTimestamp() + 10_000);
        vm.prank(owner);
        vm.expectRevert(ICollection.NoNextMintYet.selector);
        c.burn(2);

        // a later mint exists, but the token is too fresh
        vm.roll(vm.getBlockNumber() + 1);
        _mintAs(locks[130]); // a 46-bit lock: accepted without waiting
        _advance(5000);
        _mintAs(locks[131]);
        owner = locks[130].miner;
        vm.warp(c.mintedAt(3) + 599);
        (ok, hasNext, readyAt) = c.canBurn(3);
        assertTrue(!ok && hasNext);
        assertEq(readyAt, uint256(c.mintedAt(3)) + 600);
        vm.prank(owner);
        vm.expectRevert(ICollection.TooFresh.selector);
        c.burn(3);
        vm.warp(c.mintedAt(3) + 600);
        (ok,,) = c.canBurn(3);
        assertTrue(ok);
        vm.prank(owner);
        assertEq(c.burn(3), 1000e18);
    }

    function test_burn_authorisation() public {
        _mintMany(3);
        address owner = _owner(1);
        vm.prank(address(0x5712));
        vm.expectRevert(ICollection.NotOwnerOrApproved.selector);
        c.burn(1);
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.burn(0);
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.burn(4);

        // an approved address may burn; reward and rent go to the owner
        address approved = address(0xA9);
        vm.prank(owner);
        c.approve(approved, 1);
        vm.prank(approved);
        assertEq(c.burn(1), 1000e18);
        assertEq(token.balanceOf(owner), 1000e18);
        assertEq(token.balanceOf(approved), 0);

        vm.prank(owner);
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.burn(1);
        (bool ok,,) = c.canBurn(1);
        assertFalse(ok);
    }

    function test_burn_effects_andRecordStaysReadable() public {
        _mintMany(12);
        address owner = _owner(1);
        uint64 mintedAt = c.mintedAt(1);
        uint64 mintBlock = c.mintBlock(1);
        (bytes32 seed, bool revealed,) = c.seedOf(1);
        assertTrue(revealed);
        uint256 rent = c.claimable(1);
        uint256 reward = c.burnReward(1);
        assertEq(rent, 4 * 14e12);
        assertEq(reward, c.burnRewardAt(1, 12));
        assertEq(reward, uint256(1000e18) * (30 - 3) / 30);
        uint256 before = owner.balance;
        uint256 supply = c.totalSupply();

        vm.expectEmit(true, true, true, true, address(c));
        emit Transfer(owner, address(0), 1);
        vm.expectEmit(true, true, true, true, address(c));
        emit ICollection.Burned(1, owner, reward, rent);
        vm.prank(owner);
        assertEq(c.burn(1), reward);

        assertEq(owner.balance - before, rent);
        assertEq(token.balanceOf(owner), reward);
        assertEq(token.totalSupply(), reward);
        assertEq(c.totalSupply(), supply - 1);
        assertEq(c.totalBurned(), 1);
        assertEq(c.totalMinted(), 12);
        assertEq(c.liveEligible(), 7);
        assertEq(c.burnedInEpoch(0), 0, "joined epochs are counted in liveEligible instead");
        assertEq(c.claimable(1), 0);
        assertEq(c.balanceOf(owner), 2);
        vm.expectRevert();
        c.ownerOf(1);
        vm.expectRevert(ICollection.NoSuchToken.selector);
        c.tokenURI(1);
        // the mint record survives
        assertEq(c.mintedAt(1), mintedAt);
        assertEq(c.mintBlock(1), mintBlock);
        assertEq(c.levelOf(1), 40);
        (bytes32 seedAfter, bool revealedAfter,) = c.seedOf(1);
        assertEq(seedAfter, seed);
        assertTrue(revealedAfter);
        // the price does not fall
        assertEq(c.mintPrice(), 160e12);
    }

    function test_burn_beforeEpochJoined() public {
        _mintMany(10);
        // token 9 is in epoch 1, which has not joined
        address owner = _owner(9);
        vm.prank(owner);
        assertEq(c.burn(9), 1000e18);
        assertEq(c.burnedInEpoch(1), 1);
        assertEq(c.liveEligible(), 8);
        _mintMany(15); // through token 25: epoch 1 joins without the dead token
        assertEq(c.liveEligible(), 8 + 15);
    }

    function test_burn_unrevealedToken_thenReveal() public {
        _mintMany(2);
        _advance(5000);
        // token 2 was minted one block ago: not revealed by this mint
        _mintAs(locks[2]);
        (, bool revealed,) = c.seedOf(2);
        assertFalse(revealed);
        vm.prank(_owner(2));
        c.burn(2);
        vm.roll(vm.getBlockNumber() + 1);
        c.reveal(2);
        (bytes32 seed, bool nowRevealed,) = c.seedOf(2);
        assertTrue(nowRevealed && seed != 0);
    }

    function test_burn_rewardSlidesWithMints() public {
        _mintMany(9);
        assertEq(c.burnReward(1), 1000e18);
        assertEq(c.burnReward(8), 1000e18, "the last token of an epoch gets the full amount when first burnable");
        _mintNext();
        assertEq(c.burnReward(1), uint256(1000e18) * 29 / 30);
        assertEq(c.burnReward(9), 1000e18);
        _mintMany(14);
        assertEq(c.burnReward(1), 500e18);
        _mintNext();
        assertEq(c.burnReward(1), 500e18);
        assertEq(c.burnReward(9), 1000e18);
        _mintNext();
        assertEq(c.burnReward(1), uint256(500e18) * 61 / 62);
        vm.prank(_owner(1));
        assertEq(c.burn(1), uint256(500e18) * 61 / 62);
    }

    /// SPEC 11.6 (v1.2): an owner that refuses ETH cannot block its own burn. The reward is minted, the rent
    /// is credited, the events say so.
    function test_burn_ownerRefusingEthIsCredited() public {
        _mintMany(12);
        Holder holder = new Holder();
        vm.prank(_owner(1));
        c.transferFrom(_owner(1), address(holder), 1);
        holder.setRejecting(true);
        uint256 rent = c.claimable(1);
        assertGt(rent, 0);
        uint256 reward = c.burnReward(1);
        uint256 balance = address(c).balance;
        vm.expectEmit(address(c));
        emit ICollection.Burned(1, address(holder), reward, rent);
        vm.expectEmit(address(c));
        emit ICollection.RentDeferred(address(holder), rent);
        bytes memory ret = holder.exec(address(c), abi.encodeCall(ICollection.burn, (1)));
        assertEq(abi.decode(ret, (uint256)), reward);
        vm.expectRevert();
        c.ownerOf(1);
        assertEq(token.totalSupply(), reward);
        assertEq(token.balanceOf(address(holder)), reward);
        assertEq(c.owed(address(holder)), rent);
        assertEq(c.totalOwed(), rent);
        assertEq(address(c).balance, balance, "credited rent stays in the contract");
        assertEq(address(holder).balance, 0);
        assertEq(c.totalBurned(), 1);
    }

    function test_burn_onlyCollectionMintsToken() public {
        vm.expectRevert(MockToken.NotCollection.selector);
        token.mint(address(this), 1);
    }
}
