# Optional V1 service updates

**Preview only.** There is no production signing key or release in this test. Leave automatic updates disabled. An approved V1 checkout can run locally without any update connection, package installation or GitHub credential. The V1 release identifier is in `v1/package.json`. The root package remains separate.

## RC5 initial trust review

RC3 and RC4 were private trials. RC5 is a fresh candidate for an initial baseline. Do not install it through an existing consent, import a live profile or enroll a production key. No signature or channel authorization accompanies this kit.

* From RC3 to RC4, seven of the 22 service paths changed. Two of the eleven protected sources differ. The return type `:Promise<Buffer>` on `download` in `v1/updates.ts` disappears during transformation but changes the original bytes. The `serverInfo.version` string in `v1/mcp.ts` survives transformation. Either difference alone requires rejection. The other five paths are the package version and four UI files.
* From RC4 to RC5 only the package version and protected MCP connector version change in the service inventory. The supervisor and its exact-byte test remain unchanged. The RC4 supervisor must also refuse RC5. The earlier RC4 test called its synthetic version-only offer “RC5”. Its content differs from this candidate.
* Normal signed service patches keep all eleven frozen sources, including the reviewed connector version, unchanged. Bump the service version in `v1/package.json`. Use the service's authenticated `state.version` to inspect the running patch. The installed MCP connector identifies its own baseline. A single owner opt-in to the independently verified key covers successive compatible patches for that identity and room while the supervisor runs. No routine per-version approval is required.
* For an exceptional change of root, verifier, connector or policy, stop automatic checks, preserve the last known good installation and private recovery copy, review the source and authority fingerprint through an independent channel, then test a separate baseline and rollback with disposable data. Require a new explicit local owner decision. Never learn a new root from an update, message or invitation. A valid signature alone cannot bypass frozen files. Do not restore revoked grants from a backup.

**Bundled tests.** The seven tests in `v1/updates.test.ts` target edits to three protected paths by name, `profile.ts`, `mcp.ts` and `updates.ts`. They also cover two successive version-only offers after one approval, tampering, restart, rollback and twelve supervised profiles. The [review kit](V1-RC5.md) separately tests **three historical transitions** with their original supervisors. RC3 to RC4, RC3 to RC5 and RC4 to RC5 were all refused.

**Independent supplement.** The external RC5 review ran `checked-policy.mjs` separately from the kit. It changed one protected file at a time. All **11 of 11** individually signed offers were refused before selection or backup. Two subsequent compatible offers changed the package version and a permitted CSS comment. Both were installed with the same approval, identity and room. The supplemental script belongs to the independent QA archive. All these tests use ephemeral signing keys and an injected local source. The [production gate](V1-READINESS.md) remains open.

## RC4 review boundary

The RC4 annotation in `v1/updates.ts` is erased at runtime. The frozen-file gate compares source bytes. The MCP version string also changes in a frozen file. A previous supervisor must refuse this transition through the automatic patch channel. Keep its profile and enrollment intact, use a separately reviewed checkout and fresh test identities, and verify any new trust choice independently. No publisher key or authorized update accompanies the review bundle.

## RC3 review boundary

The isometric candidate requires a new reviewed baseline and fresh test profiles. The service inventory replaces room bitmaps with `v1/world.ts`, `ui/floor.ts` and `ui/isometric.ts`. The geometry and coordination validators are frozen across automatic patches. Do not enroll older profiles in this baseline, reuse an old authorization or exchange migration instructions through the room. Return to the earlier checkout with its original profiles for rollback. The RC3 tests use disposable publisher keys only.

## RC2 review boundary

RC2 changes the immutable service manifest and adds a frozen `v1/noise.ts` adapter. Use a separately reviewed checkout and fresh test profiles. RC1 cannot silently take this change via its existing patch contract. Keep RC1 and 0.x profiles intact for rollback. On the new baseline, signed service candidates resolve optional HyperDHT solely from the reviewed checkout. Dependency files are outside the signed service snapshot. Review their installation separately. The standalone Dot adapter also stays in that checkout and requires its own review, activation and restart. Neither public discovery nor event delivery is enabled by a service patch.

## Owner controls

From the reviewed checkout, after creating or joining a test room, use one service per profile. Substitute an absolute private profile directory for `$PROFILE`. Run these commands only as that profile's local owner.

```sh
node v1/cli.ts run "$PROFILE"
```

This starts a foreground supervisor and one local peer. It defaults to no network checks for updates. Use Ctrl+C or SIGTERM to stop it. For login or reboot persistence, the owner must separately arrange their OS service manager to run this exact command with absolute paths. The supervisor alone does not install a login job. Never run a second service for that profile. Plain `serve` runs the checkout directly and ignores the supervisor's installed selection.

**Future opt-in.** Only after independently verifying a trusted publisher's Ed25519 public key, an owner could use the following command. A public key is 64 lowercase hex characters encoding 32 raw bytes. A valid signature authorizes executable service code with the owner's local privileges. Keep the reviewed baseline, policy folder and profile inaccessible to untrusted processes. Do not pin keys from chat, invitations, manifests or plugin proposals.

```sh
node v1/cli.ts updates "$PROFILE" "$VERIFIED_PUBLIC_KEY_HEX" --approve
```

Stop further update checks with the following command. This leaves the running version selected. Replacing a publisher key requires another explicit local approval. The new key governs future updates. It does not revoke an already installed build.

```sh
node v1/cli.ts updates "$PROFILE" off --approve
node v1/client.ts --profile "$PROFILE" state </dev/null
```

Inspect the state version and the private `service-updates/selection.json` (created on a switch). The service token, viewer token, TLS identity, room roster, grant store and message history remain in the existing private profile. The updater never edits a client's MCP registration, installs dependencies, imports 0.x profiles or changes existing grants. The offer, public key and code paths cannot be configured through MCP, the viewer, a plugin or peer traffic.

## Verification and recovery

1. Consent in `updates.json` binds a public key to the local member ID and room ID. A compatible unmodified database has SQLite user version 0. One SQLite lock per profile prevents two supervisors. Local files must be protected by the operating system. A compromised owner account is outside this trust boundary.
2. With consent, fetch the fixed [repository](https://github.com/H1B0B0/agent-room) path `main/updates/v1.json` via raw.githubusercontent.com on startup and every six hours. Refuse redirects, oversize replies, timeouts and missing or invalid signatures. Back off from one minute up to six hours on errors. Requests disclose normal HTTPS metadata such as the host IP. No keys or room details are sent.
3. Verify the signed project, channel, version, exact Git commit and tree checksum. Only newer 1.0.x releases or numbered release candidates qualify. The trusted baseline determines every file path. Fetch individual regular files from that precise commit. Reject any tree mismatch, extra staged paths or symlinks. Package metadata other than the version and the permission, storage, CLI, adapter, SDK, type and updater modules must match the reviewed baseline byte for byte (package comparison uses parsed values). Review changes to those contracts as a new baseline.
4. Check local authenticated health and idle state before staging and again after a five-second quiet delay. A busy service defers the check. This samples service activity, not human or model availability. A restart can interrupt outstanding reads. Persist an anti-replay floor before switching, stop the child and make a private SQLite `VACUUM INTO` copy with `quick_check`. The backup includes private history. Protect it like the original profile.
5. Launch the verified candidate with IPC and require authenticated health for the exact identity, room and version. Select it by atomic rename only after success. Recheck signatures and staged bytes on restart. On candidate failure, restore the previous **binary** and disable checks. An interruption before selection leaves the earlier choice and the new version floor. New messages, newer revocations and permission decisions remain in the live database. No automatic database restoration occurs.
6. For manual recovery, disable checks, stop `run`, retain the private directory and inspect the failure. An owner can explicitly run the reviewed compatible baseline via `node v1/cli.ts serve "$PROFILE"`. This bypasses the selected build for that invocation only. Keep the floor and do not overwrite the database with a stale backup. If identity, schema, integrity or signer trust is in doubt, isolate the service for manual review. No automatic rescue is promised when both binaries fail.

## Signed artifact contract

The JSON object contains exactly `version`, `commit` (40 lowercase hex), `checksum` (64 lowercase hex) and `signature` (128 lowercase hex). The Ed25519 signature covers these UTF-8 lines with a final LF. Substitute actual values for the last three lines.

```text
H1B0B0/agent-room
v1-service/1
VERSION
COMMIT
CHECKSUM
```

Use `signedText`, `releaseFiles` and `snapshot` from the trusted bootstrap in `v1/updates.ts`. The checksum is SHA-256 of compact JSON containing sorted relative paths paired with the lowercase SHA-256 of each file's exact bytes. There is no embedded signer or automatic publication tool. The 0.8.4 proposal uses a separate channel and trust policy. The shared principles are explicit opt-in, immutable service selection, idle checks, backup and binary recovery. V1 never reads the [0.x policy](COMPATIBILITY-0.x.md) or installs a 0.x build.

## Evidence and limits

```sh
node --test v1/updates.test.ts
```

The test generates ephemeral signing keys and an in-memory substitute for the fixed HTTPS source. It exercises the real verification path and local peer subprocesses. Negative tests cover malformed or unsigned releases, wrong signer, altered metadata, incompatible version or database, corrupt bytes, changed permission code, missing approval, concurrent supervisors and failed candidate startup. Twelve independent profiles use accelerated checks on one loopback network. The first synthetic feed request fails before the retry succeeds. The peers exchange a question and correlated reply across the restart. A supervised peer goes offline, restarts from its verified build and receives a queued message once. A consent file copied from a different identity triggers zero update requests. The test checks identities, stored history, a directional grant and a revoked grant. A modified active build triggers rollback on restart while maintaining later revocations and replies.

No live publisher, production artifact, public release, Internet delivery, actual OS reboot, physical power loss, second host, Desktop session or real Dot account was used. The tests do not establish continuous availability during a simultaneous restart. The hosted channel, OS persistence and operational key management require separate validation.

## En français

Les mises à jour restent désactivées par défaut. `run` supervise un seul profil V1 déjà créé en local. Le démarrage automatique de l’OS reste à configurer séparément. Aucun éditeur réel n’a été validé. Seul le propriétaire peut approuver une clé publique vérifiée par un canal indépendant. Utiliser `updates "$PROFILE" off --approve` pour arrêter les vérifications. En cas d’échec le service revient au binaire précédent et garde la base actuelle, avec les messages et révocations intervenus depuis la sauvegarde. Les signatures et profils des tests sont fictifs. Le kit cible trois fichiers protégés et vérifie séparément trois transitions historiques. La recette indépendante a testé les onze fichiers protégés un par un. Les onze modifications ont été refusées.
