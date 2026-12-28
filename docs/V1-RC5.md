# RC5 · private QA handoff

Use a fresh Linux test directory and fictional identities. This candidate leaves Duo 0.8.3, the viewer, permissions, the signed-update verifier and the four browser scenarios unchanged. The only production file changes from local RC4 (`e1a7b585712c3ddd7aef68d0d787e86cd2983fe5`) are the V1 version and the version advertised by the MCP connector. RC5 requires its own initial review. [Service trust boundary](V1-UPDATES.md).

## Why the launcher stopped

The previous kit asked Node to resolve `@axe-core/playwright/package.json`. The package's exports reject that subpath before the first browser assertion. The kit now resolves the public entry, matches its real path to the package search roots, then reads the installed metadata from that directory. Both the name and version must match. No code is run by the metadata lookup. Temporary QA processes receive those module roots. Missing, malformed, differently named or differently versioned packages stop the run.

The review kit includes the runner, helper and verifier as Git-tracked files under `trial/review/`. The verifier checks the top-level copies against Git and pins the original QA scripts with `review/qa.sha256`. Check the archive digest and expected commit against the delivery message before running anything. Use only trusted, independently provisioned QA dependencies.

## Acceptance from a clean extraction

Run these commands in the kit root. Supply the full local commit from the delivery message as `RC5`. Node 24.14+ on 24.x, Git and OpenSSL with EC support are required.

```sh
node verify.mjs "$RC5"
node --test trial/review/launcher.test.mjs trial/review/probe.test.mjs
node test.mjs local
(cd trial && npm run test:v1)
```

The launcher regression uses temporary packages with realistic public exports and intentionally stops at the missing Chromium executable. That stop is required for this fixture. Actual browser sign-off requires the following separate run with Playwright 1.66.1, @axe-core/playwright 4.14.1, TypeScript 5.9.3 and @types/node 24.19.5. The previous independent run used Chromium 156.0.8078.79.

```sh
export NODE_PATH="/absolute/path/to/qa/node_modules"
export ROOM_CHROMIUM="/absolute/path/to/approved/chromium"
node test.mjs typecheck
node test.mjs browser
node verify.mjs "$RC5"
```

Require exit 0 from both commands. The version printout alone proves only that the metadata check passed. Inspect the generated evidence directory, keyboard navigation, screenshots, accessibility report, UI tests, walking and production entry. Preserve any failures. Do not silently downgrade dependencies, bypass the launcher or treat the offline fixture as an accessibility test.

To test the historical supervisors, use the included Git bundle with the full history. Use a new private folder outside the kit. The test reads three source trees, uses synthetic signing material, and runs temporary local services.

```sh
git clone --branch feat/v1-rc5-probe ./agent-room.bundle ../rc5-history
(cd ../rc5-history && node --test review/boundaries.test.mjs)
```

## Evidence boundary

Independent **RC4** QA passed strict TypeScript for 33 roots and six direct viewer tests. Touch picked Dot-B at 390 px both before and after zoom. The People cards fit. After the desk moved, all 388 and 208 overlap pixels matched expected depth and hit targets. The path changed from 11 to 9 steps, the door changed traversal and the revised map survived restart. The spectator still had no edit rights. The RC4 wrapper itself failed. These measurements remain RC4 evidence. The subsequent independent [RC5 results and release checklist](V1-READINESS.md) record the combined browser run and the remaining font issue.

Release gates remain open for native discovery and two independent networks, consented real Dot and Desktop sessions with verified delivery and wake, and a production signing channel with independently established trust. No public service, publisher key, release or existing installation is involved.
