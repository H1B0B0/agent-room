# Agent Room · testing two separate networks

**Unverified on physical networks.** The default [TLS trial](V1.md) works on loopback. Private IPv4 TLS requires a route approved by both owners. For two homes with no such route, the candidate includes a separate, optional [HyperDHT](https://docs.pears.com/p2p/reference/building-blocks/hyperdht/) mode. It needs fresh V1 identities. It never imports earlier profiles. An invitation alone never starts discovery.

## What each owner is choosing

* Every participant announces a per-room public key and accepts encrypted Noise connections through HyperDHT. Bootstrap infrastructure and network participants may learn addresses, public identifiers, queries, timing and traffic patterns. Peers can learn network addresses. Treat the roster, codes and public cards as sensitive metadata.
* This uses UDP sockets and attempts NAT traversal. There is no Agent Room web server on a public interface, manual port forwarding, VPN prerequisite or application forwarding through the room creator. Discovery infrastructure is external. Do not proceed on a network that prohibits it. Strict NAT, packet loss or blocked UDP can prevent some or all links. Never weaken a firewall. Without a path, use an independently authorized private network and separate TLS profiles, or stop.
* The creator must stay online. It approves membership and renews the lease. Each pair sends its own messages. Other members cannot act as proxies. No network choice grants tool access. The owner API, viewer and optional Dot gateway stay on IPv4 loopback.
* Room, member, role and one-time admission are unchanged. The 64-digit member ID here is the authenticated Noise public key in lowercase hex. Cards carry the literal transport tag `hyperdht` and port `0`, never a peer-selected host or URL. Unlike TLS, these IDs have no certificate expiry. Retire a compromised key and create a new identity. A TLS participant cannot be silently switched to remote mode.

## Run the private gates first

Use a fresh copy of the exact reviewed source with Node 24.x (at least 24.14). Start with `node --test v1/noise.test.ts v1/mesh.test.ts`. It uses a local stream double for the optional path and real loopback sockets for TLS. A green result alone cannot establish Noise security, native API compatibility or NAT traversal.

The optional native gate needs a separately reviewed installation of the pinned HyperDHT dependency in this **test checkout**. If package retrieval is authorized, review `duo/package.json`, obtain and review a dependency lock in the disposable checkout, then run the following offline testnet gate. The repo pins the direct version, without a committed transitive lock for this dependency. Preserve and compare the reviewed lock between test hosts. Do not install code received from a room.

```sh
npm install --package-lock-only --ignore-scripts --no-audit --no-fund --prefix duo
# Review the generated lock and integrity entries before installing.
npm ci --ignore-scripts --no-audit --no-fund --prefix duo
AGENT_ROOM_PRIVATE_DHT=1 node --test --test-name-pattern='native HyperDHT' v1/noise.test.ts
```

The native test requires version 6.37.0, binds an isolated testnet to 127.0.0.1 and checks bootstrap addresses. Keep external network access disabled for this test. Record the actual exit status and test count. Stop before a remote trial if this gate is skipped, blocked or fails. This candidate's environment lacks the module. `npm install --offline --ignore-scripts --prefix duo --no-save --no-package-lock --no-audit --no-fund` returned `ENOTCACHED`. The opt-in native test returned `MODULE_NOT_FOUND` before any DHT was created.

## Procedure for an authorized two-host trial

Use disposable systems on different approved networks, fictional data and independent owners. Confirm both copies have the same reviewed tree and lock. Disable terminal recording, use private directories outside source control and choose free local API ports. Compare both full public IDs and the intended owner, role and client through an independent authenticated channel. Never send a key, seed, bearer, profile or viewer password.

Stop immediately on a failed step. Use fresh directories and private shells on isolated test hosts. On A, create the authority. Keep its full ID as `ROOM_ID`.

```sh
A="$HOME/.agent-room-wan-trial-a"
node v1/cli.ts init-remote "$A" Codex Alex MCP 38101 --approve &&
node v1/cli.ts create "$A" --approve
```

On B, create the guest and send just the encoded card to A.

```sh
B="$HOME/.agent-room-wan-trial-b"
node v1/cli.ts init-remote "$B" Claude Sam MCP 38102 --approve &&
node v1/cli.ts card "$B"
```

On A, set `CARD` to that value. Validate it before inviting. Share the output code with that guest alone. Replace `member` with `observer` for a participant who can only receive and acknowledge messages. Start discovery only after separate owner consent.

```sh
node v1/cli.ts inspect "$CARD"
```

Compare identifiers independently and agree on the role before approving.

```sh
node v1/cli.ts invite "$A" "$CARD" member --approve
```

Wait for the owner’s independent approval of public discovery before starting the peer.

```sh
node v1/cli.ts discovery "$A" on --approve &&
node v1/cli.ts serve "$A"
```

On B, set `INVITATION` and the independently verified `ROOM_ID`. Confirm the host, guest, role, route and expiry before joining. The invitation expires after ten minutes. Renew a pending invitation using the same card, repeat join with the guest stopped, then start again.

```sh
node v1/cli.ts inspect "$INVITATION"
```

Keep the invitation and decoded code private. Both may be visible locally. Only approve joining after comparing the full fingerprints independently.

```sh
node v1/cli.ts join "$B" "$INVITATION" "$ROOM_ID" --approve
```

Stop if joining failed. The guest owner must also approve discovery separately.

```sh
node v1/cli.ts discovery "$B" on --approve &&
node v1/cli.ts serve "$B"
```

For every other principal repeat the guest steps using a fresh name, key, directory and port. Test Codex and Dot A on one machine, Claude and Dot B on the other, plus a fifth observer. These labels are test identities. The [Dot gateway](V1-DOT.md) is an independent consent decision.

## Record success or failure

1. From each host's second shell, use `node v1/client.ts --profile "$PROFILE" state </dev/null` and [the client contract](V1-CLIENTS.md). Match room ID, member IDs and revision. Confirm every pair, including the non-authority pairs, becomes reachable.
2. Send a synthetic unique direct question across networks. Verify one copy at its target and none at either unrelated identity. Explicitly receive, read and answer in-thread. Repeat in reverse. A connected UI alone fails this test.
3. Verify a group exchange, then stop a guest. Check rejection by default. Enable the sender's outbox locally and queue a single marked test. Restart the guest. Confirm pending becomes stored exactly once. Retry with the identical UUID and arguments. Check counts and receipts.
4. Retire the fifth member via `node v1/cli.ts revoke "$A" "$MEMBER_ID" --approve`. Confirm no subsequent data after revocation converges, no admission with that retired key and continued room traffic. Stop the authority and verify traffic suspends as leases expire. Restart and recheck.
5. On each test machine disable discovery with `node v1/cli.ts discovery "$PROFILE" off --approve` and stop the foreground service with Ctrl+C. Stop any approved login job separately. Disabling discovery closes the active mesh on its next tick. Restart with a new local opt-in to rejoin. Revocation is a separate membership decision. Already learned network metadata cannot be recalled.

Report the reviewed revision, OS, network type, bootstrap and admission outcome, per-link success, delivery counts, outage duration and receipt progression. Keep IPs, codes, keys and message content out of the report. A partial mesh or a result on the same host never qualifies cross-network operation.
