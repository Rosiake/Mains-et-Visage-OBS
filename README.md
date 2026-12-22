# ✋ Mains & Visage pour OBS

Ta webcam suit tes mains : change de scène, pilote ta musique, joue du piano ou dessine en live, sans toucher ton clavier.

**[⬇ Télécharger le pack (.zip)](https://github.com/Rosiake/Mains-et-Visage-OBS/archive/refs/heads/main.zip)** · Windows

## Il te faut

- [OBS Studio](https://obsproject.com)
- [Python 3](https://www.python.org/downloads/) : coche « Add python.exe to PATH » pendant l'installation
- une webcam et une connexion internet

## Installation (une seule fois)

1. Clic droit sur le .zip → **Extraire tout**, dans un chemin sans accent (par exemple `C:\Mains_et_Visage_OBS`).
2. Ferme OBS, puis double-clique sur **`1_Lancer_OBS.bat`**. Windows peut afficher un avertissement, car le fichier est téléchargé et non signé : tu peux l'ouvrir avec le Bloc-notes pour voir ce qu'il fait.
3. Dans OBS : **Outils → Scripts → +**, et choisis **`2_Mains_et_Visage.lua`**.
4. Mets ton pseudo Twitch si tu veux afficher ton chat, puis clique sur **Créer mes scènes / appliquer les réglages**.
5. Dans la scène « Mains & Visage - Stream », ajoute ta capture de jeu **sous** la caméra dans la liste des sources.

Ensuite, ouvre toujours OBS avec `1_Lancer_OBS.bat`. Sinon la caméra ne marche pas.

## Les gestes

| Geste | Effet |
|---|---|
| Main tenue 1 s en haut à droite | caméra en plein écran, puis retour au jeu (seulement depuis les deux scènes du pack) |
| 1 à 5 doigts de la main droite, tenus 2 s | 1 Musique · 2 Piano · 3 Dessin · 4 Filtres · 5 Aucun |
| ✊ Poing tenu | pause (Musique), tout effacer (Dessin), cacher le visage (Filtres) |
| 👋 Balayer la main | suivant / précédent |
| 🤏 Pincer | cliquer, faire défiler, régler le volume |
| ☝ Index tendu | dessiner ; main ouverte = lever le crayon |

## Ta musique

Mets tes fichiers dans le dossier `Musique`, puis actualise la source dans OBS. En live, utilise des musiques que tu as le droit de diffuser.

## Ce que le pack change dans ton OBS

- Il **ajoute** deux scènes et une source, qui commencent toutes par « Mains & Visage ».
- Il ne modifie **ni tes scènes, ni tes sources, ni tes réglages** (vidéo, son, stream).
- Si un de ces noms est déjà pris, il s'arrête et te prévient sans rien changer.
- `1_Lancer_OBS.bat` autorise la webcam pour toutes les sources Navigateur d'OBS, jusqu'à ce que tu fermes OBS. Ouvre OBS normalement pour revenir comme avant.
- Pour tout enlever : supprime les deux scènes, retire le script dans **Outils → Scripts**, puis supprime le dossier.

## Vie privée

L'image de ta webcam est analysée sur ton PC et n'est envoyée nulle part par ce pack. La webcam reste allumée tant qu'OBS est ouvert avec la source du pack. Internet sert à charger le module de suivi (MediaPipe) et le chat Twitch. L'apprentissage de mots au micro, si tu l'actives, utilise la reconnaissance vocale du navigateur.

En cas de problème, regarde [LISEZ-MOI.txt](LISEZ-MOI.txt).
