# Trésorerie BDE

Panel de suivi pour une liste BDE : caisse, revenus, parrainages, achats, dettes et opérations à 9 joueurs.

- `calc.js` : tous les calculs, sans dépendance
- `store.js` : accès aux données (Firebase ou démo en mémoire)
- `app.js`, `style.css`, `index.html` : interface
- `sw.js` : change `V` à chaque mise à jour pour forcer le rechargement

Les données restent dans `teams/{code}/…`, `purchases` et `buyTypes`. Les nouveaux éléments sont rangés dans `teams/{code}/entries` avec un champ `k` (`op`, `grp`, `mv`, `debt`, `fb`, `cfg`). Sans champ `k`, c'est un revenu au format d'origine.
