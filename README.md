# Carnet Diabète

Carnet de suivi : repas en photo, glucides, poids, habitudes. Tout reste sur le téléphone.

## Synchronisation téléphone ↔ ordinateur (facultative)

Dans **Plus → Synchroniser mes appareils**, on se connecte avec une adresse e-mail et un mot de passe (le même sur chaque appareil).
Les repas, poids, habitudes et photos sont alors copiés dans un espace privé Firestore (`carnets/<uid>/items`) et se retrouvent sur les autres appareils.
Le carnet reste utilisable hors ligne ; le changement le plus récent gagne, élément par élément.

**Projet Firebase dédié** (aucun lien avec SJ Family) : à créer une fois sur ordinateur, voir `GUIDE-SYNCHRO.md`. Les règles de sécurité sont dans `REGLES-FIRESTORE.txt`. Sans projet configuré, le carnet marche en local uniquement.
