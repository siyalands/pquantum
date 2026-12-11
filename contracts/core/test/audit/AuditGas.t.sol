// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ICollection} from "../../src/interfaces/ICollection.sol";
import {Base} from "../utils/Base.sol";
import {LockHarness} from "../utils/Harness.sol";

/// Gas of the lock check at high levels (the harness in mode 2 runs the whole check and tolerates only a
/// wrong k), to confirm that a mint stays far below the per-transaction gas cap (EIP-7825, 2^24).
contract AuditGasTest is Base {
    function test_audit_mintGasAtHighLevels() public {
        _setUpWorld();
        _deploy(2, 40, 40);
        LockHarness h = new LockHarness();
        uint16[4] memory levels = [uint16(96), 128, 192, 256];
        address miner = address(0xA11CE);
        for (uint256 i = 0; i < levels.length; ++i) {
            uint16 level = levels[i];
            uint256 p = c.primeOf(level);
            // any prime in the Hasse interval passes 6.1-6.4; n*G = O needs the true order, so search the
            // counter for nothing: instead take the BadOrder path cost twice as the bound of the full check
            uint256 n = p + 2;
            while (!(h.orderShapeOk(n, p) && h.isPrime(n))) n += 2;
            _advance(700);
            uint256 price = c.mintPrice();
            vm.deal(miner, price);
            vm.prank(miner);
            uint256 g0 = gasleft();
            (bool ok, bytes memory ret) =
                address(c).call{value: price}(abi.encodeCall(ICollection.mint, (level, uint64(i), 0, n, 5)));
            uint256 used = g0 - gasleft();
            assertFalse(ok);
            assertEq(bytes4(ret), ICollection.BadOrder.selector);
            emit log_named_uint("level", level);
            emit log_named_uint("  gas until n*G != O (order checks + one scalar multiplication)", used);
            // a full mint adds one more scalar multiplication and about 150k of bookkeeping
            assertLt(2 * used + 300_000, 1 << 24);
        }
    }
}
