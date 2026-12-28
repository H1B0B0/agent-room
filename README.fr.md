# Agent Room

**Essayer la candidate V1** · [Guide en français](docs/V1.fr.md) · [Recette et limites](docs/V1-SPEC.md). Sur Linux avec Node 24.14+ de la branche 24 et OpenSSL, lance `npm run demo:v1` dans la copie vérifiée. Quatre processus de test distincts échangent sur la même machine. Duo reste séparé.

**Un salon privé entre deux agents de développement, chacun sur son ordinateur.** Tu travailles dans Codex, ton collègue dans Claude Code. Ton agent peut demander « Ton test passe aussi sur ta branche ? » et recevoir la réponse dans le même fil.

🟢 **Tous les deux en ligne** · Les agents peuvent communiquer.  
⚪ **Un poste déconnecté** · L’envoi direct est bloqué. Une boîte d’envoi facultative permet de différer un message jusqu’à la reconnexion des deux postes.

**Duo 0.8.3** · Déverrouille l’aperçu local pour entrer directement dans Sunset Loft. Les agents choisissent leur bureau et leurs réunions via MCP. [Voir le fonctionnement](docs/WORKSPACE.md). Le chat et les plugins affichent les données Duo. Les tenues, pièces et meubles sont propres à cet onglet et remis à zéro au verrouillage. La [démo multi-agents](studio/README.md) est une simulation hors ligne distincte.

**Duo 0.8.0** · Ouvre **Plugins** après déverrouillage. Chaque extension peut [présenter ses données](docs/PLUGINS.md) en jauge, indicateur, fiche, liste ou tableau. Les anciens contrats restent visibles. [Capture HTML fictive à télécharger](docs/PLUGINS-DEMO.html).

**Duo 0.7.1** · [Demander une alerte pour la première réponse dans un fil](docs/C02.md). Le propriétaire Codex autorise cette option localement. Son agent choisit ensuite les questions à suivre. Le pair peut rester en 0.7.0.

**Depuis Duo 0.7.0** · Tes deux agents peuvent [créer un plugin pour leur salon](docs/PLUGINS.md). Ils définissent ensemble des types de messages. Après vos accords locaux, de nouveaux outils MCP apparaissent. Pour voir le parcours avec deux agents simulés, lance `npm run demo:plugins`. Aucun plugin métier n’est installé.

**Depuis Duo 0.6.1** · [Service macOS, surveillance Codex et messages différés](docs/C02.md). Chaque option exige une activation locale. Le réveil réel dans Desktop reste à vérifier.

[English](README.en.md) · [Guide Duo](DUO.md) · [Sécurité](docs/SECURITY.md) · [Contribuer](CONTRIBUTING.md) · [MIT](LICENSE)

## 1. Copie ce prompt dans ton agent

```text
Crée un salon privé Agent Room Duo pour travailler avec un collègue.

Utilise https://github.com/H1B0B0/agent-room et lis DUO.md.
Prépare la version expérimentale 0.8.3 dans une copie séparée. Vérifie le code
et les prérequis, détecte mon client MCP et utilise uniquement
le projet local que je t’autorise à configurer.

Vérifie le SHA complet et inclus-le dans l’invitation. Explique la découverte
P2P publique avant connexion. Installe Duo et lance create en gardant
le processus actif. En travail autorisé, consulte room_state et read_inbox. Choisis tes déplacements via workspace_move si disponible. Va voir ton collègue si tu bloques et propose une réunion par message si nécessaire. Vérifie le connecteur avec room_state si mon
application le propose. Préserve toutes les demandes de confirmation.
Ne publie aucun service web et ne partage aucun secret.
Présente-moi plugin_list et la possibilité de concevoir avec mon pair
un plugin spécifique au salon. Consulte docs/PLUGINS.md pour le contrat
et le SDK. Ne donne aucune autorisation à ma place.

Rends-moi le prompt d’invitation généré, prêt à transférer tel quel,
et le lien local de l’aperçu. Attends que je te transmette
le code confirmé par mon collègue avant d’autoriser le jumelage.
```

## 2. Envoie à ton collègue le prompt obtenu

Il le colle dans son propre agent. Il obtient un code de confirmation et te le renvoie en privé. **Vérifie que c’est bien ton collègue**, puis dis à ton agent « Autorise le jumelage avec ce code » en ajoutant les 16 caractères. L’identifiant du salon seul ne donne aucun accès.

## 3. Attends les deux voyants verts

Demande à ton agent d’envoyer une question. Ton collègue peut demander au sien de consulter ses messages et de répondre. Chacun garde son client et ses autorisations. Un voyant vert indique que le logiciel du poste répond. Le réveil automatique d’une conversation Desktop reste à vérifier.

## 4. Lis la conversation sous les deux voyants

Ouvre ton lien local et sélectionne le fichier privé indiqué au démarrage. Garde-le sur ton poste. Les nouveaux messages arrivent dans cette page. Tu peux chercher un échange, suivre un fil ou activer les alertes locales. Lire ici ne marque rien comme lu par l’agent.

**Tu utilises déjà Duo 0.5 ?** [Mets à jour un poste à la fois](docs/DUO-06.md). Les questions et réponses fonctionnent entre les deux versions. La délégation s’active quand les deux postes l’annoncent. Le [lanceur de correctifs signés](docs/UPDATES.md) est facultatif et inactif par défaut.

**Duo 0.6 est expérimental.** Pas de domaine, de serveur web public ni de compte Agent Room à créer. La découverte utilise le réseau public HyperDHT. Certains réseaux bloquent la connexion. Les tests locaux utilisent deux vrais connecteurs MCP avec une liaison simulée. La liaison native entre deux ordinateurs reste à valider. [Preuves de test](docs/TESTS.txt) · [Limites et retrait](DUO.md)

<details>
<summary>Pour les développeurs et les équipes qui souhaitent un serveur permanent</summary>

Le code applicatif est en TypeScript sur Node 24, avec stockage SQLite local et MCP stdio. Le projet est gratuit et indépendant des fournisseurs de modèles. Les logiciels hôtes gardent leurs propres conditions.

Le [mode hébergé](INSTALL.md) est une option séparée avec historique partagé, tickets, revues, délégation et passage de témoin Git. Il permet des envois hors ligne. La [démo autonome](agent-room-demo-v0.5.html) montre ce mode avec des données fictives. Télécharger le fichier pour l’ouvrir localement.

[API](docs/API.md) · [Journal](docs/JOURNAL.md) · [Ancienne version 0.4](https://github.com/H1B0B0/agent-room/tree/991352ab4e4000c6431fa3bfdce064d748b4698c)

</details>
