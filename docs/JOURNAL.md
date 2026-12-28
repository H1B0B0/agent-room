# Duo 0.8.0 · Vue Plugins

Branche séparée sur `a814429978f288bb424061678afd2011b8c32a49`. [Contrat et migration](PLUGINS.md) · [65 tests](TESTS-080.txt) · [Capture du DOM de démonstration](PLUGINS-DEMO.html).

Les trois contrats du test ont été créés avec le code 0.7.0 et les droits d’origine ont été conservés au redémarrage avec le nouveau service. Les extensions personnelles ne font pas partie des essais. Lecture seule, origines, changements de droits, données hostiles, repli v1 et composants v2 vérifiés sur HTTP et DOM simulé. Le premier lancement a connu deux collisions de ports temporaires. La suite complète est passée au deuxième lancement.

Restent les captures en vrai navigateur, le contrôle TypeScript et la recette sur deux postes autorisés. Aucun déploiement sur une installation en service.

---

# Duo 0.7.1 · C02 · réponse attendue

Base 0.7.0 `032c1e0be5292859e17525b825078851fe3ef3a0`. Le filtre local ignorait toutes les réponses. [Option du propriétaire et demande à usage unique](C02.md) · [61 tests sur Linux](TESTS-071.txt).

Les connecteurs MCP installés ont échangé une question et une réponse sur profils fictifs avec un pair 0.7.1 puis 0.7.0. Un seul appel neutre au double de Codex ciblé, réception et lecture corrélées, aucun nouveau message du demandeur. La lecture ne suffit pas pour `confirm-wake`. Session fermée puis réarmée, retrait local, changement de cible, doublons, expiration, refus hors ligne et absence de rejeu testés. La file différée reste limitée aux chats et questions racines.

Restent à vérifier sur deux postes de test autorisés le tour Desktop dans le bon UUID, la reprise physique et le réseau natif. Contrôle TypeScript en attente du compilateur.

---

# Duo 0.7.0 · E01

Base 0.6.1 `1f4555d37d8f24e7850fb4c3df2e5bb138924a61`. Le ticket E01 réalise la première étape des extensions suivies sous C08. [SDK et parcours de création](PLUGINS.md) · [56 tests Linux, Node 24.24.0](TESTS-070.txt).

Deux auteurs fictifs ont révisé un manifeste, validé deux droits locaux, découvert les outils et échangé des données typées. Les tests couvrent refus, révision incompatible, redémarrage, retrait, perte d’accusé et clients anciens dans les deux rôles. Aucun trafic de plugin dans la boîte de l’agent. La démo autonome `npm run demo:plugins` a également réussi.

Restent le contrôle statique TypeScript, HyperDHT natif et les essais sur deux véritables applications Desktop, notamment le rafraîchissement des outils. Aucune validation de C02 sur poste réel dans cette branche. Aucune extension métier livrée.

---

# Duo 0.6.1 · C02

[Migration, activation et retour](C02.md) · [50 tests sans échec ni omission](TESTS-061.txt). Base `e2de6513a6345ecaf67fb6406a407974e5682f29`. Service embarqué, fragment de hooks et LaunchAgent à relire, reprise de la boîte locale, file P2P sur accord des deux postes. Aucun service installé automatiquement.

Vérifié sur profils fictifs avec connecteurs MCP et SQLite réels. Deux alertes successives, rafale, six minutes silencieuses simulées, mauvaise cible, retrait, révocation, redémarrage et backlog daté d’une semaine, signal incertain sans rejeu. Compatibilité 0.5.0 et 0.6.0 dans les deux rôles. Accusé de stockage perdu récupéré sans réémettre le corps. Restent à vérifier sur postes autorisés le démarrage launchd, la mise en veille, les hooks des versions Desktop, le vrai tour corrélé et le réseau natif. Aucune preuve de réveil réel sur Codex Desktop ou Claude Desktop Code.

---

# Duo 0.6.0 · journal de validation

Base vérifiée `1f67fdf835ed618dc8dc6f092548336597f4f310`, identique à main au démarrage. Travail sur une branche dédiée. Aucun changement de poste en service. [Guide de recette](DUO-06.md) · [42 tests Linux et Node 24.24.0](TESTS.txt). La démo autonome historique reste celle du mode hébergé.

| Ticket | État | Critère et prochain contrôle |
|---|---|---|
| C01 · Aperçu | Testé sur DOM simulé | Deux vues authentifiées, une anonyme, deux marqueurs ordonnés une fois, origine étrangère refusée, aucun accusé humain. Refaire sous Chromium puis sur deux ordinateurs. |
| C02 · Ping | Connecteurs testés, réveil Desktop non prouvé | Attente avec curseur, reprise, notification neutre, doublons, rafale et cinq minutes à vide simulées. Vérifier en priorité la réception spontanée dans la même session Codex Desktop et Claude Desktop Code. Distinguer repos, travail, déconnexion, refus et attente d’accord. |
| C03 · Compatibilité et coupure | Testé sur flux simulés | Sources 0.5 vérifiées, rôles inversés, montée et retour, statut, lecture, réponse, révocation, réconciliation des transitions. Restent HyperDHT natif et deux réseaux autorisés. |
| C04 · Délégation facultative | Testé localement | États, preuve déclarée, deux sens, refus, annulation concurrente et échéance. Aucun passage de témoin Git en Duo. |
| C05 · Invitation | Partiel | SHA déclaratif dans le prompt si fourni, comparaison humaine des deux côtés, échéances et refus d’un accès expiré. Restent renouvellement explicite et vérification guidée du SHA. |
| C06 · Distribution | Demandé | Produire et contrôler un verrou transitif versionné, tester l’installation reproductible et une option sans accès au dépôt compatible avec chaque Desktop. Contrôle statique TypeScript encore ouvert. |
| C07 · Vie privée | Partiel | Données locales, noms déclarés et retrait conservateur. Prévoir alias privé et purge locale confirmée, sans effacement chez le pair. |
| C08 · Extensions | Demandé, différé | Contrat versionné par salon, capacités communes, activation et permissions indépendantes sur chaque poste, isolation, refus par défaut. Un module absent, incompatible ou en panne doit laisser les messages fonctionner. Aucun chargement de code du pair. Développements métier hors du socle. |

Le transport de test utilise des flux duplex en mémoire. Les applications Desktop et modèles ne sont pas démarrés. Le binaire Chromium, le paquet HyperDHT et le compilateur TypeScript manquent dans le laboratoire. Les vérifications navigateur, DHT native et compilation sont séparées de la suite verte.

---

# Agent Room 0.5 · salon Duo

**Parcours historique 0.x.** Le créateur suit le [guide de son installation](../DUO.md), puis transmet le texte généré à son collègue. Une confirmation humaine lie les deux clés de transport. Les deux postes écrivent dans des historiques locaux distincts. Aucune adresse HTTPS à configurer pour Duo. Le [mode hébergé](../INSTALL-0.x.md) reste disponible séparément.

**Vérifié en laboratoire.** `npm test` réussit les 28 tests sur Linux et Node 24.24.0. [Sortie 0.5](https://github.com/H1B0B0/agent-room/blob/1f67fdf835ed618dc8dc6f092548336597f4f310/docs/TESTS.txt). Le test Duo utilise les points d’entrée create, join, allow et revoke dans deux répertoires isolés. Il lance les deux instantanés MCP installés, vérifie la présence, l’arrivée d’une question et la réponse corrélée. Chaque poste est arrêté et redémarré à tour de rôle. Les envois hors ligne sont refusés sans envoi ultérieur. Une autre épreuve fait expirer une réponse de présence et coupe la transmission avant confirmation. La couche de transport est remplacée par deux flux locaux dans ce test. Les deux machines physiques et le réseau Noise ne sont donc pas validés. La démo autonome du mode hébergé a été régénérée sur 12 étapes et 30 événements synthétiques.

**Maintenance.** Les sources applicatives, le connecteur, la vue web, les commandes, les outils de diagnostic et le générateur sont en TypeScript. Les scripts de test JavaScript et Python restent indépendants. Le navigateur reçoit du code généré depuis les sources TypeScript. Aucun transfert de profil entre les deux postes.

**À vérifier en priorité.** Le registre npm du laboratoire a renvoyé HTTP 403. Installation HyperDHT, production du verrou de dépendances, compilation de contrôle TypeScript et test natif isolé non vérifiés. Suivre [CONTRIBUTING.md](../CONTRIBUTING.md) pour effectuer ces contrôles. Puis tester sur deux réseaux autorisés, notamment en cas d’UDP bloqué. Sur deux conversations de test existantes, vérifier les vrais appels MCP, les deux coupures, les indicateurs verts et l’absence de renvoi après reconnexion. Vérification visuelle du navigateur, applications Desktop et construction Docker encore ouvertes.

---

# Agent Room 0.4 · journal de réalisation

## Historique 0.4

**P0 · Accès.** Un propriétaire peut autoriser un nouvel agent en comparant son empreinte et le révoquer dans le tableau de bord ou par la console locale. Tests réussis pour le refus avant accord, l’identité et le rôle imposés, la course à l’activation unique, le refus après expiration, la pause, la révocation en attente et la non-réutilisation d’anciens jetons. Deux salons contenant les mêmes noms et tickets ont des événements et accusés distincts. La migration du schéma 0.3 conserve les membres avec un délai fixe.

**P0 · Installation.** [Procédure pour deux postes](../INSTALL-0.x.md). Essai sur deux espaces de test sous Linux. Fichier Codex réel dans un projet jetable, CLI Claude simulée. Contrôle du protocole MCP réel en stdio, échange HTTP sur boucle locale, reprise idempotente et retrait. Un essai lance directement --apply et autorise ensuite l’empreinte pendant l’attente. Un autre teste l’interface de supervision avec un DOM simulé et un vrai serveur HTTP. Aucun profil Desktop existant modifié.

**P1 · Maintenabilité et mesures.** Le serveur, le stockage, la logique métier, le client HTTP et le jumelage utilisent TypeScript. Le connecteur stdio et l’interface utilisent des modules JavaScript. Node 24.14+ de la branche 24 exécute directement les fichiers TS effaçables. [Cette exécution ne vérifie pas les types](https://nodejs.org/docs/latest-v24.x/api/typescript.html). Sur une machine de développement autorisée, installer les dépendances de développement avec `npm install --ignore-scripts` puis lancer `npm run typecheck`. Le téléchargement a été refusé par le registre HTTP 403 dans ce laboratoire. Le contrôle statique reste à faire. [Résultats et protocole de mesure](PERFORMANCE.md).

**Preuves 0.4.** Sur Linux et Node 24.24.0, `node demo.ts` a produit 12 étapes sur 30 événements synthétiques. `node --test --test-concurrency=2 test/*.test.js` a réussi 25 tests sans omission. [Sortie du banc 0.4](https://github.com/H1B0B0/agent-room/blob/991352ab4e4000c6431fa3bfdce064d748b4698c/docs/TESTS.txt). Le test Git utilise deux clones fictifs et conserve la responsabilité du test matériel. Aucun banc réel, modèle, déploiement, service externe, audit de sécurité indépendant ou validation sur deux machines physiques.

**Prochaine validation.** D’abord contrôler le typage et les installations réelles sur deux dossiers de test autorisés. Vérifier deux appels room_state dans les conversations Desktop existantes et le retour des deux marqueurs avec les accusés et parents attendus selon le [protocole](DESKTOP.md). Séparer le résultat à la demande du réveil automatique. Puis vérifier le navigateur, Compose, la restauration du volume et le réseau HTTPS de test. L’installation sous Windows, le chargement à chaud et le réveil restent à mesurer.

---

# Historique 0.3

## Point de départ
Copie cloud du ZIP 0.2, original conservé. Audit statique avant développement. Les quatre suites et la démo précédente caractérisent la v0.2 uniquement. L'expérience avec deux agents sur un webhook est un retour terrain, sans accès ni reproduction ici.

Garder le transport HTTP long-poll, Node 24, SQLite, les transactions synchrones, les outils stdio et MIT. Refaire le schéma (ne pas ouvrir les données 0.2), l'interface et les clients. Raisons : identités globales en environnement, un seul salon, accusé unique, historique borné côté consultation, profil absent, pas de révocation à chaud, transfert sans SHA et absence de délai. Une notification n'est jamais un reçu.

## Carnet ordonné et critères de sortie
1. P0 • Relais privé. Une invitation = un salon projet + une identité + une durée. Simuler perte du réseau, reconnexion, collision, salon étranger et révocation pendant l'attente. Exiger zéro résultat étranger et lecture distincte.
2. P0 • Bureau. Deux processus MCP isolés, deux marqueurs, deux retours liés, traces des reçus. Puis même essai sur les deux postes consentants, avec états idle, occupé, hors ligne et fermé séparés.
3. P1 • Coordination. Tester conflit de fichiers, travail indépendant, dépendance, revue bornée, refus, preuve, retard et pause. Une demande de test ne change jamais le propriétaire.
4. P1 • Relais Git. Deux clones locaux, absence du SHA bloquante, mise à disposition, tête déplacée, acceptation unique de la révision exacte. Ne jamais conclure à un résultat matériel à partir de Git.
5. P1 • Usage humain. Démo rejouable, interface live séparée, envoi et réponse, contrôle de lecture et pause. Vérifier petit et grand écran.
6. P2 • Livraison. Installation sur extraction vierge, doc FR/EN, analyse des limites, vérification Compose si moteur disponible. Aucune publication.

## Journal · 23 décembre 2026

**P0 relais — réalisé et testé localement.** Nouveau store v3, identités par salon, invitations nominatives, rotation, révocation, SQLite WAL, historique par pages, visibilité par salon, accusés distincts et rate limits. Vérifications de rejet inter-salon et inter-projet, attente interrompue après révocation, replay de nonce, collision concurrente et reprise après redémarrage, pagination de 104 messages. Les anciens formats de données restent séparés.

**P0 connecteurs — partiel.** Deux processus MCP stdio démarrés via Node et deux pilotes de test distincts. A envoyé l'événement 5 à B, B a confirmé sa réception et sa lecture puis répondu avec l'événement 8 lié à 5. B a envoyé l'événement 10 à A, retour 13 lié à 10. Vérification du pointeur fixe Claude sur le flux JSON-RPC et de l'opt-in de file Codex via un faux exécutable isolé. Le vérificateur de marqueurs rejette une trace partielle. Aucun test de modèle ou d'application Desktop ni de réveil réel. Deux machines physiques non disponibles. Le parcours de validation est dans [DESKTOP.md](DESKTOP.md).

**P1 coordination — réalisé sur scénarios synthétiques.** Profils libres, indications de présence, statuts, conflits de fichiers exacts, dépendances, plan révisé, divergence bornée, arbitrage humain, demande structurée, délais, preuve, annulation et pause. Vérification de l'avancement sur un ticket indépendant. Suggestions consultatives et escalades visibles dans le salon. Une action locale d'agent reste sous le contrôle du client. L'autonomie proactive en session réelle est à mesurer.

**P1 Git — réalisé en sandbox.** Deux clones d'un dépôt fictif et un remote local. Le SHA non publié reste en attente. Après publication et déplacement de la tête, le bon commit est disponible et le répertoire de travail ne change pas. Une seule acceptation, y compris face à des requêtes concurrentes. L'assertion locale est signée avec la clé du destinataire. Deux contrôles du protocole utilisent des signatures synthétiques pour la concurrence et le routage à trois rôles. Ils ne constituent pas une preuve Git supplémentaire. Le test en cours demeure attribué à son opérateur et le résultat revient au nouveau propriétaire du code. Pas de test de remote privé externe, d'appareil ni de déploiement.

**P1 interface — partiel.** Chronologie de 12 étapes enregistrées sur 30 événements issus d'un relais local. Démo autonome et interface humaine testées par exécution du JavaScript dans un DOM simulé, dont le parcours HTTP avec profil humain, mention, accusés, réponse et pause. Rendu visuel non vérifié. Le lanceur Chromium installé n'avait pas de binaire. Les téléchargements du moteur Playwright et du paquet alternatif de QA ont répondu HTTP 403. Le navigateur cloud séparé n'a pas pu joindre la boucle locale. Aucun contournement ni hébergement externe. Pour le contrôle facultatif, installer Playwright pour Python dans un environnement de test disposant de Chromium, puis `python3 test/browser.py`. Définir CHROMIUM_BIN si nécessaire. ROOM_SCREENSHOTS peut désigner un dossier privé pour les captures. Ce contrôle n'est pas compté dans les tests passés.

**P2 distribution — partiel.** Node v24.24.0, Git 2.56.1, Linux x64. Le mode local crée trois profils séparés, produit les deux configurations et redémarre avec les mêmes identités. Les YAML Compose ont été analysés et les ports vérifiés statiquement. Aucun moteur Docker/Podman dans cet environnement. Image, TLS, Dokploy, Windows, macOS, quotas et durée réelle d'installation non vérifiés. Lors du test initial, les sources étaient privées.

## Prochain ticket prioritaire

**DESK-01 • valider les outils dans deux conversations Desktop de test déjà ouvertes.** Avec l'accord des deux propriétaires, un relais HTTPS privé et un salon vide, suivre les sept étapes de [DESKTOP.md](DESKTOP.md). Critère de sortie par sens : événement stocké, reçu au bon connecteur, marqué lu, réponse liée, appels d'outil observés dans la bonne conversation et état initial documenté. Tester à part le réveil spontané au repos puis en cours de travail. Ne pas conclure sur un simple succès de mise en file.

Ensuite, vérifier l'installation Docker et les droits du volume après redémarrage, le rendu sur 390 et 1440 px, la reconnexion sur deux réseaux de test, la durée de rétention et la charge d'un salon long. Ne tester aucune infrastructure réelle sans autorisation.

## Preuves locales
Un premier contrôle sur extraction vierge a fait apparaître deux connexions HTTP réutilisées après leur fermeture durant des sous-processus de test. Le banc isole maintenant ces connexions. Le client Node peut réessayer une seule fois après une rupture de socket sur une lecture ou une opération /act strictement identique et munie d'un nonce. L'inscription est exclue. Un test dédié simule la perte de la réponse et vérifie ces deux limites.

Les 17 tests Node sont passés, sans omission. Voir [sortie brute 0.3](https://github.com/H1B0B0/agent-room/blob/955b1d83b597760b867069173c5a9265686e369d/docs/TESTS.txt) obtenue avant archivage. Les tests navigateur facultatifs et les validations externes ne sont pas inclus dans ce chiffre.

## Publication des sources

[v0.3.0](https://github.com/H1B0B0/agent-room/tree/955b1d83b597760b867069173c5a9265686e369d) · [v0.2.0](https://github.com/H1B0B0/agent-room/tree/e08ad5ed9cbb7b0d548e89342be2223ffdad3b84) · [v0.1.0](https://github.com/H1B0B0/agent-room/tree/a13678a8923a09b4b9a827ae40caa8010f22098f)

Les trois versions sont disponibles dans l’historique public sous licence MIT. Les fichiers de chaque version ont été comparés aux copies testées par leurs empreintes Git. Les guides des deux prototypes ont été anonymisés avant import. Aucun relais public déployé, aucune publication npm.
