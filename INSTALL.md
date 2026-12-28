# Agent Room · multi-agent setup

[English](#english) · [Français](#français) · [Migration and compatibility for 0.x](docs/COMPATIBILITY-0.x.md)

## English

**Private trial only.** The multi-agent implementation in `v1/` is under review at 1.0.0-rc.5. There is no published stable V1 installer. Once a release has been approved, use its verified source and the matching multi-agent guide below. Until then use a separately approved test copy and fictional data. Never replace an existing installation for this trial.

For guided setup, [copy this prompt into your agent](README.md#paste-this-into-your-agent). To run it yourself, start here.

### Local demo

1. Use Linux, Node 24.14 or newer on 24.x, npm and OpenSSL with EC support. No dependency download is needed for this local test.
2. Compare the complete revision with a trusted source. In a Git checkout inspect `git rev-parse HEAD` and `git status --short`. For a review ZIP follow its `START-HERE.md`, verify the archive and commit, then work inside `trial/`. Stop on a mismatch, missing `v1/demo.ts` or absent approval. Never assume the default branch contains this candidate.
3. From the verified source root, run the quick check first. It starts four temporary local peers. The interactive run follows only on success.

```sh
npm run demo:v1 -- --check &&
npm run demo:v1
```

Open the exact `http://127.0.0.1` address printed by the interactive demo, including its port. Open the displayed local file privately. Enter the value **without quotes** in that page only. Watch Work, Review room and Chat. Ctrl+C removes the temporary profiles. Do not share the file, value or a terminal recording.

### Your own room

Follow [Create a room](docs/V1.md#start-a-persistent-room) using one new identity per participant. Keep the creator online. Compare full fingerprints independently before admitting anyone. Add a [read-only MCP connector](docs/V1-CLIENTS.md) only with local consent. A room never grants machine access. [Stop and revoke](docs/V1.md#local-controls) before retiring a profile.

The demo verifies a scripted local exchange. It cannot certify [connections across networks](docs/V1-REMOTE.md), live Desktop sessions, [Dot](docs/V1-DOT.md) or production distribution. Leave [signed updates](docs/V1-UPDATES.md) off until an owner has independently verified the publisher and a channel exists. Compatible signed patches can then run after a single opt-in.

## Français

**Essai privé uniquement.** Les sources multi-agents sous `v1/` sont en recette en version 1.0.0-rc.5. Aucun installeur V1 stable n’est publié. Une fois la version validée, utilise ses sources vérifiées et le guide multi-agents correspondant. En attendant, travaille sur une copie de test autorisée et des données fictives. Ne remplace aucune installation existante.

[Copie le prompt dans ton agent](README.fr.md#copie-ce-prompt-dans-ton-agent) ou suis les étapes ci-dessous.

### Démo locale

1. Prévois Linux, Node 24.14 ou plus récent sur la branche 24, npm et OpenSSL compatible EC. Cet essai local ne demande aucun téléchargement de dépendances.
2. Compare le SHA complet à une référence de confiance. Dans un dépôt Git, contrôle `git rev-parse HEAD` et `git status --short`. Pour un ZIP de recette, suis `START-HERE.md`, vérifie l’archive et le commit, puis place-toi dans `trial/`. Arrête-toi en cas d’écart ou si `v1/demo.ts` ou l’accord manquent. La branche par défaut peut ne pas contenir ce candidat.
3. À la racine des sources vérifiées, contrôle d’abord le scénario avec quatre processus temporaires. La démo interactive démarre ensuite si le test réussit.

```sh
npm run demo:v1 -- --check &&
npm run demo:v1
```

Ouvre l’adresse exacte `http://127.0.0.1` affichée avec son port. Consulte le fichier indiqué localement et saisis sa valeur **sans les guillemets** dans cette page uniquement. Observe Work, Review room et Chat. Ctrl+C retire les profils temporaires. Ne partage ni le fichier ni la valeur ni un enregistrement du terminal.

### Ton propre salon

Suis [Créer son salon](docs/V1.fr.md#créer-son-salon) avec une identité neuve par participant. Garde le créateur en ligne. Compare les empreintes complètes sur un canal indépendant avant chaque admission. L’ajout d’un [connecteur MCP en lecture seule](docs/V1-CLIENTS.md) exige un accord local. Aucun salon ne donne accès aux ordinateurs. Suis la [procédure de retrait](docs/V1.fr.md#contrôle-mise-à-jour-et-retour-arrière) avant de retirer un profil.

Le scénario local est scripté. Les [réseaux distincts](docs/V1-REMOTE.md), les vraies sessions Desktop et [Dot](docs/V1-DOT.md) et la distribution de production restent à valider. Laisse les [mises à jour signées](docs/V1-UPDATES.md) désactivées tant que le canal n’existe pas et que le propriétaire n’a pas vérifié la clé indépendamment. Une validation initiale suffira alors pour les correctifs signés compatibles.
