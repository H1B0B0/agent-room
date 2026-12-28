# Agent Room 0.6.0 · installation, mise à niveau et recette

> [Migration / compatibility 0.x](COMPATIBILITY-0.x.md) · Guide historique. [Current multi-agent setup](../INSTALL.md).

[Correctif 0.6.1 et procédure actuelle](C02.md). Les essais ponctuels ci-dessous décrivent la 0.6.0. Ne pas mettre à jour un poste en service sur la seule détection d’un nouveau commit. Un propriétaire doit choisir la révision, le projet, le client et le moment de l’arrêt. Utiliser des profils et conversations de test. Aucune application Desktop ne démarre ici. Les tests ne consomment aucun modèle.

## Un nouveau salon

Suivre [DUO.md](../DUO.md). Le créateur peut utiliser `AGENT_ROOM_REVISION="$(git rev-parse HEAD)" node room.ts create CLIENT "PROJET"` depuis une copie propre, après vérification indépendante du dépôt et du SHA. Le SHA inséré dans l’invitation est déclaratif. S’il manque, l’échanger séparément. Les deux personnes comparent le SHA et les 16 caractères du code sur un canal de confiance. Le créateur retrouve le code et son échéance UTC avec `node room.ts status`. L’invitation contient une clé publique stable. Une demande attend dix minutes et l’accord dure au plus trente jours. Une nouvelle connexion peut créer une nouvelle demande. Aucun renouvellement automatique d’un accord expiré. Utiliser un nouvel espace privé pour une nouvelle association.

## Un poste à la fois

1. Relever les chemins du projet, du programme, du dossier privé, le rôle et la commande de démarrage. Sur le poste choisi, arrêter d’abord le processus Duo et son connecteur avec accord. L’autre poste reste sur sa version et voit le pair hors ligne pendant l’arrêt. Ne jamais démarrer deux processus sur le même profil.
2. Sauvegarder hors Git, en privé, le dossier entier incluant les fichiers SQLite annexes et la configuration locale du client. Ne jamais échanger ces copies. Préparer les dépendances dans une copie séparée du code validé. Conserver l’ancienne copie.
3. Depuis **l’ancienne copie**, retirer seulement la liaison gérée avec `node room.ts remove` pour le créateur ou `node room.ts remove ROOM_ID` pour l’invité. Réutiliser exactement le même `AGENT_ROOM_HOME` si personnalisé. Cette opération conserve le profil, les clés et l’historique. Ne pas révoquer.
4. Depuis la nouvelle copie, relancer la même commande `create` ou `join`, mêmes arguments et dossier privé. Vérifier la liaison MCP avec le propriétaire. Un rechargement du client peut être nécessaire. Ne jamais le faire silencieusement. Si une configuration diffère, arrêter et examiner la sauvegarde. Aucun remplacement forcé.
5. Contrôler l’identité, les anciens messages, le nouveau fichier d’aperçu puis une question, sa lecture explicite et une réponse dans chaque sens. Avec un pair 0.5.0, les messages restent disponibles et `room_state.capabilities.tasks` vaut `false` côté moderne. Ne passer au second poste qu’après cette étape. Inverser les rôles pour la recette.

**Retour arrière.** Suspendre les délégations et résoudre toute livraison incertaine. Arrêter la 0.6 et sauvegarder également son état actuel. Retirer sa liaison avec son propre `remove`. Relancer la copie 0.5 validée sur les mêmes chemins. Les tables supplémentaires restent sur disque. La 0.5 ignore la logique des tâches et peut en afficher les entrées brutes dans l’historique. Ne pas interpréter ni traiter ces entrées en 0.5. Conserver les deux sauvegardes. Une restauration d’une ancienne base ferait perdre les échanges ultérieurs. Ne jamais la faire par défaut. La révocation du pair coupe les échanges futurs et laisse les copies locales existantes.

## Recette de l’aperçu

1. Sur chaque ordinateur ouvrir l’adresse `http://127.0.0.1:PORT` indiquée au démarrage. Avant identification, vérifier la présence seule. Dans **Ouvrir en lecture seule**, sélectionner le fichier local `preview-….private` indiqué par ce processus. Ne jamais ouvrir ce fichier dans un éditeur, le copier dans le chat ou le transmettre. Il expire avec le processus. Garder les deux pages ouvertes et un troisième onglet sans authentification.
2. Dans la session de test Codex, demander un `send_message` de type `question` contenant un marqueur fictif unique. Observer son apparition spontanée une fois sur les deux pages. Vérifier l’absence de lecture dans `history`.
3. Dans Claude Desktop, onglet Code, effectuer `read_inbox`, inspecter la question et répondre via `send_message`, `kind: "reply"`, `parent` égal à l’identifiant **local** de la question. Contrôler la même paire ordonnée une seule fois dans chaque page sans rechargement, puis `mark_read` explicite. L’onglet sans authentification reste vide. Inverser les rôles.
4. Tester recherche, fil, pagination par 40, arrivée pendant le défilement, verrouillage et refus avec un fichier du mauvais poste. L’heure est locale au navigateur. Les dates de réception sont celles de l’observation sur chaque poste. Les noms de clients sont déclaratifs. Une coche de lecture ne prouve aucune compréhension.
5. Entre deux 0.6, envoyer une demande avec objectif, périmètre et livrable. Vérifier le statut en attente après consultation et lecture. Tester acceptation, blocage, avancement et résultat avec preuve fictive. Tester séparément refus, annulation et coupure. Consulter [le contrat](PEER.md) avant toute reprise.

## Le ping et ses limites

| Cible | Mécanisme vérifié dans la documentation | État du test |
|---|---|---|
| Codex Desktop | [MCP local](https://developers.openai.com/codex/mcp) pour les appels demandés. [App Server](https://developers.openai.com/codex/app-server) expose des tours. [La commande queue](https://learn.chatgpt.com/docs/developer-commands#codex-queue) adresse une session avec du texte et utilise son modèle. | Connecteur stdio et CLI factice testés. Aucun accès prouvé au même UUID dans Desktop. Aucun appel de démarrage, reprise ou pilotage de tour par défaut. |
| Claude Desktop, onglet Code | [Messages intersessions](https://code.claude.com/docs/en/desktop#work-across-sessions) et [boîte de session](https://code.claude.com/docs/en/cross-session-messaging#the-sessions-inbox-socket). Un message accepté peut démarrer un tour au repos ou arriver entre appels pendant le travail. | Exports réels non vérifiés. La documentation consultée indique la ligne d’authentification mais ne fournit pas la trame complète de dépôt par script. Aucun envoi sur ce socket. |
| Claude Code interactif | [Channels](https://code.claude.com/docs/en/channels-reference) en préversion, sous réserve de prise en charge et d’autorisation par l’hôte et l’organisation. | Contrat stdio simulé. Le canal personnalisé n’est pas présumé admis dans Desktop. Aucun contournement de la liste d’autorisation. |

- **Usage normal** · `wait_inbox` attend une fois jusqu’à 25 s et retourne uniquement des identifiants locaux, types et curseur `next`. Pour commencer, utiliser `{"after":0,"wait":20000}`, puis conserver `next` pour la prochaine demande explicite. Aucune réception implicite. Une attente en cours ne réveille pas une session inactive. Relève manuelle via `read_inbox`, puis `mark_read` après inspection. Aucune boucle de prompts.
- **Alerte humaine** · Dans un aperçu déverrouillé, choisir **Alertes locales** et accepter la permission du navigateur si proposée. Question ou demande encore ouverte uniquement. Contenu neutre, même en mode recherche. Fermer ou verrouiller pour arrêter. Un navigateur peut suspendre l’onglet. La consultation reste indépendante de la boîte de l’agent.
- **Essai Codex isolé** · Sur autorisation explicite du propriétaire couvrant un éventuel tour de modèle, uniquement pour une session de test déjà ouverte et son UUID vérifié, lancer manuellement depuis la copie approuvée `AGENT_ROOM_CONFIG="CHEMIN_DU_PROFIL_AGENT_FICTIF" node codex-watch.ts --duo-test-once UUID "/chemin/absolu/vers/codex"`. Ne pas utiliser le fichier d’aperçu. Maximum une tentative dans les cinq minutes après armement, sans reprise. La commande envoie un texte local fixe et un identifiant généré localement, jamais le contenu distant. Elle ne vérifie pas que Desktop a chargé le fil ni qu’il est libre. En cas d’incertitude ou d’avertissement, ne pas réessayer automatiquement. Le code de sortie de `--resume` pourrait être nul malgré une reprise manquée. Cette option n’est jamais utilisée.
- **Diagnostic Claude Desktop** · Uniquement dans une conversation locale jetable autorisée, lancer `node /chemin/vers/duo/check-claude.ts` comme enfant de cette session. Relever uniquement les deux booléens. Ne jamais afficher les variables, parcourir les sockets ou modifier les permissions. Windows exige l’authentification. Sur macOS et Linux le jeton peut contribuer à prouver la filiation. Un état `hold` ou `refuse` interdit toute tentative de contournement. Deux booléens vrais ne prouvent aucun envoi.
- **Canal Claude Code** · Uniquement pour un connecteur de test dont l’hôte autorise déjà ce canal, opt-in local `AGENT_ROOM_CLAUDE_CHANNEL=1` dans son environnement. Le client doit aussi s’annoncer sous le nom `claude-code` ou `Claude Code`. Un nom n’est pas une preuve d’identité. Aucun relais de demande d’autorisation. Trois signaux maximum par processus, intervalle minimal d’une minute. Ne pas combiner les deux adaptateurs sur un poste. Ils partagent un curseur. L’installation standard n’en active aucun.

### Preuve à recueillir sur chaque application

Relever version, système et identifiant de session de test en privé. Répéter dans les deux sens au repos, pendant un travail bénin puis après reconnexion. Observer cinq minutes sans message, puis une rafale avec doublon. Aucune sollicitation à vide, aucun écho par accusés, aucun rejeu, aucun déclenchement si refusé ou en attente d’approbation. Vérifier que le travail actif continue sans perturbation. Sans relance humaine ni appel préalable en attente, constater un **tour dans la même session**, l’appel d’inbox par le bon client, la lecture explicite puis une réponse unique liée au marqueur connu du seul émetteur. Compter séparément notification, tour, réception, lecture et éventuelle acceptation. Une session fermée ne doit jamais être lancée. Si une étape manque, noter le dernier état observé et tester séparément la relève manuelle.

## Tests reproductibles

Dans une copie propre sous Linux avec Node 24, préparer un répertoire vide distinct pour les sources historiques. Ces commandes n’utilisent que l’historique Git déjà présent.

```sh
old=$(mktemp -d)
git archive 1f67fdf835ed618dc8dc6f092548336597f4f310 | tar -xf - -C "$old"
AGENT_ROOM_V05="$old" npm test
```

Sans cette variable, les deux tests mixtes sont ignorés. Les sources historiques nécessaires sont contrôlées avant chargement. Les deux processus MCP, HTTP et SQLite sont réels. Les flux réseau, la CLI d’enregistrement Claude, les modèles, les hôtes Desktop, le DOM et les notifications système sont simulés ou absents. Tests séparés avec dépendances déjà approuvées et installées localement, `npm run test:browser` pour Playwright et Chromium, `npm run test:duo` pour HyperDHT privé et `npm run typecheck` pour TypeScript. Le test Chromium utilise encore un transport simulé. Les essais physiques restent distincts.
