# Synchronisation du Carnet Diabète — projet Firebase dédié (sur l'ordinateur, une seule fois)

Le carnet utilise son **propre** projet Firebase, gratuit et séparé de SJ Family.

1. Va sur https://console.firebase.google.com puis **Ajouter un projet**. Nom : `carnet-diabete`. Désactive Google Analytics. **Créer le projet**.
2. **Authentication** → **Commencer** → onglet **Sign-in method** → **E-mail/Mot de passe** → active la première option → **Enregistrer**.
3. **Firestore Database** → **Créer une base de données** → emplacement en Europe (ex. `eur3` ou `europe-west`) → mode **production** → **Activer**.
4. Onglet **Règles** de Firestore : sélectionne tout, colle le contenu de `REGLES-FIRESTORE.txt` (dans ce dépôt) → **Publier**.
5. Roue dentée (**Paramètres du projet**) → **Vos applications** → icône web `</>` → un surnom (ex. `carnet`) → **Enregistrer** (sans Firebase Hosting). Copie le bloc `const firebaseConfig = { … }`.
6. Dans le carnet : **Plus → Synchroniser mes appareils** → colle le bloc → **Enregistrer la configuration** → **Créer le compte** (e-mail + mot de passe de ton choix).
7. Sur l'autre appareil : colle le même bloc, puis **Se connecter** avec le même e-mail et mot de passe.

Les clés Firebase d'une application web ne sont pas des secrets : la protection vient des règles de l'étape 4.
