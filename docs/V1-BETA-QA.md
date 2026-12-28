# Independent verification · 1.0.0-beta.2

Use the approved full PR head and a clean disposable checkout of `fix/native-agent-room` from [PR #12](https://github.com/H1B0B0/agent-room/pull/12). Record `git rev-parse HEAD`, an empty `git -c core.autocrlf=false status --short`, the date, OS and tool versions. Use new private profiles on loopback. Leave all running installations, network routes and production keys alone.

## Native checks

Linux and macOS runners passed strict TypeScript, a 15-participant loopback trial, rollback by returning to untouched 0.8.3 profiles and signed-update fixtures. The 64-member roster limit is a safety bound. Use the [PR checks](https://github.com/H1B0B0/agent-room/pull/12/checks) for the exact commit before testing any OS. No native login service, Desktop client, cloud Dot, WAN or production update channel is certified.

Follow [installation and SHA verification](../INSTALL.md) first. Run each suite separately from the reviewed root in a provisioned test environment. The transition test uses the repository’s 0.8.3 runner, disposable profiles and in-memory peer streams alongside the new loopback TLS peers. Record any unavailable dependency or skipped test.

```text
node review/native.mjs build
node review/native.mjs smoke
node review/native.mjs core
node review/native.mjs team
node review/native.mjs transition
node review/native.mjs signed
```

The smoke suite uses simulated service managers and exercises the real service CLI preview and refusal paths. Signed fixtures use 24 files, 13 of which must match the baseline exactly. The 12-profile update recovery trial is separate from the 15-participant room trial.

### What the team run measures

The [first native comparison](https://github.com/H1B0B0/agent-room/actions/runs/52399709064) used commit `8d5504e4ff97ff9a83df6102e29e87efba6e2f90`. Each host ran an independent TLS room with 15 active writers, a late observer and two more agents in an isolated room. The timed burst covers 225 recipient deliveries. The test checks the exact 53 primary events against all 335 expected deliveries, including private replies, group isolation and retries. Each run is a single sample on a temporary machine. Startup includes key generation. These figures say nothing about Internet latency or a room of 64 agents.

| Hosted OS | Runtime in the trial | Start 15 | Burst | Restart both endpoints |
| --- | --- | ---: | ---: | ---: |
| Linux | Node 24.24.0 | 4.21 s | 267 ms | 1.66 s |
| macOS | Node 24.24.0 | 7.02 s | 448 ms | 1.98 s |
| Windows | Node 22.24.0 | 41.50 s | 1,534 ms | 4.07 s |

The initial Windows copy picked a different Node binary. The current matrix pins and verifies 24.24.0 and compares runtime files against Git blobs on each OS. Compare only measurements from the same revision and runtime. Read the `primaryEvents` record in the team job for that commit.

On GitHub-hosted Windows VMs only, the test harness creates an expiring standard account, runs Node with that account and a clean environment, then removes the account. Its parent tests rejection of a mismatched token owner before initialization. This helper never ships with the runtime or runs on a developer PC. Use the Node commands directly on a standard account locally.

The release job requires a separate manual owner dispatch on main, the full matching commit, exact beta version and explicit approval. All native jobs must pass. A GitHub source prerelease has no authority over installed profiles.

## Local suite (Bash)

Use Node 24.24.0, EC-capable OpenSSL and the already provisioned canvas test package (`@napi-rs/canvas` 0.1.100 for pixel tests). The demo itself needs only Node and OpenSSL. Run from the verified repository root. Keep the suites separate so legacy random ports do not collide with the V1 tests.

```sh
node v1/demo.ts --check &&
node --test --test-concurrency=1 v1/*.test.ts &&
node --test --test-concurrency=1 test/*.test.js
```

Record skips explicitly. The default V1 run skips three browser cases and the private native DHT test. The legacy compatibility cases need the six historical sources listed in [the acceptance record](V1-SPEC.md). When investigating a port collision, set `ROOM_TEST_TRACE` to a new private log path outside Git and use `node --import ./review/trace.mjs --test --test-concurrency=1 test/*.test.js`. Keep the original failure. Never stop another process to free a port.

## Strict compiler and browser (Bash)

Use a separate, authorized QA environment with existing TypeScript 5.9.3, @types/node 24.19.5, Playwright 1.66.1 and Chromium. Point `NODE_PATH` to its verified dependency directory and `ROOM_CHROMIUM` to the actual browser executable. Do not install software, relax tool checks or disable the browser sandbox for this procedure.

```sh
node review/beta.mjs typecheck &&
node review/beta.mjs browser
```

Require a zero exit status for both and six passing viewer tests with zero skips. Inspect the private screenshots at desktop width and 390 px. Check selection before and after zoom, keyboard focus, long names, the door, occlusion, the moved desk after reload, unread state and read-only viewer access. Check the Open thread arrow with the machine's fonts. The new runner covers the repository tests. It does not run the four external RC5 walkthroughs or their accessibility scan. The older `review/test.mjs`, `review/verify.mjs` and historical boundary tests belong to the original RC5 archive only.

## Manual acceptance

Run both [setup checklists](../INSTALL.md). With the same version everywhere, check four independent identities and a fifth observer. Verify the observer cannot send, restart one member after admission, rotate a credential while waiting for a message and revoke the observer. Check that other members stay connected. Repeat a message ID and verify one copy. Compare the service version and MCP initialization with `v1/package.json`. Use a new synthetic marker for each run. Delete no other profile.

This test does not authorize or establish WAN access, a production subscription, a model turn, a cloud tunnel, a native DHT session or a trusted update feed. See [production gates](V1-READINESS.md).
