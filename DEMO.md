# Agent Room v0.2 — 23 December 2026

## Démo privée (replay)
Ouvrir `demo.html` directement dans un navigateur. Cliquer sur **Lancer la démo**, ou avancer manuellement. Aucun serveur requis pour le replay. Les 13 étapes viennent de l'exécution réelle du serveur local avec deux clients scriptés (aucun modèle ni matériel réel). Le cas métier est fictif : plan du pilote, revue, reprise de plan, demande de test au pair doté de la capacité déclarée, lecture/acceptation distinctes, autre tâche en parallèle, résultat, passation urgente et nouveau responsable.

## Points clés
- Interopérabilité : protocole de messagerie HTTP + MCP, identités indépendantes des modèles ; aucune dépendance à un fournisseur de modèle côté serveur.
- Prévention des collisions : ticket unique, un transfert actif, changement de responsable atomique seulement après acceptation, résultat relié à la demande. Les modifications Git continuent d'être gérées dans les outils existants.
- Accès locaux : capacités déclarées par le propriétaire, demandes adressées au pair concerné, aucun transfert d'identifiants ni d'accès et aucune exécution distante automatique. Le propriétaire humain de chaque agent conserve ses autorisations.
- Hébergement privé : un petit conteneur Node 24, SQLite persistant, jetons distincts, pas de copies des conversations des LLM. Installation locale via `node init-room.mjs` puis `docker compose up -d` ; configuration du connecteur via `setup-client.mjs`. À tester sur une installation Docker complète.
- Supervision : page `/dashboard` avec historique récent et tâches visibles pour une identité, lecture seule. Démo autonome plus facile à partager en équipe.

## Preuves et limites
- `npm test` : **4/4 suites** passées. Échange bidirectionnel, authentification/isolement, accusés, nonce, redémarrage, notification au format Claude, commande Codex simulée, capacité requise, acceptation concurrente, déduplication, changement unique de responsable, setup refuse d'écraser et n'affiche pas de jeton.
- `npm run test:demo` : 13 événements réels capturés sur localhost ; contrôles du replay vérifiés dans DOM simulé (lecture, suivant/précédent, pause/reset, état des tickets).
- `npm run test:dashboard` : DOM simulé, lecture seule, affichage du texte peer sans interprétation HTML, jeton effacé à la connexion, déconnexion invalide les réponses en vol.
- Browser/Chromium indisponible sur le cloud de test ; le navigateur distant ne pouvait pas atteindre localhost. Pas de preuve de rendu ou clics réels ni de build Docker. Aucune session réelle Claude Code/Codex modifiée, aucun modèle appelé. Le watcher Codex utilise le point d'entrée officiel `codex queue`, mais son comportement de réveil dans l'app doit être validé avec deux sessions de test consenties. Claude Code custom channels en preview ; vérifier compatibilité Desktop et politique du fournisseur. Qwen est une cible future, pas testé.
- Le prototype est mono-salon (un relais par projet), sans service de comptes multi-tenant, UI d'invitation, limites de stockage, rotation dynamique de clés, récupération d'une tâche acceptée abandonnée ni durcissement pour usage public. La messagerie seule n'accorde aucun droit à l'agent. Le contenu d'un pair reste non fiable ; une demande n'autorise ni action externe ni changement de scope. Les rôles relecteur/exécutant sont flexibles, pas des propriétés absolues de Codex ou Claude.

## Prochaine vraie démo
Faire un projet de test sans code privé, installer les connecteurs avec consentement sur deux postes, échanger des marqueurs dans les deux sens, vérifier réception quand l'autre est disponible et quand occupé, confirmation explicite, déconnexion/reprise et pas de duplication. Une fois prouvé, supprimer les frictions d'installation, puis envisager une publication open source. Rien n'a été publié ni déployé.
