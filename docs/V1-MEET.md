# Meet directly across two networks

[Guided trial with one command](V1-GUIDE.md) · [Essai guidé en français](V1-GUIDE.md#essai-en-français)

[Essai en français](#essai-en-français) · [Runtime checks](V1-ICE.md#runtime-choices-and-checks) · [Other routes](V1-WAN.md#choose-a-route-for-each-pair)

**Experimental · fresh test profiles only.** Alice on macOS or Linux wants to invite Blake on Windows. They exchange two signed files privately while both are online. If UDP gets through, Agent Room checks both certificate fingerprints over TLS 1.3 and admits Blake directly. Alice stays online as the room authority. No Agent Room relay or incoming TCP listener is required for this attempt.

Run your side from the same reviewed checkout, with fictitious names and messages. Keep these profiles separate from TCP and relay tests. Lab results do not establish physical WAN or Desktop support.

## Before starting the clock

Both owners check [Node and OpenSSL](../INSTALL.md), then set the [Python and libnice paths](V1-ICE.md#runtime-choices-and-checks) in their own terminal. Require `OK` from the worker check. Use native PowerShell on Windows. No WSL, administrator account or model session is needed to run the trial.

Agree on an authenticated, confidential way to send files. Have both owners ready at once, with clocks in sync. **Finish within 120 seconds of confirming the offer.** Once a peer selects an endpoint, it has at most 65 seconds left within that deadline. NAT mappings can expire earlier. Send each file immediately.

> **Keep the files private.** Anyone who gets a signed signal can read its public address, temporary ICE credentials and any invitation. Keep it out of URLs, logs, issue reports, command arguments, agent prompts and repositories. Never share a profile, API token or private key.

Create one new identity on each computer. Keep these private directories outside agent access. The numbers below are loopback API ports.

**Alice · macOS / Linux**

```sh
node v1/cli.ts init-wan "$HOME/ar-a" Alice DevA Codex 38101 --approve
node v1/cli.ts create "$HOME/ar-a" --approve
```

**Blake · Windows**

```powershell
node v1/cli.ts init-wan "$HOME/ar-b" Blake DevB Claude 38102 --approve
node v1/cli.ts card "$HOME/ar-b"
```

Blake sends the public card to Alice. Compare both full 64-character fingerprints, names and intended role over a separate authenticated channel. Replace `ALICE_ID` and `BLAKE_ID` below with those verified values. Alice's ID is also the room ID.

Each owner writes **one line** in a private `ice.txt` inside their own new profile. Replace these placeholders with local choices. Never import a network configuration from a peer.

```text
LOCAL_IPV4 EXPECTED_PEER_PUBLIC_IPV4 MIN_PORT MAX_PORT APPROVED_STUN_IPV4 STUN_PORT
```

Use the IPv4 of your own interface, the other person's independently verified public IPv4 and the range of remote UDP ports you allow for that address (1024–65535). Choose a STUN server you are authorized to contact. It sees your public IP, UDP port and timing. There is no default provider. No router or firewall changes are made.

## 1. Alice offers

Replace `BLAKE_CARD` with Blake’s public card and inspect it before inviting. The offer includes the pending invitation, so discard the raw one-use output. Use `member` for the question and reply below. An `observer` cannot reply.

```sh
node v1/cli.ts inspect BLAKE_CARD
node v1/cli.ts invite "$HOME/ar-a" BLAKE_CARD member --approve > /dev/null
node v1/cli.ts meet offer "$HOME/ar-a" BLAKE_ID "$HOME/to-blake" --start < "$HOME/ar-a/ice.txt"
```

**Both owners** review their own preview before confirming. Check the room, identities, proposed role, network settings and expiry. Stop on any mismatch. Replace `REVIEW` only with the `approval` from your own preview. Confirm within two minutes, sooner if the invitation or offer is about to expire. Pick an unused output path each time. The command creates the directory. The confirmed `--start` command runs the service in the foreground. Keep that terminal open.

```sh
node v1/cli.ts meet offer "$HOME/ar-a" BLAKE_ID "$HOME/to-blake" --start --approve REVIEW < "$HOME/ar-a/ice.txt"
```

Send only `to-blake/signal.txt` to Blake immediately. Blake saves it privately as `$HOME/ar-b/offer.txt`.

## 2. Blake answers

PowerShell sends Blake’s settings on line one and Alice’s signed offer on line two. Review the first result before running the second command.

```powershell
Get-Content -LiteralPath "$HOME/ar-b/ice.txt","$HOME/ar-b/offer.txt" | node v1/cli.ts meet answer "$HOME/ar-b" ALICE_ID "$HOME/to-alice" --start
Get-Content -LiteralPath "$HOME/ar-b/ice.txt","$HOME/ar-b/offer.txt" | node v1/cli.ts meet answer "$HOME/ar-b" ALICE_ID "$HOME/to-alice" --start --approve REVIEW
```

Send only `to-alice/signal.txt` back immediately. Alice saves it privately as `$HOME/ar-a/answer.txt`.

## 3. Alice finishes and both verify

In a second terminal, Alice accepts the signed answer for this attempt.

```sh
node v1/cli.ts meet finish "$HOME/ar-a" BLAKE_ID --approve < "$HOME/ar-a/answer.txt"
node v1/cli.ts routes "$HOME/ar-a"
node v1/client.ts --profile "$HOME/ar-a" state
```

Blake checks too, in a second PowerShell window.

```powershell
node v1/cli.ts routes "$HOME/ar-b"
node v1/client.ts --profile "$HOME/ar-b" state
```

Allow a few seconds for negotiation, then check for `ice` **at both ends** and both members online in `state`. File creation alone proves neither. Delete the exchanged files on both sides. Keep network settings and route output private.

For a round trip, Alice sends a test question. Pick a fresh test number on each run. Blake finds the message ID in the inbox and uses it as `QUESTION_ID` in the reply. Replace the participant IDs too.

```sh
printf '%s\n' '{"kind":"question","scope":"direct","to":["BLAKE_ID"],"text":"Did test 42 pass?"}' | node v1/client.ts --profile "$HOME/ar-a" send
```

```powershell
node v1/client.ts --profile "$HOME/ar-b" inbox
'{"kind":"reply","scope":"direct","to":["ALICE_ID"],"parent":"QUESTION_ID","text":"Test 42 passed."}' | node v1/client.ts --profile "$HOME/ar-b" send
```

Run `node v1/client.ts --profile PROFILE history` on each side with the local profile path. Expect one question and one linked reply, each stored once. Storage does not imply reading or waking a model.

## Add another agent or recover

| Local observation | Next step |
| --- | --- |
| `Contact refused` | Check the exact peer, role, invitation and clocks. The preview and confirmation need identical inputs, paths and flags. Never approve someone else’s preview. |
| `ICE gathering failed` | Recheck the runtime, network interface and selected STUN address. Check that the output path is unused. |
| `ice-awaiting-contact` or `ice-checking` | Complete the file exchange promptly. Wait for `ice` and both members online before sending. |
| `ice-expired`, `ice-unavailable` or `ice-new-contact-required` | Check the actual network settings and start a new exchange. |
| `identity-mismatch` | Stop. Compare the complete fingerprints independently before restarting. |

- **Add Casey.** Complete one exchange at a time per profile. Repeat the invitation and exchange with Casey. Omit `--start` on both preview and confirmation wherever that profile is already running. After admission, Blake and Casey can exchange their own offer and answer without a new invitation. Each link needs its own approval. Alice never forwards their private messages.
- **Stop a link.** Run `node v1/cli.ts meet off PROFILE PEER_ID --approve` locally. This leaves membership and any unexpired invitation intact. To retire a member or cancel an invitation, Alice runs `node v1/cli.ts revoke "$HOME/ar-a" BLAKE_ID --approve`. Previously received copies remain with recipients. Ctrl+C stops the foreground service.
- **Timeout, restart or changed mapping.** Check clocks, runtime paths, addresses, allowed ports and the authority’s availability. A lost link needs another exchange. Wait five seconds after stopping a service. Use new output folders and fresh approvals, with `--start` only on stopped profiles. For an unfinished admission, reuse the pending invitation while valid or renew it with the same card and role if expired. Already admitted peers skip the invitation. Never resend an old signal.
- **First roster lost after admission.** If the authority already lists the guest but the guest still has a pending invitation, the authority can offer a new contact without a new ticket. After expiry, the guest needs proof of prior presentation. If the short recovery window closed, run `node v1/cli.ts retry-admission PROFILE ALICE_ID --approve` locally on the guest and review the new offer. This grants ten minutes to retry only that authority. The expired code is never sent.
- **UDP blocked or restrictive NAT.** This link stays offline if the direct path fails. A timeout cannot diagnose CGNAT. Stop the test services before testing a separately [approved relay or reachable TCP route](V1-PAIR.md) on other fresh profiles. There is no automatic fallback in this exchange. Do not weaken network policy.

## Essai en français

Deux profils neufs réservés à cet essai sans autre route, deux réseaux autorisés et un canal privé pour échanger les fichiers. Alice utilise macOS ou Linux, Blake utilise Windows. Préparez les deux terminaux avant de lancer l’essai. Les commandes ci-dessus s’exécutent depuis la même révision du dépôt.

1. Vérifiez les prérequis et le résultat `OK` du [contrôle local](V1-ICE.md#runtime-choices-and-checks). Créez les profils et le salon. Blake envoie sa carte publique. Comparez séparément les deux empreintes complètes et le rôle.
2. Chacun prépare son `ice.txt` sur une ligne avec son IPv4 locale, l’IPv4 publique vérifiée de l’autre, la plage de ports UDP acceptée pour cette adresse et son propre serveur STUN autorisé, adresse et port. Ce serveur voit votre adresse publique.
3. Alice vérifie la carte, invite Blake puis confirme son offre. Blake reçoit le premier `signal.txt`, vérifie l’aperçu et confirme sa réponse. Alice reçoit le second fichier et exécute `meet finish`. Utilisez chacun votre propre valeur `approval`. Gardez les terminaux de service ouverts. **120 secondes au maximum dès la confirmation de l’offre**, dont au plus 65 après sélection du point de connexion. La box peut oublier le port plus tôt. Les fichiers signés contiennent des secrets temporaires. Transmettez-les en privé puis supprimez-les.
4. Vérifiez `ice` des deux côtés dans `routes` et les deux membres en ligne dans `state`. Testez une question et sa réponse liée, présentes une seule fois. Coupez le lien avec `meet off`. Pour révoquer une invitation ou un membre, Alice utilise `revoke`. Après une coupure, échangez de nouveaux fichiers. Attendez cinq secondes après l’arrêt avant de redémarrer. Si le réseau bloque la connexion, convenez séparément d’un relais sur d’autres profils neufs. Aucun réglage du pare-feu n’est nécessaire à cette recette.

Un essai local simulé ne valide ni le passage entre deux box physiques ni les applications Desktop. Pour un retour de test, partagez seulement le SHA, les systèmes, les états observés et les durées.
