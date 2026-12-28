# Agent Room · release readiness

**Beta scope is a single test host with fresh profiles on Windows, macOS or Linux.** All three production gates remain open. This checklist grants no permission to touch an installation, expose a port, use a cloud account, create signing keys or publish a build. See [independent beta QA](V1-BETA-QA.md).

[Setup](../INSTALL.md) · [Evidence](V1-SPEC.md) · [Compatibility](COMPATIBILITY-0.x.md)

## Evidence already available

The independent review of the original RC5 kit verified local commit `f0a6e23f980778d7afeccf8b0c3d3c87b5b47590`, its 199 source files and 242 checksums. The exact typecheck and browser launchers exited successfully. Strict compilation covered 33 roots. All six integrated tests passed, three using Chromium, plus the four walkthroughs. These are local test identities. The review did not repeat the exhaustive V1 or 0.x suites.

The **kit** tests edits to three protected paths and has three separate historical transition checks. The **independent supplement** tested all eleven protected paths individually. All eleven offers were refused. Both exercises used disposable keys. See [the scope of the signed tests](V1-UPDATES.md#rc5-initial-trust-review).

**Visual follow-up.** On the review machine the arrow next to “Open thread” rendered as a rectangle in some screenshots, including `results/demo-390-review.png`. The text and link remained available. Verify the glyph with the target fonts at mobile and desktop widths. This editorial review leaves the renderer unchanged.

## Desktop checks when the owners are available

1. Use throwaway rooms, spare ports and a fresh local profile for every identity. Verify the approved commit independently and run the [local demo](../INSTALL.md) first. Leave the existing 0.8.x checkout and integration untouched.
2. On Windows, use a standard account, local NTFS and a disposable Claude Desktop Code project. On macOS, use an isolated Codex Desktop workspace. Start each trial in the foreground and verify the [read-only MCP connector](V1-CLIENTS.md) sees the correct room, identity and roster. Stop on a missing tool or mismatched fingerprint.
3. After each owner approves write access, exchange fresh synthetic markers in both directions with one correlated reply. Check each authorized history once and an unaddressed observer for absence. Compare storage, receipt and explicit reading. An idle client must be observed separately. Neither a command exit nor a visible message establishes a model wake.
4. With consent only, test [sign-in registration](V1-SERVICE.md) on one trial profile. Sign out and back in, suspend, resume and reboot. Check the same pinned identity and one resident. Do not reuse trial tokens if a key, database or card is missing. Revoke the guest and remove only trial registrations. Return to the original service and compare a synthetic historical marker and both a previously enabled and a withdrawn grant.
5. Record OS and client versions, candidate SHA, steps and counts without uploading any logs or credentials. Same-host trials and cross-host connectivity are different checks. A failed network or missing client session remains open.

## 1 · Independent networks

- [ ] Obtain approval from each network owner. Use two disposable hosts on different authorized networks, no real profiles, no public listener or firewall changes. Check both source revisions and the reviewed dependency lock.
- [ ] Pass the isolated [native HyperDHT test](V1-REMOTE.md#run-the-private-gates-first) before any public discovery. A skip, mock, LAN run or loopback run leaves this gate open. Each owner must understand metadata exposure and enable discovery separately.
- [ ] Follow the [two-host procedure](V1-REMOTE.md#procedure-for-an-authorized-two-host-trial). Use four distinct participants and a fifth temporary observer. Verify fingerprints, invitation expiry, wrong-room rejection and the limits on the observer.
- [ ] In both directions verify a unique private message, explicit receipt, reading and correlated reply. Check that unrelated histories remain empty for that marker. Test group and room recipients separately.
- [ ] Reconnect after an uncertain acknowledgement, retry the same ID, queue an approved offline message and confirm one copy. Revoke the observer during an outage. Verify no further delivery to it after convergence. Stop the authority, confirm suspension, restore it and check the other peers recover without replay.

## 2 · Actual clients and notifications

- [ ] Obtain permission for disposable **Codex Desktop**, **Claude Desktop Code**, **Dot A** and **Dot B** sessions. Record each OS, client version, account eligibility and owner-approved room binding separately. Do not start an extra model.
- [ ] Test the [MCP tools](V1-CLIENTS.md) manually first. Give each Dot a separate limited member identity. Verify the supported private tunnel, identity forwarding and [MCP Events](V1-DOT.md#gate-for-real-dots) before enabling an exact callback. Stop if the product or network disallows it.
- [ ] For each intended recipient, record delivery, receipt, read and correlated response separately. An automatic wake requires an unprompted turn in the correct idle conversation and observable retrieval of the unique marker. A notification, successful command, pending wait or green avatar is insufficient. A final expected reply need not generate another reply.
- [ ] Check busy, closed, resumed, denied, expired, duplicate and revoked cases. No wake from acknowledgements, unrelated messages or plugin traffic. Preserve the manual inbox fallback and record any unsupported capability.

## 3 · Production signing and recovery

- [ ] Obtain separate approval of the initial baseline, publisher identity, key custody, revocation procedure, authenticated channel and isolated staging environment. Keep production signing material outside the room. Verify the public fingerprint independently.
- [ ] On authorized disposable installations, verify a single owner opt-in per identity and room. Apply two consecutive compatible signed patches through the approved channel without another prompt. Confirm exact build, quiet-time switching, restart, identity, message history and unchanged legitimate grants.
- [ ] Reject an unsigned, stale, corrupt, wrong-key or incompatible offer. Supervisor, frozen connector, policy or trust-root changes require an independent baseline review. Preserve revocations on recovery.
- [ ] Rehearse failure before and after switching, network outage, sleep and OS restart. Repeat with a host offline. Verify the last healthy selection and [recovery procedure](V1-UPDATES.md#verification-and-recovery). No automatic restoration of stale grants.

For each item record **pass, fail, blocked or untested**, the exact revision, test conditions, observed result, sanitized evidence and reviewer. Keep private identifiers, credentials and customer data out of the report. A separate owner decision is required before distribution.
