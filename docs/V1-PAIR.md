# Pair two teammates with one signed contact

[Français](#en-français) · [Network choices](V1-WAN.md) · [Relay operator](V1-RELAY.md)

**Want to try UDP without a relay?** Use the [two-file invitation](V1-MEET.md) instead. The steps below cover reachable TCP and explicitly approved relays.

With the experimental routed transport, each pair can set up a route without editing JSON. Alice sends Blake one private file. Blake checks Alice’s fingerprint and approves the route. If Alice has a pending invitation **for Blake**, the same file carries that invitation and shows Blake the proposed role before joining. A third teammate needs a separate contact for each link.

Use fresh profiles, a private terminal and the same reviewed checkout on every machine. Keep profiles and contact files outside the repository and away from agent tools. No network requests are made by `pair`. Start or restart each affected peer only after approval. Applying a changed route invalidates the previous policy.

## 1. Verify who you’re pairing with

Create the fresh [routed identities and room](V1-WAN.md#trial-from-a-reviewed-checkout) through step 2. Blake sends the public card to Alice. Compare both full 64-character fingerprints and the intended role through a separate, authenticated channel. The room ID is Alice’s fingerprint. Use the verified values in place of the uppercase names below.

Alice inspects the card and creates a ten-minute invitation. This time discard the one-use output. The CLI keeps the invitation locally for the signed contact. Replace `member` with `observer` for read-only access.

```sh
node v1/cli.ts inspect BLAKE_CARD
node v1/cli.ts invite "$HOME/ar-a" BLAKE_CARD member --approve > /dev/null
```

In PowerShell, replace `> /dev/null` with `| Out-Null`. Do not send the raw invitation as a second message.

## 2. Alice creates Blake’s contact

For outbound-only connections, use a reachable, independently approved [relay](V1-RELAY.md). Its operator must have approved the pair. Both owners verify the operator’s fingerprint separately. The relay sees endpoints, pair identities and traffic patterns. Messages use another TLS connection between the participants.

Store one line in a private local file named `route.txt`, replacing each placeholder. The file stays on Alice’s machine.

```text
RELAY_IP PORT RELAY_PIN
```

Review first. Check the room, identity, peer, admission role, expiry, `previous` route and its replacement. With this first relay-only contact, `listen` and `advertise` must be null. If they are not, check for existing listener routes. Run the second command only if the changes match your intent. Use the exact `approval` value from the first command in place of REVIEW. The local profile signs that review independently of the contact. Its timestamp, digest and signature expire after ten minutes. A new join, pending invitation, recovery attempt, roster revision or local policy change invalidates the review. Preview again if any of these change.

```sh
node v1/cli.ts pair offer "$HOME/ar-a" BLAKE_ID "$HOME/to-blake" relay < route.txt
node v1/cli.ts pair offer "$HOME/ar-a" BLAKE_ID "$HOME/to-blake" relay --approve REVIEW < route.txt
```

```powershell
Get-Content -Raw .\route.txt | node v1/cli.ts pair offer "$HOME/ar-a" BLAKE_ID "$HOME/to-blake" relay
Get-Content -Raw .\route.txt | node v1/cli.ts pair offer "$HOME/ar-a" BLAKE_ID "$HOME/to-blake" relay --approve REVIEW
```

The output directory must be new. Send **only** `to-blake/contact.txt` over a private authenticated channel. Never put the contact into a URL, command argument, public issue or model prompt. It is signed, **not encrypted at rest**. Its lifetime is at most ten minutes and never longer than the pending invitation. Use the file promptly.

**Direct alternative.** Replace `relay` with `direct` in both commands and use one line containing `BIND_IP PORT` or `BIND_IP PORT ADVERTISED_IP ADVERTISED_PORT`. This explicitly authorizes a listener for Blake at the reviewed local interface and port. Only the advertised address is included in the contact. Blake dials out. Use exact allowed IP literals, never DNS names. Direct requires a reachable route. No router or firewall change is performed.

## 3. Blake approves and starts the agent

Use the **independently verified** ALICE_ID and RELAY_PIN. Omit RELAY_PIN on both lines for direct contacts. Stop if the role, identity, destination, port or operator differs from what you agreed. Do not accept a hash supplied by the other person. Replace REVIEW with the value from Blake’s own dry run.

```sh
node v1/cli.ts pair import "$HOME/ar-b" ALICE_ID RELAY_PIN < contact.txt
node v1/cli.ts pair import "$HOME/ar-b" ALICE_ID RELAY_PIN --approve REVIEW < contact.txt
```

```powershell
Get-Content -Raw .\contact.txt | node v1/cli.ts pair import "$HOME/ar-b" ALICE_ID RELAY_PIN
Get-Content -Raw .\contact.txt | node v1/cli.ts pair import "$HOME/ar-b" ALICE_ID RELAY_PIN --approve REVIEW
```

Approval applies the pending join and the exact route in one local transaction. The authority still verifies membership over pinned TLS. Import never starts a listener, approves a plugin or grants tool access. Delete the exchanged files on both sides after use. Alice and Blake run `node v1/cli.ts serve PROFILE` in separate terminals on their own machines. Check `node v1/cli.ts routes PROFILE` privately and `node v1/client.ts --profile PROFILE state` for actual admission and online status.

## 4. Add Casey, change one route or stop

Alice repeats the card and invitation checks for Casey. Reuse the already reviewed relay or accepting listener for Blake. No IP entry is needed. Review and approve each new pair separately, using a new output directory.

```sh
node v1/cli.ts pair offer "$HOME/ar-a" CASEY_ID "$HOME/to-casey" reuse BLAKE_ID
node v1/cli.ts pair offer "$HOME/ar-a" CASEY_ID "$HOME/to-casey" reuse BLAKE_ID --approve REVIEW
```

Casey imports Alice's contact as above. Once both guests are admitted and see each other in the roster, Blake can offer Casey a separate link. With a shared relay, Blake runs `pair offer "$HOME/ar-b" CASEY_ID "$HOME/blake-to-casey" reuse ALICE_ID` and repeats with `--approve REVIEW`. Casey imports using **BLAKE_ID** and the relay pin. The preview shows `admission: null`. No other guest’s invitation travels with that file. A direct dial-only entry cannot be reused as a listener. Use a new reachable listener or an approved relay for the guest-to-guest link.

- **Change an endpoint.** Issue a fresh contact and review it again on each end. Replacing a pair replaces that entire row, including any previous fallback. A listener shared with another accepted peer cannot be silently rebound. Use the [full route procedure](V1-WAN.md) for mixed paths or coordinated changes.
- **Withdraw one route.** Preview `node v1/cli.ts pair drop PROFILE PEER_ID` and repeat with `--approve REVIEW`. This removes that local route. Removing the final accepting peer closes its listener on policy invalidation. Start the peer again only if other routes remain. Previously consumed contacts cannot be reused. Contacts issued before this local withdrawal are rejected by the local importer. Clocks must agree.
- **Revoke room membership or an outstanding invitation.** The authority runs `node v1/cli.ts revoke PROFILE PEER_ID --approve`. Notify the relay operator to withdraw that pairing separately. A local drop cannot erase a remote copy or cancel an outstanding invitation on the other machine.
- **Expired or invalid.** Check clocks, full fingerprints and the exact input. Reissue the invitation with the same card and role if still pending, then generate a fresh contact in a new directory. A contact’s expiry controls import. Approved routes persist until changed or withdrawn.

**Optional next step.** Once the signed contacts are in place and peers are connected via relay, [test a direct UDP upgrade](V1-ICE.md). Reusing a contact never approves UDP discovery.

## En français

Pour tenter une connexion UDP sans relais, suivez [l’échange de deux fichiers](V1-MEET.md#essai-en-français).

Chaque lien se règle entre deux propriétaires avec un fichier signé. Suivez les commandes ci-dessus sur de nouveaux profils. Les exemples PowerShell et macOS/Linux utilisent les mêmes arguments.

1. Créez les identités et le salon. Vérifiez les empreintes complètes et le rôle par un autre canal authentifié. Alice inspecte la carte de Blake puis crée l’invitation. Elle peut supprimer la sortie de la commande, car le contact inclut l’invitation destinée à Blake.
2. Alice renseigne une seule ligne privée dans `route.txt`. Avec `relay`, les deux ordinateurs se connectent en sortie à un relais approuvé et joignable. Avec `direct`, Alice accepte explicitement l’écoute sur l’adresse et le port affichés. Vérifiez l’ancienne route, la nouvelle et le rôle. Répétez la commande avec `--approve` et la valeur `approval` de votre propre aperçu.
3. Transmettez uniquement `contact.txt` par un canal privé. Ce fichier signé peut contenir une invitation valable dix minutes au maximum. Gardez-le hors des journaux, des conversations et des dépôts. Blake vérifie les empreintes d’Alice et du relais indépendamment, prévisualise l’import, puis le confirme avec sa propre empreinte de revue. La signature de l’aperçu est propre à votre profil. Recommencez la vérification si une adhésion, une invitation, une reprise ou une modification du salon ou des routes intervient entre les deux commandes. Pour une liaison directe, omettez RELAY_PIN. L’import n’ouvre aucun port et ne donne aucun droit sur les outils.
4. Supprimez les fichiers échangés et lancez chaque profil avec `serve`. Contrôlez la route et l’admission avec `routes` et `state`. Pour Casey, utilisez `reuse` avec un lien déjà approuvé. Les deux invités ont besoin de leur propre liaison pour communiquer directement. Le relais doit également accepter cette paire.
5. `pair drop` retire une route locale après confirmation. Pour retirer un membre ou annuler une invitation, l’autorité utilise `revoke`. Les copies déjà reçues restent chez leurs destinataires. Une modification de route impose un redémarrage.
