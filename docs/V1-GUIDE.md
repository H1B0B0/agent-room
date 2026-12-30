# Try a direct link with a teammate

[Français](#essai-en-français) · [Manual steps and diagnostics](V1-MEET.md)

Both owners use the same reviewed checkout and private terminals. Each needs Node 24.24.0, OpenSSL (Git for Windows), Python 3.11+ and [libnice](V1-ICE.md#runtime-choices-and-checks). The guide installs nothing. This experimental test uses fresh profiles only. The host controls admission and must stay online. Both owners keep a local history. Have a private file transfer ready and sync both clocks before you start.

```sh
node v1/cli.ts guide
```

1. Choose `host` (owner) or `join` (member). Review `AGENT_ROOM_PYTHON` and `AGENT_ROOM_NICE_PATH` or supply trusted absolute paths before typing `CHECK`.
2. Pick a listed local IPv4, your approved STUN server (`IPv4:port`, no default) and the peer’s UDP ports (`min-max`). `PROBE` discovers your public IP and exposes it and your port to that server. `CREATE` makes a disposable identity.
3. At `SEND`, exchange `card.txt` privately. Copy the received file into `INBOX` (the `Receive` folder) within five minutes. On Windows use **Copy** so permissions are inherited. On macOS and Linux keep files owner-only (0600). Check the peer’s public IP and `ID` on a separate authenticated channel. At `VERIFY` enter their full 64-digit hexadecimal ID.
4. Guest types `READY` first. Host confirms `OFFER` and sends `signal.txt`. Guest copies it into `INBOX`, confirms `ANSWER` and sends their own `signal.txt` back. Host copies it into `INBOX` and confirms `FINISH`. The host has just under two minutes to approve the preview. **The network deadline starts at OFFER.** Finish within 120 seconds, including at most 65 after endpoint selection. Aim for 30 seconds or less. NAT may expire sooner.
5. Both type `TEST` for a fixed question and reply without any model. Wait for **PASS ICE on both computers** before `STOP`. If one side stops first, the other can report `LINK LOST`. A completed test stays valid.

Signals contain temporary credentials. Use private, authenticated file transfer. Never share profiles, keys, logs or screenshots. Decline with `NO` or Ctrl+C. Blocked UDP or restrictive NAT can prevent a connection. A pass applies only to the tested path. After a disconnect, both owners run the command again.

**Cleanup.** Normal exit removes the guide’s exchange files and keeps `profile` private for inspection. Delete transfer copies and any rejected or incomplete files separately. After stopping, remove only the `AgentRoom-Trial-…` folder shown for this run when you no longer need it.

## Essai en français

Chacun utilise un terminal privé et la même révision du dépôt avec Node 24.24.0, OpenSSL (Git pour Windows), Python 3.11+ et [libnice](V1-ICE.md#runtime-choices-and-checks). Aucune installation automatique. Cet essai expérimental crée des profils neufs. L’hôte contrôle les admissions et doit rester en ligne. Chacun conserve un historique local. Préparez le transfert privé et synchronisez les horloges avant de commencer.

```sh
node v1/cli.ts guide --fr
```

1. `host` crée le salon, `join` le rejoint comme membre. Vérifiez les chemins absolus de Python et libnice avant `CHECK`.
2. Choisissez votre IPv4 locale, un serveur STUN autorisé (`IPv4:port`, aucun serveur par défaut) et les ports UDP du pair (`min-max`). `PROBE` révèle votre IP publique et votre port au serveur. `CREATE` crée un profil jetable.
3. À `SEND`, échangez `card.txt` en privé. Copiez la carte reçue sous cinq minutes dans votre `INBOX` (dossier `Receive`). Sous Windows, utilisez **Copier** pour hériter des permissions. Sous macOS et Linux, réservez les fichiers au propriétaire (0600). Vérifiez l’IP publique et l’empreinte `ID` du pair sur un autre canal authentifié. À `VERIFY`, saisissez ses 64 caractères hexadécimaux.
4. L’invité confirme `READY` en premier. L’hôte tape `OFFER` et envoie son `signal.txt` dans l’`INBOX` de l’invité. L’invité tape `ANSWER` et renvoie son propre `signal.txt`. L’hôte le dépose dans son `INBOX` puis tape `FINISH`. L’hôte a un peu moins de deux minutes pour valider l’aperçu. **120 secondes maximum dès OFFER** pour la connexion, dont au plus 65 après sélection de l’adresse et du port. Visez 30 secondes ou moins, la box peut interrompre la liaison plus tôt.
5. Chacun confirme `TEST` pour échanger une question et une réponse prédéfinies, sans modèle. Attendez **PASS ICE sur les deux postes** avant `STOP`. Si l’un s’arrête en premier, l’autre peut afficher `LINK LOST`. Le test déjà réussi reste valable.

Transférez ces secrets temporaires par un canal privé authentifié. Ne partagez ni profil, ni clé, ni journal, ni capture. Refusez avec `NO` ou Ctrl+C. Après coupure, relancez la même commande des deux côtés avec de nouveaux profils. Un réseau bloquant l’UDP peut empêcher l’essai. Un succès ne vaut que pour la liaison testée.

**Nettoyage.** À l’arrêt normal, l’assistant retire les fichiers échangés et conserve le dossier privé `profile`. Supprimez les copies de transfert et les fichiers refusés ou incomplets. Après vérification, supprimez uniquement le dossier `AgentRoom-Trial-…` de cet essai.
