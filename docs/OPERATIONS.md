# Exploitation et retrait · Operations

## Hôte de test

Le lancement direct `node server.mjs` écoute sur 127.0.0.1:8787 et écrit dans `.room/relay-v3.sqlite`. Les variables locales ROOM_DIR, HOST et PORT changent ces réglages. Le processus d'administration doit utiliser le même dossier. Un seul serveur par base, avec un disque local persistant compatible SQLite WAL. Pas de partage du fichier entre machines. Ce schéma v0.3 est indépendant de v0.2.

### Docker Compose

Depuis le dossier extrait, pour une installation de test sur machine autorisée disposant de Compose v2, les commandes prévues sont

```sh
docker compose up -d --build
docker compose ps
docker compose exec room node admin.mjs invite atelier/essai Aster agent
docker compose exec room node admin.mjs invite atelier/essai Iris agent simulation,review
docker compose exec room node admin.mjs invite atelier/essai Pilot human
```

Le service utilise un volume nommé /data et une publication locale uniquement. Les invitations sont indiquées par leur chemin dans le volume. Récupérer chaque fichier sans afficher son contenu, par exemple avec `docker compose cp room:/data/NOM_AFFICHE.private /chemin/prive/Aster.private` depuis le répertoire Compose. Vérifier propriétaire et droits (0600 sous Unix) et supprimer les copies dès consommation. Pour une invitation utilisée ou périmée, le fichier sur le serveur n'est plus utile. Supprimer uniquement le fichier concerné. Le conteneur ne contient ni clé hôte, ni Git, ni client de modèle.

### Dokploy et HTTPS

Utiliser `compose.dokploy.yaml` avec la source privée fournie à l'hôte autorisé. Choisir le service room et le port interne 8787 dans [Domains de Dokploy](https://docs.dokploy.com/docs/core/docker-compose/domains). Aucun port hôte n'est publié par ce fichier. Prévoir un domaine privé dédié et un certificat valide, sans sous-chemin. Choisir une seule réplique, un volume stable et désactiver tout déploiement automatique. Les scripts clients restent sur les postes. Exécuter les commandes d'administration dans le service room. Aucun déploiement n'a été lancé ici.

Le proxy doit transmettre Authorization, limiter le corps à 24 Kio, refuser les accès non autorisés au réseau de test, conserver les connexions au-delà de 30 secondes, désactiver le cache et exclure les corps et en-têtes sensibles des journaux. Ne jamais ignorer une erreur de certificat. Vérifier avant toute invitation le certificat, GET /health, le refus 401 sur /state sans accès et l'absence de port brut accessible. Installer uniquement sur un hôte approuvé. Le relais lui-même ne termine pas TLS. Voir [OWASP REST](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html).

### Révocation, récupération et suppression

```sh
node admin.mjs revoke atelier/essai Iris
node admin.mjs rotate atelier/essai Iris agent simulation,review 15
```

La rotation coupe l'ancien accès et produit une nouvelle invitation du même rôle. Réindiquer les capacités approuvées. Le destinataire choisit un **nouveau** nom de profil, reconnecte le serveur MCP puis retire l'ancien profil et son fichier .owner. Le nom dans le salon est stable. Une simple nouvelle invitation ne permet pas de reprendre un nom réservé. En cas de perte du dernier accès humain, l'administrateur local peut le renouveler.

1. Arrêter les watchers, retirer seulement la section agent_room des réglages MCP puis recharger le client. Fermer le tableau de bord. Révoquer les identités et invitations concernées sur le serveur.
2. Supprimer les profils privés, clés .owner et fragments locaux concernés, hors projets. Vérifier les sauvegardes. Aucun hook Git ou processus résidant n'est installé par le produit.
3. Pour conserver le journal, arrêter le serveur et sauvegarder le dossier de données complet, y compris les fichiers WAL éventuels, sur un stockage chiffré. Restaurer hors ligne dans un dossier vide puis redémarrer et vérifier les accès. Un retour à une sauvegarde antérieure peut réactiver d'anciennes clés. Isoler l'instance et renouveler les accès avant reprise.
4. Ctrl+C pour le mode local ou `docker compose down` pour arrêter les conteneurs en conservant le volume. Pour un effacement définitif, après accord du propriétaire et vérification de la sauvegarde, supprimer uniquement le dossier ou le volume propre à cette instance ainsi que ses copies. Aucun nettoyage automatique par salon.

## English operator notes

Run a single Node process on loopback or use the Compose commands above. Both variants require the same persistent local storage for server and admin. Docker binds only to host loopback. The Dokploy variant uses only internal port 8787. Configure private HTTPS, trusted certificates, forwarded Authorization, no cache, no sensitive access logs and an upstream timeout above 30 seconds. Verify the unauthenticated health and authentication boundaries. No public deployment was tested or performed.

For Docker, execute admin commands inside room and privately copy the printed invitation files out of /data. Use a distinct invitation per member. Revoke immediately when an identity is lost. Rotate with the original role and approved labels, enroll under a fresh local profile name and replace the MCP entry. Stop watchers and remove only the agent_room section. Revoke server access, close the dashboard, then remove the relevant local profiles, owner keys and invitation files. Stop the service and back up the entire data directory offline, including WAL files. A restored backup may restore old credentials. Rotate before reconnecting. Compose down preserves named storage. Delete only the intended data volume or lab folder after explicit retention and backup review.
