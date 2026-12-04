// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";

import {ERC8183} from "../src/erc8183/ERC8183.sol";
import {Levly} from "../src/Levly.sol";
import {LevlyFixture, FreezableUSDC} from "./utils/LevlyFixture.sol";

/// @notice Drives random sales, posted quotes, settlements, rejections, expiries, releases,
///         claims and frozen recipients against one Levly book.
contract LevlyHandler is Test {
    Levly public levly;
    ERC8183 public core;
    FreezableUSDC public usdc;
    uint256 public sellerKey;
    address public seller;
    bytes32 public immutable D = sha256("report bytes");
    bytes32 public immutable D2 = sha256("second report");

    address[] public actors;
    uint256[] public jobs;
    uint256 internal nonce = 1_000_000;
    uint256 public ghostSettled;
    uint256 public ghostCredits;
    uint256 public constant payoutKey = 0x0E1;
    address public payout = vm.addr(0x0E1);
    address public keeper = makeAddr("keeper");

    /// Actors 0..4, the seller key, its payout wallet and the keeper.
    function _who(uint256 seed) internal view returns (address) {
        uint256 k = seed % 8;
        if (k < 5) return actors[k];
        if (k == 5) return seller;
        if (k == 6) return payout;
        return keeper;
    }

    constructor(Levly levly_, ERC8183 core_, FreezableUSDC usdc_, uint256 sellerKey_) {
        levly = levly_;
        core = core_;
        usdc = usdc_;
        sellerKey = sellerKey_;
        seller = vm.addr(sellerKey_);
        for (uint256 i; i < 5; ++i) {
            actors.push(makeAddr(string(abi.encodePacked("actor", vm.toString(i)))));
        }
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function jobCount() external view returns (uint256) {
        return jobs.length;
    }

    function _sign(Levly.Quote memory q) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(sellerKey, levly.quoteDigest(q));
        return abi.encodePacked(r, s, v);
    }

    function _d(uint256 seed) internal view returns (bytes32) {
        return seed % 2 == 0 ? D : D2;
    }

    function buy(uint256 actorSeed, uint256 price) external {
        address buyer = actors[actorSeed % actors.length];
        price = bound(price, 1, 1_000e6);
        uint64 nowTs = uint64(block.timestamp);
        Levly.Quote memory q = Levly.Quote(seller, buyer, _d(price), price, nowTs, nowTs + 60, nonce++);
        bytes memory sig = _sign(q);
        vm.prank(buyer);
        uint256 jobId =
            core.createJob(seller, address(levly), uint48(block.timestamp + 2 hours), "p", address(levly), 0);
        vm.startPrank(seller);
        try core.setBudget(jobId, address(usdc), price, abi.encode(q, sig)) {}
        catch {
            vm.stopPrank();
            return;
        }
        core.setPayoutReceiver(jobId, address(levly));
        vm.stopPrank();
        usdc.mint(buyer, price);
        vm.startPrank(buyer);
        usdc.approve(address(core), price);
        try core.fund(jobId, address(usdc), price, "") {
            jobs.push(jobId);
        } catch {}
        vm.stopPrank();
    }

    function post(uint256 actorSeed, uint256 price, uint256 back) external {
        address finder = actors[actorSeed % actors.length];
        price = bound(price, 0, 1_000e6);
        back = bound(back, 0, 1_800);
        uint64 from = uint64(block.timestamp - back);
        Levly.Quote memory q = Levly.Quote(seller, finder, _d(actorSeed), price, from, from + 300, nonce++);
        bytes memory sig = _sign(q);
        vm.prank(finder);
        try levly.postQuote(q, sig) {} catch {}
    }

    /// Multi-step drops to tiny prices (0 or 1 unit) by a second finder, then a replay of the same quote.
    function postTiny(uint256 actorSeed, bool zero) external {
        address finder = actors[(actorSeed + 1) % actors.length];
        uint64 nowTs = uint64(block.timestamp);
        Levly.Quote memory q = Levly.Quote(seller, finder, _d(actorSeed), zero ? 0 : 1, nowTs, nowTs + 60, nonce++);
        bytes memory sig = _sign(q);
        vm.prank(finder);
        try levly.postQuote(q, sig) {} catch {}
        try levly.postQuote(q, sig) {} catch {}
    }

    function _job(uint256 seed) internal view returns (uint256) {
        return jobs[seed % jobs.length];
    }

    function _submit(uint256 jobId) internal {
        bytes32 d = levly.quoteOf(jobId).deliverable;
        vm.prank(seller);
        try core.submit(jobId, d, "") {} catch {}
    }

    function submit(uint256 seed) external {
        if (jobs.length == 0) return;
        _submit(_job(seed));
    }

    function submitAndSettle(uint256 seed) external {
        if (jobs.length == 0) return;
        uint256 jobId = _job(seed);
        _submit(jobId);
        vm.prank(levly.saleOf(jobId).buyer);
        try levly.settle(jobId) {
            ++ghostSettled;
        } catch {}
    }

    function settle(uint256 seed) external {
        if (jobs.length == 0) return;
        uint256 jobId = _job(seed);
        vm.prank(levly.saleOf(jobId).buyer);
        try levly.settle(jobId) {
            ++ghostSettled;
        } catch {}
    }

    function rejectDelivery(uint256 seed) external {
        if (jobs.length == 0) return;
        uint256 jobId = _job(seed);
        vm.prank(levly.saleOf(jobId).buyer);
        try levly.rejectDelivery(jobId) {} catch {}
    }

    function expire(uint256 seed) external {
        if (jobs.length == 0) return;
        uint256 jobId = _job(seed);
        uint256 at = uint256(core.getJob(jobId).expiredAt) + 1 hours;
        if (block.timestamp < at) vm.warp(at);
        try core.claimRefund(jobId) {} catch {}
        try levly.sync(jobId) {} catch {}
    }

    function warp(uint256 dt) external {
        vm.warp(block.timestamp + bound(dt, 1, 2_000));
    }

    function release(uint256 seed) external {
        levly.release(levly.bookIdOf(seller, _d(seed)));
    }

    /// A third-party keeper releases late enough to earn the tip when sales are due.
    function keeperRelease(uint256 seed, uint256 late) external {
        vm.warp(block.timestamp + bound(late, 0, 120));
        bytes32 bookId = levly.bookIdOf(seller, _d(seed));
        vm.prank(keeper);
        levly.release(bookId);
    }

    /// The seller key binds its payout wallet (once; later attempts revert and are ignored).
    function bindPayout() external {
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 digest = levly.payoutBindingDigest(seller, payout, levly.payoutNonce(seller), deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(payoutKey, digest);
        vm.prank(seller);
        try levly.bindPayout(payout, deadline, abi.encodePacked(r, s, v)) {} catch {}
    }

    function freeze(uint256 actorSeed, bool frozen) external {
        usdc.setFrozen(_who(actorSeed), frozen);
    }

    function claim(uint256 actorSeed) external {
        vm.prank(_who(actorSeed));
        try levly.claim() {} catch {}
    }

    /// Claims to another address (works while the claimer itself is frozen).
    function claimTo(uint256 actorSeed, uint256 toSeed) external {
        address to = actors[toSeed % actors.length];
        vm.prank(_who(actorSeed));
        try levly.claim(to) {} catch {}
    }
}

contract LevlyInvariantTest is LevlyFixture {
    LevlyHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new LevlyHandler(levly, core, usdc, sellerKey);
        targetContract(address(handler));
    }

    /// Levly's token balance equals the floors of completed, unreleased sales plus credits.
    function invariant_balanceEqualsFloorsPlusCredits() public view {
        uint256 expected;
        uint256 n = handler.jobCount();
        for (uint256 i; i < n; ++i) {
            Levly.Sale memory s = levly.saleOf(handler.jobs(i));
            if (s.status == Levly.SaleStatus.Completed) expected += s.floor;
        }
        for (uint256 i; i < handler.actorCount(); ++i) {
            expected += levly.credit(handler.actors(i));
        }
        expected += levly.credit(seller);
        expected += levly.credit(handler.payout());
        expected += levly.credit(handler.keeper());
        assertEq(usdc.balanceOf(address(levly)), expected);
    }

    /// Once bound, the payout wallet never changes (no handler action holds its signature for a change).
    function invariant_payoutBoundOnlyToOwnerWallet() public view {
        address p = levly.payoutOf(seller);
        assertTrue(p == address(0) || p == handler.payout());
        assertLe(levly.payoutNonce(seller), 1);
    }

    function afterInvariant() external view {
        uint256 released;
        uint256 fees;
        for (uint256 i; i < handler.jobCount(); ++i) {
            Levly.Sale memory s = levly.saleOf(handler.jobs(i));
            if (s.status == Levly.SaleStatus.Released) ++released;
            fees += s.feePaid;
        }
        console2.log("settled sales in run:", handler.ghostSettled(), "jobs:", handler.jobCount());
        console2.log("released sales:", released, "finder fees paid:", fees);
        console2.log("keeper tips received:", usdc.balanceOf(handler.keeper()) + levly.credit(handler.keeper()));
    }

    /// Every completed or released sale has refunded + floor == price and feePaid <= floor.
    function invariant_perSaleAccounting() public view {
        uint256 n = handler.jobCount();
        for (uint256 i; i < n; ++i) {
            Levly.Sale memory s = levly.saleOf(handler.jobs(i));
            if (s.status == Levly.SaleStatus.Completed || s.status == Levly.SaleStatus.Released) {
                assertEq(s.price, s.refunded + s.floor);
                assertLe(s.feePaid, s.floor);
            }
            if (s.status != Levly.SaleStatus.Released) assertEq(s.feePaid, 0);
            assertLe(s.floor, s.price);
            assertLe(levly.findersOf(s.jobId).length, 8);
        }
    }

    /// No book ever stores more than MAX_POINTS points.
    function invariant_pointsBounded() public view {
        (, Levly.Point[] memory p1) = levly.getBook(levly.bookIdOf(seller, handler.D()));
        (, Levly.Point[] memory p2) = levly.getBook(levly.bookIdOf(seller, handler.D2()));
        assertLe(p1.length, 64);
        assertLe(p2.length, 64);
    }
}
