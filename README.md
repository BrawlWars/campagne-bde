# Trésorerie BDE

Panel de suivi pour le trésorier et le vice-trésorier : caisse, revenus, parrainages, achats, dettes et opérations à 9 joueurs.

- `calc.js` : tous les calculs, sans dépendance
- `store.js` : accès aux données (Firebase ou démo en mémoire)
- `app.js`, `style.css`, `index.html` : interface
- `sw.js` : change `V` à chaque mise à jour pour forcer le rechargement

Accès : connexion par e-mail et mot de passe (Firebase Authentication), limitée aux adresses listées dans `firestore.rules`. Ne mets pas les vraies adresses dans ce dépôt.

Les données sont dans `teams/liste/…`, `purchases` et `buyTypes`. Les éléments autres que les revenus sont rangés dans `teams/liste/entries` avec un champ `k` (`op`, `grp`, `mv`, `debt`, `fb`, `adv`, `skip`, `cfg`). Sans champ `k`, c'est un revenu.
