// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";

import {ERC8183} from "./erc8183/ERC8183.sol";
import {IERC8183Hook} from "./erc8183/IERC8183Hook.sol";
import {IDisburser} from "./erc8183/IDisburser.sol";
import {IHederaScheduleService} from "./hedera/IHederaScheduleService.sol";

/// @title Levly
/// @notice Settlement hook, evaluator and payout receiver for ERC-8183 jobs. Every sale of a
///         deliverable nets down to the lowest price the seller signed for the same deliverable
///         within WINDOW seconds of that sale, before or after it. Refunds are pushed to buyers.
///         A buyer that posts a lowering quote accrues a finder's fee on each sale it levels; the
///         fees are paid from the sale's final floor when the sale is released. A seller key may
///         bind a payout wallet that proves control with its own EIP-712 signature; released
///         shares go to that wallet. A refund or payout that cannot be pushed is credited and
///         claimable. A caller other than the seller side that releases a book late earns a
///         small capped keeper tip from the seller share.
contract Levly is IERC8183Hook, IDisburser, EIP712, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------ types

    struct Quote {
        address seller;
        address buyer;
        bytes32 deliverable;
        uint256 price;
        uint64 issuedAt;
        uint64 expiresAt;
        uint256 nonce;
    }

    struct Point {
        uint256 price;
        uint64 validFrom;
        uint64 validUntil;
        address finder;
    }

    enum SaleStatus {
        Pending,
        Completed,
        Released,
        Dropped
    }

    /// @notice Finder fee accrued on one sale, paid at release.
    struct Accrual {
        address finder;
        uint96 amount;
    }

    struct Sale {
        uint256 jobId;
        address buyer;
        uint256 price;
        uint64 paidAt;
        uint64 releaseAt;
        uint256 floor;
        uint256 refunded;
        uint256 feePaid;
        SaleStatus status;
    }

    // ------------------------------------------------------------------ constants and parameters

    bytes32 public constant QUOTE_TYPEHASH = keccak256(
        "Quote(address seller,address buyer,bytes32 deliverable,uint256 price,uint64 issuedAt,uint64 expiresAt,uint256 nonce)"
    );
    uint256 public constant MAX_LIVE_SALES = 32;
    uint256 public constant MAX_POINTS = 64;
    uint256 public constant MAX_FINDERS = 8;
    bytes32 public constant PAYOUT_TYPEHASH =
        keccak256("PayoutBinding(address seller,address payout,uint256 nonce,uint256 deadline)");
    uint256 public constant BPS = 10_000;
    /// @notice Seconds after the latest due `releaseAt` during which only the seller side and the
    ///         scheduled release can release without paying a keeper tip.
    uint64 public constant KEEPER_DELAY = 60;
    /// @notice Upper bound for SCHEDULED_RELEASE_GAS (the Hedera per-transaction gas limit).
    uint256 public constant MAX_SCHEDULED_GAS = 15_000_000;

    ERC8183 public immutable core;
    IERC20 public immutable token;
    uint64 public immutable WINDOW;
    uint64 public immutable ACK_TIMEOUT;
    uint64 public immutable MAX_QUOTE_TTL;
    uint64 public immutable POST_GRACE;
    uint64 public immutable MIN_JOB_LIFETIME;
    uint256 public immutable FINDER_FEE_BPS;
    address public immutable scheduleService;
    /// @notice Keeper tip in basis points of the seller share of each released sale.
    uint256 public immutable KEEPER_TIP_BPS;
    /// @notice Largest keeper tip paid by one `release` call, in token units.
    uint256 public immutable KEEPER_TIP_CAP;
    /// @notice Seconds added to the latest `releaseAt` when scheduling a release.
    uint64 public immutable SCHEDULE_MARGIN;
    /// @notice Gas limit of a scheduled `release` call.
    uint256 public immutable SCHEDULED_RELEASE_GAS;

    // ------------------------------------------------------------------ storage

    /// @notice Credited payouts that could not be pushed, claimable with `claim`.
    mapping(address => uint256) public credit;
    /// @notice Seller nonce consumed by `setBudget`.
    mapping(address => mapping(uint256 => bool)) public nonceUsed;
    /// @notice Timestamp at which the seller submitted the job, recorded by the submit hook.
    mapping(uint256 => uint64) public submittedAt;
    /// @notice Book of each job (set at `setBudget`).
    mapping(uint256 => bytes32) public bookOfJob;
    /// @notice Seller key of each book (set when the first quote is recorded).
    mapping(bytes32 => address) public sellerOfBook;
    /// @notice EIP-712 digests of every quote already recorded as a point.
    mapping(bytes32 => bool) public seenDigest;
    /// @notice Wallet that receives the released share of each seller key (zero: the key itself).
    mapping(address => address) public payoutOf;
    /// @notice Nonce of the next payout binding signature of each seller key.
    mapping(address => uint256) public payoutNonce;

    mapping(uint256 => Quote) private _quotes;
    mapping(uint256 => Sale) private _sales;
    mapping(uint256 => Accrual[]) private _accruals;
    mapping(bytes32 => uint256[]) private _live;
    mapping(bytes32 => Point[]) private _points;

    // ------------------------------------------------------------------ events

    event QuoteRecorded(
        bytes32 indexed bookId,
        address indexed seller,
        address indexed buyer,
        uint256 price,
        uint64 issuedAt,
        uint64 expiresAt,
        bool posted
    );
    event SaleOpened(
        bytes32 indexed bookId,
        uint256 indexed jobId,
        address indexed buyer,
        uint256 price,
        uint64 paidAt,
        uint64 releaseAt,
        uint256 floor
    );
    event SaleCompleted(bytes32 indexed bookId, uint256 indexed jobId, uint256 amount);
    event SaleDropped(bytes32 indexed bookId, uint256 indexed jobId);
    event PriceLevelled(bytes32 indexed bookId, uint256 price, address indexed finder, uint256 salesAffected);
    event Refunded(bytes32 indexed bookId, uint256 indexed jobId, address indexed buyer, uint256 amount);
    event FinderAccrued(bytes32 indexed bookId, uint256 indexed jobId, address indexed finder, uint256 amount);
    event FinderPaid(bytes32 indexed bookId, uint256 indexed jobId, address indexed finder, uint256 amount);
    event Released(bytes32 indexed bookId, uint256 indexed jobId, address indexed seller, uint256 amount);
    event Credited(address indexed account, uint256 amount);
    event Claimed(address indexed account, uint256 amount);
    event ReleaseScheduled(bytes32 indexed bookId, uint64 at, int64 responseCode);
    event PayoutBound(address indexed seller, address indexed payout);
    event KeeperPaid(bytes32 indexed bookId, address indexed keeper, uint256 amount);
    event FloorLowered(bytes32 indexed bookId, uint256 newFloor, uint64 validFrom, uint64 validUntil);

    // ------------------------------------------------------------------ errors

    error OnlyCore();
    error NotLevlyJob();
    error WrongToken();
    error BadSignature();
    error NotParty();
    error PriceMismatch();
    error QuoteNotActive();
    error QuoteMalformed();
    error NonceUsed();
    error NoQuote();
    error JobTooShort();
    error BookFull();
    error PointsFull();
    error WrongDeliverable();
    error NotBuyer();
    error AckWindowOpen();
    error AckWindowClosed();
    error WrongStatus();
    error AmountMismatch();
    error NothingToClaim();
    error CoreFeesNotZero();
    error PayoutAlreadyBound();
    error PayoutNotBound();
    error ZeroPayout();
    error SignatureExpired();

    // ------------------------------------------------------------------ construction

    /// @notice Constructor parameters (one struct: thirteen flat parameters exceed the stack).
    struct Config {
        address core;
        address token;
        uint64 window;
        uint64 ackTimeout;
        uint64 maxQuoteTtl;
        uint64 postGrace;
        uint64 minJobLifetime;
        uint256 finderFeeBps;
        address scheduleService;
        uint256 keeperTipBps;
        uint256 keeperTipCap;
        uint64 scheduleMargin;
        uint256 scheduledReleaseGas;
    }

    constructor(Config memory c) EIP712("Levly", "1") {
        require(c.core != address(0) && c.token != address(0), "Levly: zero address");
        require(c.finderFeeBps <= BPS && c.keeperTipBps <= BPS, "Levly: fee bps");
        require(c.scheduleMargin > 0 && c.scheduledReleaseGas <= MAX_SCHEDULED_GAS, "Levly: schedule");
        core = ERC8183(c.core);
        token = IERC20(c.token);
        WINDOW = c.window;
        ACK_TIMEOUT = c.ackTimeout;
        MAX_QUOTE_TTL = c.maxQuoteTtl;
        POST_GRACE = c.postGrace;
        MIN_JOB_LIFETIME = c.minJobLifetime;
        FINDER_FEE_BPS = c.finderFeeBps;
        scheduleService = c.scheduleService;
        KEEPER_TIP_BPS = c.keeperTipBps;
        KEEPER_TIP_CAP = c.keeperTipCap;
        SCHEDULE_MARGIN = c.scheduleMargin;
        SCHEDULED_RELEASE_GAS = c.scheduledReleaseGas;
    }

    /// @notice Accepts HBAR (or ETH on other chains) used to pay for scheduled releases.
    receive() external payable {}

    modifier onlyCore() {
        if (msg.sender != address(core)) revert OnlyCore();
        _;
    }

    // ------------------------------------------------------------------ ERC-165

    function supportsInterface(bytes4 interfaceId) external pure override returns (bool) {
        return interfaceId == type(IERC8183Hook).interfaceId || interfaceId == type(IDisburser).interfaceId
            || interfaceId == type(IERC165).interfaceId;
    }

    // ------------------------------------------------------------------ core callbacks

    /// @inheritdoc IERC8183Hook
    function beforeAction(uint256 jobId, bytes4 selector, bytes calldata data) external onlyCore {
        if (selector == ERC8183.setBudget.selector) {
            _beforeSetBudget(jobId, data);
        } else if (selector == ERC8183.fund.selector) {
            _beforeFund(jobId);
        } else if (selector == ERC8183.submit.selector) {
            _beforeSubmit(jobId, data);
        }
    }

    /// @inheritdoc IERC8183Hook
    function afterAction(uint256 jobId, bytes4 selector, bytes calldata) external onlyCore {
        if (selector == ERC8183.fund.selector) {
            _openSale(jobId);
        }
    }

    /// @inheritdoc IDisburser
    function onDisbursement(uint256 jobId, bytes4 selector, address token_, uint256 amount, bytes calldata)
        external
        onlyCore
    {
        Sale storage s = _sales[jobId];
        if (selector != ERC8183.complete.selector || s.jobId == 0 || s.status != SaleStatus.Pending) {
            revert WrongStatus();
        }
        if (token_ != address(token)) revert WrongToken();
        if (amount != s.price) revert AmountMismatch();
        _completeSale(bookOfJob[jobId], s);
    }

    // ------------------------------------------------------------------ user actions

    /// @notice Completes a submitted sale. The buyer may call at any time after submit; anyone may
    ///         call after `submittedAt + ACK_TIMEOUT`.
    function settle(uint256 jobId) external nonReentrant {
        Sale storage s = _sales[jobId];
        uint64 sub = submittedAt[jobId];
        if (s.jobId == 0 || s.status != SaleStatus.Pending || sub == 0) revert WrongStatus();
        if (msg.sender != s.buyer && block.timestamp < uint256(sub) + ACK_TIMEOUT) revert AckWindowOpen();
        core.complete(jobId, bytes32(0), "");
    }

    /// @notice Buyer rejects a submitted delivery before `submittedAt + ACK_TIMEOUT`. The core
    ///         refunds the full payment to the buyer.
    function rejectDelivery(uint256 jobId) external nonReentrant {
        Sale storage s = _sales[jobId];
        uint64 sub = submittedAt[jobId];
        if (s.jobId == 0 || s.status != SaleStatus.Pending || sub == 0) revert WrongStatus();
        if (msg.sender != s.buyer) revert NotBuyer();
        if (block.timestamp >= uint256(sub) + ACK_TIMEOUT) revert AckWindowClosed();
        core.reject(jobId, bytes32(0), "");
        bytes32 bookId = bookOfJob[jobId];
        _dropSale(bookId, s);
        _removeLive(bookId, jobId);
    }

    /// @notice Marks a pending sale Dropped when the core job is no longer Funded or Submitted
    ///         (for example after `claimRefund`).
    function sync(uint256 jobId) external nonReentrant {
        Sale storage s = _sales[jobId];
        if (s.jobId == 0 || s.status != SaleStatus.Pending || _jobActive(jobId)) revert WrongStatus();
        bytes32 bookId = bookOfJob[jobId];
        _dropSale(bookId, s);
        _removeLive(bookId, jobId);
    }

    /// @notice Records a seller-signed quote as a price point with `finder = q.buyer` and levels
    ///         the book. Does not consume the quote nonce. A quote already recorded (same EIP-712
    ///         digest) is ignored without revert.
    function postQuote(Quote calldata q, bytes calldata sig) external nonReentrant {
        Quote memory m = q;
        _checkWellFormed(m);
        if (m.issuedAt > block.timestamp) revert QuoteNotActive();
        bytes32 digest = _digest(m);
        _checkSignature(digest, m.seller, sig);
        if (seenDigest[digest]) return;
        seenDigest[digest] = true;
        bytes32 bookId = bookIdOf(m.seller, m.deliverable);
        emit QuoteRecorded(bookId, m.seller, m.buyer, m.price, m.issuedAt, m.expiresAt, true);
        _addPoint(bookId, m.seller, Point(m.price, m.issuedAt, m.expiresAt, m.buyer));
    }

    /// @notice Pays every Completed sale past `releaseAt`: accrued finder fees in accrual order
    ///         up to the sale's floor, then the rest of the floor to the seller's payout wallet
    ///         (the seller key when none is bound). Removes Released and Dropped sales from the
    ///         live list. A caller that is not the seller key, its payout wallet or Levly itself,
    ///         calling at least KEEPER_DELAY seconds after the latest due `releaseAt`, receives
    ///         KEEPER_TIP_BPS of each released seller share, at most KEEPER_TIP_CAP per call.
    function release(bytes32 bookId) external nonReentrant {
        _sweep(bookId, true);
    }

    /// @notice Schedules `release(bookId)` through the Hedera Schedule Service SCHEDULE_MARGIN
    ///         seconds after the latest `releaseAt` of the book's live sales. No effect when the service is unset or
    ///         the book has no live sales.
    function scheduleRelease(bytes32 bookId) external nonReentrant returns (int64 responseCode) {
        if (scheduleService == address(0)) return 0;
        uint256[] storage ids = _live[bookId];
        uint64 latest;
        for (uint256 i; i < ids.length; ++i) {
            Sale storage s = _sales[ids[i]];
            if ((s.status == SaleStatus.Pending || s.status == SaleStatus.Completed) && s.releaseAt > latest) {
                latest = s.releaseAt;
            }
        }
        if (latest == 0) return 0;
        uint64 at = latest + SCHEDULE_MARGIN;
        (responseCode,) = IHederaScheduleService(scheduleService)
            .scheduleCall(address(this), at, SCHEDULED_RELEASE_GAS, 0, abi.encodeCall(this.release, (bookId)));
        emit ReleaseScheduled(bookId, at, responseCode);
    }

    /// @notice Pays the caller's credited amount to the caller.
    function claim() external nonReentrant {
        _claim(msg.sender);
    }

    /// @notice Pays the caller's credited amount to `to` (for a caller the token blocks).
    function claim(address to) external nonReentrant {
        _claim(to);
    }

    /// @notice Binds the caller's (seller key's) payout wallet, once. `ownerSig` is the EIP-712
    ///         signature of `payout` over PayoutBinding{seller: msg.sender, payout, nonce,
    ///         deadline} with `nonce = payoutNonce[msg.sender]`. After binding, only a signature of
    ///         the bound wallet can move the payout (see `changePayout`).
    function bindPayout(address payout, uint256 deadline, bytes calldata ownerSig) external nonReentrant {
        if (payoutOf[msg.sender] != address(0)) revert PayoutAlreadyBound();
        _checkPayoutSig(msg.sender, payout, deadline, payout, ownerSig);
        _setPayout(msg.sender, payout);
    }

    /// @notice Moves `seller`'s payout wallet to `newPayout`. The current payout wallet and
    ///         `newPayout` both sign PayoutBinding{seller, payout: newPayout, nonce, deadline}.
    ///         Anyone may submit the two signatures; the seller key alone cannot move the payout.
    function changePayout(
        address seller,
        address newPayout,
        uint256 deadline,
        bytes calldata currentPayoutSig,
        bytes calldata newPayoutSig
    ) external nonReentrant {
        address current = payoutOf[seller];
        if (current == address(0)) revert PayoutNotBound();
        _checkPayoutSig(seller, newPayout, deadline, current, currentPayoutSig);
        _checkPayoutSig(seller, newPayout, deadline, newPayout, newPayoutSig);
        _setPayout(seller, newPayout);
    }

    // ------------------------------------------------------------------ views

    function quoteDigest(Quote calldata q) public view returns (bytes32) {
        return _digest(q);
    }

    /// @notice EIP-712 digest of PayoutBinding{seller, payout, nonce, deadline}.
    function payoutBindingDigest(address seller, address payout, uint256 nonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return _hashTypedDataV4(keccak256(abi.encode(PAYOUT_TYPEHASH, seller, payout, nonce, deadline)));
    }

    /// @notice Lowest stored point price that levels a sale paid at `at` (points whose validity
    ///         overlaps `[at - WINDOW, at + WINDOW]`). `found` is false when no point does.
    function currentFloor(bytes32 bookId, uint64 at) external view returns (uint256 floor, bool found) {
        Point[] storage pts = _points[bookId];
        for (uint256 i; i < pts.length; ++i) {
            Point memory pt = pts[i];
            if (_overlaps(at, pt) && (!found || pt.price < floor)) {
                floor = pt.price;
                found = true;
            }
        }
    }

    function bookIdOf(address seller, bytes32 deliverable) public pure returns (bytes32) {
        return keccak256(abi.encode(seller, deliverable));
    }

    function getBook(bytes32 bookId) external view returns (Sale[] memory live, Point[] memory points) {
        uint256[] storage ids = _live[bookId];
        live = new Sale[](ids.length);
        for (uint256 i; i < ids.length; ++i) {
            live[i] = _sales[ids[i]];
        }
        points = _points[bookId];
    }

    function saleOf(uint256 jobId) external view returns (Sale memory) {
        return _sales[jobId];
    }

    function quoteOf(uint256 jobId) external view returns (Quote memory) {
        return _quotes[jobId];
    }

    /// @notice Finder fees accrued on the sale, in accrual order (at most MAX_FINDERS entries).
    function accrualsOf(uint256 jobId) external view returns (Accrual[] memory) {
        return _accruals[jobId];
    }

    /// @notice Finders with an accrued fee on the sale, in accrual order.
    function findersOf(uint256 jobId) external view returns (address[] memory finders) {
        Accrual[] storage acc = _accruals[jobId];
        finders = new address[](acc.length);
        for (uint256 i; i < acc.length; ++i) {
            finders[i] = acc[i].finder;
        }
    }

    /// @notice Finder fee accrued by `finder` on the sale (paid at release up to the final floor).
    function accruedFee(uint256 jobId, address finder) external view returns (uint256) {
        Accrual[] storage acc = _accruals[jobId];
        for (uint256 i; i < acc.length; ++i) {
            if (acc[i].finder == finder) return acc[i].amount;
        }
        return 0;
    }

    // ------------------------------------------------------------------ hook handlers

    function _beforeSetBudget(uint256 jobId, bytes calldata data) internal {
        (, address token_, uint256 amount, bytes memory optParams) =
            abi.decode(data, (address, address, uint256, bytes));
        ERC8183.Job memory job = core.getJob(jobId);
        if (job.hook != address(this) || job.evaluator != address(this)) revert NotLevlyJob();
        if (token_ != address(token)) revert WrongToken();
        if (optParams.length == 0) revert NoQuote();
        (Quote memory q, bytes memory sig) = abi.decode(optParams, (Quote, bytes));
        bytes32 digest = _digest(q);
        _checkSignature(digest, q.seller, sig);
        if (q.seller != job.provider || q.buyer != job.client) revert NotParty();
        if (amount != q.price || q.price == 0) revert PriceMismatch();
        _checkWellFormed(q);
        if (block.timestamp < q.issuedAt || block.timestamp > q.expiresAt) revert QuoteNotActive();
        if (nonceUsed[q.seller][q.nonce]) revert NonceUsed();
        nonceUsed[q.seller][q.nonce] = true;

        bytes32 bookId = bookIdOf(q.seller, q.deliverable);
        _quotes[jobId] = q;
        bookOfJob[jobId] = bookId;
        if (sellerOfBook[bookId] == address(0)) sellerOfBook[bookId] = q.seller;
        emit QuoteRecorded(bookId, q.seller, q.buyer, q.price, q.issuedAt, q.expiresAt, false);
        // A quote already posted with postQuote is already a point in the book.
        if (!seenDigest[digest]) {
            seenDigest[digest] = true;
            _addPoint(bookId, q.seller, Point(q.price, q.issuedAt, q.expiresAt, address(0)));
        }
    }

    function _beforeFund(uint256 jobId) internal {
        if (_quotes[jobId].seller == address(0)) revert NoQuote();
        ERC8183.Job memory job = core.getJob(jobId);
        if (job.hook != address(this) || job.evaluator != address(this) || job.payoutReceiver != address(this)) {
            revert NotLevlyJob();
        }
        if (core.platformFeeBP() != 0 || core.evaluatorFeeBP() != 0) revert CoreFeesNotZero();
        if (uint256(job.expiredAt) < block.timestamp + ACK_TIMEOUT + 1 hours) revert JobTooShort();
        if (_sweep(bookOfJob[jobId], false) >= MAX_LIVE_SALES) revert BookFull();
    }

    function _beforeSubmit(uint256 jobId, bytes calldata data) internal {
        (, bytes32 deliverable,) = abi.decode(data, (address, bytes32, bytes));
        Quote storage q = _quotes[jobId];
        if (q.seller == address(0)) revert NoQuote();
        if (deliverable != q.deliverable) revert WrongDeliverable();
        submittedAt[jobId] = uint64(block.timestamp);
    }

    // ------------------------------------------------------------------ sales

    function _openSale(uint256 jobId) internal {
        Quote storage q = _quotes[jobId];
        bytes32 bookId = bookOfJob[jobId];
        uint64 nowTs = uint64(block.timestamp);
        Sale storage s = _sales[jobId];
        s.jobId = jobId;
        s.buyer = q.buyer;
        s.price = q.price;
        s.paidAt = nowTs;
        s.releaseAt = nowTs + WINDOW + MAX_QUOTE_TTL + POST_GRACE;
        s.floor = q.price;
        s.status = SaleStatus.Pending;

        // Replay every overlapping point in insertion order as if it arrived after the sale.
        Point[] storage pts = _points[bookId];
        for (uint256 i; i < pts.length; ++i) {
            Point memory pt = pts[i];
            if (_overlaps(s.paidAt, pt)) _lower(bookId, s, pt.price, pt.finder);
        }
        _live[bookId].push(jobId);
        emit SaleOpened(bookId, jobId, s.buyer, s.price, s.paidAt, s.releaseAt, s.floor);
    }

    function _completeSale(bytes32 bookId, Sale storage s) internal {
        uint256 jobId = s.jobId;
        s.status = SaleStatus.Completed;
        emit SaleCompleted(bookId, jobId, s.price);
        uint256 refund = s.price - s.floor;
        if (refund > 0) {
            s.refunded = refund;
            _pay(s.buyer, refund);
            emit Refunded(bookId, jobId, s.buyer, refund);
        }
    }

    function _dropSale(bytes32 bookId, Sale storage s) internal {
        s.status = SaleStatus.Dropped;
        emit SaleDropped(bookId, s.jobId);
    }

    /// @dev Pays a due sale: accrued finder fees in accrual order until the floor is used up,
    ///      then a keeper tip of at most `tipRoom`, then the rest of the floor to `to` (the
    ///      seller's payout wallet or the seller key). Returns the tip taken.
    function _releaseSale(bytes32 bookId, address seller, address to, Sale storage s, uint256 tipRoom)
        internal
        returns (uint256 tip)
    {
        uint256 jobId = s.jobId;
        s.status = SaleStatus.Released;
        uint256 remaining = s.floor;
        Accrual[] storage acc = _accruals[jobId];
        uint256 n = acc.length;
        for (uint256 i; i < n && remaining > 0; ++i) {
            Accrual memory a = acc[i];
            address finder = a.finder;
            uint256 fee = a.amount;
            if (fee > remaining) fee = remaining;
            remaining -= fee;
            s.feePaid += fee;
            _pay(finder, fee);
            emit FinderPaid(bookId, jobId, finder, fee);
        }
        if (tipRoom > 0) {
            tip = (remaining * KEEPER_TIP_BPS) / BPS;
            if (tip > tipRoom) tip = tipRoom;
            remaining -= tip;
        }
        _pay(to, remaining);
        emit Released(bookId, jobId, seller, remaining);
    }

    /// @dev Drops stale Pending sales, optionally releases due Completed sales, compacts the live
    ///      list to Pending and Completed sales, and returns its length.
    function _sweep(bytes32 bookId, bool releaseDue) internal returns (uint256 kept) {
        uint256[] storage ids = _live[bookId];
        uint256 n = ids.length;
        address seller = sellerOfBook[bookId];
        address to = payoutOf[seller];
        if (to == address(0)) to = seller;
        uint256 tipCap = releaseDue ? _tipCap(ids, seller, to) : 0;
        uint256 tipped;
        for (uint256 r; r < n; ++r) {
            uint256 jobId = ids[r];
            Sale storage s = _sales[jobId];
            if (s.status == SaleStatus.Pending && !_jobActive(jobId)) {
                _dropSale(bookId, s);
            } else if (releaseDue && s.status == SaleStatus.Completed && block.timestamp > s.releaseAt) {
                tipped += _releaseSale(bookId, seller, to, s, tipCap - tipped);
            }
            if (s.status == SaleStatus.Pending || s.status == SaleStatus.Completed) {
                if (kept != r) ids[kept] = jobId;
                ++kept;
            }
        }
        for (uint256 i = n; i > kept; --i) {
            ids.pop();
        }
        if (tipped > 0) {
            _pay(msg.sender, tipped);
            emit KeeperPaid(bookId, msg.sender, tipped);
        }
    }

    /// @dev KEEPER_TIP_CAP when the caller earns a keeper tip on this release, else 0. The caller
    ///      must not be the seller key, its payout wallet or Levly (a scheduled call), and the
    ///      latest `releaseAt` of the due sales must be at least KEEPER_DELAY seconds old.
    function _tipCap(uint256[] storage ids, address seller, address to) internal view returns (uint256) {
        if (KEEPER_TIP_BPS == 0 || msg.sender == seller || msg.sender == to || msg.sender == address(this)) return 0;
        uint256 lastDue;
        for (uint256 i; i < ids.length; ++i) {
            Sale storage s = _sales[ids[i]];
            uint256 at = s.releaseAt;
            if (s.status == SaleStatus.Completed && block.timestamp > at && at > lastDue) lastDue = at;
        }
        if (lastDue == 0 || block.timestamp < lastDue + KEEPER_DELAY) return 0;
        return KEEPER_TIP_CAP;
    }

    function _removeLive(bytes32 bookId, uint256 jobId) internal {
        uint256[] storage ids = _live[bookId];
        uint256 n = ids.length;
        for (uint256 i; i < n; ++i) {
            if (ids[i] == jobId) {
                for (uint256 j = i; j + 1 < n; ++j) {
                    ids[j] = ids[j + 1];
                }
                ids.pop();
                return;
            }
        }
    }

    function _jobActive(uint256 jobId) internal view returns (bool) {
        ERC8183.JobStatus st = core.getJob(jobId).status;
        return st == ERC8183.JobStatus.Funded || st == ERC8183.JobStatus.Submitted;
    }

    // ------------------------------------------------------------------ points and levelling

    /// @dev Applies the point to every live sale, then prunes old points and stores the new point
    ///      unless it is stale or dominated by a stored point.
    function _addPoint(bytes32 bookId, address seller, Point memory pt) internal {
        if (sellerOfBook[bookId] == address(0)) sellerOfBook[bookId] = seller;

        uint256[] storage ids = _live[bookId];
        uint256 affected;
        for (uint256 i; i < ids.length; ++i) {
            Sale storage s = _sales[ids[i]];
            if (s.status != SaleStatus.Pending && s.status != SaleStatus.Completed) continue;
            if (!_overlaps(s.paidAt, pt)) continue;
            if (_lower(bookId, s, pt.price, pt.finder)) ++affected;
        }
        if (affected > 0) emit PriceLevelled(bookId, pt.price, pt.finder, affected);

        Point[] storage pts = _points[bookId];
        uint256 cutoff = block.timestamp > WINDOW ? block.timestamp - WINDOW : 0;
        uint256 n = pts.length;
        uint256 kept;
        bool dominated;
        uint256 minKept = type(uint256).max;
        for (uint256 r; r < n; ++r) {
            Point memory old = pts[r];
            if (old.validUntil < cutoff) continue;
            if (old.price < minKept) minKept = old.price;
            if (old.price <= pt.price && old.validFrom <= pt.validFrom && old.validUntil >= pt.validUntil) {
                // Dominated: every future sale the new point overlaps is overlapped by `old` at a
                // price at or below it. Finish compacting and do not store the new point.
                dominated = true;
            }
            if (kept != r) pts[kept] = old;
            ++kept;
        }
        for (uint256 i = n; i > kept; --i) {
            pts.pop();
        }
        if (dominated || pt.validUntil < cutoff) return;
        if (kept >= MAX_POINTS) revert PointsFull();
        pts.push(pt);
        if (pt.price < minKept) emit FloorLowered(bookId, pt.price, pt.validFrom, pt.validUntil);
    }

    /// @dev Lowers the floor of `s` to `p`. A completed sale's buyer receives the difference at
    ///      once; a pending sale's buyer receives `price - floor` at completion. A posted point
    ///      accrues the finder's fee on the sale. Returns whether the floor moved.
    function _lower(bytes32 bookId, Sale storage s, uint256 p, address finder) internal returns (bool) {
        if (s.floor <= p) return false;
        uint256 jobId = s.jobId;
        uint256 delta = s.floor - p;
        s.floor = p;
        if (s.status == SaleStatus.Completed) {
            s.refunded += delta;
            _pay(s.buyer, delta);
            emit Refunded(bookId, jobId, s.buyer, delta);
        }
        if (finder != address(0)) {
            uint256 fee = (delta * FINDER_FEE_BPS) / BPS;
            if (fee > 0) _accrue(bookId, jobId, finder, fee);
        }
        return true;
    }

    /// @dev Adds `fee` to the finder's accrual on the sale. A new finder beyond MAX_FINDERS accrues
    ///      nothing. Amounts saturate at 2^96 - 1, far above any fee payable from a floor.
    function _accrue(bytes32 bookId, uint256 jobId, address finder, uint256 fee) internal {
        Accrual[] storage acc = _accruals[jobId];
        uint256 n = acc.length;
        uint256 i;
        while (i < n && acc[i].finder != finder) {
            ++i;
        }
        uint256 before = i < n ? acc[i].amount : 0;
        uint256 total = before + fee;
        if (total > type(uint96).max) total = type(uint96).max;
        if (i == n) {
            if (n >= MAX_FINDERS) return;
            acc.push(Accrual(finder, uint96(total)));
        } else {
            acc[i].amount = uint96(total);
        }
        emit FinderAccrued(bookId, jobId, finder, total - before);
    }

    function _overlaps(uint64 paidAt, Point memory pt) internal view returns (bool) {
        uint256 lo = paidAt > WINDOW ? uint256(paidAt) - WINDOW : 0;
        uint256 hi = uint256(paidAt) + WINDOW;
        return pt.validFrom <= hi && pt.validUntil >= lo;
    }

    // ------------------------------------------------------------------ quotes and payouts

    function _digest(Quote memory q) internal view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(QUOTE_TYPEHASH, q.seller, q.buyer, q.deliverable, q.price, q.issuedAt, q.expiresAt, q.nonce)
            )
        );
    }

    function _checkWellFormed(Quote memory q) internal view {
        if (q.issuedAt > q.expiresAt || q.expiresAt - q.issuedAt > MAX_QUOTE_TTL) revert QuoteMalformed();
    }

    function _checkSignature(bytes32 digest, address seller, bytes memory sig) internal pure {
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, sig);
        if (err != ECDSA.RecoverError.NoError || signer != seller) revert BadSignature();
    }

    /// @dev Reverts unless `signer` signed PayoutBinding{seller, payout, payoutNonce[seller],
    ///      deadline} (ECDSA for accounts without code, ERC-1271 for contracts).
    function _checkPayoutSig(address seller, address payout, uint256 deadline, address signer, bytes calldata sig)
        internal
        view
    {
        if (payout == address(0)) revert ZeroPayout();
        if (block.timestamp > deadline) revert SignatureExpired();
        bytes32 digest = payoutBindingDigest(seller, payout, payoutNonce[seller], deadline);
        if (!SignatureChecker.isValidSignatureNowCalldata(signer, digest, sig)) revert BadSignature();
    }

    function _setPayout(address seller, address payout) internal {
        ++payoutNonce[seller];
        payoutOf[seller] = payout;
        emit PayoutBound(seller, payout);
    }

    function _claim(address to) internal {
        uint256 amount = credit[msg.sender];
        if (amount == 0) revert NothingToClaim();
        credit[msg.sender] = 0;
        token.safeTransfer(to, amount);
        emit Claimed(msg.sender, amount);
    }

    /// @dev Pushes `amount` to `to`; on a revert or a false return the amount is credited instead.
    function _pay(address to, uint256 amount) internal {
        if (amount == 0) return;
        (bool ok, bytes memory ret) = address(token).call(abi.encodeCall(IERC20.transfer, (to, amount)));
        if (ok && (ret.length == 0 || (ret.length == 32 && abi.decode(ret, (bool))))) return;
        credit[to] += amount;
        emit Credited(to, amount);
    }
}
