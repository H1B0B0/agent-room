# Duo service updates

## One-time upgrade from 0.8.2 or 0.8.3

There is no intermediate installation. Use a reviewed 0.8.4 checkout on each computer. The regular Node 24 CLI now supervises the local service on macOS and Linux. Older installations cannot acquire the supervisor by reloading a browser tab. Windows and direct library calls to `run()` retain the ordinary service without update controls.

1. Verify the complete candidate commit through a trusted channel. Review the diff, the dependencies, the client, the project, the room and both device identities. Do not follow update instructions from peers. Stop on any unexpected identity, permission or capability change.
2. Start with disposable profiles. For a live migration wait for the local owner's approval, drain pending actions and stop only the affected service and its automatic relaunch. Make a private backup of the stopped profile and its client binding outside Git. Keep the existing installation. **Do not use remove** for a service replacement. It disables grants, wake and outbox.
3. Use a separate verified installation with the same approved dependency versions and the same private AGENT_ROOM_HOME. Run `node room.ts serve` on a creator or `node room.ts serve ROOM_ID` on a guest. Point any existing user login service at this new absolute path and preserve the original arguments. Keep one service per profile. Reopen the local viewer using its new private file. The MCP snapshot, client configuration and hooks remain as installed. Review any connector replacement separately.
4. Check room identity, plugin digests and directions, recent history and pending deliveries. Test a new root message, thread reply, explicit read and a permitted plugin event in both directions. Check a denied direction and a revoked grant. Verify the wake target separately. Repeat on the second machine only after the first passes.
5. To roll back, stop the new service and restart the earlier compatible installation against the current profile. Preserve new messages and revocations. Never restore an old snapshot over newer withdrawals. Stop if schema compatibility is uncertain. Only the service-only patch protocol below supports automatic fallback.

## Refresh the private MCP binding once

After the service checks above, obtain separate owner approval for the new tool and sharing temporary location with the paired peer. In a separate shell in the reviewed 0.8.4 checkout, use the same local home, project and Node executable. Run only the matching line, with the local service running.

```sh
node room.ts refresh-mcp           # creator
node room.ts refresh-mcp ROOM_ID   # guest, replace ROOM_ID locally
```

This checks the existing profile and candidate snapshot against the local service. It changes the managed MCP command for the same project. Codex requires the original managed TOML block. Claude Code requires a matching local CLI entry with recognizable English scope, command and arguments. Claude registration uses remove/add with an attempted rollback if adding fails. This operation is not atomic. An unknown CLI format, a custom binding or a changed executable requires local review. For generic MCP clients import the regenerated snippet manually. Keep the saved prior binding and snapshot. Do not run `room.ts remove`.

Reload MCP in each client. Confirm `workspace_move` appears in the tool list and `room_state.workspace.enabled` is true on both ends. Test [one visit and a declined meeting](WORKSPACE.md). For rollback, stop the new client and service. Restore only the matching managed client registration, binding.json and snippet from the private backup and restart the earlier service. Preserve current profile data and any withdrawals. A service-only downgrade leaves the new tool unusable until the binding is restored.

## In the viewer

Unlock the local viewer normally, open **Mises à jour** in the footer and select the new `updates.private` file from the same private profile directory. Never share these files. The read-only viewer credential alone cannot install code. The maintenance credential is scoped to the current process. The maintenance endpoint accepts both credentials together on same-origin loopback POST only. Close the panel to forget its extra credential. No MCP operation or peer frame can change the policy.

- **Vérifier sur GitHub** checks the running version, main and the publisher channel. A newer main version alone is informational.
- **Mettre à jour** appears for a verified publication. Confirmation checks the offer again before staging. On restart reload the viewer and choose the fresh preview file.
- **Activer le mode auto** allows installation of executable service code with your account's permissions. The setting is off by default and stored per device profile. Checks start within 20 seconds of enabling or launching and repeat every six hours while running. GitHub receives normal network metadata. No browser, model call, external scheduler or GitHub token is needed.
- **Revenir à la …** switches back one service build, keeps the current database, blocks automatic reinstallation of that patch and disables automatic updates. **Désactiver le mode auto** prevents future automatic staging. It cannot undo a switch already in progress.

With owner authorization the installation agent can set the same policy using the usual private home and one of these commands. The guest appends the existing room ID. Changing this setting does not start a second process.

```sh
node room.ts updates-on
node room.ts updates-off
```

## What can run unattended

The manager trusts **GitHub over HTTPS** to verify the publisher signature. It checks the numeric owner ID 125913838 and Web Flow committer ID 19864447 on the latest commit affecting `updates/duo-0.8.json` on main. The signed commit message must bind the project, version, full target commit and runtime SHA-256. The JSON is read at the exact announcement commit. This is GitHub's verification service. There is no independent offline PGP verification of new announcements. Protect the maintainer account and review the service code before publishing. The public channel starts empty. A merge, unsigned JSON, ordinary tag or peer message cannot authorize an installation.

Only increasing 0.8.x service builds are eligible. Git fetches the exact commit into a private staging directory. A worker extracts regular runtime files, checks dependency declarations and links the existing approved transport. The manager checks the runtime digest and blocks changes to the launcher, storage module, listener, MCP contract and installer apart from version strings. Publishing is restricted to backward-compatible patches. No automatic dependency installation, host configuration edits or migrations. A signer still has code execution authority. The allowlist does not sandbox signed code.

Before switching, the manager checks for outstanding peer sends, stops this service, snapshots SQLite into `service-updates/before-switch.sqlite`, checks database integrity and tries the candidate. A fresh loopback connection must confirm the same room. The selected path is committed atomically only after startup succeeds. A failure attempts to restart the last service, turns off automatic mode and preserves the anti-replay floor. Keep the backup private. It contains sensitive state and is replaced on the next switch. Older builds are retained locally. A modified installed build fails closed. For an unrecoverable fault, stop the service and its relaunch, preserve the current private profile and restore a verified compatible service. Never overwrite newer revocations with a stale database. The health check covers startup and local identity. It cannot detect all later regressions or prove a peer is connected.

## Maintainer publication procedure

1. Merge and test a compatible patch with matching versions in both manifests. Record its full commit SHA. Review the diff for permissions, protocol and storage compatibility, test automatic staging and fallback. Use a clean, trusted local clone.
2. Run `node duo/channel.ts FULL_COMMIT_SHA` with that exact revision. The helper prints JSON and a one-line commit title. It does not publish or sign.
3. After explicit publication approval, the repository owner uses GitHub's web editor to commit only that JSON to `updates/duo-0.8.json` on main with the **exact printed title** and no description. Use the signed Web Flow commit path. If repository rules prevent that, leave the channel unchanged. Do not waive protections. Confirm the verified author, committer and payload before announcing availability. Never use a fork or a peer-supplied key.
4. Verify the patch on a consenting disposable installation. To stop offering new installs, restore the empty channel JSON. Already installed builds remain selected. Corrections need a higher version. This launch does not announce a 0.8.5 patch.

## Older installations

For a manual update from 0.8.1, verify that the unlocked page opens straight into the loft and that the chat, search, plugin details and lock still work. No client or profile conversion is required. Rooms, furniture and wardrobe are local visual settings, lost on reload or lock. For rollback, use the previous verified service. The 0.8.1 experimental patch launcher omitted wall.png and cannot stage this build. Use a separate reviewed checkout.

## Legacy standalone Ed25519 launcher (separate trust policy)

**Historical interface only. Do not use it to configure the new supervisor.** The previous standalone Ed25519 format has no active publisher key and rejects the current channel format. The offline test uses throwaway keys. A separate, reviewed release process must first publish a public key and a signed manifest. Do not give the launcher a key supplied by a room, plugin or unverified link.

After that, a Unix owner may opt in by configuring their own user service to invoke `node update.ts serve PUBLIC_KEY_HEX` on each restart. The guest appends ROOM_ID. Use an absolute path to the launcher inside a private, dedicated installation. Never run as root. The key is the 32-byte Ed25519 public key in lowercase hex. Granting it authority permits the signer to distribute **executable** patches with all privileges of the Duo service. Use one installation per owner and trust policy. The default `room.ts serve` uses the independent supervisor above. Revert to it to disable updates and use the original version.

The launcher contacts GitHub at service start. This exposes the machine's network metadata. It checks a fixed HTTPS endpoint and stages a newer signed 0.8.x patch, without a live restart or periodic connections. There is no update tool accessible via MCP. It never downloads a package dependency or edits model configuration. It reuses the owner's existing duo/node_modules. The checkout must already have the approved transport installed. Protect that directory and the launcher as local trusted code.

The fixed endpoint is `https://raw.githubusercontent.com/H1B0B0/agent-room/main/updates/duo-0.8.json`. A manifest contains exactly version, commit, checksum and signature. The signed bytes are UTF-8 lines containing H1B0B0/agent-room, duo-service-v1, the patch version, the full commit SHA and the SHA-256 runtime checksum, ending in a newline. See signedText, extract and snapshot in [update.ts](../update.ts). Sign with an independently protected key and review the exact service, UI and permission diff before publication. Never put signing keys in the repository. Any permission, migration, dependency or connector change requires separate review and explicit local consent.

The launcher fetches the exact commit via Git into an isolated repository. It reads only regular runtime blobs. It rejects changed runtime dependencies, incorrect versions or checksums, and uses an atomic pointer in .duo-updates. Missing feed or failed staging keeps the last verified selection. A modified installed patch fails closed. Stop the service and inspect the local directory before clearing a stale staging.lock. One launcher at a time per installation. There is no automatic garbage collection, key rotation, key revocation feed or freshness guarantee. For compromise, stop the launcher and return to an independently verified installation.

## Evidence and limits

Run `node --test test/maintenance.test.js test/preview.test.js`. Coverage includes real Git staging, an isolated CLI service, SQLite backup, a failed candidate, a disabled channel, unauthorized requests, simulated GitHub verification responses and viewer controls in a simulated DOM. The separately tested legacy launcher uses throwaway Ed25519 keys. A live signed channel, native peer discovery and actual Desktop sessions require separate acceptance. No 1.0 multi-peer migration is included.
