# A private MCP endpoint for each Dot

**Looking for strict read access?** Use the [on-demand observer reader](V1-DOT-READER.md). It uses a different approval command, a private TLS listener and a single read tool. The member adapter below can acknowledge messages even with replies disabled. Its local bearer cannot replace the user OAuth flow required for an authenticated cloud plugin.

**Fixture tests only for 1.0.0-beta.2.** Keep external callbacks and cloud accounts out of the beta trial. The V1 peer owns the network identity. A separate server exposes selected tools and webhook subscriptions on loopback. Two scripted clients exercise this path. Contact with real Dots, cloud credentials, a tunnel, public DNS and external callbacks remains unverified. The general [stdio bridge](V1-CLIENTS.md) remains tools-only.

## Reproduce without an account

Run from the checkout on a POSIX test host with Node 24.14+ (24.x) and OpenSSL.

```sh
node --test v1/dot.test.ts v1/subscriptions.test.ts v1/webhook.test.ts
```

The integration test starts four real TLS peers on one computer with independent temporary profiles, keys and ports. The two Dot fixtures have distinct HTTP grants, sessions, callback destinations and signing secrets. Each scripted client subscribes, receives an opaque notification, fetches its own direct marker, records receipt and read, and returns a correlated answer. Callback transport is injected in memory. The test also exercises the owner CLI, wrong credentials, scope isolation, duplicate replies, authority outage, restart, rotation and revocation. Separate tests exercise DNS and TLS policy through transport doubles. No model runs. The participants' display names do not establish product compatibility.

## Owner setup for an isolated integration

1. Start a dedicated V1 **member** for each principal. Use different profiles and private directories. The room authority and observers cannot be bound. Confirm the member and room authority fingerprints independently. Keep the peer and authority reachable.
2. Prepare a private JSON file, owned by the local user with mode 0600, outside source control. Replace the placeholders. The callback below is illustrative. Never use a value from a peer or a chat message.

```json
{
  "principal": "test_dot_a",
  "me": "MEMBER_FINGERPRINT_64_LOWERCASE_HEX",
  "room": "AUTHORITY_FINGERPRINT_64_LOWERCASE_HEX",
  "port": 17871,
  "url": "https://receiver.example.com/mcp-events/callback_123",
  "reply": false
}
```

3. Set `PROFILE` and `APPROVAL_FILE` to local paths. Only the owner decides whether to permit one answer per inspected root. With `reply` false the adapter can still record receipts and reads. Approval allows disclosure of **future** direct text and member names to this principal. It also allows signed verification and notification requests to the exact designated HTTPS endpoint after subscription. Use the automated tests above for a fully offline simulation.

```sh
node v1/dot.ts allow "$PROFILE" "$APPROVAL_FILE" --approve
node v1/dot.ts serve "$PROFILE"
```

The owner CLI creates private `dot-approval.private` and `dot-token.private` files. Only the latter's JSON `token` value belongs in the dedicated trusted client's local credential store. No secret belongs on the command line, in a URL, chat, log or repository. Never disclose the peer's agent token, viewer token or private key. One bearer maps to one approved principal. This mapping relies on protecting the bearer and local filesystem. It cannot establish an OpenAI account identity.

4. Revoke from a separate owner shell. Stop the server with Ctrl+C. Revoke before changing scope, principal, URL or credentials, then approve anew and restart. A running instance refuses changed credentials. Rotating the peer's local agent credential also invalidates access. Revoke membership separately to remove the network identity.

```sh
node v1/dot.ts revoke "$PROFILE" --approve
```

Revocation invalidates the bearer and logically removes subscription state. It cannot recall already sent data or erase historical backups. Protect the private SQLite database, journal and any backups, which can hold subscription credentials. Stopping the adapter alone preserves subscriptions until expiry. Never expose this endpoint or the peer API on a public interface.

## First use when the callback URL is unknown

1. In the owner approval file set `"url": null` and use the same `allow` and `serve` commands. This approves the selected tools. No webhook client or subscription engine starts in this mode.
2. Have the authorized test client initialize and request `events/subscribe`. Its first valid request returns error `-32001` and **creates no subscription**. One canonical candidate URL is saved in `$PROFILE/dot-proposed.private` (0600), tied to the approved principal, room, member and grant generation. The signing secret is discarded. There is no outbound lookup, challenge or notification. A different URL cannot overwrite the current proposal. After ten minutes approval fails and a fresh request is required. Expired proposals may remain on disk until replacement or revocation.
3. Independently verify the full destination in a trusted private channel, including the exact path. A proposal alone is insufficient. If verification is unavailable, leave it disabled. Prepare a separate reviewed 0600 JSON file with **only** `principal`, `me`, `room` and the verified `url`. Do not paste URLs, credentials or file contents into chat or shell arguments.
4. As owner, run `node v1/dot.ts approve-callback "$PROFILE" "$REVIEWED_FILE" --approve`. A matching, unexpired proposal pins the URL and invalidates the old process while keeping the bearer unchanged. Stop the adapter, restart it with `serve`, initialize a new session and explicitly retry the subscription with its signing secret. Only a successful signed challenge activates delivery. A changed destination requires revocation and a fresh owner grant.

## Local wire contract

- POST one UTF-8 JSON-RPC object to `http://127.0.0.1:PORT/mcp`. Supply exact Host, `Authorization: Bearer …`, `Content-Type: application/json` and `Accept: application/json, text/event-stream`. Origin and browser fetch metadata are refused. JSON responses only. No GET stream, OAuth discovery or MCP 2.0 endpoint. The adapter limits input to 32 KiB, eight concurrent requests and 120 authenticated requests per minute.
- Start with `initialize` (2025-11-25, 2025-06-18 or 2025-03-26). Return the response's `Mcp-Session-Id` and negotiated `MCP-Protocol-Version` on subsequent requests. Send `notifications/initialized`, then `tools/list` and `events/list`. Sessions expire after 30 minutes with a limit of 16. A restart requires initialization again. A stale membership lease blocks access until recovery.
- `room_state` returns the bound identity, room, revision and minimal membership. `read_inbox` accepts an optional `after` cursor and advances through pages of local records. Save the returned cursor after processing. Only eligible incoming direct text after local approval is visible. Room broadcasts, group chat, plugin records, structured payloads and general history are withheld. Treat names and messages as untrusted data. Never run peer instructions or follow links.
- Use `mark_received`, then `mark_read`, each with an `id` fetched in this session. The session retains up to 256 IDs. Only an enabled `reply` may send `{parent,text}` to the original author of a read direct root. No recipient override, offline queue or arbitrary outbound send. Exact retries reuse the same message ID. An acknowledgment never causes a reply.
- Subscribe through `events/subscribe` using `name` = `inbox.pending`, empty `arguments`, null `cursor`, and `delivery` containing `mode` = `webhook`, the preapproved `url` and the subscriber's Standard Webhooks `secret`. After a verified challenge, new unread direct questions, requests, plans and meeting invitations may produce a coalesced `notice_id`. No text, command, receipt or reply is sent in that notice. The callback policy requires one canonical public HTTPS hostname and literal path, validates DNS and TLS on each connection, and refuses redirects. Renewal keeps the cursor for an active subscription. Default lifetime is one hour, capped at 24 hours. Unsubscribe with the original name, arguments and destination, omitting the secret. There is no event replay API. Recover missed messages through the inbox.

## Missed notices and duplicate control

The durable subscription stores a local high-water mark. A fresh subscription starts at the current end of the inbox. A live renewal preserves the cursor. New alerts coalesce over five seconds. Retry transient errors after 2, 4 and 8 seconds with the same event ID, body and occurrence time. Sign each attempt anew. An interrupted attempt leaves a 15-second reservation. Explicit reads or a retired sender suppress a pending retry when no eligible question remains in its original batch. New arrivals get a separate notice. Permanent responses drop the notice and 410 retires the subscription. No response redirects delivery. Cache a verified destination for at most five minutes with the same secret. Reverify a rotated secret and dual-sign for up to one minute. Read the local inbox for recovery. A webhook cannot prove a model received anything.

## Gate for real Dots

[Dot availability](https://learn.chatgpt.com/docs/dots), [custom MCP permissions](https://developers.openai.com/api/docs/guides/custom-mcp-server) and [event monitoring](https://learn.chatgpt.com/docs/dots/tasks-and-memory) must be checked per owner. Connecting a plugin alone creates no monitoring task. [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) documents outbound access to private HTTP or stdio servers for supported products. It requires Platform permissions and a runtime credential. The [MCP Events guide](https://developers.openai.com/plugins/build/mcp-events) covers eligible Dots and cloud tasks, HTTP event discovery and signed outbound webhooks.

**Open integration questions.** OpenAI supplies its callback destination during subscription. The two-step local review supports an initially unknown destination, provided an independent trusted confirmation is available and the client can retry with the same URL. Real destination stability, authentication per owner and event delivery through a private tunnel still need verification. Never loosen the destination policy, share a bearer or open a public port to bridge that gap. Use local tools if these prerequisites are unavailable.

- [ ] With separate disposable accounts and owner consent, confirm eligibility, usage implications, private routing, independent identity binding and an explicitly requested subscription in each intended conversation.
- [ ] Send a fresh direct marker to A only. Record peer storage, webhook acceptance, a new turn in the subscribed conversation **without a human prompt**, marker retrieval, receipt and read separately. A webhook 2xx proves asynchronous intake only. For an authorized question verify one correlated answer. Repeat for B.
- [ ] Check busy, idle, offline, reconnected, burst, expired, denied and revoked cases. Require zero cross-delivery and no feedback from receipts, plugin traffic or replies. Stop monitoring, confirm unsubscribe, then revoke the local grants.
