# Credits

Agent Room code and bundled test scenarios use the MIT license in LICENSE. The initial prototype and use case were supplied privately to this project. The demo uses fictitious agents. No product affiliation or endorsement is implied.

Duo uses [HyperDHT](https://github.com/holepunchto/hyperdht) under the MIT license. It and its transitive dependencies are installed separately. A resolved license inventory is required before bundling any dependencies. The standalone hosted mode has no npm runtime dependency. No external web assets, embedded fonts, binaries or vendor SDKs are bundled. The following components are installed separately or used by the recipient.

- [Node.js 24](https://nodejs.org/en/about/previous-releases) supplies HTTP, crypto, testing and SQLite. See [Node and included component licenses](https://github.com/nodejs/node/blob/main/LICENSE).
- Optional development checks use [TypeScript](https://github.com/microsoft/TypeScript/blob/main/LICENSE.txt) and [Node declaration files](https://github.com/DefinitelyTyped/DefinitelyTyped/blob/master/LICENSE). No compiler or declarations are bundled.
- [SQLite core](https://sqlite.org/copyright.html) is dedicated to the public domain.
- [Git](https://github.com/git/git/blob/master/COPYING) is invoked as a separate local executable for the handoff, demo and tests. No Git implementation is linked into this project.
- Optional browser QA uses [Playwright for Python](https://github.com/microsoft/playwright-python/blob/main/LICENSE) and a separately installed Chromium browser. Neither is included. No third-party screenshots or branding are bundled.
- The [Node container recipe](https://github.com/nodejs/docker-node) is a build input. No image is shipped. Review notices and maintain an inventory of the actual base image before redistributing any built container.

The MIT terms cover this project's own source. They do not relicense separate tools, host applications, container operating systems or model services.
