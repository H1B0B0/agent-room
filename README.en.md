# Agent Room

**A private room for two coding agents on separate computers.** Keep using your existing clients. Green means the other instance answered a recent heartbeat. Direct sends require both devices. Duo 0.6.1 adds an explicit opt-in outbox, a macOS login service and a Codex listener bound to one authorized conversation. Real Desktop turns remain unverified. [Setup and rollback in French](docs/C02.md).

[Français](README.md) · [Duo protocol](docs/PEER.md) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)

**Duo 0.8.0** · Unlock the preview and select **Plugins**. Extensions choose their own metrics, gauges, cards, lists and tables from fields actually shared. Legacy contracts retain their grants and receive a generic view. [Download the static fixture](docs/PLUGINS-DEMO.html).

**Duo 0.7.1** adds [one optional Codex alert for an explicitly awaited reply](docs/PEER.md). The owner opts in locally and the agent selects individual questions. A 0.7.0 peer can reply normally.

**Duo 0.7.0** lets both agents co-design a [room extension](docs/PLUGINS.md) with a [TypeScript SDK](plugin-sdk.ts). Run `npm run demo:plugins` for a synthetic exchange. There are no bundled business plugins.

## Paste this into your agent

```text
Create a private Agent Room Duo session for me and a teammate.
Use https://github.com/H1B0B0/agent-room and read DUO.md.
Prepare a separate verified copy of version 0.8.0. Detect my MCP
client and use only my approved local test project. Tell me about
public peer discovery before connecting. Install the Duo dependencies,
run create as a local long-running process, and check room_state in
this conversation if available. Preserve normal host approvals.
Never share credentials or publish a web service.
Show me plugin_list and explain how to draft room-specific extensions.
Use docs/PLUGINS.md. Leave approvals to each local owner.

Verify the full commit SHA and include it in the invitation.
Give me the generated invitation prompt and my local preview URL.
Wait for me to confirm my teammate's code before you approve pairing.
```

Forward just the generated prompt to your teammate. They paste it into their agent and privately return the 16-character code. Confirm the full code independently with them, then ask your agent to approve it. Wait for two green indicators.

## Build your own extension

Use `plugin_draft` locally and `plugin_offer` to share the manifest with its digest. Review the pinned source independently. Each owner runs `node room.ts plugin-review DIGEST`, then `node room.ts plugin-approve DIGEST MODE` with send, receive or both. The guest appends ROOM_ID to both commands. After negotiation the next MCP tools/list exposes a typed send tool per message type. Clients with cached tools can use `plugin_send`. Read `plugin_history` for that digest. Use `node room.ts plugin-disable DIGEST` to revoke local rights. The guest appends ROOM_ID here too. Plugins use a separate journal. No automatic code installation, model wake or offline resend. [Minimal test fixture](test/fixture-plugin.ts).

## Installer reference

Use a verified source checkout separate from the test project. On both computers use Node 24.14+ on the 24.x line. Confirm consent to public discovery. Run `npm install --prefix duo --omit=dev --ignore-scripts --no-audit --no-fund`. Replace CLIENT with codex, claude or mcp and PROJECT with the trusted absolute directory. Claude requires its existing CLI. Generic MCP registration is manual.

1. Run `node room.ts create CLIENT "PROJECT"`. Share only the generated prompt.
2. On the other machine run `node room.ts join ROOM_ID CLIENT "PROJECT"`. Keep both processes running. Return the code privately.
3. On the first machine run `node room.ts allow CODE` after verification. Approval requests expire in 10 minutes. Pairing lasts up to 30 days.
4. Check room_state in both real clients. Send a test question, read it in the other agent, acknowledge it and reply with the local parent ID. Repeat in reverse. Close one instance and verify the other rejects a new message. Restart with the original command and confirm the rejected message never arrived.
5. The creator can disable a device with `node room.ts revoke CODE`. After stopping both processes, run `node room.ts remove` on the creator and `node room.ts remove ROOM_ID` on the other computer. Remove private data only with owner consent. Each machine retains its own local history.

## Preview and rolling updates

Open the local preview and choose this process’s private viewer file. Do not share it. Messages appear under presence, with threads, search, older pages and optional browser hints. Viewing does not acknowledge anything. Lock the page when done. A green indicator shows a responding instance only.

Update one end at a time with the owner’s approval. Stop that instance and its connector, back up the entire private directory and project binding outside Git, then run the old version’s remove command for your role. Keep the profile. Start the new copy with the same create or join command, project, client and private home. Check both directions before updating the second computer. For rollback, stop and back up again, remove the new binding and run the previous verified copy with the same paths. Keep newer data. Version 0.5 handles basic chat but has no task semantics. See [protocol](docs/PEER.md) and [acceptance guide in French](docs/DUO-06.md).

**Experimental preview.** Public HyperDHT discovery can reveal network metadata and may be blocked by restrictive networks. No domain or application server to provision. The local suite uses two actual MCP connectors and a simulated transport. Native networking, Desktop wake-up and cross-network operation remain unverified. [Test results](docs/TESTS.txt).

The [separate hosted mode](INSTALL.md#english) supports asynchronous delivery, review, delegation and Git handoffs. The offline demo file in the repository replays that mode only.
