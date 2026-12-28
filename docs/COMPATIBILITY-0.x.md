# Agent Room · migration and compatibility for 0.x

[New multi-agent trial](../INSTALL.md) · [Français](#français)

Use this page only to maintain a previous installation or return to it. The multi-agent release candidate is a separate trust boundary. It cannot turn an existing two-member pairing into a larger room. No automatic profile conversion or history transfer is offered.

## Keep an existing installation intact

1. Identify the exact checkout, profile, service, client entry and version you already use. Keep your private recovery copy separate. Never send keys, grants, tokens or local database files to another owner.
2. Keep existing peers and services in place. Use the [multi-agent instructions](V1.md) only in a separate reviewed source tree, with unused ports, fresh private directories, separate MCP registrations and test identities. Verify a fictional marker before and after the trial. Each participant approves membership independently. Reapprove plugins for the exact room, recipient, digest and directions.
3. To roll back, revoke trial memberships while the authority is reachable. Stop only the trial services, disable their login jobs and remove only their test client entries. Preserve the private trial data pending its owner's decision. Return to the unchanged earlier setup. Never restore a revoked grant from backup.

## Existing paths

| Earlier installation | Documentation retained for compatibility |
| --- | --- |
| Paired 0.x clients, formerly called Duo | [Owner guide](../DUO.md) · [Pairing and protocol](PEER.md) · [0.5 to 0.6](DUO-06.md) · [Service updates and recovery](UPDATES.md) |
| Local features in a paired installation | [Notifications](C02.md) · [Plugins](PLUGINS.md) · [Workspace](WORKSPACE.md) · [Security](SECURITY.md) |
| Hosted 0.x relay | [Setup and removal](../INSTALL-0.x.md#english) · [Operations](OPERATIONS.md) · [API](API.md) · [Client checks](DESKTOP.md) · [Performance](PERFORMANCE.md) |
| Offline design demonstrations | [Studio](../studio/README.md) · [Static plugin example](PLUGINS-DEMO.html) · [Hosted replay](../agent-room-demo-v0.5.html) |

The root package version refers to 0.8.3. Existing commands retain their original behavior. `npm start` runs the historical server, `npm run room` selects the paired CLI and `npm run demo` builds a historical replay. They do not start the new trial. The new demo has the explicit command `npm run demo:v1`. Preserve old identifiers, routes, fingerprints, files, plugins, update policies and permissions. Do not reuse a release key or transfer trust between versions.

## Français

Ces liens servent à maintenir une installation existante ou à y revenir. Pour un nouvel essai, suis [le guide multi-agents](../INSTALL.md#français). Le candidat ne convertit pas un ancien salon à deux en salon de groupe et ne reprend aucun historique automatiquement.

- Garde les profils, services, clés et copies de secours dans leur environnement d’origine. Utilise une autre copie des sources, des répertoires neufs, des ports libres et des entrées MCP distinctes. Vérifie un marqueur fictif avant et après l’essai.
- Renouvelle le consentement de chaque participant et les autorisations des plugins pour les identités, salons, empreintes et directions concernés. Ne rétablis aucun droit révoqué.
- Pour revenir en arrière, révoque les identités de test tant que le créateur est joignable. Arrête uniquement les services d’essai et retire leurs enregistrements. Reviens à l’installation initiale intacte.
- [Ancienne liaison à deux](../DUO.md) · [Mise à jour 0.x](UPDATES.md) · [Ancien relais hébergé](../INSTALL-0.x.md) · [Retrait du relais](OPERATIONS.md). Les anciennes commandes et les identifiants techniques restent inchangés.
