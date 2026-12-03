// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";

import {ERC8183} from "./erc8183/ERC8183.sol";
import {IERC8183Hook} from "./erc8183/IERC8183Hook.sol";
import {IDisburser} from "./erc8183/IDisburser.sol";
import {IHederaScheduleService} from "./hedera/IHederaScheduleService.sol";

/// @title Levly
/// @notice Settlement hook, evaluator and payout receiver for ERC-8183 jobs. Every sale of a
///         deliverable nets down to the lowest price the seller signed for the same deliverable
///         within WINDOW seconds of that sale, before or after it. Refunds are pushed to buyers;
///         a buyer that posts a lowering quote earns a finder's fee from the seller's share.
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

    struct Sale {
        uint256 jobId;
        address buyer;
        uint256 price;
        uint64 paidAt;
        uint64 protectedUntil;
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
    uint256 public constant BPS = 10_000;
    uint256 public constant SCHEDULED_RELEASE_GAS = 2_000_000;

    ERC8183 public immutable core;
    IERC20 public immutable token;
    uint64 public immutable WINDOW;
    uint64 public immutable ACK_TIMEOUT;
    uint64 public immutable MAX_QUOTE_TTL;
    uint64 public immutable MIN_JOB_LIFETIME;
    uint256 public immutable FINDER_FEE_BPS;
    address public immutable scheduleService;

    // ------------------------------------------------------------------ storage

    /// @notice Credited payouts that could not be pushed, claimable with `claim`.
    mapping(address => uint256) public credit;
    /// @notice Seller nonce consumed by `setBudget`.
    mapping(address => mapping(uint256 => bool)) public nonceUsed;
    /// @notice Timestamp at which the seller submitted the job, recorded by the submit hook.
    mapping(uint256 => uint64) public submittedAt;
    /// @notice Book of each job (set at `setBudget`).
    mapping(uint256 => bytes32) public bookOfJob;
    /// @notice Seller key of each book (set when the first point is added).
    mapping(bytes32 => address) public sellerOfBook;
    /// @notice Finder fee recorded on a pending sale, paid when the sale completes.
    mapping(uint256 => mapping(address => uint256)) public pendingFee;
    /// @notice Sum of the pending finder fees of a sale.
    mapping(uint256 => uint256) public pendingFeeTotal;

    mapping(uint256 => Quote) private _quotes;
    mapping(uint256 => Sale) private _sales;
    mapping(uint256 => address[]) private _pendingFinders;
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
        uint64 protectedUntil,
        uint256 floor
    );
    event SaleCompleted(bytes32 indexed bookId, uint256 indexed jobId, uint256 amount);
    event SaleDropped(bytes32 indexed bookId, uint256 indexed jobId);
    event PriceLevelled(bytes32 indexed bookId, uint256 price, address indexed finder, uint256 salesAffected);
    event Refunded(bytes32 indexed bookId, uint256 indexed jobId, address indexed buyer, uint256 amount);
    event FinderPaid(bytes32 indexed bookId, uint256 indexed jobId, address indexed finder, uint256 amount);
    event Released(bytes32 indexed bookId, uint256 indexed jobId, address indexed seller, uint256 amount);
    event Credited(address indexed account, uint256 amount);
    event Claimed(address indexed account, uint256 amount);
    event ReleaseScheduled(bytes32 indexed bookId, uint64 at, int64 responseCode);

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

    // ------------------------------------------------------------------ construction

    constructor(
        address core_,
        address token_,
        uint64 window_,
        uint64 ackTimeout_,
        uint64 maxQuoteTtl_,
        uint64 minJobLifetime_,
        uint256 finderFeeBps_,
        address scheduleService_
    ) EIP712("Levly", "1") {
        require(core_ != address(0) && token_ != address(0), "Levly: zero address");
        require(finderFeeBps_ <= BPS, "Levly: fee bps");
        core = ERC8183(core_);
        token = IERC20(token_);
        WINDOW = window_;
        ACK_TIMEOUT = ackTimeout_;
        MAX_QUOTE_TTL = maxQuoteTtl_;
        MIN_JOB_LIFETIME = minJobLifetime_;
        FINDER_FEE_BPS = finderFeeBps_;
        scheduleService = scheduleService_;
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
        // A zero-price sale gets no disbursement callback from the core; complete it here.
        if (s.status == SaleStatus.Pending) _completeSale(bookOfJob[jobId], s);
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
    ///         the book. Does not consume the quote nonce.
    function postQuote(Quote calldata q, bytes calldata sig) external nonReentrant {
        _checkWellFormed(q);
        _checkSignature(q, sig);
        bytes32 bookId = bookIdOf(q.seller, q.deliverable);
        emit QuoteRecorded(bookId, q.seller, q.buyer, q.price, q.issuedAt, q.expiresAt, true);
        _addPoint(bookId, q.seller, Point(q.price, q.issuedAt, q.expiresAt, q.buyer));
    }

    /// @notice Pays the seller share of every Completed sale past `protectedUntil` and removes
    ///         Released and Dropped sales from the live list.
    function release(bytes32 bookId) external nonReentrant {
        _sweep(bookId, true);
    }

    /// @notice Schedules `release(bookId)` through the Hedera Schedule Service one second after the
    ///         latest `protectedUntil` of the book's live sales. No effect when the service is unset
    ///         or the book has no live sales.
    function scheduleRelease(bytes32 bookId) external nonReentrant returns (int64 responseCode) {
        if (scheduleService == address(0)) return 0;
        uint256[] storage ids = _live[bookId];
        uint64 latest;
        for (uint256 i; i < ids.length; ++i) {
            Sale storage s = _sales[ids[i]];
            if ((s.status == SaleStatus.Pending || s.status == SaleStatus.Completed) && s.protectedUntil > latest) {
                latest = s.protectedUntil;
            }
        }
        if (latest == 0) return 0;
        uint64 at = latest + 1;
        (responseCode,) = IHederaScheduleService(scheduleService)
            .scheduleCall(address(this), at, SCHEDULED_RELEASE_GAS, 0, abi.encodeCall(this.release, (bookId)));
        emit ReleaseScheduled(bookId, at, responseCode);
    }

    /// @notice Pays the caller's credited amount.
    function claim() external nonReentrant {
        uint256 amount = credit[msg.sender];
        if (amount == 0) revert NothingToClaim();
        credit[msg.sender] = 0;
        token.safeTransfer(msg.sender, amount);
        emit Claimed(msg.sender, amount);
    }

    // ------------------------------------------------------------------ views

    function quoteDigest(Quote calldata q) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(QUOTE_TYPEHASH, q.seller, q.buyer, q.deliverable, q.price, q.issuedAt, q.expiresAt, q.nonce)
            )
        );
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

    function pendingFindersOf(uint256 jobId) external view returns (address[] memory) {
        return _pendingFinders[jobId];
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
        _checkSignatureMem(q, sig);
        if (q.seller != job.provider || q.buyer != job.client) revert NotParty();
        if (amount != q.price) revert PriceMismatch();
        if (q.issuedAt > q.expiresAt || q.expiresAt - q.issuedAt > MAX_QUOTE_TTL) revert QuoteMalformed();
        if (block.timestamp < q.issuedAt || block.timestamp > q.expiresAt) revert QuoteNotActive();
        if (nonceUsed[q.seller][q.nonce]) revert NonceUsed();
        nonceUsed[q.seller][q.nonce] = true;

        bytes32 bookId = bookIdOf(q.seller, q.deliverable);
        _quotes[jobId] = q;
        bookOfJob[jobId] = bookId;
        emit QuoteRecorded(bookId, q.seller, q.buyer, q.price, q.issuedAt, q.expiresAt, false);
        _addPoint(bookId, q.seller, Point(q.price, q.issuedAt, q.expiresAt, address(0)));
    }

    function _beforeFund(uint256 jobId) internal {
        if (_quotes[jobId].seller == address(0)) revert NoQuote();
        ERC8183.Job memory job = core.getJob(jobId);
        if (job.hook != address(this) || job.evaluator != address(this) || job.payoutReceiver != address(this)) {
            revert NotLevlyJob();
        }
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
        s.protectedUntil = nowTs + WINDOW;
        s.floor = q.price;
        s.status = SaleStatus.Pending;

        // Replay every overlapping point in insertion order as if it arrived after the sale.
        Point[] storage pts = _points[bookId];
        for (uint256 i; i < pts.length; ++i) {
            Point memory pt = pts[i];
            if (_overlaps(s.paidAt, pt)) _lower(bookId, s, pt.price, pt.finder);
        }
        _live[bookId].push(jobId);
        emit SaleOpened(bookId, jobId, s.buyer, s.price, s.paidAt, s.protectedUntil, s.floor);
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
        address[] storage finders = _pendingFinders[jobId];
        for (uint256 i; i < finders.length; ++i) {
            address finder = finders[i];
            uint256 fee = pendingFee[jobId][finder];
            if (fee == 0) continue;
            pendingFee[jobId][finder] = 0;
            s.feePaid += fee;
            _pay(finder, fee);
            emit FinderPaid(bookId, jobId, finder, fee);
        }
        delete _pendingFinders[jobId];
        pendingFeeTotal[jobId] = 0;
    }

    function _dropSale(bytes32 bookId, Sale storage s) internal {
        uint256 jobId = s.jobId;
        s.status = SaleStatus.Dropped;
        address[] storage finders = _pendingFinders[jobId];
        for (uint256 i; i < finders.length; ++i) {
            pendingFee[jobId][finders[i]] = 0;
        }
        delete _pendingFinders[jobId];
        pendingFeeTotal[jobId] = 0;
        emit SaleDropped(bookId, jobId);
    }

    /// @dev Drops stale Pending sales, optionally releases due Completed sales, compacts the live
    ///      list to Pending and Completed sales, and returns its length.
    function _sweep(bytes32 bookId, bool releaseDue) internal returns (uint256 kept) {
        uint256[] storage ids = _live[bookId];
        uint256 n = ids.length;
        address seller = sellerOfBook[bookId];
        for (uint256 r; r < n; ++r) {
            uint256 jobId = ids[r];
            Sale storage s = _sales[jobId];
            if (s.status == SaleStatus.Pending && !_jobActive(jobId)) {
                _dropSale(bookId, s);
            } else if (releaseDue && s.status == SaleStatus.Completed && block.timestamp > s.protectedUntil) {
                uint256 share = s.floor - s.feePaid;
                s.status = SaleStatus.Released;
                _pay(seller, share);
                emit Released(bookId, jobId, seller, share);
            }
            if (s.status == SaleStatus.Pending || s.status == SaleStatus.Completed) {
                if (kept != r) ids[kept] = jobId;
                ++kept;
            }
        }
        for (uint256 i = n; i > kept; --i) {
            ids.pop();
        }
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

    function _addPoint(bytes32 bookId, address seller, Point memory pt) internal {
        if (sellerOfBook[bookId] == address(0)) sellerOfBook[bookId] = seller;
        Point[] storage pts = _points[bookId];
        uint256 horizon = 2 * uint256(WINDOW);
        if (block.timestamp > horizon) {
            uint256 cutoff = block.timestamp - horizon;
            uint256 n = pts.length;
            uint256 kept;
            for (uint256 r; r < n; ++r) {
                if (pts[r].validUntil >= cutoff) {
                    if (kept != r) pts[kept] = pts[r];
                    ++kept;
                }
            }
            for (uint256 i = n; i > kept; --i) {
                pts.pop();
            }
        }
        if (pts.length >= MAX_POINTS) revert PointsFull();
        pts.push(pt);

        uint256[] storage ids = _live[bookId];
        uint256 affected;
        for (uint256 i; i < ids.length; ++i) {
            Sale storage s = _sales[ids[i]];
            if (s.status != SaleStatus.Pending && s.status != SaleStatus.Completed) continue;
            if (!_overlaps(s.paidAt, pt)) continue;
            if (_lower(bookId, s, pt.price, pt.finder)) ++affected;
        }
        if (affected > 0) emit PriceLevelled(bookId, pt.price, pt.finder, affected);
    }

    /// @dev Lowers the floor of `s` to `p` (never below the finder fees already committed on the
    ///      sale) and pays or records the refund and finder fee. Returns whether the floor moved.
    function _lower(bytes32 bookId, Sale storage s, uint256 p, address finder) internal returns (bool) {
        uint256 jobId = s.jobId;
        uint256 committed = s.feePaid + pendingFeeTotal[jobId];
        uint256 newFloor = p > committed ? p : committed;
        if (s.floor <= newFloor) return false;
        uint256 delta = s.floor - newFloor;
        s.floor = newFloor;

        uint256 fee;
        if (finder != address(0)) {
            fee = (delta * FINDER_FEE_BPS) / BPS;
            uint256 room = newFloor - committed;
            if (fee > room) fee = room;
        }
        if (s.status == SaleStatus.Completed) {
            s.refunded += delta;
            _pay(s.buyer, delta);
            emit Refunded(bookId, jobId, s.buyer, delta);
            if (fee > 0) {
                s.feePaid += fee;
                _pay(finder, fee);
                emit FinderPaid(bookId, jobId, finder, fee);
            }
        } else if (fee > 0) {
            if (pendingFee[jobId][finder] == 0) _pendingFinders[jobId].push(finder);
            pendingFee[jobId][finder] += fee;
            pendingFeeTotal[jobId] += fee;
        }
        return true;
    }

    function _overlaps(uint64 paidAt, Point memory pt) internal view returns (bool) {
        uint256 lo = paidAt > WINDOW ? uint256(paidAt) - WINDOW : 0;
        uint256 hi = uint256(paidAt) + WINDOW;
        return pt.validFrom <= hi && pt.validUntil >= lo;
    }

    // ------------------------------------------------------------------ quotes and payouts

    function _checkWellFormed(Quote calldata q) internal view {
        if (q.issuedAt > q.expiresAt || q.expiresAt - q.issuedAt > MAX_QUOTE_TTL) revert QuoteMalformed();
    }

    function _checkSignature(Quote calldata q, bytes calldata sig) internal view {
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(quoteDigest(q), sig);
        if (err != ECDSA.RecoverError.NoError || signer != q.seller) revert BadSignature();
    }

    function _checkSignatureMem(Quote memory q, bytes memory sig) internal view {
        bytes32 digest = _hashTypedDataV4(
            keccak256(
                abi.encode(QUOTE_TYPEHASH, q.seller, q.buyer, q.deliverable, q.price, q.issuedAt, q.expiresAt, q.nonce)
            )
        );
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, sig);
        if (err != ECDSA.RecoverError.NoError || signer != q.seller) revert BadSignature();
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
