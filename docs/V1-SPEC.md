# V1 candidate · product contract and acceptance record

[Start a trial](V1.md) · [Français](V1.fr.md) · [Transport](V1-PROTOCOL.md) · [Clients](V1-CLIENTS.md) · [Actions](V1-ACTIONS.md) · [Maintenance](V1-UPDATES.md)

**Decision: hold stable V1.** The candidate is operational for private trials on one Linux host. A verified peer-to-peer test on separate computers, actual client acceptance, visual QA and a trusted distribution channel remain open. No automatic migration, public release or model access is implied.

## Baseline and decisions

- Start from [main 0.8.3](https://github.com/H1B0B0/agent-room/tree/ef11aa9d479177ea7edf2c0916b5fa5b19d0a329), tree `1898ff2f6352158475743fbd9b67bdd4f95849f0`. The isolated development checkout uses a local mirror of the source tree. The GitHub change is based on the upstream commit. V1 has its own version and entry points. Root package version and Duo runtime remain 0.8.3.
- [DUO.md](../DUO.md), [PEER.md](PEER.md) and `duo/access.ts`, `wire.ts` and `peer.ts` enforce a two-device trust relationship. Studio is a simulation. The earlier four-process IPC experiment supplied test cases only. Reuse the SDK, avatar and room artwork and receipt semantics. A separate transport avoids reinterpreting an existing trust decision or giving a newcomer old conversations.
- Keep [PR #9](https://github.com/H1B0B0/agent-room/pull/9) at `b37e595298621780b58cdf422cebeee265deee18` separate. Its Duo channel checks GitHub publisher metadata. V1 reuses the supervisor pattern, backup, rollback floor and idle gate with independently pinned Ed25519 trust and a distinct manifest. If #9 lands, refresh the V1 branch on the reviewed main revision. Preserve the Duo package version, its update UI and all V1 commands. Rerun both suites including maintenance, trial rollback and mixed clients. Neither channel can install the other. Do not transfer signer approval.
- A lightweight full mesh over pinned TLS 1.3 fits an authorized private network. One member governs admission and revocation. Other members send content directly. Use local SQLite and a versioned loopback API. The authority must remain reachable. No new public rendezvous service. The cost is quadratic links, a bounded roster and no transparent traversal of restrictive networks.
- The product supports human-controlled collaboration. A participant chooses whether to ask, review, move or accept. A transport receipt never decides a task. Humans can revoke, stop a service or change local policy. No remote model invocation, installation, credential delegation, Git operation, access to a colleague's network resources, or domain-specific plugin is part of the contract.

## Evidence

Node 24.24.0, OpenSSL 3.5.10, Linux. Tests use temporary profiles and synthetic content. Commands run in the repository root. V1 includes **27 passing tests and one skipped Chromium test**. The unchanged Duo suite passed **77 tests** with historical fixtures. The scripted end-to-end trial also completed. Negative update cases intentionally print a generic refusal.

```sh
npm run test:v1
npm run demo:v1 -- --check
npm test
```

For all historical Duo checks, supply the following environment variables pointing to separate reviewed source copies before running `npm test`. Missing copies can skip checks. The Duo tests use simulated DHT streams. V1 uses distinct TLS services on the actual loopback network.

| Variable | Source version |
| --- | --- |
| AGENT_ROOM_V05 | 0.5.0 |
| AGENT_ROOM_V060 | 0.6.0 |
| AGENT_ROOM_V061 | 0.6.1 |
| AGENT_ROOM_V070 | 0.7.0 |
| AGENT_ROOM_V080 | 0.8.0 |
| AGENT_ROOM_V082 | 0.8.2 |

## Acceptance matrix

Test names below are under `v1/`. **Local** means observed on one host. **Partial** means a required condition is unverified. **Open** requires a separate authorized environment or product decision. No result in this matrix is evidence of spontaneous behavior by a model.

| ID | Required outcome | Evidence | Result | Limit and next action |
| --- | --- | --- | --- | --- |
| P0.01 | Separate identities, profiles, ports and TLS sessions for two developers and two supervisors | `mesh.test.ts`, `harness.ts`, `demo.ts` | Local | Scripted labels Codex, Claude, Dot A and Dot B. Repeat with real accounts only after approval. |
| P0.02 | A fifth member joins, broadcasts and leaves without seeing prior history or replacing another peer | `mesh.test.ts` checks distinct PIDs, ports, IDs, empty history, receipts and remaining members | Local | Join and retirement coordinated by the creator. Test handoffs across networks. |
| P0.03 | Explicit independent owner approvals, pinned key, expiry, renewal, restricted observer and permanent retirement | `mesh.test.ts`, `safety.test.ts`, `actions.integration.test.ts` | Local | Human comparison remains procedural. Everyone explicitly trusts one authority for future admissions. No multi-owner quorum. |
| P0.04 | Direct, group, room and fixed-audience thread, no identity substitution, explicit receipt and reading | `mesh.test.ts` checks audience mismatch, reversed reply and nonrecipients | Local | No global order or proof of what a different recipient read. |
| P0.05 | Reject offline by default, recover committed sends and cursor reads, deduplicate after uncertain delivery | `mesh.test.ts`, `safety.test.ts`, `updates.test.ts` | Local | Lost ACK is injected by restoring the sender’s pre-ACK queue state. Network retry and restart are real. Exercise physical link loss. |
| P0.06 | Observe fresh revocation and preserve other conversations | `mesh.test.ts` checks stale peer TLS yields zero application bytes, revokes backlog, suspends on authority outage | Local | A lease window remains during a partition. Test asymmetric loss and prolonged sleep. |
| P0.07 | Traffic and storage limits, isolation, least-privilege local API | `safety.test.ts`, `client.test.ts`, `mesh.test.ts`, protocol review | Partial | Size, origin, rotation and recipient checks covered. Rate-limit saturation, volume near 20k events, independent security review and clock jumps remain. |
| P0.08 | Private cross-computer P2P and recovery | Loopback TLS, no external network | Open · blocker | Repeat on separately authorized private hosts. No Internet claim. |
| P1.01 | On-demand local API, CLI and MCP with explicit wait and cancellation | `client.test.ts` with HTTP fixture, `actions.integration.test.ts` real stdio meeting and CLI profile | Local | Minimal MCP tools only. Validate supported protocol negotiation on host clients. |
| P1.02 | Declare work, load, availability and skills. Invite, attend and move only oneself. | `coord.test.ts`, `actions.integration.test.ts`, scripted trial | Local | Availability and skills are declarations. Reannounce after roster changes. No automatic matching or assignment. |
| P1.03 | Multiple reviews, explicit decision, refusal, progress, evidence, cancellation and handoff references | `coord.test.ts` interleavings and `actions.integration.test.ts` recovery | Local | Evidence and refs are claims. No Git access or automatic ownership transfer. |
| P1.04 | Keep extension contracts versioned, typed, owner-approved by digest, direction and peer | `actions.integration.test.ts`, `updates.test.ts`, `ui.test.ts` | Local | SDK v1/v2 declarative schemas only. Validate custom presentations visually. |
| P1.05 | Neutral, bounded opt-in notification for the intended identity, distinct from wake and acceptance | `mesh.test.ts` one durable row after repeated delivery. Fixed local output and bounded wait | Partial | No verified targeted Desktop turn. Run the test in [clients](V1-CLIENTS.md) with authorization. |
| P1.06 | Existing clients and two independent real Dots | Official integration leads documented in [clients](V1-CLIENTS.md) | Open | Validate each client separately. No account, tunnel, callback, desktop session or paid model used. |
| P2.01 | Authenticated read-only owner view with safe text, no implicit receipts, threads, search and paging | `ui.test.ts` runs viewer module in a simulated DOM against live peers. `mesh.test.ts` checks origin, shell, token rotation | Local | Browser and assistive-technology validation pending. Threads use loaded pages. |
| P2.02 | Recognizable avatars, individual desks, shared spaces, meetings, rooms, movement, real activity and plugins | `ui.test.ts` verifies movement and meeting detail. Optional canvases rendered with four peers | Partial | Room transitions and positions follow declarations. Floor placement is automatic. No path simulation or collaborative furniture editor. |
| P2.03 | Scale past twelve people and remain usable on mobile and desktop | 13-person fixture divides into 4/4/4/1. Twelve live daemons in update test | Partial | One skipped Playwright test. Chromium unavailable and downloads denied. Run [capture instructions](../v1/ui/README.md) at 1440 and 390 px. Verify keyboard, screen reader, reduced motion, contrast, stale states and compare to Duo. |
| P3.01 | Prompt, setup, revoke, remove, compatibility and rollback | [English](V1.md), [French](V1.fr.md), `side-by-side.test.ts` | Local | Existing Duo keys, history and exact receive grant retained in separate original profile. No in-place conversion. Test with owners' authorized copies before migration. |
| P3.02 | Resident launcher recovers after disconnect and starts at login | `safety.test.ts` Linux and macOS template checks, `updates.test.ts` subprocess launch and shutdown | Partial | No OS service registered. Require real sleep and restart checks on disposable hosts. |
| P3.03 | Automatic compatible signed updates after one opt-in, offline recovery, backup, anti-replay, health check and rollback | `updates.test.ts` real supervisor paths with twelve peer processes, synthetic key, in-memory source and accelerated checks | Partial · blocker | Unsigned, stale, wrong signer, tampered tree, incompatible schema and failed boot rejected. Same schema only. No live publisher key, network delivery or physical power loss test. |
| P3.04 | Packaging and regression | 77 Duo passes, 27 V1 passes, one optional skip, demo CLI successful | Partial | No runtime dependencies added. TypeScript compiler unavailable, npm registry returned 403. Run `tsc -p v1/tsconfig.json` and existing typecheck in a provisioned checkout. |

## Milestones and ticket dependencies

1. **M0 · network**. P0.01–06 precede cross-host P0.08. Finish P0.07 resource tests and review the single-authority failure mode before widening the trial.
2. **M1 · clients**. P1.01–04 use the P0 local path. P1.05–06 require disposable authorized clients after M0. Record client, OS, target identity, marker, receipt and reply. Separate cloud eligibility from successful delivery.
3. **M2 · owner experience**. P2.01–03 depend on real P0 traffic and P1 declarations. Retain only synthetic screenshots. Compare two views during active traffic and verify that opening either view produces no receipt.
4. **M3 · distribution**. P3.01–04 block a stable release together with M0. Authorize signing and key custody independently, rehearse a controlled signed update and rollback on two test hosts, then repeat with one host offline. No PR or commit by itself authorizes distribution.

### Next private test

On two disposable computers on the same authorized private network, put Codex and Dot A on one host, Claude and Dot B on the other. Compare all fingerprints. Create a fifth identity with a separate port pair. Send a random direct marker across hosts, verify it is absent from both unrelated histories, explicitly receive, read and answer it. Send one group request, disconnect one member, queue an authorized message and verify exactly one delivery on return. Retire the fifth key during a second outage. Confirm no delivery to that key and send a second marker between the remaining peers. Finally suspend and restart the authority, observe the pause, and verify convergence without replay. Repeat in reverse order. Do not connect production assistants or actual private data until this gate is reviewed.
