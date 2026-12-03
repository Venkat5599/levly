// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title IHederaScheduleService
/// @notice Subset of the Hedera Schedule Service system contract (address 0x16b) used by Levly.
/// @dev Signatures follow the HIP-1215 entries of the system contract reference on docs.hedera.com:
///      scheduleCall(address,uint256,uint256,uint64,bytes) selector 0x6f5bfde8,
///      hasScheduleCapacity(uint256,uint256) selector 0xdfb4a999.
///      A response code of 22 means SUCCESS.
interface IHederaScheduleService {
    /// @notice Schedules a call to `to` that executes at `expirySecond`. The calling contract pays.
    /// @param to Contract to call.
    /// @param expirySecond Consensus second at which the call executes.
    /// @param gasLimit Gas limit of the scheduled call.
    /// @param value Value in tinybars sent with the call.
    /// @param callData Call data of the scheduled call.
    /// @return responseCode Hedera response code, 22 on success.
    /// @return scheduleAddress Address of the created schedule.
    function scheduleCall(address to, uint256 expirySecond, uint256 gasLimit, uint64 value, bytes memory callData)
        external
        returns (int64 responseCode, address scheduleAddress);

    /// @notice Returns whether `expirySecond` still has capacity for a call with `gasLimit`.
    function hasScheduleCapacity(uint256 expirySecond, uint256 gasLimit) external view returns (bool hasCapacity);
}
