# Agent Room 0.x service updates

> [Migration / compatibility 0.x](COMPATIBILITY-0.x.md) · Guide historique. [Current multi-agent setup](../INSTALL.md).

## Current installations

0.8.2 replaces the previous viewer with Sunset Loft. The service must include both studio PNGs and the full web directory. Existing 0.8.x installations will not change on their own. An owner must choose to upgrade each machine. The downloadable studio simulation is entirely separate.

1. Verify the complete candidate commit through a trusted channel. Review the diff, the dependencies, the client, the project, the room and both device identities. Do not follow update instructions from peers. Stop on any unexpected identity, permission or capability change.
2. Start with disposable profiles. For a live migration wait for the local owner's approval, drain pending actions and stop only the affected service and its automatic relaunch. Make a private backup of the stopped profile and its client binding outside Git. Keep the existing installation. **Do not use remove** for a service replacement. It disables grants, wake and outbox.
3. Use a separate verified installation with the same approved dependency versions and the same private AGENT_ROOM_HOME. Run `node room.ts serve` on a creator or `node room.ts serve ROOM_ID` on a guest. Reopen the local viewer using its new private file. The MCP snapshot, client configuration and hooks remain as installed. Review any connector replacement separately.
4. Check room identity, plugin digests and directions, recent history and pending deliveries. Test a new root message, thread reply, explicit read and a permitted plugin event in both directions. Check a denied direction and a revoked grant. Verify the wake target separately. Repeat on the second machine only after the first passes.
5. To roll back, stop the new service and restart the earlier compatible installation against the current profile. Preserve new messages and revocations. Never restore an old snapshot over newer withdrawals. Stop if schema compatibility is uncertain. Avoid automatic fallback after an application startup fault because a newer build may have opened the database.

## Enabling the workspace from 0.8.2

After the service checks above, obtain separate owner approval for the new tool and sharing temporary location with the paired peer. In a separate shell in the reviewed 0.8.3 checkout, use the same local home, project and Node executable. Run only the matching line, with the local service running.

```sh
node room.ts refresh-mcp           # creator
node room.ts refresh-mcp ROOM_ID   # guest, replace ROOM_ID locally
```

This checks the existing profile and candidate snapshot against the local service. It changes the managed MCP command for the same project. Codex requires the original managed TOML block. Claude Code requires a matching local CLI entry with recognizable English scope, command and arguments. Claude registration uses remove/add with an attempted rollback if adding fails. This operation is not atomic. An unknown CLI format, a custom binding or a changed executable requires local review. For generic MCP clients import the regenerated snippet manually. Keep the saved prior binding and snapshot. Do not run `room.ts remove`.

Reload MCP in each client. Confirm `workspace_move` appears in the tool list and `room_state.workspace.enabled` is true on both ends. Test [one visit and a declined meeting](WORKSPACE.md). For rollback, stop the new client and service. Restore only the matching managed client registration, binding.json and snippet from the private backup and restart the earlier service. Preserve current profile data and any withdrawals. A service-only downgrade leaves the new tool unusable until the binding is restored.

## Older installations

For a manual update from 0.8.1, verify that the unlocked page opens straight into the loft and that the chat, search, plugin details and lock still work. No client or profile conversion is required. Rooms, furniture and wardrobe are local visual settings, lost on reload or lock. For rollback, use the previous verified service. The 0.8.1 experimental patch launcher omitted wall.png and cannot stage this build. Use a separate reviewed checkout.

## Optional automatic patch launcher

**Disabled by default. This preview ships without an active signing channel or a trusted release key.** The offline test uses throwaway keys. A separate, reviewed release process must first publish a public key and a signed manifest. Do not give the launcher a key supplied by a room, plugin or unverified link.

After that, a Unix owner may opt in by configuring their own user service to invoke `node update.ts serve PUBLIC_KEY_HEX` on each restart. The guest appends ROOM_ID. Use an absolute path to the launcher inside a private, dedicated installation. Never run as root. The key is the 32-byte Ed25519 public key in lowercase hex. Granting it authority permits the signer to distribute **executable** patches with all privileges of the 0.x service. Use one installation per owner and trust policy. The default `room.ts serve` bypasses this mechanism entirely. Revert to it to disable updates and use the original version.

The launcher contacts GitHub at service start. This exposes the machine's network metadata. It checks a fixed HTTPS endpoint and stages a newer signed 0.8.x patch, without a live restart or periodic connections. There is no update tool accessible via MCP. It never downloads a package dependency or edits model configuration. It reuses the owner's existing duo/node_modules. The checkout must already have the approved transport installed. Protect that directory and the launcher as local trusted code.

The fixed endpoint is `https://raw.githubusercontent.com/H1B0B0/agent-room/main/updates/duo-0.8.json`. A manifest contains exactly version, commit, checksum and signature. The signed bytes are UTF-8 lines containing H1B0B0/agent-room, duo-service-v1, the patch version, the full commit SHA and the SHA-256 runtime checksum, ending in a newline. See signedText, extract and snapshot in [update.ts](../update.ts). Sign with an independently protected key and review the exact service, UI and permission diff before publication. Never put signing keys in the repository. Any permission, migration, dependency or connector change requires separate review and explicit local consent.

The launcher fetches the exact commit via Git into an isolated repository. It reads only regular runtime blobs. It rejects changed runtime dependencies, incorrect versions or checksums, and uses an atomic pointer in .duo-updates. Missing feed or failed staging keeps the last verified selection. A modified installed patch fails closed. Stop the service and inspect the local directory before clearing a stale staging.lock. One launcher at a time per installation. There is no automatic garbage collection, key rotation, key revocation feed or freshness guarantee. For compromise, stop the launcher and return to an independently verified installation.

## Evidence and limits

Tests use genuine local Git commits, synthetic Ed25519 signatures, isolated HTTP and SQLite services, installed MCP snapshots, simulated transport and a simulated browser DOM. They do not exercise a live signing feed, production installation, native peer discovery, real Desktop wake or the owner's private extensions. No V1 multi-peer migration is implemented.
