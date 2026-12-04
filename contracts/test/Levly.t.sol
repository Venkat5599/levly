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
    bytes32 internal constant FINDER_ACCRUED = keccak256("FinderAccrued(bytes32,uint256,address,uint256)");
    bytes32 internal constant FINDER_PAID = keccak256("FinderPaid(bytes32,uint256,address,uint256)");
    bytes32 internal constant CREDITED = keccak256("Credited(address,uint256)");
    bytes32 internal constant SALE_DROPPED = keccak256("SaleDropped(bytes32,uint256)");
    bytes32 internal constant QUOTE_RECORDED =
        keccak256("QuoteRecorded(bytes32,address,address,uint256,uint64,uint64,bool)");
    uint256 internal constant SECP256K1_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;

    function _count(Vm.Log[] memory logs, bytes32 topic) internal view returns (uint256 n) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(levly) && logs[i].topics[0] == topic) ++n;
        }
    }

    function _points() internal view returns (Levly.Point[] memory pts) {
        (, pts) = levly.getBook(_bookId());
    }

    // ================================================================ CUJ 1

    /// Sales at 9 and 7 whose own quotes do not overlap each other's range; a posted quote at 5
    /// overlaps both: refunds 4 and 2 at once, fees 0.4 + 0.2 accrued and paid at release.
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
        assertEq(usdc.balanceOf(b3), 0);
        assertEq(_count(logs, PRICE_LEVELLED), 1);
        assertEq(_count(logs, REFUNDED), 2);
        assertEq(_count(logs, FINDER_ACCRUED), 2);
        assertEq(_count(logs, FINDER_PAID), 0);
        assertEq(levly.accruedFee(j1, b3), 400_000);
        assertEq(levly.accruedFee(j2, b3), 200_000);
        assertEq(usdc.balanceOf(address(levly)), 10 * U); // the two floors

        // Posting the same quote again is ignored without revert.
        vm.recordLogs();
        vm.prank(stranger);
        levly.postQuote(q, sig);
        assertEq(vm.getRecordedLogs().length, 0);

        vm.recordLogs();
        _releaseAfter(j2);
        assertEq(_count(vm.getRecordedLogs(), FINDER_PAID), 2);
        assertEq(usdc.balanceOf(b3), 600_000);
        assertEq(usdc.balanceOf(seller), 9_400_000);
        assertEq(usdc.balanceOf(address(levly)), 0);
        assertEq(levly.saleOf(j1).feePaid, 400_000);
        assertEq(levly.saleOf(j2).feePaid, 200_000);
    }

    /// Both sales inside each other's window: B2's quote at 7 levels B1 when it is used, then the
    /// posted 5 levels both: B1 refunded 2 then 2, B2 refunded 2, fee 0.4 (CUJ 1 as specified).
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
        assertEq(levly.saleOf(j1).floor, 5 * U);
        assertEq(levly.saleOf(j2).floor, 5 * U);
        _releaseAfter(j2);
        assertEq(usdc.balanceOf(b3), 400_000); // fee only on the refund caused by the posted quote
        assertEq(usdc.balanceOf(seller), 9_600_000);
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
        assertEq(levly.findersOf(j2).length, 0);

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
        assertEq(s.releaseAt, s.paidAt + WINDOW + TTL + GRACE);

        levly.release(_bookId());
        assertEq(usdc.balanceOf(seller), 0);
        assertEq(usdc.balanceOf(address(levly)), 9 * U);

        vm.warp(s.releaseAt);
        levly.release(_bookId());
        assertEq(usdc.balanceOf(seller), 0);

        vm.warp(s.releaseAt + 1);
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

    function test_CUJ3_releaseSkipsUndueAndPaysShareAfterFees() public {
        uint256 j1 = _buyComplete(b1, 10 * U);
        vm.warp(block.timestamp + 500);
        uint256 j2 = _buyComplete(b2, 10 * U);
        _post(_qNow(b3, 8 * U)); // both sales: refund 2, fee 0.2 accrued
        _releaseAfter(j1);
        assertEq(usdc.balanceOf(seller), 7_800_000);
        assertEq(usdc.balanceOf(b3), 200_000);
        assertEq(uint8(levly.saleOf(j2).status), uint8(Levly.SaleStatus.Completed));
        _releaseAfter(j2);
        assertEq(usdc.balanceOf(seller), 15_600_000);
        assertEq(usdc.balanceOf(b3), 400_000);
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

    function test_pendingSaleLevellingPaidAtCompletionAndRelease() public {
        uint256 j = _buy(b1, 10 * U);
        vm.recordLogs();
        _post(_qNow(b3, 6 * U));
        assertEq(_count(vm.getRecordedLogs(), PRICE_LEVELLED), 1);
        assertEq(levly.accruedFee(j, b3), 400_000);
        assertEq(usdc.balanceOf(b1), 0);
        _post(_qNow(b2, 4 * U));
        assertEq(levly.accruedFee(j, b2), 200_000);
        assertEq(levly.saleOf(j).floor, 4 * U);
        address[] memory finders = levly.findersOf(j);
        assertEq(finders.length, 2);
        assertEq(finders[0], b3);
        assertEq(finders[1], b2);
        Levly.Accrual[] memory acc = levly.accrualsOf(j);
        assertEq(acc.length, 2);
        assertEq(acc[0].finder, b3);
        assertEq(acc[0].amount, 400_000);
        assertEq(acc[1].amount, 200_000);

        _submit(j);
        _settle(j, b1);
        assertEq(usdc.balanceOf(b1), 6 * U);
        assertEq(usdc.balanceOf(b3), 0);
        Levly.Sale memory s = levly.saleOf(j);
        assertEq(s.refunded, 6 * U);
        assertEq(s.feePaid, 0);
        assertEq(usdc.balanceOf(address(levly)), s.floor);

        _releaseAfter(j);
        assertEq(usdc.balanceOf(b3), 400_000);
        assertEq(usdc.balanceOf(b2), 200_000);
        assertEq(usdc.balanceOf(seller), 3_400_000);
        assertEq(levly.saleOf(j).feePaid, 600_000);
    }

    function test_postedQuoteBeforeSaleSetsInitialFloorAndAccrues() public {
        _post(_qNow(b3, 6 * U));
        uint256 j = _buy(b1, 10 * U);
        assertEq(levly.saleOf(j).floor, 6 * U);
        assertEq(levly.accruedFee(j, b3), 400_000);
        _submit(j);
        _settle(j, b1);
        assertEq(usdc.balanceOf(b1), 4 * U);
        _releaseAfter(j);
        assertEq(usdc.balanceOf(b3), 400_000);
        assertEq(usdc.balanceOf(seller), 5_600_000);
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

    function test_setBudgetPointCarriesNoFee() public {
        uint256 j1 = _buyComplete(b1, 10 * U);
        _open(b2, 6 * U);
        assertEq(usdc.balanceOf(b1), 4 * U);
        assertEq(levly.findersOf(j1).length, 0);
        _releaseAfter(j1);
        assertEq(usdc.balanceOf(seller), 6 * U);
    }

    function test_postedZeroPriceRefundsAllAndPaysNoFee() public {
        uint256 j = _buyComplete(b1, 10 * U);
        _post(_qNow(b3, 0));
        assertEq(usdc.balanceOf(b1), 10 * U);
        assertEq(levly.accruedFee(j, b3), 1 * U);
        _releaseAfter(j);
        assertEq(usdc.balanceOf(b3), 0); // the final floor is 0
        assertEq(usdc.balanceOf(seller), 0);
        assertEq(uint8(levly.saleOf(j).status), uint8(Levly.SaleStatus.Released));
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

    function test_maxFindersPerSale() public {
        uint256 j = _buy(b1, 100 * U);
        for (uint256 i; i < 9; ++i) {
            _post(_qNow(_buyer(i), (90 - 10 * i) * U)); // 90, 80, ..., 10: each lowers by 10
        }
        assertEq(levly.saleOf(j).floor, 10 * U);
        assertEq(levly.findersOf(j).length, 8);
        assertEq(levly.accruedFee(j, _buyer(7)), 1 * U);
        assertEq(levly.accruedFee(j, _buyer(8)), 0); // ninth finder accrues nothing
        _submit(j);
        _settle(j, b1);
        _releaseAfter(j);
        assertEq(usdc.balanceOf(b1), 90 * U);
        assertEq(usdc.balanceOf(seller), 2 * U);
        for (uint256 i; i < 8; ++i) {
            assertEq(usdc.balanceOf(_buyer(i)), 1 * U);
        }
    }

    function test_postedThenUsedQuoteIsOnePoint() public {
        Levly.Quote memory q = _qNow(b1, 7 * U);
        bytes memory sig = _sign(sellerKey, q);
        vm.prank(b1);
        levly.postQuote(q, sig);
        uint256 j = _createJob(b1);
        _setBudget(j, q, sig);
        Levly.Point[] memory pts = _points();
        assertEq(pts.length, 1);
        assertEq(pts[0].finder, b1);
        _setReceiver(j);
        _fund(j, b1, 7 * U);
        assertEq(levly.saleOf(j).floor, 7 * U);
        assertEq(levly.findersOf(j).length, 0);
    }

    // ================================================================ round 2 attack cases

    /// (a) Completed sale at 10; finder A posts 8, finder B posts 0.1. Refunds 2 + 7.9 reach the
    /// buyer at once; at release A is paid only up to the final floor 0.1; Levly stays solvent.
    function test_attack_multiStepDropStaysSolvent() public {
        address fa = makeAddr("finderA");
        address fb = makeAddr("finderB");
        uint256 other = _buyCompleteD(b2, 5 * U, sha256("other"));
        uint256 j = _buyComplete(b1, 10 * U);
        _post(_qNow(fa, 8 * U));
        _post(_qNow(fb, 100_000));
        Levly.Sale memory s = levly.saleOf(j);
        assertEq(usdc.balanceOf(b1), 9_900_000);
        assertEq(s.refunded + s.floor, s.price);
        assertEq(levly.accruedFee(j, fa), 200_000);
        assertEq(levly.accruedFee(j, fb), 790_000);
        assertEq(usdc.balanceOf(address(levly)), 100_000 + 5 * U);

        vm.recordLogs();
        _releaseAfter(j);
        assertEq(_count(vm.getRecordedLogs(), FINDER_PAID), 1);
        assertEq(usdc.balanceOf(fa), 100_000);
        assertEq(usdc.balanceOf(fb), 0);
        assertEq(usdc.balanceOf(seller), 0);
        s = levly.saleOf(j);
        assertLe(s.feePaid, s.floor);
        // The other book's held share is untouched.
        assertEq(usdc.balanceOf(address(levly)), 5 * U);
        assertEq(uint8(levly.saleOf(other).status), uint8(Levly.SaleStatus.Completed));
    }

    /// (b) Pending sale at 100 with two finders (5 then 4): the buyer receives 96 at completion and
    /// the finders share at most the final floor of 4 at release.
    function test_attack_pendingSaleTwoFinders() public {
        address fa = makeAddr("finderA");
        address fb = makeAddr("finderB");
        uint256 j = _buy(b1, 100 * U);
        _post(_qNow(fa, 5 * U));
        _post(_qNow(fb, 4 * U));
        assertEq(levly.accruedFee(j, fa), 9_500_000);
        assertEq(levly.accruedFee(j, fb), 100_000);
        _submit(j);
        _settle(j, b1);
        assertEq(usdc.balanceOf(b1), 96 * U);
        assertEq(usdc.balanceOf(address(levly)), 4 * U);
        _releaseAfter(j);
        assertEq(usdc.balanceOf(fa), 4 * U);
        assertEq(usdc.balanceOf(fb), 0);
        assertEq(usdc.balanceOf(seller), 0);
        assertEq(usdc.balanceOf(address(levly)), 0);
    }

    /// (c) Seller with sybils: sybil buys at P, seller posts P/11 naming sybil A, then price 1.
    /// Everything the seller side gets back is at most P; other books' funds stay in Levly.
    function test_attack_sellerSybilDrainFails() public {
        address sybilBuyer = makeAddr("sybilBuyer");
        address sybilA = makeAddr("sybilA");
        uint256 honest = _buyCompleteD(b2, 50 * U, sha256("honest book"));
        uint256 held = usdc.balanceOf(address(levly));
        assertEq(held, 50 * U);

        uint256 p = 11 * U;
        uint256 j = _buyComplete(sybilBuyer, p);
        _post(_qNow(sybilA, p / 11));
        _post(_qNow(sybilA, 1));
        _releaseAfter(j);

        uint256 recovered = usdc.balanceOf(sybilBuyer) + usdc.balanceOf(sybilA) + usdc.balanceOf(seller);
        assertEq(recovered, p); // no gain over the price paid
        assertEq(usdc.balanceOf(address(levly)), held);
        assertEq(uint8(levly.saleOf(honest).status), uint8(Levly.SaleStatus.Completed));
        assertEq(levly.saleOf(j).feePaid, 1);
    }

    /// (d) Replaying a used quote 64 times neither fills the points nor blocks postQuote or setBudget.
    function test_attack_replayUsedQuoteDoesNotFillPoints() public {
        uint256 j = _createJob(b1);
        Levly.Quote memory q = _qNow(b1, 9 * U);
        bytes memory sig = _sign(sellerKey, q);
        _setBudget(j, q, sig);
        for (uint256 i; i < 64; ++i) {
            vm.prank(stranger);
            levly.postQuote(q, sig);
        }
        assertEq(_points().length, 1);

        // A high-s twin of the same signature is rejected, so the digest is the only identity.
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(sellerKey, levly.quoteDigest(q));
        bytes memory twin = abi.encodePacked(r, bytes32(SECP256K1_N - uint256(s)), v == 27 ? uint8(28) : uint8(27));
        vm.expectRevert(Levly.BadSignature.selector);
        levly.postQuote(q, twin);

        _post(_qNow(b3, 8 * U));
        _open(b2, 7 * U);
        assertEq(_points().length, 3);
    }

    /// (e) A future-dated quote is rejected by postQuote and by setBudget.
    function test_attack_futureDatedQuoteRejected() public {
        Levly.Quote memory q = _q(b3, 100 * U, _now() + 1, _now() + 60);
        bytes memory sig = _sign(sellerKey, q);
        vm.expectRevert(Levly.QuoteNotActive.selector);
        levly.postQuote(q, sig);
        q = _q(b3, 100 * U, _now() + 365 days, _now() + 365 days + 60);
        sig = _sign(sellerKey, q);
        vm.expectRevert(Levly.QuoteNotActive.selector);
        levly.postQuote(q, sig);
        assertEq(_points().length, 0);
    }

    /// (f) A dominated point is recorded and applied to live sales but not stored; a later sale is
    /// still levelled by the dominating point.
    function test_attack_dominatedPointNotStoredButLevels() public {
        uint64 t = _now();
        uint256 j = _buyComplete(b1, 9 * U);
        _post(_q(b3, 5 * U, t, t + 300)); // stored, levels j to 5
        assertEq(_points().length, 2);
        assertEq(levly.saleOf(j).floor, 5 * U);

        // Dominated: higher price, validity inside [t, t + 300].
        vm.warp(t + 20);
        vm.recordLogs();
        _post(_q(b2, 6 * U, t + 10, t + 100));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(_count(logs, QUOTE_RECORDED), 1);
        assertEq(_count(logs, PRICE_LEVELLED), 0);
        assertEq(_points().length, 2);

        // Same validity but lower price is not dominated: stored and levels.
        _post(_q(b2, 4 * U, t + 10, t + 100));
        assertEq(_points().length, 3);
        assertEq(levly.saleOf(j).floor, 4 * U);

        // Longer validity is not dominated either.
        _post(_q(b2, 6 * U, t + 10, t + 400));
        assertEq(_points().length, 4);

        // A later sale is levelled by the stored points.
        vm.warp(t + 200);
        uint256 j2 = _buy(b2, 9 * U);
        assertEq(levly.saleOf(j2).floor, 4 * U);
    }

    /// (g) A low quote issued at the last second of a sale's range and posted after the quote
    /// expired, within POST_GRACE, still levels the sale before release.
    function test_attack_lateLowQuoteLevelsBeforeRelease() public {
        uint64 t = _now();
        uint256 j = _buyComplete(b1, 9 * U);
        uint64 issued = t + WINDOW; // last second that overlaps [paidAt - WINDOW, paidAt + WINDOW]
        Levly.Quote memory q = _q(b3, 5 * U, issued, issued + TTL);
        bytes memory sig = _sign(sellerKey, q);

        vm.warp(levly.saleOf(j).releaseAt); // the last second before release is possible
        levly.release(_bookId());
        assertEq(usdc.balanceOf(seller), 0);
        vm.prank(b3);
        levly.postQuote(q, sig);
        assertEq(usdc.balanceOf(b1), 4 * U);

        _releaseAfter(j);
        assertEq(usdc.balanceOf(seller), 4_600_000);
        assertEq(usdc.balanceOf(b3), 400_000);
    }

    /// (h) A nonzero core fee blocks fund; a fee set after fund makes settle revert AmountMismatch.
    function test_attack_coreFeeBlocksFund() public {
        vm.prank(admin);
        core.setPlatformFee(100, admin);
        uint256 j = _open(b1, 10 * U);
        usdc.mint(b1, 10 * U);
        vm.startPrank(b1);
        usdc.approve(address(core), 10 * U);
        vm.expectRevert(Levly.CoreFeesNotZero.selector);
        core.fund(j, address(usdc), 10 * U, "");
        vm.stopPrank();

        vm.startPrank(admin);
        core.setPlatformFee(0, admin);
        core.setEvaluatorFee(50);
        vm.stopPrank();
        vm.prank(b1);
        vm.expectRevert(Levly.CoreFeesNotZero.selector);
        core.fund(j, address(usdc), 10 * U, "");

        vm.prank(admin);
        core.setEvaluatorFee(0);
        vm.prank(b1);
        core.fund(j, address(usdc), 10 * U, "");
        assertEq(uint8(levly.saleOf(j).status), uint8(Levly.SaleStatus.Pending));
    }

    // ================================================================ frozen recipients

    function test_frozenRecipientsAreCreditedAndCanClaim() public {
        uint256 j2 = _buyComplete(b2, 5 * U);
        uint256 j1 = _buy(b1, 9 * U);
        usdc.setFrozen(b1, true);
        _submit(j1);
        vm.recordLogs();
        _settle(j1, b1); // refund 4 to a frozen buyer is credited
        assertEq(_count(vm.getRecordedLogs(), CREDITED), 1);
        assertEq(levly.credit(b1), 4 * U);
        assertEq(usdc.balanceOf(b1), 0);

        _post(_qNow(b3, 3 * U));
        assertEq(levly.credit(b1), 6 * U);
        assertEq(usdc.balanceOf(b2), 2 * U); // unaffected buyer still receives a push

        vm.prank(b1);
        vm.expectRevert(abi.encodeWithSelector(FreezableUSDC.Frozen.selector, b1));
        levly.claim();
        usdc.setFrozen(b1, false);
        vm.prank(b1);
        levly.claim();
        assertEq(usdc.balanceOf(b1), 6 * U);
        assertEq(levly.credit(b1), 0);

        // Release with a finder whose transfer returns false and a frozen seller.
        usdc.setSilent(b3, true);
        usdc.setFrozen(seller, true);
        assertEq(levly.saleOf(j1).releaseAt, levly.saleOf(j2).releaseAt);
        _releaseAfter(j1);
        assertEq(levly.credit(b3), 400_000);
        assertEq(levly.credit(seller), 2 * (3 * U - 200_000));
        assertEq(usdc.balanceOf(address(levly)), levly.credit(seller) + levly.credit(b3));

        vm.prank(b3);
        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(usdc)));
        levly.claim();
        usdc.setSilent(b3, false);
        vm.prank(b3);
        levly.claim();
        assertEq(usdc.balanceOf(b3), 400_000);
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

    function test_syncAfterSubmittedExpiryPaysNoFees() public {
        uint256 j = _buy(b1, 10 * U);
        _post(_qNow(b3, 5 * U));
        _submit(j);
        vm.warp(uint256(core.getJob(j).expiredAt) + 1 hours);
        core.claimRefund(j);
        levly.sync(j);
        levly.release(_bookId());
        assertEq(usdc.balanceOf(b3), 0);
        assertEq(usdc.balanceOf(address(levly)), 0);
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
        _releaseAfter(first);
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

    function test_pointsFull_lastResort_andPruning() public {
        for (uint256 i; i < 64; ++i) {
            _post(_qNow(b3, (100 - i) * U)); // each lower than the last: none dominated
        }
        assertEq(_points().length, 64);
        Levly.Quote memory q = _qNow(b3, 1 * U);
        bytes memory sig = _sign(sellerKey, q);
        vm.expectRevert(Levly.PointsFull.selector);
        levly.postQuote(q, sig);

        // A dominated quote is still accepted while the book is full.
        _post(_qNow(b2, 99 * U));

        uint256 j = _createJob(b1);
        Levly.Quote memory qb = _qNow(b1, 5 * U);
        bytes memory sigb = _sign(sellerKey, qb);
        vm.expectRevert(Levly.PointsFull.selector);
        _setBudget(j, qb, sigb);

        // Points leave the book once validUntil < now - WINDOW.
        vm.warp(block.timestamp + 60 + WINDOW + 1);
        _post(_qNow(b3, 1 * U));
        Levly.Point[] memory pts = _points();
        assertEq(pts.length, 1);
        assertEq(pts[0].price, 1 * U);
        assertEq(pts[0].finder, b3);

        // A stale quote levels nothing and is not stored.
        _post(_q(b2, 1, _now() - WINDOW - 100, _now() - WINDOW - 1));
        assertEq(_points().length, 1);
    }

    function test_pruningKeepsRecentPointsInOrder() public {
        uint64 t = _now();
        _post(_qNow(b3, 9 * U)); // valid until t + 60
        vm.warp(t + 500);
        _post(_qNow(b3, 8 * U));
        assertEq(_points().length, 2);
        vm.warp(t + 1000); // first point is now older than WINDOW
        _post(_qNow(b3, 7 * U));
        Levly.Point[] memory pts = _points();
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
        assertEq(usdc.balanceOf(_buyer(31)), 5 * U);

        vm.warp(uint256(levly.saleOf(32).releaseAt) + 1);
        g0 = gasleft();
        levly.release(_bookId());
        console2.log("gas for a release of 32 sales with one finder each:", g0 - gasleft());
        assertEq(usdc.balanceOf(b3), 32 * 500_000);
        assertEq(usdc.balanceOf(seller), 32 * 4_500_000);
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

    function test_err_PriceMismatch_zeroPrice() public {
        uint256 j = _createJob(b1);
        Levly.Quote memory q = _qNow(b1, 0);
        bytes memory sig = _sign(sellerKey, q);
        vm.expectRevert(Levly.PriceMismatch.selector);
        _setBudget(j, q, sig);
    }

    function test_err_QuoteNotActive() public {
        uint256 j = _createJob(b1);
        Levly.Quote memory q = _q(b1, 1 * U, _now() + 10, _now() + 60);
        bytes memory sig = _sign(sellerKey, q);
        vm.expectRevert(Levly.QuoteNotActive.selector);
        _setBudget(j, q, sig);
        vm.expectRevert(Levly.QuoteNotActive.selector);
        levly.postQuote(q, sig);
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
        uint256 j = _buy(b1, 10 * U);
        vm.prank(admin);
        core.setPlatformFee(100, admin); // changed after fund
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
        uint64 latest = levly.saleOf(j2).releaseAt;
        vm.expectEmit(true, false, false, true, address(levly));
        emit Levly.ReleaseScheduled(_bookId(), latest + MARGIN, 22);
        int64 rc = levly.scheduleRelease(_bookId());
        assertEq(rc, 22);
        assertEq(sched.lastTo(), address(levly));
        assertEq(sched.lastExpiry(), latest + MARGIN);
        assertEq(sched.lastGas(), SCHED_GAS);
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
        assertEq(levly.POST_GRACE(), GRACE);
        assertEq(levly.MIN_JOB_LIFETIME(), MIN_LIFE);
        assertEq(levly.FINDER_FEE_BPS(), FEE_BPS);
        assertEq(levly.scheduleService(), address(0));
        assertEq(levly.MAX_LIVE_SALES(), 32);
        assertEq(levly.MAX_POINTS(), 64);
        assertEq(levly.MAX_FINDERS(), 8);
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
        assertTrue(levly.seenDigest(levly.quoteDigest(levly.quoteOf(j))));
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
        Levly.Config memory c = _cfg(address(0));
        c.core = address(0);
        vm.expectRevert(bytes("Levly: zero address"));
        new Levly(c);
        c = _cfg(address(0));
        c.finderFeeBps = 10_001;
        vm.expectRevert(bytes("Levly: fee bps"));
        new Levly(c);
        c = _cfg(address(0));
        c.keeperTipBps = 10_001;
        vm.expectRevert(bytes("Levly: fee bps"));
        new Levly(c);
        c = _cfg(address(0));
        c.scheduleMargin = 0;
        vm.expectRevert(bytes("Levly: schedule"));
        new Levly(c);
        c = _cfg(address(0));
        c.scheduledReleaseGas = 15_000_001;
        vm.expectRevert(bytes("Levly: schedule"));
        new Levly(c);
    }

    // ================================================================ v4: payout binding

    uint256 internal constant OWNER_KEY = 0x0E1;
    uint256 internal constant OWNER2_KEY = 0x0E2;

    function _bind(uint256 ownerKey) internal returns (address owner) {
        owner = vm.addr(ownerKey);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _payoutSig(ownerKey, seller, owner, deadline);
        vm.prank(seller);
        levly.bindPayout(owner, deadline, sig);
    }

    function test_payout_digestMatchesManualEncoding() public view {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Levly"),
                keccak256("1"),
                block.chainid,
                address(levly)
            )
        );
        bytes32 typeHash = keccak256("PayoutBinding(address seller,address payout,uint256 nonce,uint256 deadline)");
        assertEq(levly.PAYOUT_TYPEHASH(), typeHash);
        bytes32 structHash = keccak256(abi.encode(typeHash, seller, b1, uint256(3), uint256(1_900_000_000)));
        assertEq(
            levly.payoutBindingDigest(seller, b1, 3, 1_900_000_000),
            keccak256(abi.encodePacked("\x19\x01", domain, structHash))
        );
        assertEq(levly.KEEPER_TIP_BPS(), TIP_BPS);
        assertEq(levly.KEEPER_TIP_CAP(), TIP_CAP);
    }

    function test_payout_bindAndReleaseGoesToPayout() public {
        address owner = vm.addr(OWNER_KEY);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _payoutSig(OWNER_KEY, seller, owner, deadline);
        vm.expectEmit(true, true, false, false, address(levly));
        emit Levly.PayoutBound(seller, owner);
        vm.prank(seller);
        levly.bindPayout(owner, deadline, sig);
        assertEq(levly.payoutOf(seller), owner);
        assertEq(levly.payoutNonce(seller), 1);

        // Same journey as CUJ 1 overlapping: finder fees unchanged, seller share to the owner.
        uint256 j1 = _buyComplete(b1, 10 * U);
        _post(_qNow(b3, 8 * U));
        vm.recordLogs();
        _releaseAfter(j1);
        assertEq(_count(vm.getRecordedLogs(), FINDER_PAID), 1);
        assertEq(usdc.balanceOf(b3), 200_000);
        assertEq(usdc.balanceOf(owner), 7_800_000);
        assertEq(usdc.balanceOf(seller), 0);
        assertEq(usdc.balanceOf(b1), 2 * U);
        assertEq(usdc.balanceOf(address(levly)), 0);
    }

    function test_payout_badSignatures() public {
        address owner = vm.addr(OWNER_KEY);
        uint256 deadline = block.timestamp + 1 hours;
        // Signed by someone else (the seller key itself cannot vouch for the owner wallet).
        bytes memory bySeller = _payoutSig(sellerKey, seller, owner, deadline);
        vm.prank(seller);
        vm.expectRevert(Levly.BadSignature.selector);
        levly.bindPayout(owner, deadline, bySeller);
        // Signed by the owner for another seller key.
        bytes memory forOther = _payoutSig(OWNER_KEY, stranger, owner, deadline);
        vm.prank(seller);
        vm.expectRevert(Levly.BadSignature.selector);
        levly.bindPayout(owner, deadline, forOther);
        // A valid signature submitted by another key binds nothing for the seller.
        bytes memory good = _payoutSig(OWNER_KEY, seller, owner, deadline);
        vm.prank(stranger);
        vm.expectRevert(Levly.BadSignature.selector);
        levly.bindPayout(owner, deadline, good);
        // Different deadline than signed, malformed bytes, zero payout.
        vm.startPrank(seller);
        vm.expectRevert(Levly.BadSignature.selector);
        levly.bindPayout(owner, deadline + 1, good);
        vm.expectRevert(Levly.BadSignature.selector);
        levly.bindPayout(owner, deadline, hex"1234");
        vm.expectRevert(Levly.ZeroPayout.selector);
        levly.bindPayout(address(0), deadline, good);
        vm.stopPrank();
        assertEq(levly.payoutOf(seller), address(0));
    }

    function test_payout_expired() public {
        address owner = vm.addr(OWNER_KEY);
        uint256 deadline = block.timestamp + 10;
        bytes memory sig = _payoutSig(OWNER_KEY, seller, owner, deadline);
        vm.warp(deadline + 1);
        vm.prank(seller);
        vm.expectRevert(Levly.SignatureExpired.selector);
        levly.bindPayout(owner, deadline, sig);
    }

    function test_payout_setOnceAndReplay() public {
        address owner = vm.addr(OWNER_KEY);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _payoutSig(OWNER_KEY, seller, owner, deadline);
        vm.prank(seller);
        levly.bindPayout(owner, deadline, sig);

        // Set once: neither a replay nor a new owner signature lets the seller key rebind.
        vm.prank(seller);
        vm.expectRevert(Levly.PayoutAlreadyBound.selector);
        levly.bindPayout(owner, deadline, sig);
        address other = vm.addr(OWNER2_KEY);
        bytes memory otherSig = _payoutSig(OWNER2_KEY, seller, other, deadline);
        vm.prank(seller);
        vm.expectRevert(Levly.PayoutAlreadyBound.selector);
        levly.bindPayout(other, deadline, otherSig);

        // The seller key alone cannot change the payout: its own signature is not the owner's.
        bytes memory sellerSig = _payoutSig(sellerKey, seller, vm.addr(sellerKey), deadline);
        vm.prank(seller);
        vm.expectRevert(Levly.BadSignature.selector);
        levly.changePayout(seller, seller, deadline, sellerSig, sellerSig);
        assertEq(levly.payoutOf(seller), owner);
    }

    function test_payout_changeWithCurrentPayoutSignature() public {
        address owner = _bind(OWNER_KEY);
        address owner2 = vm.addr(OWNER2_KEY);
        uint256 deadline = block.timestamp + 1 hours;

        vm.expectRevert(Levly.PayoutNotBound.selector);
        levly.changePayout(stranger, owner2, deadline, "", "");

        bytes memory cur = _payoutSig(OWNER_KEY, seller, owner2, deadline);
        bytes memory nxt = _payoutSig(OWNER2_KEY, seller, owner2, deadline);
        // Both signatures are required.
        vm.expectRevert(Levly.BadSignature.selector);
        levly.changePayout(seller, owner2, deadline, nxt, nxt);
        vm.expectRevert(Levly.BadSignature.selector);
        levly.changePayout(seller, owner2, deadline, cur, cur);

        vm.expectEmit(true, true, false, false, address(levly));
        emit Levly.PayoutBound(seller, owner2);
        vm.prank(stranger); // anyone may submit the two signatures
        levly.changePayout(seller, owner2, deadline, cur, nxt);
        assertEq(levly.payoutOf(seller), owner2);
        assertEq(levly.payoutNonce(seller), 2);

        // Change back, then the earlier pair cannot be replayed (the nonce moved).
        bytes memory back1 = _payoutSig(OWNER2_KEY, seller, owner, deadline);
        bytes memory back2 = _payoutSig(OWNER_KEY, seller, owner, deadline);
        levly.changePayout(seller, owner, deadline, back1, back2);
        assertEq(levly.payoutOf(seller), owner);
        vm.expectRevert(Levly.BadSignature.selector);
        levly.changePayout(seller, owner2, deadline, cur, nxt);

        // Expired change.
        vm.warp(deadline + 1);
        vm.expectRevert(Levly.SignatureExpired.selector);
        levly.changePayout(seller, owner2, deadline, cur, nxt);

        uint256 j = _buyComplete(b1, 3 * U);
        _releaseAfter(j);
        assertEq(usdc.balanceOf(owner), 3 * U);
        assertEq(usdc.balanceOf(owner2), 0);
    }

    function test_payout_frozenPayoutIsCredited() public {
        address owner = _bind(OWNER_KEY);
        uint256 j = _buyComplete(b1, 4 * U);
        usdc.setFrozen(owner, true);
        _releaseAfter(j);
        assertEq(levly.credit(owner), 4 * U);
        assertEq(levly.credit(seller), 0);
        address fresh = makeAddr("fresh");
        vm.prank(owner);
        levly.claim(fresh);
        assertEq(usdc.balanceOf(fresh), 4 * U);
        assertEq(levly.credit(owner), 0);
    }

    // ================================================================ v4: failed push refunds

    /// A blocked buyer does not block levelling: its refund is credited, the others are pushed.
    function test_failedPushRefundIsCreditedAndLevellingSucceeds() public {
        uint256 j1 = _buyComplete(b1, 10 * U);
        uint256 j2 = _buyComplete(b2, 10 * U);
        uint256 j3 = _buyComplete(stranger, 10 * U);
        usdc.setFrozen(b2, true); // transfer reverts
        usdc.setSilent(stranger, true); // transfer returns false
        vm.recordLogs();
        _post(_qNow(b3, 6 * U));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(_count(logs, REFUNDED), 3);
        assertEq(_count(logs, CREDITED), 2);
        assertEq(usdc.balanceOf(b1), 4 * U);
        assertEq(levly.credit(b2), 4 * U);
        assertEq(levly.credit(stranger), 4 * U);
        assertEq(levly.saleOf(j1).floor, 6 * U);
        assertEq(levly.saleOf(j2).refunded, 4 * U);
        assertEq(levly.saleOf(j3).refunded, 4 * U);
        assertEq(usdc.balanceOf(address(levly)), 18 * U + 8 * U);

        // claim(to) moves a blocked account's credit to another address.
        address alt = makeAddr("alt");
        vm.prank(b2);
        levly.claim(alt);
        assertEq(usdc.balanceOf(alt), 4 * U);
        vm.prank(b2);
        vm.expectRevert(Levly.NothingToClaim.selector);
        levly.claim(alt);
    }

    // ================================================================ v4: keeper tip

    bytes32 internal constant KEEPER_PAID = keccak256("KeeperPaid(bytes32,address,uint256)");

    function test_keeperTip_tooEarlyPaysNoTip() public {
        uint256 j = _buyComplete(b1, 10 * U);
        vm.warp(uint256(levly.saleOf(j).releaseAt) + levly.KEEPER_DELAY() - 1);
        vm.recordLogs();
        vm.prank(stranger);
        levly.release(_bookId());
        assertEq(_count(vm.getRecordedLogs(), KEEPER_PAID), 0);
        assertEq(usdc.balanceOf(stranger), 0);
        assertEq(usdc.balanceOf(seller), 10 * U);
    }

    function test_keeperTip_paidLateFromSellerShare() public {
        uint256 j = _buyComplete(b1, 10 * U);
        _post(_qNow(b3, 8 * U)); // fee 0.2 accrued
        vm.warp(uint256(levly.saleOf(j).releaseAt) + levly.KEEPER_DELAY());
        vm.expectEmit(true, true, false, true, address(levly));
        emit Levly.KeeperPaid(_bookId(), stranger, 7_800);
        vm.prank(stranger);
        levly.release(_bookId());
        assertEq(usdc.balanceOf(stranger), 7_800); // 0.1% of the 7.8 seller share
        assertEq(usdc.balanceOf(seller), 7_800_000 - 7_800);
        assertEq(usdc.balanceOf(b3), 200_000); // finder fee untouched
        assertEq(usdc.balanceOf(address(levly)), 0);
    }

    function test_keeperTip_sellerPayoutAndScheduleGetNoTip() public {
        address owner = _bind(OWNER_KEY);
        uint256 j1 = _buyComplete(b1, 10 * U);
        vm.warp(uint256(levly.saleOf(j1).releaseAt) + 1 hours);
        vm.prank(seller);
        levly.release(_bookId());
        assertEq(usdc.balanceOf(owner), 10 * U);
        assertEq(usdc.balanceOf(seller), 0);

        uint256 j2 = _buyComplete(b1, 10 * U);
        vm.warp(uint256(levly.saleOf(j2).releaseAt) + 1 hours);
        vm.prank(owner);
        levly.release(_bookId());
        assertEq(usdc.balanceOf(owner), 20 * U);

        // A scheduled release runs with Levly as the caller.
        uint256 j3 = _buyComplete(b1, 10 * U);
        vm.warp(uint256(levly.saleOf(j3).releaseAt) + 1 hours);
        vm.recordLogs();
        vm.prank(address(levly));
        levly.release(_bookId());
        assertEq(_count(vm.getRecordedLogs(), KEEPER_PAID), 0);
        assertEq(usdc.balanceOf(owner), 30 * U);
    }

    function test_keeperTip_capPerCall() public {
        _buyComplete(b1, 100 * U);
        vm.warp(block.timestamp + 10);
        uint256 j2 = _buyComplete(b2, 100 * U);
        // The latest due releaseAt gates the tip: too early for j2's even if j1 is older.
        vm.warp(uint256(levly.saleOf(j2).releaseAt) + 59);
        vm.prank(stranger);
        levly.release(_bookId());
        assertEq(usdc.balanceOf(stranger), 0);
        assertEq(usdc.balanceOf(seller), 200 * U);

        // Two sales of 100: 0.1% each would be 0.1 + 0.1; the cap is 0.05 per call.
        _buyComplete(b1, 100 * U);
        uint256 j4 = _buyComplete(b2, 100 * U);
        vm.warp(uint256(levly.saleOf(j4).releaseAt) + 60);
        vm.prank(stranger);
        levly.release(_bookId());
        assertEq(usdc.balanceOf(stranger), TIP_CAP);
        assertEq(usdc.balanceOf(seller), 400 * U - TIP_CAP);
        assertEq(usdc.balanceOf(address(levly)), 0);
    }

    function test_keeperTip_noneWithoutDueSalesOrWithZeroBps() public {
        // Nothing due: no tip, no event.
        vm.recordLogs();
        vm.prank(stranger);
        levly.release(_bookId());
        assertEq(_count(vm.getRecordedLogs(), KEEPER_PAID), 0);

        Levly.Config memory c = _cfg(address(0));
        c.keeperTipBps = 0;
        levly = new Levly(c);
        vm.prank(admin);
        core.setHookWhitelist(address(levly), true);
        uint256 j = _buyComplete(b1, 10 * U);
        vm.warp(uint256(levly.saleOf(j).releaseAt) + 1 hours);
        vm.prank(stranger);
        levly.release(_bookId());
        assertEq(usdc.balanceOf(stranger), 0);
        assertEq(usdc.balanceOf(seller), 10 * U);
    }

    // ================================================================ v4: schedule margin

    function test_scheduleMargin_lastSaleIsDueWhenScheduledCallRuns() public {
        MockScheduleService sched = new MockScheduleService();
        levly = _deployLevly(address(sched));
        vm.prank(admin);
        core.setHookWhitelist(address(levly), true);
        assertEq(levly.SCHEDULE_MARGIN(), MARGIN);
        assertEq(levly.SCHEDULED_RELEASE_GAS(), SCHED_GAS);
        _buyComplete(b1, 1 * U);
        vm.warp(block.timestamp + 30);
        uint256 j2 = _buyComplete(b2, 2 * U);
        levly.scheduleRelease(_bookId());
        uint256 at = sched.lastExpiry();
        assertEq(at, uint256(levly.saleOf(j2).releaseAt) + MARGIN);
        // The scheduled call executes at `at` (possibly a few seconds early in consensus time
        // relative to the block that recorded releaseAt): every sale is due.
        vm.warp(at);
        bytes memory data = sched.lastData();
        vm.prank(address(levly));
        (bool ok,) = address(levly).call(data);
        assertTrue(ok);
        assertEq(usdc.balanceOf(seller), 2 * U); // 1 + 1: the second sale was levelled to the first quote
        assertEq(uint8(levly.saleOf(j2).status), uint8(Levly.SaleStatus.Released));
        (Levly.Sale[] memory live,) = levly.getBook(_bookId());
        assertEq(live.length, 0);
    }

    // ================================================================ v4: floor visibility

    bytes32 internal constant FLOOR_LOWERED = keccak256("FloorLowered(bytes32,uint256,uint64,uint64)");

    function test_floorLowered_andCurrentFloor() public {
        (uint256 f, bool found) = levly.currentFloor(_bookId(), _now());
        assertFalse(found);
        assertEq(f, 0);

        uint64 t = _now();
        Levly.Quote memory q = _q(b3, 9 * U, t, t + 60);
        vm.expectEmit(true, false, false, true, address(levly));
        emit Levly.FloorLowered(_bookId(), 9 * U, t, t + 60);
        _post(q);

        // A higher stored point (longer validity, not dominated) does not lower the minimum.
        vm.recordLogs();
        _post(_q(b3, 10 * U, t, t + 300));
        assertEq(_count(vm.getRecordedLogs(), FLOOR_LOWERED), 0);
        assertEq(_points().length, 2);

        // A lower point does, also through setBudget.
        vm.warp(t + 100);
        vm.recordLogs();
        _open(b1, 7 * U);
        assertEq(_count(vm.getRecordedLogs(), FLOOR_LOWERED), 1);
        // A dominated point is not stored and emits nothing.
        vm.recordLogs();
        _post(_q(b2, 8 * U, t + 100, t + 150));
        assertEq(_count(vm.getRecordedLogs(), FLOOR_LOWERED), 0);

        (f, found) = levly.currentFloor(_bookId(), t + 100);
        assertTrue(found);
        assertEq(f, 7 * U);
        (f, found) = levly.currentFloor(_bookId(), t - WINDOW + 10);
        assertTrue(found);
        assertEq(f, 9 * U); // the point at 7 starts at t + 100, beyond this sale's range
        (f, found) = levly.currentFloor(_bookId(), t + 300 + WINDOW + 1);
        assertFalse(found);
    }

    // ================================================================ v4: worst-case release gas

    /// forge-config: default.isolate = true
    function test_gas_release32SalesWith8FindersEach() public {
        for (uint256 i; i < 32; ++i) {
            _buy(_buyer(i), 100 * U);
        }
        for (uint256 k; k < 8; ++k) {
            _post(_qNow(_buyer(100 + k), (90 - 10 * k) * U)); // each levels every sale by 10
        }
        for (uint256 i; i < 32; ++i) {
            _submit(i + 1);
            _settle(i + 1, _buyer(i));
        }
        assertEq(levly.findersOf(32).length, 8);
        vm.warp(uint256(levly.saleOf(32).releaseAt) + 1 hours);
        vm.prank(stranger);
        uint256 g0 = gasleft();
        levly.release(_bookId());
        uint256 used = g0 - gasleft();
        console2.log("gas for a keeper release of 32 sales with 8 finders each:", used);
        assertLt(used, levly.MAX_SCHEDULED_GAS());
        assertEq(usdc.balanceOf(_buyer(107)), 32 * U);
        assertEq(usdc.balanceOf(stranger), TIP_CAP);
    }
}
