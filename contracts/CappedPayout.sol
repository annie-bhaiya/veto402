// SPDX-License-Identifier: MIT
pragma solidity ^0.8.34;

/// @notice Immutable payable target for the governed testnet treasury.
contract CappedPayout {
    address public immutable treasury;
    address payable public immutable recipient;
    uint256 public immutable cap;

    error Unauthorized();
    error InvalidPayout();
    error TransferFailed();

    event Paid(address indexed recipient, uint256 amount);

    constructor(address treasury_, address payable recipient_, uint256 cap_) {
        if (treasury_ == address(0) || recipient_ == address(0) || treasury_ == recipient_ || cap_ == 0) {
            revert InvalidPayout();
        }
        treasury = treasury_;
        recipient = recipient_;
        cap = cap_;
    }

    function pay() external payable {
        if (msg.sender != treasury) revert Unauthorized();
        if (msg.value == 0 || msg.value > cap) revert InvalidPayout();
        (bool success,) = recipient.call{value: msg.value}("");
        if (!success) revert TransferFailed();
        emit Paid(recipient, msg.value);
    }
}
