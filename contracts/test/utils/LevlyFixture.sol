// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

import {ERC8183} from "../../src/erc8183/ERC8183.sol";
import {Levly} from "../../src/Levly.sol";
import {MockUSDC} from "../../src/mocks/MockUSDC.sol";
import {IHederaScheduleService} from "../../src/hedera/IHederaScheduleService.sol";

/// @notice MockUSDC whose transfers to a frozen address revert, or return false for a "silent" address.
contract FreezableUSDC is MockUSDC {
    mapping(address => bool) public frozen;
    mapping(address => bool) public silent;

    error Frozen(address account);

    function setFrozen(address account, bool value) external {
        frozen[account] = value;
    }

    function setSilent(address account, bool value) external {
        silent[account] = value;
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        if (silent[to]) return false;
        return super.transfer(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (frozen[to]) revert Frozen(to);
        super._update(from, to, value);
    }
}

/// @notice Records scheduleCall arguments and returns a configurable response code.
contract MockScheduleService is IHederaScheduleService {
    address public lastTo;
    uint256 public lastExpiry;
    uint256 public lastGas;
    uint64 public lastValue;
    bytes public lastData;
    uint256 public calls;

    function scheduleCall(address to, uint256 expirySecond, uint256 gasLimit, uint64 value, bytes memory callData)
        external
        returns (int64, address)
    {
        lastTo = to;
        lastExpiry = expirySecond;
        lastGas = gasLimit;
        lastValue = value;
        lastData = callData;
        ++calls;
        return (22, address(0x5c4ed));
    }

    function hasScheduleCapacity(uint256, uint256) external pure returns (bool) {
        return true;
    }
}

abstract contract LevlyFixture is Test {
    uint64 internal constant WINDOW = 900;
    uint64 internal constant ACK = 600;
    uint64 internal constant TTL = 600;
    uint64 internal constant GRACE = 300;
    uint64 internal constant MIN_LIFE = 3600;
    uint256 internal constant FEE_BPS = 1000;
    uint256 internal constant U = 1e6; // one token unit (6 decimals)
    uint256 internal constant TIP_BPS = 10;
    uint256 internal constant TIP_CAP = 50_000;
    uint64 internal constant MARGIN = 5;
    uint256 internal constant SCHED_GAS = 3_000_000;

    ERC8183 internal core;
    FreezableUSDC internal usdc;
    Levly internal levly;

    uint256 internal sellerKey = 0xA11CE;
    address internal seller;
    address internal admin = makeAddr("admin");
    address internal b1 = makeAddr("b1");
    address internal b2 = makeAddr("b2");
    address internal b3 = makeAddr("b3");
    address internal stranger = makeAddr("stranger");

    bytes32 internal immutable D = sha256("report bytes");
    uint256 internal nextNonce = 1;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        seller = vm.addr(sellerKey);
        usdc = new FreezableUSDC();
        ERC8183 impl = new ERC8183();
        core = ERC8183(address(new ERC1967Proxy(address(impl), abi.encodeCall(ERC8183.initialize, (admin, admin)))));
        levly = _deployLevly(address(0));
        vm.startPrank(admin);
        core.setPaymentTokenAllowed(address(usdc), true);
        core.setHookWhitelist(address(levly), true);
        vm.stopPrank();
    }

    function _cfg(address sched) internal view returns (Levly.Config memory) {
        return Levly.Config({
            core: address(core),
            token: address(usdc),
            window: WINDOW,
            ackTimeout: ACK,
            maxQuoteTtl: TTL,
            postGrace: GRACE,
            minJobLifetime: MIN_LIFE,
            finderFeeBps: FEE_BPS,
            scheduleService: sched,
            keeperTipBps: TIP_BPS,
            keeperTipCap: TIP_CAP,
            scheduleMargin: MARGIN,
            scheduledReleaseGas: SCHED_GAS
        });
    }

    function _deployLevly(address sched) internal returns (Levly) {
        return new Levly(_cfg(sched));
    }

    /// @dev EIP-712 signature of `key` over PayoutBinding{seller_, payout, payoutNonce[seller_], deadline}.
    function _payoutSig(uint256 key, address seller_, address payout, uint256 deadline)
        internal
        view
        returns (bytes memory)
    {
        bytes32 digest = levly.payoutBindingDigest(seller_, payout, levly.payoutNonce(seller_), deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _now() internal view returns (uint64) {
        return uint64(block.timestamp);
    }

    function _sign(uint256 key, Levly.Quote memory q) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, levly.quoteDigest(q));
        return abi.encodePacked(r, s, v);
    }

    function _q(address buyer, uint256 price, uint64 issuedAt, uint64 expiresAt)
        internal
        returns (Levly.Quote memory q)
    {
        q = Levly.Quote(seller, buyer, D, price, issuedAt, expiresAt, nextNonce++);
    }

    function _qNow(address buyer, uint256 price) internal returns (Levly.Quote memory) {
        return _q(buyer, price, _now(), _now() + 60);
    }

    function _createJob(address buyer) internal returns (uint256 jobId) {
        vm.prank(buyer);
        jobId = core.createJob(seller, address(levly), uint48(block.timestamp + 2 hours), "report", address(levly), 0);
    }

    function _setBudget(uint256 jobId, Levly.Quote memory q, bytes memory sig) internal {
        vm.prank(seller);
        core.setBudget(jobId, address(usdc), q.price, abi.encode(q, sig));
    }

    function _setReceiver(uint256 jobId) internal {
        vm.prank(seller);
        core.setPayoutReceiver(jobId, address(levly));
    }

    function _fund(uint256 jobId, address buyer, uint256 price) internal {
        usdc.mint(buyer, price);
        vm.startPrank(buyer);
        usdc.approve(address(core), price);
        core.fund(jobId, address(usdc), price, "");
        vm.stopPrank();
    }

    /// @dev createJob + setBudget(quote) + setPayoutReceiver. Returns the job id.
    function _open(address buyer, uint256 price) internal returns (uint256 jobId) {
        jobId = _createJob(buyer);
        Levly.Quote memory q = _qNow(buyer, price);
        _setBudget(jobId, q, _sign(sellerKey, q));
        _setReceiver(jobId);
    }

    function _buy(address buyer, uint256 price) internal returns (uint256 jobId) {
        jobId = _open(buyer, price);
        _fund(jobId, buyer, price);
    }

    function _submit(uint256 jobId) internal {
        vm.prank(seller);
        core.submit(jobId, D, "");
    }

    function _settle(uint256 jobId, address buyer) internal {
        vm.prank(buyer);
        levly.settle(jobId);
    }

    function _buyComplete(address buyer, uint256 price) internal returns (uint256 jobId) {
        jobId = _buy(buyer, price);
        _submit(jobId);
        _settle(jobId, buyer);
    }

    function _post(Levly.Quote memory q) internal {
        bytes memory sig = _sign(sellerKey, q);
        vm.prank(q.buyer);
        levly.postQuote(q, sig);
    }

    function _bookId() internal view returns (bytes32) {
        // Computed locally (no external call) so it can sit between vm.prank and the pranked call.
        return keccak256(abi.encode(seller, D));
    }

    /// @dev Full purchase in the book of deliverable `d`: create, budget, receiver, fund, submit, settle.
    function _buyCompleteD(address buyer, uint256 price, bytes32 d) internal returns (uint256 jobId) {
        jobId = _createJob(buyer);
        Levly.Quote memory q = Levly.Quote(seller, buyer, d, price, _now(), _now() + 60, nextNonce++);
        _setBudget(jobId, q, _sign(sellerKey, q));
        _setReceiver(jobId);
        _fund(jobId, buyer, price);
        vm.prank(seller);
        core.submit(jobId, d, "");
        _settle(jobId, buyer);
    }

    /// @dev Warps past the release time of `jobId` and releases its book.
    function _releaseAfter(uint256 jobId) internal {
        vm.warp(uint256(levly.saleOf(jobId).releaseAt) + 1);
        levly.release(levly.bookOfJob(jobId));
    }
}
