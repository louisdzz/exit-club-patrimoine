# Exit Club · le code de sécurité de « Mon patrimoine »

La page « Mon patrimoine » de l'Exit Club (app.exit.club/patrimoine) permet à un membre de voir tout son patrimoine sur une page, sans connecter de banque.

Ce dépôt publie, en lecture seule, le code qui prouve que l'Exit Club n'a accès à rien :

- le patrimoine reste sur l'appareil du membre ;
- la sauvegarde est chiffrée dans le navigateur (AES-256-GCM, clé tirée d'un code de 20 caractères par PBKDF2, 210 000 tours) avant d'être envoyée ;
- le code de récupération ne quitte jamais l'appareil : le serveur garde une enveloppe qu'il ne peut pas ouvrir ;
- le membre peut choisir de ne rien sauvegarder chez l'Exit Club.

## Les fichiers

- `src/lib/patrimoine-coffre.ts` : Le cadenas : création du code de récupération, chiffrement AES-256-GCM, clé tirée du code (PBKDF2, 210 000 tours), liste de ce qui est sauvegardé.
- `src/components/patrimoine/Coffre.tsx` : Ce qui part vers l'Exit Club : seulement la copie déjà chiffrée, ou rien en mode « Ne rien sauvegarder chez l'Exit Club ».
- `src/app/api/patrimoine/coffre/route.ts` : Ce que le serveur garde : l'enveloppe chiffrée telle quelle, sans pouvoir l'ouvrir.
- `src/app/api/patrimoine/avis/route.ts` : Les étoiles données aux établissements, et la moyenne affichée à partir de 3 notes.
- `src/app/api/patrimoine/fonds/route.ts` : Les fonds partagés volontairement : nom, année, deux chiffres pour 100 € versés, jamais un montant.
- `src/lib/patrimoine-fonds.ts` : Le partage des fonds côté navigateur : pour lire, aucun nom de fonds n'est envoyé, seulement des empreintes.

## La version

Version en ligne correspondante : `41700e8` (03/12/2026). La même version est affichée sur https://app.exit.club/code/patrimoine, page construite en même temps que le site.

## Vérifier soi-même

Ouvrir la page Mon patrimoine, puis les outils de développement du navigateur, onglet Réseau. Le seul envoi qui contient le patrimoine va vers `/api/patrimoine/coffre` : c'est une enveloppe chiffrée illisible.

## Droits

Tous droits réservés. Lecture libre à des fins de vérification. Voir LICENSE.
