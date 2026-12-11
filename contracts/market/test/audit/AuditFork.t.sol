// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {AuditSuite} from "./AuditSuite.sol";
import {IHook} from "../../src/interfaces/IHook.sol";

interface IUniversalRouter {
    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable;
}

interface IPermit2 {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

interface IV4QuoterLike {
    struct QuoteExactSingleParams {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 exactAmount;
        bytes hookData;
    }

    function quoteExactInputSingle(QuoteExactSingleParams memory params)
        external
        returns (uint256 amountOut, uint256 gasEstimate);
    function quoteExactOutputSingle(QuoteExactSingleParams memory params)
        external
        returns (uint256 amountIn, uint256 gasEstimate);
}

interface IWETH9 {
    function deposit() external payable;
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

/// @notice Audit suite against the real PoolManager on an Ethereum mainnet fork, plus what only exists there:
///         Uniswap's deployed Universal Router, V4Quoter and Permit2, and the real WETH9.
///         Needs MAINNET_RPC_URL; skipped without it.
contract AuditForkTest is AuditSuite {
    address internal constant MAINNET_POOL_MANAGER = 0x000000000004444c5dc75cB358380D2e3dE08A90;
    address internal constant MAINNET_WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
    // Uniswap v4 deployments page (Ethereum mainnet)
    IUniversalRouter internal constant UR = IUniversalRouter(0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af);
    IV4QuoterLike internal constant QUOTER = IV4QuoterLike(0x52F0E24D1c21C8A0cB1e5a5dD6198556BD9E1203);
    IPermit2 internal constant PERMIT2 = IPermit2(0x000000000022D473030F116dDEE9F6B43aC78BA3);

    // Universal Router command and v4 actions
    uint8 internal constant CMD_SWEEP = 0x04;
    uint8 internal constant CMD_V4_SWAP = 0x10;
    uint8 internal constant SWAP_EXACT_IN_SINGLE = 0x06;
    uint8 internal constant SWAP_EXACT_OUT_SINGLE = 0x08;
    uint8 internal constant SETTLE_ALL = 0x0c;
    uint8 internal constant TAKE_ALL = 0x0f;

    struct ExactInputSingleParams {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 amountIn;
        uint128 amountOutMinimum;
        bytes hookData;
    }

    struct ExactOutputSingleParams {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 amountOut;
        uint128 amountInMaximum;
        bytes hookData;
    }

    function _env() internal override returns (bool) {
        string memory url = vm.envOr("MAINNET_RPC_URL", string(""));
        if (bytes(url).length == 0) return false;
        uint256 pinned = vm.envOr("MAINNET_FORK_BLOCK", uint256(0));
        if (pinned == 0) vm.createSelectFork(url);
        else vm.createSelectFork(url, pinned);
        manager = IPoolManager(MAINNET_POOL_MANAGER);
        weth = MAINNET_WETH;
        onFork = true;
        return true;
    }

    function _v4(bytes memory actions, bytes[] memory params, bool sweepEth, address to, uint256 value) internal {
        bytes memory commands = sweepEth ? abi.encodePacked(CMD_V4_SWAP, CMD_SWEEP) : abi.encodePacked(CMD_V4_SWAP);
        bytes[] memory inputs = new bytes[](sweepEth ? 2 : 1);
        inputs[0] = abi.encode(actions, params);
        if (sweepEth) inputs[1] = abi.encode(address(0), to, uint256(0));
        vm.prank(to);
        UR.execute{value: value}(commands, inputs, block.timestamp + 60);
    }

    function _approveUR(address who) internal {
        vm.startPrank(who);
        token.approve(address(PERMIT2), type(uint256).max);
        PERMIT2.approve(address(token), address(UR), type(uint160).max, uint48(block.timestamp + 1 days));
        vm.stopPrank();
    }

    /// @notice All four swap shapes through Uniswap's deployed Universal Router, each compared with the
    ///         deployed V4Quoter's quote taken immediately before (same block, same state): the quote equals
    ///         the execution to the wei, the fee is the SPEC's, the in-swap buyback runs inside the router's
    ///         unlock, and the books hold.
    function test_audit_fork_universalRouterAndQuoter_fourShapes() public {
        assertGt(address(UR).code.length, 0, "Universal Router");
        assertGt(address(QUOTER).code.length, 0, "V4Quoter");
        _openSteady();
        // a queue, so that every first swap of a block carries a buyback
        vm.prank(bob);
        (bool sent,) = address(hook).call{value: 2 ether}("");
        assertTrue(sent);
        _giveTokens(alice, 1_000_000 ether);
        _approveUR(alice);

        bytes[] memory params = new bytes[](3);
        uint256 eth0;
        uint256 tok0;

        // 1. buy, exact ETH in (small enough to stay inside the 1 % band, so the buyback behind it runs)
        _nextBlock();
        (uint256 quote,) = QUOTER.quoteExactInputSingle(
            IV4QuoterLike.QuoteExactSingleParams({poolKey: key, zeroForOne: true, exactAmount: 0.01 ether, hookData: ""})
        );
        params[0] = abi.encode(
            ExactInputSingleParams({
                poolKey: key, zeroForOne: true, amountIn: 0.01 ether, amountOutMinimum: uint128(quote), hookData: ""
            })
        );
        params[1] = abi.encode(Currency.wrap(address(0)), uint256(0.01 ether));
        params[2] = abi.encode(key.currency1, quote);
        (eth0, tok0) = (alice.balance, token.balanceOf(alice));
        uint256 queue0 = hook.queue();
        vm.recordLogs();
        _v4(abi.encodePacked(SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL), params, false, alice, 0.01 ether);
        Res memory r;
        _readLogs(vm.getRecordedLogs(), r);
        assertEq(eth0 - alice.balance, 0.01 ether);
        assertEq(token.balanceOf(alice) - tok0, quote, "quote == execution (buy exact in)");
        assertEq(r.fee, 0.0005 ether);
        assertEq(r.bbEvents, 1, "the in-swap buyback ran inside the Universal Router's unlock");
        assertEq(hook.queue(), queue0 + 0.0005 ether * 3 / 4 - r.bbSpent);
        _assertAccounting();

        // 2. buy, exact TOKEN out (ETH sent in excess, swept back)
        _nextBlock();
        (quote,) = QUOTER.quoteExactOutputSingle(
            IV4QuoterLike.QuoteExactSingleParams({
                poolKey: key, zeroForOne: true, exactAmount: 10_000 ether, hookData: ""
            })
        );
        params[0] = abi.encode(
            ExactOutputSingleParams({
                poolKey: key, zeroForOne: true, amountOut: 10_000 ether, amountInMaximum: uint128(quote), hookData: ""
            })
        );
        params[1] = abi.encode(Currency.wrap(address(0)), quote);
        params[2] = abi.encode(key.currency1, uint256(10_000 ether));
        (eth0, tok0) = (alice.balance, token.balanceOf(alice));
        vm.recordLogs();
        _v4(abi.encodePacked(SWAP_EXACT_OUT_SINGLE, SETTLE_ALL, TAKE_ALL), params, true, alice, quote + 1 ether);
        r.fee = 0;
        r.bbEvents = 0;
        _readLogs(vm.getRecordedLogs(), r);
        assertEq(token.balanceOf(alice) - tok0, 10_000 ether);
        assertEq(eth0 - alice.balance, quote, "quote == execution (buy exact out), fee included");
        assertGt(r.fee, 0);
        _assertAccounting();

        // 3. sell, exact TOKEN in (Permit2 pull)
        _nextBlock();
        (quote,) = QUOTER.quoteExactInputSingle(
            IV4QuoterLike.QuoteExactSingleParams({
                poolKey: key, zeroForOne: false, exactAmount: 20_000 ether, hookData: ""
            })
        );
        params[0] = abi.encode(
            ExactInputSingleParams({
                poolKey: key, zeroForOne: false, amountIn: 20_000 ether, amountOutMinimum: uint128(quote), hookData: ""
            })
        );
        params[1] = abi.encode(key.currency1, uint256(20_000 ether));
        params[2] = abi.encode(Currency.wrap(address(0)), quote);
        (eth0, tok0) = (alice.balance, token.balanceOf(alice));
        _v4(abi.encodePacked(SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL), params, false, alice, 0);
        assertEq(tok0 - token.balanceOf(alice), 20_000 ether);
        assertEq(alice.balance - eth0, quote, "quote == execution (sell exact in), net of the fee");
        _assertAccounting();

        // 4. sell, exact ETH out
        _nextBlock();
        (quote,) = QUOTER.quoteExactOutputSingle(
            IV4QuoterLike.QuoteExactSingleParams({
                poolKey: key, zeroForOne: false, exactAmount: 0.2 ether, hookData: ""
            })
        );
        params[0] = abi.encode(
            ExactOutputSingleParams({
                poolKey: key, zeroForOne: false, amountOut: 0.2 ether, amountInMaximum: uint128(quote), hookData: ""
            })
        );
        params[1] = abi.encode(key.currency1, quote);
        params[2] = abi.encode(Currency.wrap(address(0)), uint256(0.2 ether));
        (eth0, tok0) = (alice.balance, token.balanceOf(alice));
        _v4(abi.encodePacked(SWAP_EXACT_OUT_SINGLE, SETTLE_ALL, TAKE_ALL), params, false, alice, 0);
        assertEq(alice.balance - eth0, 0.2 ether, "exactly the ETH asked for");
        assertEq(tok0 - token.balanceOf(alice), quote, "quote == execution (sell exact out)");
        _assertAccounting();
    }

    /// @notice In the opening block (50 % fee) the router and the quoter still agree.
    function test_audit_fork_universalRouter_inTheOpeningBlock() public {
        _open(8 ether);
        assertEq(hook.currentFee(), 5000);
        (uint256 quote,) = QUOTER.quoteExactInputSingle(
            IV4QuoterLike.QuoteExactSingleParams({poolKey: key, zeroForOne: true, exactAmount: 1 ether, hookData: ""})
        );
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(
            ExactInputSingleParams({
                poolKey: key, zeroForOne: true, amountIn: 1 ether, amountOutMinimum: uint128(quote), hookData: ""
            })
        );
        params[1] = abi.encode(Currency.wrap(address(0)), uint256(1 ether));
        params[2] = abi.encode(key.currency1, quote);
        _v4(abi.encodePacked(SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL), params, false, alice, 1 ether);
        assertEq(token.balanceOf(alice), quote);
        (, uint256 fees,,,) = hook.totals();
        assertEq(fees, 0.5 ether);
        _assertAccounting();
    }

    /// @notice Royalties paid in real WETH9: `withdraw` sends the ETH with a 2300-gas stipend; the hook's
    ///         `receive()` must not need more for that sender.
    function test_audit_fork_unwrapRoyalties_realWeth_2300Stipend() public {
        vm.deal(bob, 10 ether);
        vm.startPrank(bob);
        IWETH9(weth).deposit{value: 1 ether}();
        IWETH9(weth).transfer(address(hook), 1 ether);
        vm.stopPrank();
        uint256 reserve = hook.launchReserve();
        vm.prank(mallory);
        hook.unwrapRoyalties();
        assertEq(IWETH9(weth).balanceOf(address(hook)), 0);
        assertEq(hook.launchReserve(), reserve + 0.75 ether);
        assertEq(hook.projectDue(), 0.25 ether);
        _assertAccounting();
        vm.expectRevert(IHook.NothingDue.selector);
        hook.unwrapRoyalties();
        // gas the hook's receive() uses for a WETH sender
        vm.deal(weth, weth.balance + 1 ether);
        vm.prank(weth);
        uint256 g = gasleft();
        (bool ok,) = address(hook).call{value: 1, gas: 2300}("");
        g = g - gasleft();
        assertTrue(ok, "receive() from WETH must fit the 2300 stipend");
        emit log_named_uint("gas of the call into receive() from WETH (incl. call overhead)", g);
    }
}
