# Direct UDP after admission · experimental

[One physical trial / recette en français](#recette-physique-unique) · [Signed contacts](V1-PAIR.md) · [Operator](V1-RELAY.md) · [Existing transports](V1-WAN.md)

**Starting without a relay?** Use [a signed offer and answer](V1-MEET.md) to try direct UDP during admission. The procedure below starts from an existing relay connection.

Two people on different networks can try upgrading an authenticated relay link to direct UDP. Use **new test profiles** from the same reviewed checkout. No production support claim, automatic enrollment or upgrade of an installed profile. The local trial still needs only Node and OpenSSL.

## What this solves

When a direct TCP route already works, keep it. When neither participant can accept TCP, both dial an independently approved relay. This experiment uses **that existing end-to-end TLS stream** for admission and short-lived ICE signaling. A successful upgrade takes the relay out of the message path for that connection. The operator still learns that a pair connected, its addresses, timing and volume. A failed check keeps the authenticated route available. A lost direct path can redial an approved direct or relay route. Keep the admission authority available.

This upgrade path needs the relay at bootstrap and after a reconnect. For NAT discovery, each owner must choose a reachable IPv4 STUN server and verify the **other** participant's expected public IPv4 address separately. No public defaults. The discovery server sees the querying address, UDP port and times. A change to another public IP requires new consent. Blocked UDP, a restrictive mapping, a port outside the approved range, or a CGNAT may leave the pair on relay. A timeout cannot identify the type of NAT. There is no TURN service, mDNS, DNS lookup, automatic port mapping, public listener or required provider. The UDP check does open a temporary socket on the specified interface.

## How the upgrade works

1. Both owners review a relay path with [signed contacts](V1-PAIR.md). The local `ice` command requires the existing room, identity, peer and route generation. Preview stores one expiring confirmation digest. Approval consumes that preview. Another preview, withdrawal, a changed invitation or a roster revision invalidates a pending review. Replacing a route policy invalidates **all** previous ICE grants tied to it. Stop, finish pairing all links, then enable selected links.
2. After both sides have a valid roster lease on their pinned relay connection, the peers exchange fresh nonces in the encrypted sync. A TLS exporter binds the handshake to this connection, room and both identities. Only matching opt-ins can launch a local worker. One offer per side is accepted, within a 30-second window on both monotonic and wall clocks. An identical resend has no effect. A changed candidate or nonce aborts that attempt.
3. The optional local Python helper uses [libnice](https://libnice.freedesktop.org/libnice/NiceAgent.html) for ICE, STUN and reliable ordered PseudoTCP. It binds only loopback, disables UPnP and ICE-TCP before gathering and accepts no remote SDP. A Node UDP adapter forwards discovery only to the selected endpoint, matching the transaction and source. It then switches the same socket to one approved IP and a single negotiated port. It rejects address changes, private and special destinations, redirects and new peer-reflexive targets. Only the isolated test suite enables the loopback exception with local-only carriers. Packet and time budgets limit traffic.
4. The resulting stream is untrusted. A **new pinned TLS 1.3 handshake** and a mutual readiness byte precede replacement of the original stream. Agents resynchronize via the normal roster, receipts and outbox logic. A short drain interval protects the handover. No invitation, message, credential, command or plugin executes through a signaling frame.
5. One failed negotiation leaves the carrier in place. A future carrier can try again after a two-minute cooldown. A change to the running service's authorization closes only the affected ICE path, subject to the transport tick. Bytes already sent cannot be recalled. Check the private owner CLI for path and diagnostic status. The API and viewer stay on loopback.

## Runtime choices and checks

The helper is source code shipped with the reviewed baseline. The optional Python interpreter, libnice and their dependencies are **system software**. Their installation and maintenance are separate owner decisions. Agent Room downloads none of them. Review the local source, trust the OS packages independently and keep them out of user-writable project folders. The profile binds its grant to the selected interpreter, library and helper paths and file digests. Review again after upgrades. System transitive dependencies are outside this check. No third-party binaries are redistributed here.

| Choice | Fit for this trial |
| --- | --- |
| libnice + system Python 3 | One C ABI and a small adapter with an ordered byte stream. Linux, Homebrew and native Windows packages exist. Carries separate GLib dependencies and a worker process per active link. Check exact package notices, including LGPL or MPL terms. |
| WebRTC DataChannel / libdatachannel | Reliable ordered channels and native packages. Adds SCTP, DTLS and signaling complexity. Requires equivalent control of every network destination. |
| Pion ICE | Viable Go option with interface filters and a virtual network lab. ICE alone supplies datagrams. A reviewed reliable transport plus per-OS builds and dependency verification would be required. |

Use native Python 3.11+ and a matching architecture. Examples of system package locations are [Ubuntu libnice10](https://packages.ubuntu.com/noble/libnice10), [Homebrew](https://formulae.brew.sh/formula/libnice) and [Windows x64 UCRT64](https://packages.msys2.org/packages/mingw-w64-ucrt-x86_64-libnice). Windows runs native `python.exe` and `node.exe`. It needs the matching DLLs next to libnice. No WSL or shell emulation for the agents. If the runtime is unavailable, leave the upgrade off.

```powershell
$env:AGENT_ROOM_PYTHON = (Get-Command python.exe).Source
$env:AGENT_ROOM_NICE_PATH = 'C:\msys64\ucrt64\bin\libnice-10.dll'
& $env:AGENT_ROOM_PYTHON -I -B v1/ice_worker.py --check
```

```sh
export AGENT_ROOM_PYTHON="$(command -v python3)"
# Choose one line for your actual system library.
export AGENT_ROOM_NICE_PATH="$(brew --prefix libnice)/lib/libnice.10.dylib"  # macOS
# export AGENT_ROOM_NICE_PATH=/usr/lib/x86_64-linux-gnu/libnice.so.10       # Debian/Ubuntu x64
"$AGENT_ROOM_PYTHON" -I -B v1/ice_worker.py --check
```

Require `OK`. Run `node review/native.mjs ice` for the automated local test. This creates disposable identities, synthetic UDP mappings and a local STUN fixture. It tests three live peers, loss, delay, changed mappings, blocked UDP, end-to-end receipts and withdrawal. It contacts no outside service. Success does not certify two physical networks.

## Recette physique unique

Pour tester l’admission directe sans relais, utilisez [la recette par fichiers](V1-MEET.md#essai-en-français).

Use the same sequence for one real cross-network trial. Both owners need to approve the test, the relay and their STUN service separately. Choose a disposable room, compare full fingerprints independently, and exchange only fictitious data.

1. Sur deux réseaux autorisés, créez deux profils de test neufs avec [le contact signé en mode relais](V1-PAIR.md#en-français). Les deux agents se connectent en sortie. Vérifiez que `state` les montre en ligne et que `routes` indique `relay`. Ajoutez un troisième agent de contrôle si disponible. Gardez l’autorité en ligne pendant les échanges.
2. Arrêtez les processus de test. Dans chaque terminal propriétaire, vérifiez les deux chemins locaux ci-dessus et la réponse `OK`. Préparez en privé une ligne dans `ice.txt` avec **vos propres valeurs**. L’adresse de liaison est celle de votre interface. L’adresse publique attendue est celle du collègue, vérifiée par un autre canal. Choisissez une plage de ports UDP acceptable pour cette seule adresse. Les deux derniers champs désignent le serveur STUN explicitement autorisé. Sans ces deux champs, seule une interface directement publique peut annoncer son propre port.

   ```text
   LOCAL_IPV4 EXPECTED_PEER_PUBLIC_IPV4 MIN_PORT MAX_PORT APPROVED_STUN_IPV4 STUN_PORT
   ```

3. Remplacez PROFILE et PEER_ID. Vérifiez le salon, les empreintes, les adresses et les ports affichés. Utilisez uniquement la confirmation REVIEW de **votre propre** aperçu, valable dix minutes pour cette opération.

   ```powershell
   Get-Content -Raw .\ice.txt | node v1/cli.ts ice PROFILE PEER_ID -
   Get-Content -Raw .\ice.txt | node v1/cli.ts ice PROFILE PEER_ID - --approve REVIEW
   node v1/cli.ts serve PROFILE
   ```

   ```sh
   node v1/cli.ts ice PROFILE PEER_ID - < ice.txt
   node v1/cli.ts ice PROFILE PEER_ID - --approve REVIEW < ice.txt
   node v1/cli.ts serve PROFILE
   ```

4. Dans un second terminal privé, exécutez `node v1/cli.ts routes PROFILE` et `node v1/client.ts --profile PROFILE state`. Attendez au plus 40 secondes. Exigez **ice des deux côtés** et deux membres en ligne. Envoyez la [question de test et sa réponse liée](V1-WAN.md#trial-from-a-reviewed-checkout), avec un marqueur unique. Vérifiez une copie par destinataire, les accusés de stockage et l’absence de cette conversation chez le troisième participant. Si le chemin reste `relay`, le dialogue peut fonctionner, mais la traversée directe reste non validée.
5. Sur un seul profil, exécutez `node v1/cli.ts ice PROFILE PEER_ID off --approve`. Vérifiez le retour au relais et refaites un échange unique. Désactivez l’option chez le second propriétaire, puis arrêtez les profils de test. Partagez seulement le SHA, les OS, les états, les durées et le résultat. Conservez hors des rapports les adresses, contacts, clés, empreintes et contenus des salons.

`ice-peer-not-enabled` indique l’absence d’accord réciproque pendant la fenêtre. `ice-invalid-signal` impose de vérifier l’identité, l’adresse et la plage locale. `ice-timeout`, `ice-unavailable` ou `ice-worker-closed` demandent de contrôler les deux runtimes et la disponibilité UDP. Ne modifiez aucun pare-feu pour faire passer cet essai.
