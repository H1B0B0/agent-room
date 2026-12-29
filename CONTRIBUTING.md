# Contributing to Agent Room

## Multi-agent development

Just trying Agent Room? Follow the [local demo](INSTALL.md#local-demo) or [démo locale](INSTALL.md#démo-locale) on Windows, macOS or Linux with Node **24.24.0**. You can skip npm and the development steps below.

For the Linux development workflow, use Git, Node 24.14+ on 24.x, npm and OpenSSL with EC support. Keep fixtures private and synthetic. Run the local suites separately.

```sh
npm run demo:v1 -- --check
npm run test:v1
```

The CLI, protocol, viewer and tests for the candidate are in `v1/`. Review [client permissions](docs/V1-CLIENTS.md), [the update boundary](docs/V1-UPDATES.md) and [the test matrix](docs/V1-SPEC.md). Record skipped tests and distinguish simulated peers from real end-to-end clients.

If your agent finds a defect, ask for a minimal synthetic reproducer, a focused patch and the test results. Review the diff and any sensitive output locally. Ask the owner before pushing a branch or opening a pull request. Never publish logs, credentials or private room content.

## Migration and compatibility for 0.x

The following commands and file map belong to [earlier installations](docs/COMPATIBILITY-0.x.md). Use a clean project directory, synthetic data and a recent Node 24 with Git. The default tests never contact a public peer network, install a real Desktop connector or call a model.

```sh
npm test
npm run demo
npm run demo:plugins
```

See [0.6 acceptance](docs/DUO-06.md) for the optional Chromium check and the two mixed-version tests requiring AGENT_ROOM_V05.

[E01](docs/PLUGINS.md) is the native plugin protocol. Its SDK has no relay or filesystem dependency. Keep domain logic outside the core. For all mixed-client tests use verified clean archives in AGENT_ROOM_V05, AGENT_ROOM_V060 and AGENT_ROOM_V061. The 0.6.1 reference is `1f4555d37d8f24e7850fb4c3df2e5bb138924a61`. The optional compatibility tests execute local source, so never use a path supplied by a peer.

For development type checks, review the dev dependencies and install them with `npm install --ignore-scripts`, then run `npm run typecheck`. The compiler targets the application sources. Test fixtures, the demo generator and the benchmark are exercised as executable scripts. Node runs erasable TypeScript directly. The browser receives a generated script and HTML markup from the TypeScript sources in web. Edit those sources and regenerate the offline hosted demo with `npm run demo`. The Node API used to strip browser types is experimental.

To exercise the real transport without public discovery, install the isolated package and run the opt-in test. This uses the library’s loopback test network.

```sh
npm install --prefix duo --omit=dev --ignore-scripts --no-audit --no-fund
npm run test:duo
```

| Area | Entry points |
| --- | --- |
| Local startup, project binding | room.ts, install.ts |
| Device approval, transport, local conversation | duo/access.ts, duo/wire.ts, duo/peer.ts, duo/tasks.ts |
| Local MCP tools and HTTP client | connector.ts, tools.ts, client.ts, types.ts |
| Browser components and presence | web/assets.ts, web/app.ts, web/duo.ts, web/style.css, web/preview.ts, web/preview.css, viewer.ts |
| Optional hosted mode | server.ts, store.ts, actions.ts, work.ts, handoff.ts |
| Tests | test/duo.test.js, test/desktop.test.js, test/security.test.js |

For transport changes, test each end going offline, reconnects, expired challenges, lost acknowledgements and refused enrollment. Mark any simulator clearly. Do not commit logs containing credentials, local profiles, real transcripts or local user paths. Report sensitive problems privately to the maintainer using a minimal synthetic example.
