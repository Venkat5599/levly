// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

import {ERC8183} from "../src/erc8183/ERC8183.sol";
import {Levly} from "../src/Levly.sol";
import {MockUSDC} from "../src/mocks/MockUSDC.sol";

/// @notice Deploys the token (unless TOKEN_ADDRESS is set), the ERC-8183 core behind an ERC1967
///         proxy, and Levly; allows the token, whitelists Levly as a hook, optionally funds Levly
///         with native currency for scheduled releases, and writes deployments/<chainId>.json.
///
/// Environment:
///   DEPLOYER_PRIVATE_KEY      required, deployer key (treasury and admin of the core)
///   TOKEN_ADDRESS             optional, existing payment token; a MockUSDC is deployed otherwise
///   LEVLY_HBAR_FOR_SCHEDULES  optional, wei (tinybar-scaled on Hedera) sent to Levly, default 0
///   LEVLY_WINDOW, LEVLY_ACK_TIMEOUT, LEVLY_MAX_QUOTE_TTL, LEVLY_POST_GRACE, LEVLY_MIN_JOB_LIFETIME,
///   LEVLY_FINDER_FEE_BPS      optional parameter overrides (defaults 900, 600, 600, 300, 3600, 1000)
///   LEVLY_SCHEDULE_SERVICE    optional, defaults to 0x16b on chain 296 and address(0) elsewhere
contract Deploy is Script {
    address internal constant HEDERA_SCHEDULE_SERVICE = address(0x16b);
    uint256 internal constant HEDERA_TESTNET = 296;

    struct Params {
        uint64 window;
        uint64 ackTimeout;
        uint64 maxQuoteTtl;
        uint64 postGrace;
        uint64 minJobLifetime;
        uint256 finderFeeBps;
        address scheduleService;
    }

    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(pk);
        address tokenAddr = vm.envOr("TOKEN_ADDRESS", address(0));
        uint256 hbarForSchedules = vm.envOr("LEVLY_HBAR_FOR_SCHEDULES", uint256(0));
        Params memory p = _params();
        uint256 deployBlock = block.number;
        uint256 deployTimestamp = block.timestamp;

        vm.startBroadcast(pk);
        if (tokenAddr == address(0)) tokenAddr = address(new MockUSDC());
        ERC8183 impl = new ERC8183();
        ERC8183 core =
            ERC8183(address(new ERC1967Proxy(address(impl), abi.encodeCall(ERC8183.initialize, (deployer, deployer)))));
        core.setPaymentTokenAllowed(tokenAddr, true);
        Levly levly = new Levly(
            address(core),
            tokenAddr,
            p.window,
            p.ackTimeout,
            p.maxQuoteTtl,
            p.postGrace,
            p.minJobLifetime,
            p.finderFeeBps,
            p.scheduleService
        );
        core.setHookWhitelist(address(levly), true);
        if (hbarForSchedules > 0) {
            (bool ok,) = address(levly).call{value: hbarForSchedules}("");
            require(ok, "Deploy: funding Levly failed");
        }
        vm.stopBroadcast();

        _write(address(core), address(levly), tokenAddr, deployBlock, deployTimestamp, p);
        console2.log("core", address(core));
        console2.log("levly", address(levly));
        console2.log("token", tokenAddr);
    }

    function _params() internal view returns (Params memory p) {
        p.window = uint64(vm.envOr("LEVLY_WINDOW", uint256(900)));
        p.ackTimeout = uint64(vm.envOr("LEVLY_ACK_TIMEOUT", uint256(600)));
        p.maxQuoteTtl = uint64(vm.envOr("LEVLY_MAX_QUOTE_TTL", uint256(600)));
        p.postGrace = uint64(vm.envOr("LEVLY_POST_GRACE", uint256(300)));
        p.minJobLifetime = uint64(vm.envOr("LEVLY_MIN_JOB_LIFETIME", uint256(3600)));
        p.finderFeeBps = vm.envOr("LEVLY_FINDER_FEE_BPS", uint256(1000));
        address defaultSchedule = block.chainid == HEDERA_TESTNET ? HEDERA_SCHEDULE_SERVICE : address(0);
        p.scheduleService = vm.envOr("LEVLY_SCHEDULE_SERVICE", defaultSchedule);
    }

    function _write(
        address core,
        address levly,
        address token,
        uint256 deployBlock,
        uint256 deployTimestamp,
        Params memory p
    ) internal {
        string memory po = "params";
        vm.serializeUint(po, "window", p.window);
        vm.serializeUint(po, "ackTimeout", p.ackTimeout);
        vm.serializeUint(po, "maxQuoteTtl", p.maxQuoteTtl);
        vm.serializeUint(po, "postGrace", p.postGrace);
        vm.serializeUint(po, "minJobLifetime", p.minJobLifetime);
        vm.serializeUint(po, "finderFeeBps", p.finderFeeBps);
        string memory params = vm.serializeAddress(po, "scheduleService", p.scheduleService);

        string memory o = "deployment";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeAddress(o, "core", core);
        vm.serializeAddress(o, "levly", levly);
        vm.serializeAddress(o, "token", token);
        vm.serializeUint(o, "deployBlock", deployBlock);
        vm.serializeUint(o, "deployTimestamp", deployTimestamp);
        string memory json = vm.serializeString(o, "params", params);

        string memory path = string.concat(vm.projectRoot(), "/deployments/", vm.toString(block.chainid), ".json");
        vm.writeJson(json, path);
        console2.log("wrote", path);
    }
}
