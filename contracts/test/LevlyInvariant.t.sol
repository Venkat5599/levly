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

    address[] public actors;
    uint256[] public jobs;
    uint256 internal nonce = 1_000_000;
    uint256 public ghostSettled;
    uint256 public ghostCredits;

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

    function buy(uint256 actorSeed, uint256 price) external {
        address buyer = actors[actorSeed % actors.length];
        price = bound(price, 0, 1_000e6);
        uint64 nowTs = uint64(block.timestamp);
        Levly.Quote memory q = Levly.Quote(seller, buyer, D, price, nowTs, nowTs + 60, nonce++);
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
        Levly.Quote memory q = Levly.Quote(seller, finder, D, price, from, from + 300, nonce++);
        bytes memory sig = _sign(q);
        vm.prank(finder);
        try levly.postQuote(q, sig) {} catch {}
    }

    function _job(uint256 seed) internal view returns (uint256) {
        return jobs[seed % jobs.length];
    }

    function submit(uint256 seed) external {
        if (jobs.length == 0) return;
        vm.prank(seller);
        try core.submit(_job(seed), D, "") {} catch {}
    }

    function submitAndSettle(uint256 seed) external {
        if (jobs.length == 0) return;
        uint256 jobId = _job(seed);
        vm.prank(seller);
        try core.submit(jobId, D, "") {} catch {}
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
        vm.warp(block.timestamp + bound(dt, 1, 1_200));
    }

    function release() external {
        levly.release(levly.bookIdOf(seller, D));
    }

    function freeze(uint256 actorSeed, bool frozen) external {
        address a = actorSeed % 7 == 6 ? seller : actors[actorSeed % actors.length];
        usdc.setFrozen(a, frozen);
    }

    function claim(uint256 actorSeed) external {
        address a = actorSeed % 7 == 6 ? seller : actors[actorSeed % actors.length];
        vm.prank(a);
        try levly.claim() {} catch {}
    }
}

contract LevlyInvariantTest is LevlyFixture {
    LevlyHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new LevlyHandler(levly, core, usdc, sellerKey);
        targetContract(address(handler));
    }

    /// Levly's token balance equals the unreleased seller shares of completed sales plus credits.
    function invariant_balanceEqualsSharesPlusCredits() public view {
        uint256 expected;
        uint256 n = handler.jobCount();
        for (uint256 i; i < n; ++i) {
            Levly.Sale memory s = levly.saleOf(handler.jobs(i));
            if (s.status == Levly.SaleStatus.Completed) expected += s.floor - s.feePaid;
        }
        for (uint256 i; i < handler.actorCount(); ++i) {
            expected += levly.credit(handler.actors(i));
        }
        expected += levly.credit(seller);
        assertEq(usdc.balanceOf(address(levly)), expected);
    }

    function afterInvariant() external view {
        console2.log("settled sales in run:", handler.ghostSettled(), "jobs:", handler.jobCount());
    }

    /// Every completed or released sale satisfies price = refunded + feePaid + sellerShare.
    function invariant_perSaleAccounting() public view {
        uint256 n = handler.jobCount();
        for (uint256 i; i < n; ++i) {
            Levly.Sale memory s = levly.saleOf(handler.jobs(i));
            if (s.status == Levly.SaleStatus.Completed || s.status == Levly.SaleStatus.Released) {
                assertEq(s.price, s.refunded + s.floor);
                assertLe(s.feePaid, s.floor);
            }
            assertLe(s.floor, s.price);
        }
    }
}
