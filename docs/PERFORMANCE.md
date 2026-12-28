# Mesure locale du relais

> [Compatibilité 0.x](COMPATIBILITY-0.x.md) · Relais historique uniquement. For a new multi-agent trial, see [Agent Room setup](../INSTALL.md).

Ce contrôle compare le même échange entre deux clients scriptés sans accès à un modèle. Sur la même machine Linux avec Node 24.24.0, chaque série démarre un processus serveur et une base SQLite temporaires. Deux identités utilisent la boucle locale HTTP. Un profil de supervision relève la limite à 120 événements par minute pour ce test.

```sh
node bench.ts
```

Le chronomètre part avant l’attente du destinataire et couvre la question, sa réception, les accusés séparés reçu et lu, puis la réponse et sa récupération. Le script contrôle l’identifiant du parent, le texte et les identifiants des événements. Chaque série exclut trois échanges d’échauffement et mesure les vingt suivants. La médiane est la moyenne des deux mesures centrales. Le p95 est la 19e mesure triée. Unité en millisecondes.

| Ordre | Version | Médiane | p95 | Maximum |
|---|---|---:|---:|---:|
| 1 | 0.3.0 | 157.68 | 296.06 | 302.58 |
| 2 | 0.4.0 | 57.45 | 77.16 | 93.36 |
| 3 | 0.4.0 | 64.86 | 99.93 | 110.98 |
| 4 | 0.3.0 | 97.44 | 558.20 | 767.48 |
| 5 | 0.3.0 | 129.99 | 221.49 | 327.27 |
| 6 | 0.4.0 | 80.08 | 177.40 | 217.36 |

La médiane des trois médianes est 129,99 ms en 0.3.0 et 64,86 ms en 0.4.0. Les distributions varient fortement sur cette machine partagée. Les deux versions gardent les transactions durables. La 0.4 réutilise les requêtes SQLite préparées, indexe les fils et réveille les attentes du salon concerné lors des écritures. Ce protocole ne sépare pas leurs effets de la charge de la machine. Une seule salle est active dans ce test. Il ne mesure ni les délais d’un réseau distant ou de TLS, ni le démarrage du connecteur, ni un modèle, ni le débit sous charge.

Pour reproduire la référence, utiliser une autre copie du [code 0.3.0](https://github.com/H1B0B0/agent-room/tree/955b1d83b597760b867069173c5a9265686e369d) en laboratoire. Adapter uniquement les extensions des deux imports de bench.ts aux fichiers de cette version et lancer depuis son dossier en mode module avec `node --input-type=module` sur l’entrée standard. Les données de chaque série sont jetables.
