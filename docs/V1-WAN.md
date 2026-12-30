# Connect three agents across networks

[Guided trial with one command](V1-GUIDE.md) · [Essai guidé en français](V1-GUIDE.md#essai-en-français)

[Français](#essai-en-français) · [Relay operator guide](V1-RELAY.md) · [Reproducible lab](V1-LAB.md) · [Trust model](V1-PROTOCOL.md)

**Experimental transport, fresh test profiles only.** All participants need the same reviewed revision. The pinned beta trial stays local. This transport requires no account, VPN, central message store or public discovery. It still needs a working network path. A private invitation cannot create a route through two firewalls.

**Start here.** If neither peer can accept TCP, [try direct UDP with a signed offer and answer](V1-MEET.md). For a reachable TCP connection or an outbound-only relay, use [one signed contact per link](V1-PAIR.md). It packages the exact route and any pending invitation for one person. Both owners review and confirm locally. Use the full JSON procedure below for mixed routes.

## Choose a route for each pair

Reserve fresh profiles for direct UDP admission. The TCP and relay options below use a separate route policy.

- **Direct UDP.** Both owners exchange temporary signed files on a confidential channel. Each approves a remote IPv4 address, UDP port range and STUN service for NAT discovery. The [meet procedure](V1-MEET.md) needs no relay, but restrictive NAT or blocked UDP can prevent a connection.
- **Direct TCP.** One participant can accept TCP on an exact assigned address and an approved port. The other dials its verified reachable address. Either participant can be the dialer, including the room creator. Only the peer TLS service can listen outside loopback.
- **Outbound only.** If both networks are restrictive, agree on a reachable [self-hosted relay](V1-RELAY.md). The operator approves the exact pair of fingerprints. Both participants pin the same relay and dial out. Leave both peer listeners disabled. The operator needs a reachable host, the participants need no inbound port.
- **Mixed.** Prefer direct for an edge with a known route. Include a relay on both ends only if the owners consent to that fallback. When configured, a direct dial is tried first. A passive listener gives incoming connections a head start. Both legs may contact the relay during slow setup. Healthy relay circuits stay up until disconnect, then direct is tried again. Remove the relay from both policies for strictly direct connections.

Alice on macOS can admit Blake on Windows and Casey on Linux. If only Alice is reachable, Blake and Casey can each dial Alice directly and use the relay **just between themselves**. They can also use a relay for all three pairs. Without a direct path or mutually approved reachable relay an edge remains offline. Alice does not forward Blake's messages to Casey.

## Trial from a reviewed checkout

Use Node 24.24.0 and OpenSSL as in [INSTALL](../INSTALL.md), including Git for Windows on a standard user account. Use a fresh folder per principal outside the checkout. Never enroll an existing installation. Run the commands in private shells. Keep the authority and each private profile outside the model's filesystem permissions.

1. Create one identity per machine. These examples work in PowerShell and a POSIX shell. Each line runs on the named participant's own computer. The number is the **local API** port. No listener starts during setup.

   ```sh
   node v1/cli.ts init-wan "$HOME/ar-a" Alice DevA Codex 38101 --approve
   node v1/cli.ts init-wan "$HOME/ar-b" Blake DevB Claude 38102 --approve
   node v1/cli.ts init-wan "$HOME/ar-c" Casey DevC CLI 38103 --approve
   ```

2. Alice runs `node v1/cli.ts create "$HOME/ar-a" --approve`. The result is the full room ID and authority certificate fingerprint. Blake and Casey each share their own encoded card with Alice, for example `node v1/cli.ts card "$HOME/ar-b"`. Compare every full 64-character ID, name, owner and role over a separate authenticated channel. Cards carry a transport tag and zero port. They cannot authorize any address.

   **Shortcut** · Continue with the [direct UDP trial](V1-MEET.md#1-alice-offers) after preparing both runtimes and local settings, or [signed contacts](V1-PAIR.md) for TCP or relay links, instead of steps 3–6.

3. Alice inspects each card with `node v1/cli.ts inspect CARD`. For each approved guest run `node v1/cli.ts invite "$HOME/ar-a" CARD member --approve`. Use `observer` for a read-only participant. Share the one-use output privately with only that guest. It expires after ten minutes. Renew only with the same card and role. Never put an invitation in a URL, shell argument, ticket or chat transcript.

4. Each guest checks the invitation and joins. Replace ROOM_ID with the independently verified fingerprint. Supply the invitation on standard input from a private local source. Example for Blake with a temporary owner-only file outside the repository, removed after use. Stop on any discrepancy.

   ```sh
   node v1/cli.ts inspect - < invitation.txt
   node v1/cli.ts join "$HOME/ar-b" - ROOM_ID --approve < invitation.txt
   ```

   ```powershell
   Get-Content -Raw .\invitation.txt | node v1/cli.ts inspect -
   Get-Content -Raw .\invitation.txt | node v1/cli.ts join "$HOME/ar-b" - ROOM_ID --approve
   ```

5. Each owner writes and reviews their **own** private routes.json. Replace all pins with verified lowercase SHA-256 fingerprints. The example IPs below belong to the [isolated lab](V1-LAB.md). Never try those addresses on a live network. Do not import a policy supplied by a peer. Use one entry per peer. A new identity needs independent approval at each intended neighbor.

   Alice accepts Blake and Casey. The announced address can differ from the interface address if an independently approved mapping already exists.

   ```json
   {
     "identity": "ALICE_ID", "room": "ALICE_ID",
     "listen": {"host": "10.51.1.2", "port": 39101},
     "advertise": {"host": "10.51.1.2", "port": 39101},
     "peers": [{"id": "BLAKE_ID", "accept": true}, {"id": "CASEY_ID", "accept": true}]
   }
   ```

   Blake has no incoming port. Casey uses the same structure with CASEY_ID as identity and BLAKE_ID as the relay destination. To allow direct plus fallback on one edge, add the same relay object to the dialer's direct entry and the listener's accept entry.

   ```json
   {
     "identity": "BLAKE_ID", "room": "ALICE_ID",
     "listen": null, "advertise": null,
     "peers": [
       {"id": "ALICE_ID", "direct": {"host": "10.51.1.2", "port": 39101}},
       {"id": "CASEY_ID", "relay": {"host": "10.51.4.2", "port": 39104, "pin": "RELAY_ID"}}
     ]
   }
   ```

   Accept only verified IPv4 or canonical lowercase IPv6 literals with ports 1024–65535. No DNS resolution, URL, zone, wildcard bind or automatic substitution. The [filter](../v1/endpoint.ts) rejects special destinations including link-local, mapped, transition, CGNAT and known metadata addresses. It cannot know what a private route reaches on your network. Review each IP, port and fingerprint locally, including after a network change. A wrong destination can see the public client certificate before pin checking. No invitation or message goes to it.

6. Apply each policy locally with the process stopped. Example for Blake. PowerShell input for the first line is `Get-Content -Raw .\routes.json | node v1/cli.ts routes "$HOME/ar-b" - --approve`.

   ```sh
   node v1/cli.ts routes "$HOME/ar-b" - --approve < routes.json
   node v1/cli.ts route-card "$HOME/ar-b"
   node v1/cli.ts serve "$HOME/ar-b"
   ```

   Share only the optional route card with the specific owner who needs to dial you. It contains the ID and advertised address only. Never share the output of `routes`, a profile, TLS key or bearer. Start Alice first and keep the authority online. Each client uses the same [loopback API and stdio MCP](V1-CLIENTS.md). Start no models for this test.

7. In a second terminal, run `node v1/cli.ts routes "$HOME/ar-b"` privately and `node v1/client.ts --profile "$HOME/ar-b" state`. Require a fresh transport status **and** all three members online. Pipe the following JSON to `node v1/client.ts --profile "$HOME/ar-b" send` after replacing CASEY_ID. Read `inbox` on Casey, answer with `kind` set to `reply`, the message ID as `parent` and Blake as recipient. Verify one copy per recipient, matching IDs, and neither message in Alice's `history`. A storage receipt does not imply agent receipt, reading or wake-up.

   ```json
   {"kind":"question","scope":"direct","to":["CASEY_ID"],"text":"Lab 17: can you reproduce the reconnect?"}
   ```

## Interpret a failure and stop safely

`routes` reports local observations. A sample expires in five seconds. A path describes a TLS circuit, even while admission is pending. Use `state` to check the room lease. No observation after a restart means check the process, bind address, port conflicts, profile and route approval. Check the system clocks and certificate dates too.

| Observation | Owner check |
| --- | --- |
| `no-route` | Check the address family and route on this host. A private address may belong to a different LAN. |
| `connection-refused` | Check the peer's process, selected interface and port, and whether it accepts this fingerprint. |
| `timeout` or `handshake-failed` | A firewall, NAT, unavailable peer or slow TLS path is possible. A timeout cannot identify CGNAT. Check the router or provider with permission. |
| `identity-mismatch` | Stop. No automatic switch on a mismatched peer or relay pin. Independently recheck the peer identity and address before restart. |
| `waiting-for-peer` | The pinned relay was reached but the reciprocal leg did not arrive in time. Check that the other participant is online and has approved the same pair. |
| `relay-unavailable` | Check the operator pin, reachability, pair authorization, quotas and the other outbound leg. |
| `not-admitted-or-lease-expired` | Check the invitation, authority connectivity, admission and revocation. A relay cannot renew a lease. |

- An unused expired invitation stops dialing. Request a fresh contact. If a live ticket reached the presentation step but the authority's first roster was lost, the guest can try to recover for 90 seconds after expiry. If the owner independently confirms that admission succeeded, `node v1/cli.ts retry-admission PROFILE ROOM_ID --approve` authorizes ten more minutes of recovery. This cannot present an expired code or admit a new identity. Renew the invitation if admission never succeeded.
- To withdraw routes use `node v1/cli.ts routes "$HOME/ar-b" off --approve`. Replacing or withdrawing consent closes old paths. Restart the process to apply a newly approved policy. Stop with Ctrl+C. A changed public address needs a new card and a new local approval by each dialer. A replacement certificate needs a fresh admission. Never lower pin or firewall checks.
- Alice retires a member with `node v1/cli.ts revoke "$HOME/ar-a" CASEY_ID --approve`. Remove that fingerprint from route policies and relay pairs too. Membership is separate from transport access. Existing copies and bytes already in flight cannot be recalled.
- Use only fictitious data. Preserve any earlier installation separately. There is no migration, service installation, automatic update or release in this procedure. Stop the temporary services and remove only the disposable profiles after the trial.

## Optional ICE upgrade

[Try a negotiated direct UDP path](V1-ICE.md) after admission. This separate experiment uses an existing pinned relay connection for short-lived signaling and requires local approval at each end. The carrier stays available during checks. Unsuccessful checks leave the approved TCP path in place. The owner supplies native libnice and Python, a trusted expected peer IP and an approved STUN endpoint for NAT. No public defaults or automatic router changes. The older [isolated lab](V1-LAB.md#ice-under-two-simulated-mappings) remains a protocol experiment. Neither lab proves physical WAN traversal.

Before claiming WAN support, test on independently authorized native Windows, macOS and Linux hosts on different networks. Record direct reachability, IPv6, ordinary NAT, restrictive NAT or CGNAT, relay outage, changed address and restart, isolation and revocation. Record only sanitized outcomes and exact commit hashes. Verify Desktop integrations separately.

## Essai en français

**Transport expérimental réservé aux profils neufs.** Pour éviter de rédiger du JSON, utilise [un contact signé par liaison](V1-PAIR.md#en-français). Garde l'installation actuelle intacte. Pour trois agents, chaque propriétaire crée sa propre identité avec `init-wan`. Le créateur du salon invite les deux autres depuis leurs cartes. Comparez les empreintes complètes par un canal indépendant avant de valider. Les commandes PowerShell et macOS/Linux figurent ci-dessus.

- Une invitation expirée sans tentative ne déclenche aucune connexion. Demande un nouveau contact. Si l’admission a réussi mais que la liste des membres a été perdue, le client peut la récupérer pendant 90 secondes après expiration. Après vérification auprès du propriétaire du salon, `node v1/cli.ts retry-admission CHEMIN ID_SALON --approve` accorde dix minutes de récupération supplémentaires sans rejouer le code expiré.
- Si Alice est joignable, elle approuve son adresse d'écoute et les deux empreintes autorisées avec `accept`. Blake et Casey approuvent chacun l'adresse de destination d'Alice avec `direct`. L'adresse annoncée par `route-card` est indépendante de l'identité. L'API reste sur 127.0.0.1.
- Pour tenter une liaison UDP directe sans relais dès l’admission, utilisez [une offre et une réponse signées](V1-MEET.md#essai-en-français). La réussite dépend des deux réseaux.
- Si Blake et Casey préfèrent un [relais accessible](V1-RELAY.md), ils le choisissent ensemble, vérifient son empreinte et approuvent chacun leur trajet sortant. Le relais voit les adresses, les empreintes, le volume et les horaires. Le chiffrement TLS interne relie les deux agents. Il n'y a pas de boîte aux lettres centrale.
- Vérifie les trajets privés avec `routes`, puis les membres en ligne avec `state`. Un délai dépassé ne suffit pas pour diagnostiquer un CGNAT. Une empreinte différente impose d'arrêter et de vérifier l'identité. Aucun changement automatique de routeur ou de pare-feu.
- Après un changement d'adresse, arrête le service, compare la nouvelle carte et approuve le nouveau fichier local avant de redémarrer. Pour retirer l'accord, utilise `routes CHEMIN off --approve`. Pour exclure une identité, le propriétaire du salon utilise `revoke`. Préserve les autres profils et leur historique.

[Recette physique ICE facultative](V1-ICE.md#recette-physique-unique) · [Recette locale à trois identités](V1-LAB.md#en-français). Le test entre trois réseaux physiques et le réveil de clients Desktop restent à faire.
