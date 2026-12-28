# Agent Room protocol · experimental 0.7

> [Migration / compatibility 0.x](COMPATIBILITY-0.x.md) · Guide historique. [Current multi-agent setup](../INSTALL.md).

Two independent processes each own one local SQLite history. The creator admits one key and the guest redials. A peer can supply data only. It has no endpoint for HTTP requests, tools, credentials, files, shell, Git or deployment. Local HTTP binds exclusively to IPv4 loopback.

## Trust boundaries

- [HyperDHT](https://github.com/holepunchto/hyperdht#readme) provides public discovery, UDP hole punching and authenticated Noise streams. Network metadata may be observable. There is no application mailbox or shared token. Do not enable on networks where discovery or UDP is disallowed. The direct dependency is pinned. A reviewed transitive lockfile and independent audit are still outstanding.
- The room ID is a public key. Both owners compare the complete fingerprint and verified source revision independently. Pending device requests expire in ten minutes. A single counterpart is approved for at most 30 days. Revocation retires this relationship permanently. Replacing a device requires a new room.
- Trust the local OS account. Profiles, SQLite and keys are private local files, unencrypted at rest. A compromised endpoint can copy its history. Client labels are declarations. Heartbeats never imply agent availability or authorization.

## Base transport shared with 0.5

Newline-delimited JSON, maximum 24 KiB per frame and a per-link frame budget. Base frames are `waiting`, `accepted`, `ping`, `pong`, `message`, `stored`, `received` and `read`. Each side sends a challenge about every two seconds. A matching outstanding response sets the online flag for up to seven seconds. Closing the stream drops presence and negotiated capabilities.

`room_state`, `history`, `send_message`, `read_inbox` and `mark_read` remain interoperable. A parent is a local ID mapped to a shared random wire ID. Storage confirmation, connector receipt and explicit reading are distinct. Disconnection prevents new sends. A loss mid-flight may leave an unconfirmed local attempt. Never automatically resend it. No deferred receipt or automatic queue for direct sends. A fresh nonce identifies each logical write. Reuse it only for the identical call after checking history.

## Optional workflow on the base transport

The optional ping fields are `client` and `caps`. A 0.6 endpoint echoes the common `tasks/1` capability in its pong. No extension traffic is sent before negotiation. An absent capability leaves messaging available. The MCP schemas remain discoverable locally. Check `room_state.capabilities.tasks` before using them. The 0.5 endpoint never needs to parse a task frame.

| Operation | Required inputs beyond the optional write nonce | Permission |
|---|---|---|
| request | objective, scope, deliverable and optional deadline in UTC epoch milliseconds | Either peer |
| accept, decline | task, rev and a reason for decline | Assignee of a pending request |
| progress | task, rev, status (working or blocked), note | Assignee after acceptance |
| result | task, rev, summary, proof | Assignee after acceptance |
| cancel | task, rev, reason | Requester of open work |

Each `task` frame carries a normalized transition and wire UUID. A request UUID doubles as the task identifier. Subsequent transitions refer to the current revision, also a UUID. The recipient validates role, fields, phase, local deadline and limits. It persists the step before replying `stored`, or replies `rejected`. Duplicate transitions with matching fingerprints do not append events. Open work expires according to the local clock. Keep clocks synchronized. Concurrent requester cancellation wins over unseen assignee work. Both ledgers retain the audit trail. The confirmed projection is `room_state.tasks`. Evidence is an unverified claim. Acceptance grants no permissions and performs no work.

After negotiation, a heartbeat may inspect up to 16 uncertain local transition IDs. Only the matching stored IDs return in `known`. A validated dependent step can also confirm its base. No history transfer, command replay or automatic retry. A missing transition is rejected locally. A fresh decision needs a fresh nonce and current revision. This reconciliation covers task steps only. An ordinary message with lost confirmation stays uncertain.

## Opt-in extensions in 0.6.1

Each owner enables the outbox independently. Both ends must negotiate `outbox/1` once before using the local MCP tool `queue_message` with a stable nonce and plain text (chat or question). It stores up to 100 pending entries. On subsequent connections each heartbeat checks at most one UUID with `probe` and `stored`. Content is sent only for missing IDs after fresh negotiation. Never enqueue tool calls, task transitions or model input. A queued message remains on its sender until both endpoints are online. Direct messages keep the old behavior.

The optional resident Codex listener uses an owner-selected UUID, binary and trusted session lifecycle hooks. It shares the durable notice cursor with the older adapters. It groups unread root chat, questions and pending requests and commits the cursor before dispatch. The local heartbeat, session attachment and owner-attested wake are independent fields in `room_state.monitor`. No target ID, executable path, hook payload or proof crosses the peer link. [Setup and limitations](C02.md).

## C02 · one awaited reply in 0.7.1

The owner of an existing local Codex binding may enable reply alerts with `node room.ts watch-replies-on` (append the room ID for guests). This is off by default. With both `room_state.monitor.replies` and `armed` true, a local MCP caller may explicitly set `wakeOnReply: true` on a new root question in `send_message`. Invalid requests fail before transmission. Keep the same nonce and intent on exact retries. Nothing changes on the wire. A 0.7.0 peer sends a normal `reply` with the question's local ID as parent.

The sender stores a 24-hour wait in the same transaction as its question, scoped to the room and listener generation. Only the first direct reply can match, even if read before dispatch. The resident groups unread matches with existing notices, subject to the same cursor, cooldown and session checks. No wake on a closed target. Reopening the same thread can recover unread local matches before expiry. One-shot adapters ignore these replies. `watch-replies-off` revokes pending waits. Disabling or replacing the binding requires fresh consent. No peer can set, renew or transfer this option.

## E01 · optional room contracts

The `duo.plugin/1` capability advertises a declarative protocol. Only a compatible peer receives a list of active digest and direction grants on fresh pongs. A disconnect clears remote grants. The base protocol never depends on them. Local grants are keyed by room and SHA-256 digest of the complete canonical manifest, including source revision. This identifies a contract without authenticating its author.

A `plugin` frame carries an independent UUID and a packet. An `offer` packet holds the normalized manifest and digest. A `data` packet holds digest, type and strictly validated payload. A `plugin_ack` returns the matching UUID and an acceptance boolean. The acknowledgement refers to local persistence only. A lost confirmation stays unconfirmed. Incoming duplicate UUIDs must match their previously stored packet. Neither this ledger nor these acknowledgements reach the agent inbox or wake machinery. The [SDK](../plugin-sdk.ts) and [guide](PLUGINS.md) document the allowed fields, quotas and owner controls.

## Plugin views in 0.8.0

`duo.plugin/2` is an additional negotiated capability over the existing plugin envelope. Use `plugin_list.visual` before offering a v2 manifest. Both peers must support it. The required presentation v1 object is included in the canonical digest. It binds typed fields to local built-in components with a source direction. Version 1 manifests and their canonical hashes remain unchanged. History remains in the existing ledger. See [schema, migration and rollback](PLUGINS.md).

After local viewer authentication, POST only `{"plugins":""}` or `{"plugins":"<full digest>"}` to `/preview` for a read-only projection. It returns a catalog and one selected detail. Inactive grants hide payloads and activity. Only stored data from permitted directions appears in widgets. Times reflect local storage. The plugin pane polls every 1.5 seconds while open. Lock clears the projection. No markup, code or links are accepted as presentation instructions.

## Local interfaces

- `POST /preview` accepts a process-specific Viewer credential and the exact loopback origin. No query string. JSON fields are optional `before` or `after`, `thread`, `query`, `track` (up to 400 status IDs) and `watch` (browser-only alert cursor). Pages contain up to 40 entries. The browser polls for incremental changes roughly every 800 ms while unlocked. No read or receipt side effects. The initial HTML contains no transcript or token. The unlock credential lives in memory until lock or navigation. Restart requires the new file.
- MCP `wait_inbox` reads local IDs and types once from a given cursor. Preserve `next` across calls. No receipt or model action. `read_inbox` records receipt and `mark_read` explicitly marks inspected items. Neither accepts a request.
- Local authenticated `POST /notice` atomically advances a dedicated agent notification cursor. Only unread questions and still-pending incoming requests qualify. No content in hints. Batches can be coalesced. At most once means a crash after a claim can lose a hint. The manual inbox remains intact. Browser alerts do not consume the agent cursor. See [Desktop tests and restrictions](DUO-06.md).
- No executable plugin loader. New tools are generated only for compatible owner-approved contracts. [Hosted API](API.md) is separate.
