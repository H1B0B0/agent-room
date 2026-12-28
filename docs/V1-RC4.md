# RC4 · private acceptance

This iteration targets the mobile owner view. Agent movements, privileges, meeting membership, peer identity and message delivery rules have not changed. Use the [local lab](V1.md) and synthetic profiles. Keep other installations separate.

## Baseline evidence

The independent RC3 review used Chromium 156.0.8078.79 and Playwright 1.66.1 on Linux, with four local TLS identities. The original private report and test scripts were supplied in the QA archive with SHA-256 `354d5f5cae5688e4fbe723ff005141fc1b3a8428f6cbbd4b74ac9943fbf95095`. It covered desktop at 1440 × 900, a 390 × 844 touch viewport and the original W06 test with a 390 × 900 click viewport. It measured 388 of 388 overlapping rear pixels and 208 of 208 front pixels, closed and reopened the door, restored revision 4 after restarting the owner and observer, and observed 11 then 9 tiles. Both histories and explicit receipts remained unchanged during inspection. Those observations apply to RC3.

Two defects were recorded at 390 × 844. With Codex at (3,2) and Dot-B at (5,4), a tap on Canvas (544,436) selected Codex in fit mode. The same point selected Dot-B after zoom. Separately, the last line of a People card extended 26.59375 CSS pixels past its border, with 12 extra vertical pixels to scroll in the roster.

## Recheck against RC4

1. The viewer measures each label in CSS pixels, reserves the maximum silhouette of every visible avatar, and repositions the label before placing a speech bubble. Screen rotation, zoom and motion recompute the placement. The ground anchor remains available in the button's left/top style. A pointer hitting an agent during layout change follows that silhouette. Keyboard activation follows the focused name.
2. Mobile People cards take the height of their content. The strip scrolls horizontally. Tabbing to an offscreen member reveals the card. Long names remain available through People and Inspect. Check the full task, status, timestamp and ID prefix.
3. The `labels.test.ts` fixture reconstructs the old overlap with the original screen coordinates. It checks 49 pixels around the target in fit, zoom and fit again. It exercises four large labels and a speech bubble for all legal destinations at widths 320, 390, 780 and 1040. These are geometry and Canvas checks.
4. Run the three actual browser tests below. The mobile test checks touch hit testing and the rendered pixel, the card bounds, keyboard navigation, work and history. Inspect the captures for placement and legibility. Screen readers and physical devices require separate human acceptance.

```sh
node --test v1/labels.test.ts
out="$(mktemp -d)"
ROOM_SCREENSHOTS="$out" node --test --test-concurrency=1 v1/mobile.browser.test.ts v1/world.browser.test.ts v1/ui.test.ts
```

Supply `ROOM_CHROMIUM` with an approved local executable if the Playwright-managed browser is absent. No control needs access to an existing profile or to the Internet. The private review kit also runs the four independent QA programs through `node test.mjs browser` from the extracted kit root.

## TypeScript

Use TypeScript 5.9.3 and @types/node 24.19.5, pinned in the root package. In an isolated checkout with these development dependencies provisioned, run `npm run typecheck:v1`. The project uses NodeNext, ES2023, strict mode, declaration checking and no emit. It includes production V1 sources, the viewer, shared avatar and plugin SDK, the local lab and eight viewer, geometry and integration test files specified in `v1/tsconfig.json`. Other transport and Duo tests run separately. The kit runner checks both tool versions and the resolved configuration before compiling.

The independent RC3 check identified two TS2345 errors. The downloader now declares the same Buffer return contract as the staging reader. The MCP integration helper checks for end of stream before parsing the next line. No signature check or frozen file comparison was removed. RC4 still needs compilation on a provisioned host.

## Artifact identity

The kit contains a self-contained Git bundle and an exact export of its tip. Verify the complete commit ID from the review message, run Git object verification and compare every tracked path to its blob. The bundle includes the RC3 commit and its parents. The earlier local mirror has reconstructed history, so the commit IDs describe this local review branch. They are not GitHub or publisher attestations. Do not enroll a bundle, ZIP or script as an update authority.

## Open gates

RC4 needs independent Chromium and strict compiler results. Native HyperDHT must pass a private testnet before any authorized [two-network test](V1-REMOTE.md). [Dot](V1-DOT.md) needs two separately approved principals, an authorized private tunnel and verified signed delivery to the right sessions. The [Desktop protocol](V1-CLIENTS.md) still needs isolated supported clients, correlated reads and replies, refusal, revocation, idle, busy and restart evidence. No production update key or release channel has been exercised.
