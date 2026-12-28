# V1 candidate · product contract and acceptance record

[Start a trial](V1.md) · [Français](V1.fr.md) · [Transport](V1-PROTOCOL.md) · [Clients](V1-CLIENTS.md) · [Remote trial](V1-REMOTE.md) · [Dot](V1-DOT.md) · [Isometric workspace](V1-WORLD.md) · [Actions](V1-ACTIONS.md) · [Maintenance](V1-UPDATES.md)

**1.0.0-beta.2 is a local test candidate.** The [production checklist](V1-READINESS.md) remains open. This revision disables native discovery and production update enrollment and requires new profiles. [Recheck this exact beta](V1-BETA-QA.md). RC results below apply to their original revisions.

## Native preview

[PR #12](https://github.com/H1B0B0/agent-room/pull/12) builds on the reviewed beta.1 commit `98654843867bc3e68f5d2d4379823b115a6ecea5`. See [native checks](V1-BETA-QA.md) for the current test commands, OS coverage and capacity measurements. The older counts below are historical.

| ID | Acceptance | Evidence | Boundary |
| --- | --- | --- | --- |
| N01 | Independent Windows, macOS and Linux profiles | `windows.native.test.ts`, `resident.native.test.ts`, strict build checked against Git | Hosted systems, fresh local profiles |
| N02 | 15 writers, late observer, second isolated room | `team.native.test.ts` verifies 53 events and 335 intended deliveries | Independent TLS processes per OS on one host |
| N03 | Keep working after a side-by-side trial | `transition.native.test.ts` checks backup interruption, disk-full simulation and return, including enabled and revoked grants | Synthetic 0.8.3, no identity conversion |
| N04 | Bound service and signed rollback | `service.native.test.ts`, `updates.test.ts`, 12 independent supervisors and test publishers | Registration simulated, production distribution disabled |

## Baseline and decisions

- Start from [main 0.8.3](https://github.com/H1B0B0/agent-room/tree/ef11aa9d479177ea7edf2c0916b5fa5b19d0a329), tree `1898ff2f6352158475743fbd9b67bdd4f95849f0`. The isolated development checkout uses a local mirror of the source tree. The GitHub change is based on the upstream commit. V1 has its own version and entry points. Root package version and 0.x runtime remain 0.8.3.
- [0.x installation](../DUO.md), [PEER.md](PEER.md) and `duo/access.ts`, `wire.ts` and `peer.ts` enforce a two-device trust relationship. Studio is a simulation. The earlier four-process IPC experiment supplied test cases only. Reuse the SDK, avatar art and receipt semantics. The RC3 map uses independently drawn components. A separate transport avoids reinterpreting an existing trust decision or giving a newcomer old conversations.
- Keep [PR #9](https://github.com/H1B0B0/agent-room/pull/9) at `b37e595298621780b58cdf422cebeee265deee18` separate. Its 0.x channel checks GitHub publisher metadata. V1 reuses the supervisor pattern, backup, rollback floor and idle gate with independently pinned Ed25519 trust and a distinct manifest. If #9 lands, refresh the V1 branch on the reviewed main revision. Preserve the 0.x package version, its update UI and all V1 commands. Rerun both suites including maintenance, trial rollback and mixed clients. Neither channel can install the other. Do not transfer signer approval.
- A lightweight full mesh over pinned TLS 1.3 fits an authorized private network. One member governs admission and revocation. Other members send content directly. Use local SQLite and a versioned loopback API. The authority must remain reachable. No new public rendezvous service. The cost is quadratic links, a bounded roster and no transparent traversal of restrictive networks.
- The product supports human-controlled collaboration. A participant chooses whether to ask, review, move or accept. A transport receipt never decides a task. Humans can revoke, stop a service or change local policy. No remote model invocation, installation, credential delegation, Git operation, access to a colleague's network resources, or domain-specific plugin is part of the contract.

## RC5 private verification

[RC5](V1-RC5.md) passed the independent local review at `f0a6e23f980778d7afeccf8b0c3d3c87b5b47590`. Both the strict compiler and the combined browser command completed. See [coverage and remaining gates](V1-READINESS.md) for the precise scope, the “Open thread” glyph and the external checks of all eleven frozen paths. The protected connector revision requires a fresh [trust review](V1-UPDATES.md). P3.03 stays open until a production channel exists. The records from RC4 and earlier below remain historical.

## RC4 review baseline

This isolated candidate starts from the source tree of [PR #10 at RC1](https://github.com/H1B0B0/agent-room/tree/260d6e19d1ade7e3b3c826781e4bd47391574890), Git tree `b7b11a5d9204c31fb787c673b581482cbb5ac9d8`. It is a new review baseline. Existing profiles and service selections stay separate.

* A adds explicit HyperDHT/Noise discovery per identity and room. The TLS mesh remains the default. The optional dependency is pinned to the 0.x version. The **native private testnet**, then **two independent networks**, must pass in order.
* B adds a local MCP HTTP gateway per principal. Webhook consent is independent of discovery. All outbound callbacks in this trial were injected. No real cloud endpoint, authentication forwarding or model wake was exercised.
* RC3 adds [W01–W06](V1-WORLD.md) on top of RC2 commit `7019fa93e651e3f5511397217eea0e4c9aab33c8`. The viewer is a read-only projection of authenticated snapshots. Only the local admission authority can edit geometry. Two physical rooms and a single editable desk are in scope. The remote and Dot gates above remain open.

* [RC4](V1-RC4.md) resolves the two reported mobile layouts in source and adds explicit strict typing for the updater and test harness. Its immediate parent is the local RC3 commit `222d15b13b900582d71ca5acf555f7ecdf1faa33`. Verify both revisions using the private Git bundle.

## Evidence

The beta suite on Linux with Node 24.24.0 passed 89 tests. Three Chromium cases and native HyperDHT were skipped. The interactive client names in the demo are fictional. The signed update tests inject a local publisher. See [independent beta verification](V1-BETA-QA.md) for the remaining checks.

### Earlier RC evidence

Node 24.24.0, OpenSSL 3.5.10, Linux. Tests use temporary profiles and synthetic content. Commands run in the repository root. V1 includes **70 passing tests and four skipped checks (three browser tests and native HyperDHT)**. The unchanged 0.x suite contains 77 tests with historical fixtures. See the kit report for execution results and port conflicts. The scripted end-to-end trial also completed. Negative update cases intentionally print a generic refusal.

```sh
npm run test:v1
npm run demo:v1 -- --check
npm test
```

For all historical 0.x checks, supply the following environment variables pointing to separate reviewed source copies before running `npm test`. Missing copies can skip checks. The 0.x tests use simulated DHT streams. V1 uses distinct TLS services on the actual loopback network and a separate in-process stream fixture for the remote adapter.

| Variable | Source version |
| --- | --- |
| AGENT_ROOM_V05 | 0.5.0 |
| AGENT_ROOM_V060 | 0.6.0 |
| AGENT_ROOM_V061 | 0.6.1 |
| AGENT_ROOM_V070 | 0.7.0 |
| AGENT_ROOM_V080 | 0.8.0 |
| AGENT_ROOM_V082 | 0.8.2 |

### Blocked checks

- `tsc -p v1/tsconfig.json` returned `tsc: command not found`. The compiler was unavailable. Node runs the erasable TypeScript sources without checking types.
- `ROOM_SCREENSHOTS="$out" node --test --test-name-pattern=Chromium v1/ui.test.ts` with an empty private output directory failed in Playwright before launch. Its Chromium headless shell was missing. The system Chromium launcher also pointed to a missing executable. The separate cloud browser returned `net::ERR_CONNECTION_REFUSED` for the disposable service on loopback. An independent RC3 environment later verified W06. This host lacks a working Chromium binary for RC4. The optional RC3 Canvas recording uses synthetic snapshots and scripted captions.
- The [native gate](V1-REMOTE.md) returned `MODULE_NOT_FOUND`. Offline package resolution returned `ENOTCACHED`. No public DHT bootstrap or cross-host attempt. Dependency downloads were previously denied in this environment.
- The [Dot gate](V1-DOT.md) requires two separate approved principals, an eligible product and workspace, authorized private connectivity, a verified callback destination and explicit event requests. The adapter accepts a dedicated bearer. Whether an authorized tunnel forwards this authentication and supports subscription retry with the approved URL is open.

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
| P0.09 | Opt-in public discovery with no TLS downgrade, same admission, delivery and revocation | `noise.test.ts` with five stream doubles, wrong remote key, expired ticket, switch-off during bootstrap | Partial · blocker | No native module in this host. Run private testnet before the two-network recipe. |
| P1.01 | On-demand local API, CLI and MCP with explicit wait and cancellation | `client.test.ts` with HTTP fixture, `actions.integration.test.ts` real stdio meeting and CLI profile | Local | Minimal MCP tools only. Validate supported protocol negotiation on host clients. |
| P1.02 | Declare work, load, availability and skills. Invite, attend and move only oneself. | `coord.test.ts`, `actions.integration.test.ts`, scripted trial | Local | Availability and skills are declarations. Reannounce after roster changes. No automatic matching or assignment. |
| P1.03 | Multiple reviews, explicit decision, refusal, progress, evidence, cancellation and handoff references | `coord.test.ts` interleavings and `actions.integration.test.ts` recovery | Local | Evidence and refs are claims. No Git access or automatic ownership transfer. |
| P1.04 | Keep extension contracts versioned, typed, owner-approved by digest, direction and peer | `actions.integration.test.ts`, `updates.test.ts`, `ui.test.ts` | Local | SDK v1/v2 declarative schemas only. Validate custom presentations visually. |
| P1.05 | Neutral, bounded opt-in notification for the intended identity, distinct from wake and acceptance | `mesh.test.ts` one durable row after repeated delivery. Fixed local output and bounded wait | Partial | No verified targeted Desktop turn. Run the test in [clients](V1-CLIENTS.md) with authorization. |
| P1.06 | Existing clients and two independent real Dots | Official integration leads documented in [clients](V1-CLIENTS.md) | Open | Validate each client separately. No account, tunnel, callback, desktop session or paid model used. |
| P1.07 | Dedicated Dot gateways, no account or callback crossover, exact local destination approval | `dot.test.ts` exercises four TLS peers with two independent loopback HTTP grants, private URL review, thread replies, restart and revocation | Local | Scripted clients and injected delivery. Repeat with owners only after platform review. |
| P1.08 | Durable authenticated subscriptions and neutral signed notice | `subscriptions.test.ts`, `webhook.test.ts` exercise SQLite, challenge and rotation, DNS pinning, response and size limits, crash, read suppression, expiry and cancellation | Local | Synthetic resolver, HTTPS and clock. No external callback or cloud event proof. |
| P2.01 | Authenticated read-only owner view with safe text, no implicit receipts, threads, search and paging | `ui.test.ts` runs viewer module in a simulated DOM against live peers. `mesh.test.ts` checks origin, shell, token rotation | Local | RC3 keyboard and browser paths independently checked. RC4 rerun and screen reader still pending. Threads use loaded pages. |
| P2.02 | People, shared rooms, activity and plugins | `ui.test.ts`, `world.integration.test.ts` and `scene.test.ts` | Partial | Two physical rooms. Virtual desks and named spaces have text context. Orientation, arbitrary construction and user-supplied art are outside this trial. |
| P2.03 | Overflow and accessible mobile and desktop views | 13-person pagination fixture, collision test, twelve supervisor processes in a separate update test | Partial | Three optional Playwright checks skipped on RC4. Verify keyboard, scaling and contrast with live browsers and assistive technology. |
| P2.04 | Isometric geometry, door, occlusion, owner edit and reload | [W01–W06](V1-WORLD.md), actual Canvas pixel and pick checks, two HTTP viewers, restart and route length 11 → 9 | Partial · blocker | W06 on RC3 passed independently. Repeat on RC4 including mobile tag and card checks. |
| P3.01 | Prompt, setup, revoke, remove, compatibility and rollback | [English](V1.md), [French](V1.fr.md), `side-by-side.test.ts` | Local | Existing 0.x keys, history and exact receive grant retained in separate original profile. No in-place conversion. Test with owners' authorized copies before migration. |
| P3.02 | Resident launcher recovers after disconnect and starts at login | `safety.test.ts` Linux and macOS template checks, `updates.test.ts` subprocess launch and shutdown | Partial | No OS service registered. Require real sleep and restart checks on disposable hosts. |
| P3.03 | Automatic compatible signed updates after one opt-in, offline recovery, backup, anti-replay, health check and rollback | `updates.test.ts` real supervisor paths with twelve peer processes, synthetic key, in-memory source and accelerated checks | Partial · blocker | Unsigned, stale, wrong signer, tampered tree, incompatible schema and failed boot rejected. Same schema only. No live publisher key, network delivery or physical power loss test. |
| P3.04 | Packaging and regression | 0.x 77-test suite, 70 V1 passes, four optional skips, demo CLI successful | Partial | TLS still uses built-ins. Optional discovery needs HyperDHT. TypeScript compiler unavailable, npm registry returned 403. Run `npm run typecheck:v1` and the existing 0.x typecheck in a provisioned checkout. |

## Milestones and ticket dependencies

1. **M0 · network**. P0.01–06 precede cross-host P0.08 and P0.09. Finish P0.07 resource tests and review the single-authority failure mode before widening the trial.
2. **M1 · clients**. P1.01–04 use the P0 local path. P1.05–08 require disposable authorized clients after M0. Record client, OS, target identity, marker, receipt and reply. Separate cloud eligibility from successful delivery.
3. **M2 · owner experience**. P2.01–04 depend on real P0 traffic and P1 declarations. Retain only synthetic screenshots. Compare two views during active traffic and verify that opening either view produces no receipt.
4. **M3 · distribution**. P3.01–04 block a stable release together with M0. Authorize signing and key custody independently, rehearse a controlled signed update and rollback on two test hosts, then repeat with one host offline. No PR or commit by itself authorizes distribution.

### Next private test

Use the [remote path](V1-REMOTE.md) for separate homes once the native test passes. The following private LAN control is an independent baseline.

On two disposable computers on the same authorized private network, put Codex and Dot A on one host, Claude and Dot B on the other. Compare all fingerprints. Create a fifth identity with a separate port pair. Send a random direct marker across hosts, verify it is absent from both unrelated histories, explicitly receive, read and answer it. Send one group request, disconnect one member, queue an authorized message and verify exactly one delivery on return. Retire the fifth key during a second outage. Confirm no delivery to that key and send a second marker between the remaining peers. Finally suspend and restart the authority, observe the pause, and verify convergence without replay. Repeat in reverse order. Do not connect production assistants or actual private data until this gate is reviewed.
