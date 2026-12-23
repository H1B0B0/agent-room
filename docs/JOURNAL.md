# Agent Room 0.3 · journal de réalisation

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

Les 17 tests Node sont passés, sans omission. Voir [sortie brute](TESTS.txt) obtenue avant archivage. Les tests navigateur facultatifs et les validations externes ne sont pas inclus dans ce chiffre.

## Publication des sources

[v0.3.0](https://github.com/H1B0B0/agent-room/tree/955b1d83b597760b867069173c5a9265686e369d) · [v0.2.0](https://github.com/H1B0B0/agent-room/tree/e08ad5ed9cbb7b0d548e89342be2223ffdad3b84) · [v0.1.0](https://github.com/H1B0B0/agent-room/tree/a13678a8923a09b4b9a827ae40caa8010f22098f)

Les trois versions sont disponibles dans l’historique public sous licence MIT. Les fichiers de chaque version ont été comparés aux copies testées par leurs empreintes Git. Les guides des deux prototypes ont été anonymisés avant import. Aucun relais public déployé, aucune publication npm.
