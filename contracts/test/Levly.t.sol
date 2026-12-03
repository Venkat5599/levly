// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {ERC8183} from "../src/erc8183/ERC8183.sol";
import {IERC8183Hook} from "../src/erc8183/IERC8183Hook.sol";
import {IDisburser} from "../src/erc8183/IDisburser.sol";
import {Levly} from "../src/Levly.sol";
import {MockUSDC} from "../src/mocks/MockUSDC.sol";
import {LevlyFixture, FreezableUSDC, MockScheduleService} from "./utils/LevlyFixture.sol";

contract LevlyTest is LevlyFixture {
    bytes32 internal constant PRICE_LEVELLED = keccak256("PriceLevelled(bytes32,uint256,address,uint256)");
    bytes32 internal constant REFUNDED = keccak256("Refunded(bytes32,uint256,address,uint256)");
    bytes32 internal constant FINDER_PAID = keccak256("FinderPaid(bytes32,uint256,address,uint256)");
    bytes32 internal constant CREDITED = keccak256("Credited(address,uint256)");
    bytes32 internal constant SALE_DROPPED = keccak256("SaleDropped(bytes32,uint256)");

    function _count(Vm.Log[] memory logs, bytes32 topic) internal view returns (uint256 n) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(levly) && logs[i].topics[0] == topic) ++n;
        }
    }

    // ================================================================ CUJ 1

    /// Sales at 9 and 7 whose own quotes do not overlap each other's range; a posted quote at 5
    /// overlaps both. Exactly the CUJ 1 numbers: 4, 2 and a fee of 0.6.
    function test_CUJ1_postedLowerQuoteRefundsEarlierBuyers() public {
        uint64 t0 = _now();
        uint256 j1 = _buyComplete(b1, 9 * U);
        vm.warp(t0 + 950);
        uint256 j2 = _buyComplete(b2, 7 * U);
        assertEq(levly.saleOf(j1).floor, 9 * U);
        assertEq(levly.saleOf(j2).floor, 7 * U);

        vm.warp(t0 + 1000);
        Levly.Quote memory q = _q(b3, 5 * U, t0 + 800, t0 + 1000);
        bytes memory sig = _sign(sellerKey, q);
        vm.recordLogs();
        vm.prank(b3);
        levly.postQuote(q, sig);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(usdc.balanceOf(b1), 4 * U);
        assertEq(usdc.balanceOf(b2), 2 * U);
        assertEq(usdc.balanceOf(b3), 600_000);
        assertEq(_count(logs, PRICE_LEVELLED), 1);
        assertEq(_count(logs, REFUNDED), 2);
        assertEq(_count(logs, FINDER_PAID), 2);

        Levly.Sale memory s1 = levly.saleOf(j1);
        assertEq(s1.floor, 5 * U);
        assertEq(s1.refunded, 4 * U);
        assertEq(s1.feePaid, 400_000);
        Levly.Sale memory s2 = levly.saleOf(j2);
        assertEq(s2.refunded, 2 * U);
        assertEq(s2.feePaid, 200_000);
        // Levly holds the seller shares: (5 - 0.4) + (5 - 0.2)
        assertEq(usdc.balanceOf(address(levly)), 9_400_000);

        // Posting the same quote again changes nothing.
        vm.recordLogs();
        vm.prank(b3);
        levly.postQuote(q, sig);
        assertEq(_count(vm.getRecordedLogs(), PRICE_LEVELLED), 0);
        assertEq(usdc.balanceOf(b3), 600_000);
    }

    /// Both sales inside each other's window: B2's quote at 7 levels B1 when it is used, then the
    /// posted 5 levels both. B1 still nets to 5 in total.
    function test_CUJ1_overlappingSalesNetToFloor() public {
        uint256 j1 = _buyComplete(b1, 9 * U);
        vm.warp(block.timestamp + 100);
        uint256 j2 = _open(b2, 7 * U); // setBudget point at 7 levels the completed B1 sale
        assertEq(usdc.balanceOf(b1), 2 * U);
        _fund(j2, b2, 7 * U);
        _submit(j2);
        _settle(j2, b2);

        vm.warp(block.timestamp + 100);
        _post(_qNow(b3, 5 * U));
        assertEq(usdc.balanceOf(b1), 4 * U);
        assertEq(usdc.balanceOf(b2), 2 * U);
        assertEq(usdc.balanceOf(b3), 400_000); // fee only on the refund caused by the posted quote
        assertEq(levly.saleOf(j1).floor, 5 * U);
        assertEq(levly.saleOf(j2).floor, 5 * U);
    }

    // ================================================================ CUJ 2

    function test_CUJ2_laterHigherSaleRefundedAtCompletion() public {
        _buyComplete(b1, 5 * U);
        vm.warp(block.timestamp + 300);
        uint256 j2 = _open(b2, 9 * U);
        _fund(j2, b2, 9 * U);
        Levly.Sale memory s = levly.saleOf(j2);
        assertEq(s.floor, 5 * U);
        assertEq(uint8(s.status), uint8(Levly.SaleStatus.Pending));
        assertEq(levly.pendingFindersOf(j2).length, 0);

        _submit(j2);
        vm.recordLogs();
        _settle(j2, b2);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(usdc.balanceOf(b2), 4 * U);
        assertEq(_count(logs, REFUNDED), 1);
        assertEq(_count(logs, FINDER_PAID), 0);
        s = levly.saleOf(j2);
        assertEq(uint8(s.status), uint8(Levly.SaleStatus.Completed));
        assertEq(s.refunded, 4 * U);
        assertEq(s.feePaid, 0);
    }

    // ================================================================ CUJ 3

    function test_CUJ3_sellerCannotTakeMoneyEarly() public {
        uint256 j = _buyComplete(b1, 9 * U);
        Levly.Sale memory s = levly.saleOf(j);
        assertEq(s.protectedUntil, s.paidAt + WINDOW);

        levly.release(_bookId());
        assertEq(usdc.balanceOf(seller), 0);
        assertEq(usdc.balanceOf(address(levly)), 9 * U);

        vm.warp(s.protectedUntil);
        levly.release(_bookId());
        assertEq(usdc.balanceOf(seller), 0);

        vm.warp(s.protectedUntil + 1);
        vm.prank(stranger);
        levly.release(_bookId());
        assertEq(usdc.balanceOf(seller), 9 * U);
        assertEq(usdc.balanceOf(address(levly)), 0);
        assertEq(uint8(levly.saleOf(j).status), uint8(Levly.SaleStatus.Released));
        (Levly.Sale[] memory live,) = levly.getBook(_bookId());
        assertEq(live.length, 0);

        // A release with nothing due is a no-op.
        levly.release(_bookId());
        assertEq(usdc.balanceOf(seller), 9 * U);
    }

    function test_CUJ3_releaseSkipsUnprotectedOnlyAndPaysShareAfterFees() public {
        uint256 j1 = _buyComplete(b1, 10 * U);
        vm.warp(block.timestamp + 500);
        uint256 j2 = _buyComplete(b2, 10 * U);
        _post(_qNow(b3, 8 * U)); // both sales: refund 2, fee 0.2
        vm.warp(levly.saleOf(j1).protectedUntil + 1);
        levly.release(_bookId());
        assertEq(usdc.balanceOf(seller), 7_800_000);
        assertEq(uint8(levly.saleOf(j2).status), uint8(Levly.SaleStatus.Completed));
        vm.warp(levly.saleOf(j2).protectedUntil + 1);
        levly.release(_bookId());
        assertEq(usdc.balanceOf(seller), 15_600_000);
        assertEq(usdc.balanceOf(address(levly)), 0);
    }

    // ================================================================ CUJ 5

    function test_CUJ5_buyerSettlesAfterCheck() public {
        uint256 j = _buy(b1, 9 * U);
        _submit(j);
        assertEq(levly.submittedAt(j), _now());
        _settle(j, b1);
        assertEq(uint8(core.getJob(j).status), uint8(ERC8183.JobStatus.Completed));
        assertEq(uint8(levly.saleOf(j).status), uint8(Levly.SaleStatus.Completed));
        assertEq(usdc.balanceOf(address(levly)), 9 * U);
    }

    function test_CUJ5_buyerRejectsBadDelivery() public {
        uint256 j = _buy(b1, 9 * U);
        _submit(j);
        vm.prank(b1);
        levly.rejectDelivery(j);
        assertEq(usdc.balanceOf(b1), 9 * U);
        assertEq(uint8(core.getJob(j).status), uint8(ERC8183.JobStatus.Rejected));
        assertEq(uint8(levly.saleOf(j).status), uint8(Levly.SaleStatus.Dropped));
        (Levly.Sale[] memory live,) = levly.getBook(_bookId());
        assertEq(live.length, 0);
    }

    function test_CUJ5_anyoneSettlesAfterAckTimeout() public {
        uint256 j = _buy(b1, 9 * U);
        _submit(j);
        vm.prank(stranger);
        vm.expectRevert(Levly.AckWindowOpen.selector);
        levly.settle(j);
        vm.warp(block.timestamp + ACK);
        vm.prank(stranger);
        levly.settle(j);
        assertEq(uint8(levly.saleOf(j).status), uint8(Levly.SaleStatus.Completed));
    }

    // ================================================================ levelling details

    function test_pendingSaleLevellingPaidAtCompletion() public {
        uint256 j = _buy(b1, 10 * U);
        vm.recordLogs();
        _post(_qNow(b3, 6 * U));
        assertEq(_count(vm.getRecordedLogs(), PRICE_LEVELLED), 1);
        assertEq(levly.pendingFee(j, b3), 400_000);
        assertEq(usdc.balanceOf(b1), 0);
        assertEq(usdc.balanceOf(b3), 0);
        _post(_qNow(b2, 4 * U));
        assertEq(levly.pendingFee(j, b2), 200_000);
        assertEq(levly.pendingFeeTotal(j), 600_000);
        assertEq(levly.saleOf(j).floor, 4 * U);
        assertEq(levly.saleOf(j).feePaid, 0);

        _submit(j);
        _settle(j, b1);
        assertEq(usdc.balanceOf(b1), 6 * U);
        assertEq(usdc.balanceOf(b3), 400_000);
        assertEq(usdc.balanceOf(b2), 200_000);
        Levly.Sale memory s = levly.saleOf(j);
        assertEq(s.refunded, 6 * U);
        assertEq(s.feePaid, 600_000);
        assertEq(levly.pendingFeeTotal(j), 0);
        assertEq(levly.pendingFee(j, b3), 0);
        assertEq(usdc.balanceOf(address(levly)), s.floor - s.feePaid);
    }

    function test_postedQuoteBeforeSaleSetsInitialFloorAndPendingFee() public {
        _post(_qNow(b3, 6 * U));
        uint256 j = _buy(b1, 10 * U);
        assertEq(levly.saleOf(j).floor, 6 * U);
        assertEq(levly.pendingFee(j, b3), 400_000);
        _submit(j);
        _settle(j, b1);
        assertEq(usdc.balanceOf(b1), 4 * U);
        assertEq(usdc.balanceOf(b3), 400_000);
    }

    function test_nonOverlappingPointDoesNotLevel() public {
        uint256 j = _buyComplete(b1, 10 * U);
        vm.warp(block.timestamp + WINDOW + 1);
        _post(_qNow(b3, 1 * U));
        assertEq(levly.saleOf(j).floor, 10 * U);
        assertEq(usdc.balanceOf(b1), 0);
        // A quote issued in the past that overlaps the range does level.
        _post(_q(b3, 5 * U, _now() - WINDOW - 1, _now() - WINDOW + 10));
        assertEq(levly.saleOf(j).floor, 5 * U);
    }

    function test_finderFeeCap_completed() public {
        uint256 j = _buyComplete(b1, 100 * U);
        _post(_qNow(b3, 1 * U)); // delta 99, fee 9.9 capped to the 1 left in the floor
        assertEq(usdc.balanceOf(b1), 99 * U);
        assertEq(usdc.balanceOf(b3), 1 * U);
        Levly.Sale memory s = levly.saleOf(j);
        assertEq(s.floor, 1 * U);
        assertEq(s.feePaid, 1 * U);
        assertEq(usdc.balanceOf(address(levly)), 0);

        // The floor never drops below fees already paid.
        vm.recordLogs();
        _post(_qNow(b2, 0));
        assertEq(_count(vm.getRecordedLogs(), PRICE_LEVELLED), 0);
        assertEq(levly.saleOf(j).floor, 1 * U);

        vm.warp(s.protectedUntil + 1);
        levly.release(_bookId());
        assertEq(usdc.balanceOf(seller), 0);
        assertEq(uint8(levly.saleOf(j).status), uint8(Levly.SaleStatus.Released));
    }

    function test_finderFeeCap_pending() public {
        uint256 j = _buy(b1, 100 * U);
        _post(_qNow(b3, 1 * U));
        assertEq(levly.pendingFee(j, b3), 1 * U);
        _post(_qNow(b2, 0));
        assertEq(levly.saleOf(j).floor, 1 * U);
        assertEq(levly.pendingFee(j, b2), 0);
        _submit(j);
        _settle(j, b1);
        assertEq(usdc.balanceOf(b1), 99 * U);
        assertEq(usdc.balanceOf(b3), 1 * U);
        assertEq(usdc.balanceOf(address(levly)), 0);
    }

    function test_setBudgetPointCarriesNoFee() public {
        uint256 j1 = _buyComplete(b1, 10 * U);
        _open(b2, 6 * U);
        assertEq(usdc.balanceOf(b1), 4 * U);
        assertEq(levly.saleOf(j1).feePaid, 0);
        assertEq(usdc.balanceOf(seller), 0);
    }

    function test_zeroPriceSaleCompletes() public {
        uint256 j1 = _buyComplete(b1, 10 * U);
        uint256 j0 = _buy(b2, 0); // its setBudget point at 0 levels the first sale
        assertEq(usdc.balanceOf(b1), 10 * U);
        _submit(j0);
        _settle(j0, b2);
        assertEq(uint8(levly.saleOf(j0).status), uint8(Levly.SaleStatus.Completed));
        assertEq(levly.saleOf(j1).floor, 0);
        assertEq(usdc.balanceOf(address(levly)), 0);
    }

    function test_rebudgetReplacesQuote() public {
        uint256 j = _createJob(b1);
        Levly.Quote memory q1 = _qNow(b1, 10 * U);
        _setBudget(j, q1, _sign(sellerKey, q1));
        Levly.Quote memory q2 = _qNow(b1, 8 * U);
        _setBudget(j, q2, _sign(sellerKey, q2));
        assertEq(levly.quoteOf(j).price, 8 * U);
        assertEq(levly.quoteOf(j).nonce, q2.nonce);
        assertTrue(levly.nonceUsed(seller, q1.nonce));
        _setReceiver(j);
        _fund(j, b1, 8 * U);
        assertEq(levly.saleOf(j).price, 8 * U);
    }

    // ================================================================ frozen recipients

    function test_frozenRecipientsAreCreditedAndCanClaim() public {
        _buyComplete(b2, 5 * U);
        uint256 j1 = _buy(b1, 9 * U);
        usdc.setFrozen(b1, true);
        _submit(j1);
        vm.recordLogs();
        _settle(j1, b1); // refund 4 to a frozen buyer is credited
        assertEq(_count(vm.getRecordedLogs(), CREDITED), 1);
        assertEq(levly.credit(b1), 4 * U);
        assertEq(usdc.balanceOf(b1), 0);

        // Levelling with a frozen buyer and a finder whose transfer returns false.
        usdc.setSilent(b3, true);
        _post(_qNow(b3, 3 * U));
        assertEq(levly.credit(b1), 6 * U);
        assertEq(levly.credit(b3), 400_000); // 0.2 from each sale
        assertEq(usdc.balanceOf(b2), 2 * U); // unaffected buyer still receives a push

        vm.prank(b1);
        vm.expectRevert(abi.encodeWithSelector(FreezableUSDC.Frozen.selector, b1));
        levly.claim();
        usdc.setFrozen(b1, false);
        vm.prank(b1);
        levly.claim();
        assertEq(usdc.balanceOf(b1), 6 * U);
        assertEq(levly.credit(b1), 0);

        vm.prank(b3);
        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(usdc)));
        levly.claim();
        usdc.setSilent(b3, false);
        vm.prank(b3);
        levly.claim();
        assertEq(usdc.balanceOf(b3), 400_000);

        // Frozen seller: release credits the share.
        usdc.setFrozen(seller, true);
        vm.warp(block.timestamp + WINDOW + 1);
        levly.release(_bookId());
        assertEq(levly.credit(seller), 2 * (3 * U - 200_000));
        assertEq(usdc.balanceOf(address(levly)), levly.credit(seller));
        usdc.setFrozen(seller, false);
        vm.prank(seller);
        levly.claim();
        assertEq(usdc.balanceOf(address(levly)), 0);
    }

    // ================================================================ expiry and sync

    function test_syncAfterExpiryDropsSale() public {
        uint256 j = _buy(b1, 10 * U);
        vm.prank(b1);
        vm.expectRevert(Levly.WrongStatus.selector);
        levly.sync(j); // job still Funded

        vm.warp(core.getJob(j).expiredAt);
        core.claimRefund(j);
        assertEq(usdc.balanceOf(b1), 10 * U);
        levly.sync(j);
        assertEq(uint8(levly.saleOf(j).status), uint8(Levly.SaleStatus.Dropped));
        (Levly.Sale[] memory live,) = levly.getBook(_bookId());
        assertEq(live.length, 0);
        vm.expectRevert(Levly.WrongStatus.selector);
        levly.sync(j);
    }

    function test_syncAfterSubmittedExpiryClearsPendingFees() public {
        uint256 j = _buy(b1, 10 * U);
        _post(_qNow(b3, 5 * U));
        _submit(j);
        vm.warp(uint256(core.getJob(j).expiredAt) + 1 hours);
        core.claimRefund(j);
        levly.sync(j);
        assertEq(levly.pendingFeeTotal(j), 0);
        assertEq(levly.pendingFee(j, b3), 0);
        assertEq(usdc.balanceOf(b3), 0);
        vm.expectRevert(Levly.WrongStatus.selector);
        levly.settle(j);
    }

    function test_releaseDropsStalePendingSales() public {
        uint256 j = _buy(b1, 10 * U);
        vm.warp(core.getJob(j).expiredAt);
        core.claimRefund(j);
        vm.recordLogs();
        levly.release(_bookId());
        assertEq(_count(vm.getRecordedLogs(), SALE_DROPPED), 1);
        assertEq(uint8(levly.saleOf(j).status), uint8(Levly.SaleStatus.Dropped));
    }

    // ================================================================ limits

    function _buyer(uint256 i) internal returns (address) {
        return makeAddr(string(abi.encodePacked("buyer", vm.toString(i))));
    }

    function test_bookFull_thenFreedByRelease() public {
        uint256 first;
        for (uint256 i; i < 32; ++i) {
            uint256 j = _buy(_buyer(i), 10 * U);
            if (i == 0) first = j;
        }
        address extra = _buyer(99);
        uint256 jx = _open(extra, 10 * U);
        usdc.mint(extra, 10 * U);
        vm.startPrank(extra);
        usdc.approve(address(core), 10 * U);
        vm.expectRevert(Levly.BookFull.selector);
        core.fund(jx, address(usdc), 10 * U, "");
        vm.stopPrank();

        _submit(first);
        _settle(first, _buyer(0));
        vm.warp(block.timestamp + WINDOW + 1);
        levly.release(_bookId());
        vm.prank(extra);
        core.fund(jx, address(usdc), 10 * U, "");
        (Levly.Sale[] memory live,) = levly.getBook(_bookId());
        assertEq(live.length, 32);
    }

    function test_bookFull_staleSalesNotCounted() public {
        for (uint256 i; i < 32; ++i) {
            _buy(_buyer(i), 10 * U);
        }
        uint256 j1 = 1;
        vm.warp(core.getJob(j1).expiredAt);
        core.claimRefund(j1); // no sync: the live-sale count drops it
        uint256 jx = _buy(_buyer(99), 10 * U);
        assertEq(uint8(levly.saleOf(j1).status), uint8(Levly.SaleStatus.Dropped));
        assertEq(uint8(levly.saleOf(jx).status), uint8(Levly.SaleStatus.Pending));
    }

    function test_pointsFull_andPruning() public {
        for (uint256 i; i < 64; ++i) {
            _post(_qNow(b3, (100 - i) * U));
        }
        Levly.Quote memory q = _qNow(b3, 1 * U);
        bytes memory sig = _sign(sellerKey, q);
        vm.expectRevert(Levly.PointsFull.selector);
        levly.postQuote(q, sig);

        // setBudget is also blocked while the book is full.
        uint256 j = _createJob(b1);
        Levly.Quote memory qb = _qNow(b1, 5 * U);
        bytes memory sigb = _sign(sellerKey, qb);
        vm.expectRevert(Levly.PointsFull.selector);
        _setBudget(j, qb, sigb);

        // Points expire from the book once validUntil < now - 2 * WINDOW.
        vm.warp(block.timestamp + 60 + 2 * WINDOW + 1);
        _post(_qNow(b3, 1 * U));
        (, Levly.Point[] memory pts) = levly.getBook(_bookId());
        assertEq(pts.length, 1);
        assertEq(pts[0].price, 1 * U);
        assertEq(pts[0].finder, b3);
    }

    function test_pruningKeepsRecentPointsInOrder() public {
        _post(_qNow(b3, 9 * U));
        vm.warp(block.timestamp + 1000);
        _post(_qNow(b3, 8 * U));
        vm.warp(block.timestamp + 1000); // first point is now older than 2 * WINDOW
        _post(_qNow(b3, 7 * U));
        (, Levly.Point[] memory pts) = levly.getBook(_bookId());
        assertEq(pts.length, 2);
        assertEq(pts[0].price, 8 * U);
        assertEq(pts[1].price, 7 * U);
    }

    // ================================================================ gas

    /// forge-config: default.isolate = true
    function test_gas_levelOver32Sales() public {
        for (uint256 i; i < 32; ++i) {
            _buyComplete(_buyer(i), 10 * U);
        }
        (Levly.Sale[] memory live,) = levly.getBook(_bookId());
        assertEq(live.length, 32);
        Levly.Quote memory q = _qNow(b3, 5 * U);
        bytes memory sig = _sign(sellerKey, q);
        vm.prank(b3);
        uint256 g0 = gasleft();
        levly.postQuote(q, sig);
        uint256 used = g0 - gasleft();
        console2.log("gas for a level over 32 completed sales:", used);
        assertLt(used, 5_000_000);
        assertEq(usdc.balanceOf(b3), 32 * 500_000);
        assertEq(usdc.balanceOf(_buyer(31)), 5 * U);
    }

    // ================================================================ errors

    function test_err_OnlyCore() public {
        vm.startPrank(stranger);
        vm.expectRevert(Levly.OnlyCore.selector);
        levly.beforeAction(1, ERC8183.fund.selector, "");
        vm.expectRevert(Levly.OnlyCore.selector);
        levly.afterAction(1, ERC8183.fund.selector, "");
        vm.expectRevert(Levly.OnlyCore.selector);
        levly.onDisbursement(1, ERC8183.complete.selector, address(usdc), 1, "");
        vm.stopPrank();
    }

    function test_err_NotLevlyJob_evaluator() public {
        vm.prank(b1);
        uint256 j = core.createJob(seller, stranger, uint48(block.timestamp + 2 hours), "x", address(levly), 0);
        Levly.Quote memory q = _qNow(b1, 1 * U);
        bytes memory sig = _sign(sellerKey, q);
        vm.expectRevert(Levly.NotLevlyJob.selector);
        _setBudget(j, q, sig);
    }

    function test_err_NotLevlyJob_payoutReceiver() public {
        uint256 j = _createJob(b1);
        Levly.Quote memory q = _qNow(b1, 1 * U);
        _setBudget(j, q, _sign(sellerKey, q));
        usdc.mint(b1, 1 * U);
        vm.startPrank(b1);
        usdc.approve(address(core), 1 * U);
        vm.expectRevert(Levly.NotLevlyJob.selector);
        core.fund(j, address(usdc), 1 * U, "");
        vm.stopPrank();
    }

    function test_err_WrongToken() public {
        MockUSDC other = new MockUSDC();
        vm.prank(admin);
        core.setPaymentTokenAllowed(address(other), true);
        uint256 j = _createJob(b1);
        Levly.Quote memory q = _qNow(b1, 1 * U);
        bytes memory sig = _sign(sellerKey, q);
        vm.prank(seller);
        vm.expectRevert(Levly.WrongToken.selector);
        core.setBudget(j, address(other), q.price, abi.encode(q, sig));
    }

    function test_err_WrongToken_onDisbursement() public {
        uint256 j = _buy(b1, 1 * U);
        vm.prank(address(core));
        vm.expectRevert(Levly.WrongToken.selector);
        levly.onDisbursement(j, ERC8183.complete.selector, address(0xdead), 1 * U, "");
    }

    function test_err_BadSignature() public {
        uint256 j = _createJob(b1);
        Levly.Quote memory q = _qNow(b1, 1 * U);
        bytes memory sig = _sign(0xB0B, q);
        vm.expectRevert(Levly.BadSignature.selector);
        _setBudget(j, q, sig);
        vm.expectRevert(Levly.BadSignature.selector);
        levly.postQuote(q, sig);
        vm.expectRevert(Levly.BadSignature.selector);
        levly.postQuote(q, hex"1234");
    }

    function test_err_NotParty() public {
        uint256 j = _createJob(b1);
        Levly.Quote memory q = _qNow(b2, 1 * U);
        bytes memory sig = _sign(sellerKey, q);
        vm.expectRevert(Levly.NotParty.selector);
        _setBudget(j, q, sig);
    }

    function test_err_PriceMismatch() public {
        uint256 j = _createJob(b1);
        Levly.Quote memory q = _qNow(b1, 1 * U);
        bytes memory sig = _sign(sellerKey, q);
        vm.prank(seller);
        vm.expectRevert(Levly.PriceMismatch.selector);
        core.setBudget(j, address(usdc), 2 * U, abi.encode(q, sig));
    }

    function test_err_QuoteNotActive() public {
        uint256 j = _createJob(b1);
        Levly.Quote memory q = _q(b1, 1 * U, _now() + 10, _now() + 60);
        bytes memory sig = _sign(sellerKey, q);
        vm.expectRevert(Levly.QuoteNotActive.selector);
        _setBudget(j, q, sig);
        q = _q(b1, 1 * U, _now() - 100, _now() - 1);
        sig = _sign(sellerKey, q);
        vm.expectRevert(Levly.QuoteNotActive.selector);
        _setBudget(j, q, sig);
    }

    function test_err_QuoteMalformed() public {
        uint256 j = _createJob(b1);
        Levly.Quote memory q = _q(b1, 1 * U, _now(), _now() + TTL + 1);
        bytes memory sig = _sign(sellerKey, q);
        vm.expectRevert(Levly.QuoteMalformed.selector);
        _setBudget(j, q, sig);
        vm.expectRevert(Levly.QuoteMalformed.selector);
        levly.postQuote(q, sig);
        q = _q(b1, 1 * U, _now(), _now() - 1);
        sig = _sign(sellerKey, q);
        vm.expectRevert(Levly.QuoteMalformed.selector);
        levly.postQuote(q, sig);
    }

    function test_err_NonceUsed() public {
        uint256 j1 = _createJob(b1);
        Levly.Quote memory q = _qNow(b1, 1 * U);
        bytes memory sig = _sign(sellerKey, q);
        _setBudget(j1, q, sig);
        uint256 j2 = _createJob(b1);
        vm.expectRevert(Levly.NonceUsed.selector);
        _setBudget(j2, q, sig);
    }

    function test_err_NoQuote() public {
        uint256 j = _createJob(b1);
        vm.prank(seller);
        vm.expectRevert(Levly.NoQuote.selector);
        core.setBudget(j, address(usdc), 1, "");

        vm.prank(b1);
        vm.expectRevert(Levly.NoQuote.selector);
        core.fund(j, address(0), 0, "");

        vm.prank(seller);
        vm.expectRevert(Levly.NoQuote.selector);
        core.submit(j, D, "");
    }

    function test_err_JobTooShort() public {
        vm.prank(b1);
        uint256 j = core.createJob(seller, address(levly), uint48(block.timestamp + 1 hours), "x", address(levly), 0);
        Levly.Quote memory q = _qNow(b1, 1 * U);
        _setBudget(j, q, _sign(sellerKey, q));
        _setReceiver(j);
        usdc.mint(b1, 1 * U);
        vm.startPrank(b1);
        usdc.approve(address(core), 1 * U);
        vm.expectRevert(Levly.JobTooShort.selector);
        core.fund(j, address(usdc), 1 * U, "");
        vm.stopPrank();
    }

    function test_err_WrongDeliverable() public {
        uint256 j = _buy(b1, 1 * U);
        bytes32 other = sha256("other bytes");
        vm.prank(seller);
        vm.expectRevert(Levly.WrongDeliverable.selector);
        core.submit(j, other, "");
    }

    function test_err_NotBuyer() public {
        uint256 j = _buy(b1, 1 * U);
        _submit(j);
        vm.prank(stranger);
        vm.expectRevert(Levly.NotBuyer.selector);
        levly.rejectDelivery(j);
    }

    function test_err_AckWindowClosed() public {
        uint256 j = _buy(b1, 1 * U);
        _submit(j);
        vm.warp(block.timestamp + ACK);
        vm.prank(b1);
        vm.expectRevert(Levly.AckWindowClosed.selector);
        levly.rejectDelivery(j);
    }

    function test_err_WrongStatus() public {
        uint256 j = _buy(b1, 1 * U);
        vm.prank(b1);
        vm.expectRevert(Levly.WrongStatus.selector);
        levly.settle(j); // not submitted
        vm.prank(b1);
        vm.expectRevert(Levly.WrongStatus.selector);
        levly.rejectDelivery(j); // not submitted
        vm.expectRevert(Levly.WrongStatus.selector);
        levly.settle(999); // unknown job
        vm.prank(address(core));
        vm.expectRevert(Levly.WrongStatus.selector);
        levly.onDisbursement(j, ERC8183.settleClaim.selector, address(usdc), 1 * U, "");
        vm.prank(address(core));
        vm.expectRevert(Levly.WrongStatus.selector);
        levly.onDisbursement(999, ERC8183.complete.selector, address(usdc), 1 * U, "");

        _submit(j);
        _settle(j, b1);
        vm.prank(b1);
        vm.expectRevert(Levly.WrongStatus.selector);
        levly.settle(j); // already completed
    }

    function test_err_WrongStatus_partialSettlementBlocked() public {
        uint256 j = _buy(b1, 4 * U);
        vm.prank(b1);
        vm.expectRevert(Levly.WrongStatus.selector);
        core.settleClaim(j, 4 * U, D, "");
    }

    function test_err_AmountMismatch() public {
        vm.prank(admin);
        core.setPlatformFee(100, admin);
        uint256 j = _buy(b1, 10 * U);
        _submit(j);
        vm.prank(b1);
        vm.expectRevert(Levly.AmountMismatch.selector);
        levly.settle(j);
    }

    function test_err_NothingToClaim() public {
        vm.prank(b1);
        vm.expectRevert(Levly.NothingToClaim.selector);
        levly.claim();
    }

    // ================================================================ schedule service

    function test_scheduleRelease_unsetIsNoop() public {
        _buyComplete(b1, 1 * U);
        assertEq(levly.scheduleRelease(_bookId()), 0);
    }

    function test_scheduleRelease_callsService() public {
        MockScheduleService sched = new MockScheduleService();
        levly = _deployLevly(address(sched));
        vm.prank(admin);
        core.setHookWhitelist(address(levly), true);
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(levly).call{value: 1 ether}("");
        assertTrue(ok);

        assertEq(levly.scheduleRelease(_bookId()), 0); // empty book
        assertEq(sched.calls(), 0);

        _buyComplete(b1, 1 * U);
        vm.warp(block.timestamp + 100);
        uint256 j2 = _buy(b2, 1 * U);
        uint64 latest = levly.saleOf(j2).protectedUntil;
        vm.expectEmit(true, false, false, true, address(levly));
        emit Levly.ReleaseScheduled(_bookId(), latest + 1, 22);
        int64 rc = levly.scheduleRelease(_bookId());
        assertEq(rc, 22);
        assertEq(sched.lastTo(), address(levly));
        assertEq(sched.lastExpiry(), latest + 1);
        assertEq(sched.lastGas(), 2_000_000);
        assertEq(sched.lastValue(), 0);
        assertEq(sched.lastData(), abi.encodeCall(Levly.release, (_bookId())));
    }

    // ================================================================ views and misc

    function test_views() public {
        assertEq(address(levly.core()), address(core));
        assertEq(address(levly.token()), address(usdc));
        assertEq(levly.WINDOW(), WINDOW);
        assertEq(levly.ACK_TIMEOUT(), ACK);
        assertEq(levly.MAX_QUOTE_TTL(), TTL);
        assertEq(levly.MIN_JOB_LIFETIME(), MIN_LIFE);
        assertEq(levly.FINDER_FEE_BPS(), FEE_BPS);
        assertEq(levly.scheduleService(), address(0));
        assertEq(levly.MAX_LIVE_SALES(), 32);
        assertEq(levly.MAX_POINTS(), 64);
        assertEq(levly.bookIdOf(seller, D), keccak256(abi.encode(seller, D)));

        Levly.Quote memory q = _qNow(b1, 1 * U);
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Levly"),
                keccak256("1"),
                block.chainid,
                address(levly)
            )
        );
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256(
                    "Quote(address seller,address buyer,bytes32 deliverable,uint256 price,uint64 issuedAt,uint64 expiresAt,uint256 nonce)"
                ),
                q.seller,
                q.buyer,
                q.deliverable,
                q.price,
                q.issuedAt,
                q.expiresAt,
                q.nonce
            )
        );
        assertEq(levly.quoteDigest(q), keccak256(abi.encodePacked("\x19\x01", domain, structHash)));

        uint256 j = _buy(b1, 1 * U);
        assertEq(levly.bookOfJob(j), _bookId());
        assertEq(levly.sellerOfBook(_bookId()), seller);
        (Levly.Sale[] memory live, Levly.Point[] memory pts) = levly.getBook(_bookId());
        assertEq(live.length, 1);
        assertEq(live[0].jobId, j);
        assertEq(pts.length, 1);
        assertEq(pts[0].finder, address(0));
    }

    function test_supportsInterface() public view {
        assertTrue(levly.supportsInterface(type(IERC8183Hook).interfaceId));
        assertTrue(levly.supportsInterface(type(IDisburser).interfaceId));
        assertTrue(levly.supportsInterface(type(IERC165).interfaceId));
        assertFalse(levly.supportsInterface(0xdeadbeef));
    }

    function test_unhandledSelectorsHaveNoEffect() public {
        uint256 j = _createJob(b1);
        vm.prank(b1);
        core.reject(j, bytes32(0), ""); // Open job rejected by client passes through the hook
        assertEq(uint8(core.getJob(j).status), uint8(ERC8183.JobStatus.Rejected));
        vm.prank(address(core));
        levly.afterAction(j, ERC8183.setBudget.selector, "");
    }

    function test_constructorChecks() public {
        vm.expectRevert(bytes("Levly: zero address"));
        new Levly(address(0), address(usdc), WINDOW, ACK, TTL, MIN_LIFE, FEE_BPS, address(0));
        vm.expectRevert(bytes("Levly: fee bps"));
        new Levly(address(core), address(usdc), WINDOW, ACK, TTL, MIN_LIFE, 10_001, address(0));
    }
}
