# Independent verification · 1.0.0-beta.1

Use the approved full PR head and a clean disposable Linux checkout. Record `git rev-parse HEAD`, an empty `git status --short`, the date, OS and tool versions. Use new private profiles on loopback. Leave all running installations, network routes and production keys alone.

## Local suite

Use Node 24.14+ on 24.x, EC-capable OpenSSL and the already provisioned canvas test package (`@napi-rs/canvas` 0.1.100 for pixel tests). The demo itself needs only Node and OpenSSL. Run from the verified repository root. Keep the suites separate so legacy random ports do not collide with the V1 tests.

```sh
node v1/demo.ts --check &&
node --test --test-concurrency=1 v1/*.test.ts &&
node --test --test-concurrency=1 test/*.test.js
```

Record skips explicitly. The default V1 run skips three browser cases and the private native DHT test. The legacy compatibility cases need the six historical sources listed in [the acceptance record](V1-SPEC.md). When investigating a port collision, set `ROOM_TEST_TRACE` to a new private log path outside Git and use `node --import ./review/trace.mjs --test --test-concurrency=1 test/*.test.js`. Keep the original failure. Never stop another process to free a port.

## Strict compiler and browser

Use a separate, authorized QA environment with existing TypeScript 5.9.3, @types/node 24.19.5, Playwright 1.66.1 and Chromium. Point `NODE_PATH` to its verified dependency directory and `ROOM_CHROMIUM` to the actual browser executable. Do not install software, relax tool checks or disable the browser sandbox for this procedure.

```sh
node review/beta.mjs typecheck &&
node review/beta.mjs browser
```

Require a zero exit status for both and six passing viewer tests with zero skips. Inspect the private screenshots at desktop width and 390 px. Check selection before and after zoom, keyboard focus, long names, the door, occlusion, the moved desk after reload, unread state and read-only viewer access. Check the Open thread arrow with the machine's fonts. The new runner covers the repository tests. It does not run the four external RC5 walkthroughs or their accessibility scan. The older `review/test.mjs`, `review/verify.mjs` and historical boundary tests belong to the original RC5 archive only.

## Manual acceptance

Run both [setup checklists](../INSTALL.md). With the same version everywhere, check four independent identities and a fifth observer. Verify the observer cannot send, restart one member after admission, rotate a credential while waiting for a message and revoke the observer. Check that other members stay connected. Repeat a message ID and verify one copy. Compare the service version and MCP initialization with `v1/package.json`. Use a new synthetic marker for each run. Delete no other profile.

This test does not authorize or establish WAN access, a production subscription, a model turn, a cloud tunnel, a native DHT session or a trusted update feed. See [production gates](V1-READINESS.md).
