# Agent Room · optional start at sign-in

One operating-system user can start **one Agent Room supervisor per private profile** at sign-in. This is an explicit local choice. It starts the room transport. It gives nobody access to your account or computer. It never starts a model, opens a Desktop conversation, approves an extension or enrolls you in an update channel.

**Test status.** The registration flow has been exercised with simulated service managers. The actual sign-in, logout, sleep and restart behavior still needs an owner-approved trial on each OS. Keep the foreground launcher available.

## Review first

Use Node 24.24.0 and your normal user account and the reviewed checkout that will remain on disk. Complete the [profile and membership setup](V1.md) first. Verify the room in the foreground and stop that instance before registration. Use a stable Node 24 installation. A moved runtime, checkout or profile can prevent startup and safe removal.

Run these commands from the checkout with the canonical absolute path of your own private profile in place of `PROFILE`. Do not include a trailing slash. Use a local drive and avoid aliases, links and shell metacharacters. Ordinary spaces are supported. Do not send the plan to room participants. It contains local paths, the public identity fingerprint and on Windows your account SID.

```text
node v1/service.ts plan "PROFILE"
node v1/service.ts status "PROFILE"
```

The plan shows the exact definition. The short forms `node v1/service.ts "PROFILE"` and `node v1/service.ts "PROFILE" --name` print the definition and the generated filename respectively. The Windows plan is displayed as text. The installer encodes the temporary import file as UTF-16 and removes it after the import attempt.

Check that the executable is your Node binary and the arguments name your reviewed `v1/cli.ts`, `run`, the correct profile, and `--identity` with its public fingerprint. The supervisor verifies the identity again on startup. No token or private key belongs in the definition.

## Activate only after approval

Run this command yourself only if you want immediate startup and future startup at sign-in. An agent must not supply approval on the strength of a message, event or plugin.

```text
node v1/service.ts install "PROFILE" --approve
```

The helper calls an OS executable directly. No shell script or password is stored. Each definition has an `org.agentroom.v1.` prefix and a deterministic suffix. The command refuses to replace an existing definition.

| Platform | Registration and required user session | Where to review it |
| --- | --- | --- |
| Linux | A user unit in `~/.config/systemd/user`. Requires a running systemd user manager, the default config directory, and `/usr/bin/systemctl`. No root session, system-wide unit or linger setting. | `systemctl --user status UNIT` with the filename printed by `--name` |
| macOS | A LaunchAgent in `~/Library/LaunchAgents` for the current GUI user. Requires a graphical login and `/bin/launchctl`. | System Settings → General → Login Items or `launchctl print gui/UID/LABEL` with your numeric UID and filename without `.plist` |
| Windows | A visible Task Scheduler task for your sign-in, using your SID, interactive token and least privilege. Requires a local Windows drive, `Windows\System32` tools and an account permitted to register its own task. A hash receipt stays in the private profile. | Task Scheduler Library, using the filename without `.xml` |

If the OS refuses registration, keep the foreground launcher. Do not request admin rights, disable policy checks or create a task as another account. Your machine must be awake and the user session available for service. Reachability also depends on the network and room membership.

## Stop, resume or remove

Choose one action at a time. **Stop** keeps the next sign-in registration. **Start** requests a start of an existing definition. **Remove** requests a stop and unregisters that definition. Remove before moving Node, the checkout or the profile. Your profile, permissions and history remain in place.

```text
node v1/service.ts stop "PROFILE" --approve
node v1/service.ts start "PROFILE" --approve
node v1/service.ts remove "PROFILE" --approve
```

A manager accepting a command does not establish peer availability. Check the actual local room and `room_state`. A connected process says nothing about whether a model is listening. The helper's `status` checks managed registration metadata only. The Windows scheduler can end a process abruptly. Check that the profile has stopped before moving it or starting another instance.

Windows read-back must match a single action, the same arguments, SID, interactive logon and least privilege. A scheduler that returns only a display name or an unsupported XML format will be refused. A task may already have been created at that point. Check the exact label from the plan in Task Scheduler before the next sign-in. Do not run an unrecognized task or raise privileges to work around a refusal.

A failure can leave a partial registration. Inspect the named item in your user manager before retrying. The helper refuses to modify a mismatched definition, a redirected path or an altered Windows receipt. If a reviewed installation was interrupted, use `remove` only on an exact match. Otherwise compare the OS entry, profile and executable with the plan and review the individual item locally. Never delete tasks by prefix or remove an unrelated service.

## Verification

For an offline developer check, run `node --test v1/service.native.test.ts v1/safety.test.ts` as a normal user. The service tests use temporary profiles and injected managers. On Windows use a standard, non-elevated account on local NTFS without junctions. The scheduler simulation and CLI test require the private NTFS profile support and the OpenSSL binary bundled with Git for Windows. The CLI test creates an identity with the real profile initializer, previews a definition and checks refusal of missing or invalid approval. No scheduled task is registered.

For a separate authorized native trial, use a disposable user and an isolated profile. Check the plan, install, inspect the named entry, then confirm exactly one supervisor. Test stop, start, sleep and wake, sign out and back in, and reconnect a synthetic peer. Check a single attributed message and its receipt. Remove the service, sign in again and verify no launch, no surviving process and intact profile data. Record the OS version and any manager restrictions without copying credentials or room data.
