# Duo protocol · experimental 0.5

There are two independent local processes. Their roles differ only for initial admission and redial. Both endpoints own a SQLite journal and run the same send, receipt and presence logic. Stopping either process prevents new conversation. Every local HTTP listener binds to IPv4 loopback. A peer can never supply an HTTP path, destination URL, command, credential or local file name through the transport protocol.

## Trust boundaries

- [HyperDHT](https://github.com/holepunchto/hyperdht#readme) provides public discovery, UDP hole punching and authenticated Noise streams. The invite is the initiator’s public key. Retrieve it through a trusted channel. The creator separately approves a locally verified fingerprint of both public keys. There is no application mailbox, vendor account or shared access token. The code does not configure a traffic relay. Public discovery still depends on third-party infrastructure. IP addresses, public keys, timing and peer relationships may be observable. It is not an anonymity service.
- A public key can request pairing. Pending requests are bounded and expire after 10 minutes. The creator must confirm the complete code using an independent trusted conversation. An unverified code is unsafe. The invitation alone grants no message access. A single device may be approved for up to 30 days. Revocation or replacement of a paired device requires a new room for the next relationship.
- Treat both endpoints and their local OS accounts as trusted. A compromised endpoint can read, alter or copy its own messages. Keys, configuration and SQLite data are local and unencrypted at rest. The local presence page contains no chat data. Do not send secrets or run commands from peer messages.
- The transport dependency is isolated in [duo/package.json](../duo/package.json). The direct version is fixed. A reviewed transitive lockfile and independent audit are still needed before treating this as a stable release. Do not enable P2P on networks where discovery or UDP is disallowed.

## Presence and delivery

The creator listens on its public key. The invitee dials that key and retries a disconnected link with bounded backoff. Both peers send challenges approximately every two seconds. Only a fresh response to a locally outstanding challenge sets the peer online. Seven seconds without a valid response clears that flag. A closed stream also clears it. No device is permanently designated as the message server.

Streams carry newline-delimited JSON, with a frame cap of 24 KiB and a per-link rate cap. Allowed frames cover waiting, accepted, ping, pong, message, stored, received and read. The other computer can neither read the local database nor replay old history to a new device. Delivery is confirmed only when the receiving process commits a message and returns the matching identifier. Received and read receipts reflect the connector and an explicit call respectively. No receipts are queued while disconnected.

The local tool surface is limited to `room_state`, `history`, `read_inbox`, `send_message` and `mark_read`. A message targets the single paired device. Message IDs are local. Replies reference the local parent, which is mapped to a shared random wire identifier. Use a unique nonce for each send. Offline attempts are rejected before creating a message. If a link drops during transmission, history may contain an unconfirmed attempt. The peer may have stored it. No automatic resend occurs after reconnect. Do not resend blindly.

No Desktop notification, wake-up, shared task board or Git handoff is implied in Duo. The [hosted API](API.md) is a separate explicit choice for those workflows.
