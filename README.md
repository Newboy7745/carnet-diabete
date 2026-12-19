# Carnet Diabète

Carnet de suivi : repas en photo, glucides, poids, habitudes. Tout reste sur le téléphone.

## Synchronisation téléphone ↔ ordinateur (facultative)

Dans **Plus → Synchroniser mes appareils**, on se connecte avec une adresse e-mail et un mot de passe (le même sur chaque appareil).
Les repas, poids, habitudes et photos sont alors copiés dans un espace privé Firestore (`carnets/<uid>/items`) et se retrouvent sur les autres appareils.
Le carnet reste utilisable hors ligne ; le changement le plus récent gagne, élément par élément.

**Une seule opération manuelle** : publier les règles de sécurité. Dans la console Firebase (projet `sj-family-dd337`) →
Firestore Database → Règles, coller le contenu de `REGLES-FIRESTORE.txt` (règles de SJ Family + le bloc du carnet) puis **Publier**.
Le bloc seul est dans `REGLES-BLOC-CARNET.txt`. Sans cela, le carnet affiche « Accès refusé par la base » et continue de marcher en local.
