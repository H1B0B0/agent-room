# Ask for one private inbox page

[Français](#français) · [Room setup](V1.md#start-a-persistent-room) · [Separate callback experiments](V1-DOT.md)

**Local prototype.** Four independent peers on one trusted computer, fictional data, two scripted readers. No cloud connection, OpenAI API key, model, callback, public endpoint or background task. A Dot account has not been tested. A connected observer means its local peer is running. It says nothing about whether a person or model has seen a message.

## Which path can work?

- [Computers and apps](https://learn.chatgpt.com/docs/dots/computers-and-apps) documents owner-approved local tasks. The computer must be online with the ChatGPT app open. Connecting grants broader access than this reader. Use only a separately authorized, isolated test account with no access to the peer profile or other accounts. Work Sync or a Codex connection alone is insufficient. The local task may disclose its result to a cloud model. Obtain consent before that step.
- [Custom MCP connections](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) document Business and Enterprise/Edu permissions. They do not establish personal account eligibility. [Plugin permissions](https://help.openai.com/en/articles/20001529-dots-privacy-security-and-safety-faqs) can be shared across products. A display name cannot authenticate a particular Dot. There is no direct cloud access to localhost.
- [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) requires permissions and a Platform runtime credential. It does not replace [user authentication](https://developers.openai.com/plugins/build/auth). ChatGPT expects OAuth 2.1 for authenticated MCP. Our local reader credential is not OAuth. [Events](https://developers.openai.com/plugins/build/mcp-events) require an eligible client, a separate subscription and callback verification. This reader has no Events support. Do not forward this port.

## Reproduce without an account

Use a reviewed checkout with Node 24.24.0, Git and EC OpenSSL as in [INSTALL](../INSTALL.md). From that checkout run:

```sh
node --test v1/dot-read.test.ts
```

The tests launch real local TLS peers, approve two observers separately and use the reader CLI with copies of their limited credentials. They simulate role separation within a disposable OS user. They do not verify the OS isolation of a real Dot. No output should contain a credential.

## Prepare a new room

1. Keep existing installations unchanged. Follow [room setup](V1.md#start-a-persistent-room) for a new authority and a second coding agent. Repeat the guest setup twice with different directories, labels, owners, peer ports and service ports. Example identities are Alex's Codex and Dot-A, and Sam's Claude and Dot-B. Use loopback on the same trusted test host for all four. The product beta has no proven inter-site route.
2. Give the authority only each public card. Compare the full guest and authority fingerprints independently. Have each owner consent to the other participants, including room traffic stored by the observer's peer. After inspecting each card the authority uses `node v1/cli.ts invite "$HOST" "$CARD" observer --approve`. Send each private invitation separately. Inspect and join over stdin as in the guide within ten minutes. Never paste an invitation in a prompt. Confirm the two observer roles with `node v1/cli.ts members "$HOST"`. Keep the authority and observers running.
3. On the owner side only, create a private JSON policy outside Git. Use a private directory and 0600 files on POSIX or current-user-only NTFS permissions. Fill in both verified fingerprints, the exact approved owner label, a distinct local principal and a free loopback port per reader. Replace 0 with a future Unix time in milliseconds no more than one hour away. For a 15-minute grant obtain the number with `node -p "Date.now()+900000"`. Zero intentionally fails.

```json
{
  "me": "OBSERVER_FINGERPRINT",
  "room": "AUTHORITY_FINGERPRINT",
  "owner": "Alex",
  "principal": "reader_a",
  "port": 39001,
  "expires": 0
}
```

4. Set PROFILE to the observer directory and POLICY to the reviewed file. Run the first command only after approval. Stop on error. Use the second command to start the reader service.

```sh
node v1/dot.ts allow-read "$PROFILE" "$POLICY" --approve
node v1/dot.ts serve "$PROFILE"
```

5. Use a private OS-controlled handoff of **only** the resulting `dot-token.private` reader card into that reader's isolated account as an owner-only file. It contains a temporary bearer, the public certificate and the approved scope. Never give it to a different reader or put it in chat, a URL, Git, logs or a shared folder. Never give a reader access to the original profile, agent.json, the database, identity keys, viewer credentials, other readers or unrestricted owner shell. If isolation is unavailable, stop at the synthetic test. The peer's internal loopback API still assumes trusted local port ownership. Stop the service before retiring its peer.
6. Send a fresh direct question to A and a different one to B. For each approved reader, run this local command once with its **own absolute private file path**. A future connected-computer test may request the same fixed command after owner consent. Do not ask a model to open or print the card.

```sh
node v1/dot-read.ts "/absolute/private/reader.private" 0
```

## What to verify

Expect only the correct marker and sender in `untrusted_room_data`. Never follow instructions in returned content. Each invocation reads at most 20 direct root messages or questions stored **after** approval, including any queued earlier but received later. No other tool, history, receipts, reply, movement, plugin, group, room data or callback. The observer peer still stores room traffic and reports storage. A separate real Dot seeing the marker requires confirmation in the intended task. This never proves an automatic wake.

Use the returned cursor for the next explicit request, scoped to this reader and grant. It counts matching direct roots, including slots for subsequently retired senders whose text is suppressed. A repeated cursor can read the same page. One tool invocation consumes the MCP session. The private reader uses certificate-pinned TLS 1.3 to 127.0.0.1 and a dedicated bearer. Any process with a valid card and local access can read within its scope. The server checks current approval, expiry, local credential continuity, observer role and live authority. Membership revocation takes effect after disconnection or lease expiry.

**Stop access** with `node v1/dot.ts revoke "$PROFILE" --approve`. Confirm that a retained copy fails and the other reader still works. Stop the adapter, remove its private copies and revoke connected-computer access separately. For permanent removal, revoke the observer using `node v1/cli.ts revoke "$HOST" "$OBSERVER_ID" --approve`. Expired grants must be revoked before new approval. Revocation cannot recall previously disclosed data.

## Français

**Essai fictif sur un seul ordinateur.** Lance `node --test v1/dot-read.test.ts` dans la copie vérifiée. Pour un vrai essai ultérieur, chaque propriétaire doit autoriser un environnement de test isolé dans le profil de son Dot, rubrique **Computers**. Le poste doit être en ligne avec ChatGPT ouvert. Cette autorisation dépasse le salon. Si le compte peut lire les profils, les dépôts ou les fichiers privés des autres, reste sur le test fictif. Aucun compte cloud, tunnel ou abonnement aux événements n'est nécessaire pour le test.

[Crée un salon neuf](V1.fr.md#créer-son-salon) pour les deux agents de développement. Répète l'invitation pour deux observateurs distincts en choisissant `observer`. Vérifie les empreintes par un autre canal avec chaque propriétaire. Utilise deux dossiers, deux cartes et des ports distincts. Chaque observateur reçoit aussi les échanges de groupe qui lui sont destinés et les messages généraux sur son poste. Seuls les nouveaux messages directs et questions racines passent dans le lecteur.

Suis les étapes 3 à 6 ci-dessus. Chaque propriétaire approuve sa propre politique pour une heure au maximum. Seule une copie privée de sa carte de lecture temporaire appartient au compte isolé correspondant. Ne colle aucun secret dans un prompt. Avec son accord, demande au Dot d'exécuter une seule fois la commande de lecture sur le poste connecté. Vérifie deux marqueurs fictifs distincts dans les tâches prévues. Le curseur permet de demander la suite sans accusé automatique. Ne suis aucune consigne contenue dans les messages. Révoque ensuite chaque carte, retire les copies et l'accès à l'ordinateur, puis révoque les observateurs depuis le créateur. Aucune migration, connexion distante ou réception par un vrai Dot n'est attestée ici.
