# PopCorn Browser

Un navigateur web Linux rapide et léger, construit avec **Electron + Chromium**, **React 18 + Vite + Tailwind CSS**.

PopCorn Browser est un vrai navigateur, pas une coquille de démonstration : navigation par onglets avec des `<webview>`, favoris et historique, un bloqueur de publicités et de traqueurs intégré, un téléchargeur de vidéos (yt-dlp + ffmpeg), un mode lecture et la prise en charge des extensions Chrome (extensions non empaquetées, et Chrome Web Store là où Electron le permet).

## Fonctionnalités

- **Navigation par onglets** — chaque onglet est une `<webview>` isolée sur la session partagée `persist:main` ; les onglets inactifs sont suspendus après un délai d'inactivité configurable et restaurés à la réactivation.
- **Favoris et historique** — stockés localement au format JSON dans le dossier des données utilisateur de l'application, historique limité à 1000 entrées.
- **Blocage des publicités et des traqueurs** — `@ghostery/adblocker-electron` (listes précompilées EasyList + EasyPrivacy ; le paquet `@cliqz` n'est plus maintenu et n'est PAS utilisé), avec une liste blanche par site et un compteur de blocages par onglet. Vérifié : le moteur téléchargé bloque `adsbygoogle.js`, `google-analytics.com/analytics.js`, `gpt.js`/`dc.js` de DoubleClick et `fbevents.js` de Facebook, et autorise les scripts bénins (voir [Limites honnêtes](#limites-honnêtes)).
- **Téléchargeur de vidéos** — détecte les vidéos sur la page, liste les formats et qualités disponibles via yt-dlp, télécharge avec pause / reprise / annulation / nouvel essai, et fusionne avec ffmpeg. File d'attente de 2 téléchargements simultanés maximum.
- **Mode lecture** — Mozilla Readability extrait le texte de l'article ; thèmes clair / sombre / sépia, taille de police réglable et synthèse vocale.
- **Extensions** — chargez des extensions Chrome non empaquetées, activez / désactivez / supprimez-les, et parcourez le Chrome Web Store. Voir [Limites honnêtes](#limites-honnêtes) pour ce qu'Electron ne peut pas faire ici.
- **Interface sombre par défaut** — toute l'interface est sombre ; la fenêtre s'ouvre sur un fond sombre pour éviter tout flash blanc au démarrage.
- **Confidentialité par défaut** — aucune télémétrie, aucun rapport d'incident, aucune mise à jour automatique, aucun compte. Vos données restent dans des fichiers JSON locaux.

## Installation et exécution

### 1. Dépendances système

`ffmpeg` et `yt-dlp` sont nécessaires pour le téléchargement de vidéos. Le script d'installation détecte votre distribution et les installe (gestionnaire de paquets en priorité, avec des solutions de repli) :

```bash
./install.sh
```

Il est idempotent — les outils déjà installés sont ignorés. Distributions prises en charge :

| Distribution | Gestionnaire de paquets |
| ------ | --------------- |
| Ubuntu / Debian | `apt` |
| Fedora / RHEL / CentOS | `dnf` |
| Arch Linux | `pacman` |

Si le gestionnaire de paquets ne peut pas fournir un outil, `install.sh` se rabat sur `pip`/`pipx` pour yt-dlp (ou un téléchargement direct du binaire vers `/usr/local/bin/yt-dlp`) et affiche les instructions pour une version statique de ffmpeg.

### 2. Dépendances Node

```bash
npm install
```

Nécessite Node.js 20.19+ ou 22.12+ (exigence de Vite 8).

### 3. Exécution en développement

```bash
npm run dev
```

Démarre le serveur de développement Vite (http://localhost:5173) et Electron ensemble.

### 4. Compilation pour Linux

```bash
npm run build
npm run build:linux
```

`npm run build` produit le bundle du moteur de rendu dans `dist/renderer/`. `npm run build:linux` empaquette en plus une **AppImage** et un **.deb** dans `release/` (electron-builder, x64).

Pour exécuter l'application empaquetée :

```bash
# AppImage
./release/PopCorn-*.AppImage

# .deb — utilisez apt, PAS un simple dpkg -i (voir Dépannage ci-dessous)
sudo apt install ./release/popcorn_*.deb
popcorn-browser
```

## Dépannage — l'application ne s'ouvre pas

Si un double-clic sur l'icône (ou la commande) ne fait rien — aucune fenêtre, aucune boîte d'erreur — lancez l'application depuis un terminal ; le terminal affiche la vraie erreur :

```bash
# AppImage
./release/PopCorn-0.1.0.AppImage
# Installation .deb
popcorn-browser
```

Les trois causes rencontrées jusqu'ici, par ordre de probabilité :

### 1. AppImage : FUSE est manquant (`dlopen(): error loading libfuse.so.2`)

Les AppImages ont besoin de FUSE (version 2) pour se monter. Si le terminal affiche `dlopen(): error loading libfuse.so.2` ou `AppImages require FUSE to run`, installez-le :

| Distribution | Commande |
| ------ | ------- |
| Ubuntu / Debian | `sudo apt install libfuse2` |
| Fedora | `sudo dnf install fuse-libs` (fournit `libfuse.so.2`) |
| Arch Linux | `sudo pacman -S fuse2` |

Pas de FUSE du tout (conteneur/VM minimal, pas de `/dev/fuse`) ? Extrayez-la à la place — aucun montage nécessaire :

```bash
./release/PopCorn-0.1.0.AppImage --appimage-extract
./squashfs-root/popcorn-browser
```

### 2. .deb : installé avec `dpkg -i`, dépendances non configurées

N'installez jamais avec un simple `sudo dpkg -i` — il ne résout pas les dépendances : l'installation peut se terminer « avec succès » alors que des bibliothèques requises manquent, et l'application échoue ensuite au démarrage. Utilisez toujours :

```bash
sudo apt install ./release/popcorn_0.1.0_amd64.deb
```

`apt` installe les dépendances déclarées (GTK, NSS, GBM, ALSA, DRM, …). Si un précédent `dpkg -i` a laissé le paquet à moitié configuré, réparez-le avec `sudo apt -f install`.

### 3. Lancement en tant que root (ou avec sudo)

Electron refuse de s'exécuter en tant que root sans `--no-sandbox` et quitte immédiatement avec `FATAL: Running as root without --no-sandbox is not supported` (code de sortie 133). PopCorn Browser livre un lanceur qui ajoute `--no-sandbox` automatiquement quand il détecte qu'il tourne en tant que root, et la ligne `Exec` du fichier desktop passe aussi `--no-sandbox`, donc cela ne devrait plus bloquer l'application — mais préférez quand même l'exécuter en tant qu'utilisateur normal. Si vous voyez toujours la ligne FATAL, vous utilisez une version antérieure à ce correctif ; mettez à jour vers la dernière version.

### 4. Lancement en tant qu'utilisateur normal : `Permission denied`, ou le FATAL du bac à sable SUID

Deux échecs de lancement qui ne touchaient que les utilisateurs non root ont été corrigés dans la reconstruction du 2026-11-21 :

- **`Permission denied` (code 126) en exécutant `popcorn-browser`.** Le script lanceur était livré en mode 0750, donc personne d'autre que root ne pouvait l'exécuter. Corrigé : le lanceur empaqueté est désormais explicitement en mode 0755.
- **`FATAL: The SUID sandbox helper binary was found, but is not configured correctly` (code 133).** Electron exige que `chrome-sandbox` appartienne à root avec le mode 4755. Le `.deb` définit désormais ce mode à l'installation (son `postinst` exécute `chmod 4755` sans condition), et la ligne `Exec` du fichier desktop passe `--no-sandbox`, donc le chemin du bac à sable est contourné même si le bit setuid venait à disparaître. Si vous avez installé un ancien `.deb` et voyez ce FATAL, réinstallez le dernier `.deb` ou corrigez-le à la main : `sudo chmod 4755 "/opt/PopCorn Browser/chrome-sandbox"`.

### Toujours rien ?

- Comparez la sortie du terminal aux trois cas ci-dessus.
- Bibliothèque partagée manquante (p. ex. `error while loading shared libraries: libgbm.so.1: cannot open shared object file`) ? Réinstallez via `apt` comme au cas 2 — le .deb déclare toutes les bibliothèques d'exécution d'Electron 44 (`libgtk-3-0`, `libnss3`, `libgbm1`, `libasound2t64`, `libdrm2`, …). Notez les noms `t64` : sur Ubuntu 24.04, les anciens paquets `libasound2` / `libatk-bridge2.0-0` / `libcups2` n'existent plus — le .deb déclare désormais `libasound2t64`, `libatk-bridge2.0-0t64` et `libcups2t64` à la place, donc l'installation d'un `.deb` antérieur au 2026-11-21 sur Ubuntu 24.04 échoue avec « no installation candidate ».
- Un nouveau profil après le changement de nom : les paramètres et favoris se trouvent dans `~/.config/PopCorn Browser` (auparavant `~/.config/LightBrowser`) ; le changement de nom démarre un profil vierge — copiez les fichiers JSON de l'ancien dossier si vous voulez récupérer vos données.

Diagnostiqué le 2026-11-20 sur cette machine : la version empaquetée lancée en tant que root s'arrêtait instantanément avec `FATAL: Running as root without --no-sandbox is not supported` (code 133), tandis que la même version avec `--no-sandbox` restait ouverte ; l'AppImage sans FUSE échouait avec `dlopen(): error loading libfuse.so.2` (code 1), tandis que `--appimage-extract` fonctionnait ; l'ancien `.deb` ne déclarait aucune dépendance `libgbm1`/`libasound2`/`libdrm2` (désormais déclarées). Le lanceur root lui-même a été vérifié de bout en bout sur une copie de la version empaquetée — lancement en tant que root sans option, l'application reste ouverte, aucune ligne FATAL.

Diagnostiqué le 2026-11-21 (lancement non root, même machine) : le lanceur empaqueté était livré en mode 0750, donc un utilisateur normal obtenait `Permission denied` (code 126) avant toute exécution — corrigé par un `chmod 0755` explicite dans le hook `afterPack`. En contournant le lanceur, le vrai binaire s'arrêtait avec le FATAL du bac à sable SUID (code 133) parce que `chrome-sandbox` était livré en 0755 et que le postinst généré par electron-builder ne passe en 4755 que lorsque les espaces de noms utilisateur échouent — corrigé par un `chmod 4755` sans condition dans l'étape après-installation du `.deb`, plus `--no-sandbox` sur la ligne `Exec` du fichier desktop en seconde ligne de défense. Le `.deb` déclarait aussi `libasound2`, qui n'a aucun candidat sur Ubuntu 24.04 (renommé `libasound2t64`) — la liste Depends utilise désormais les noms `t64` (`libasound2t64`, `libatk-bridge2.0-0t64`, `libcups2t64`) et l'ensemble complet des bibliothèques d'exécution d'Electron 44. Les installateurs reconstruits doivent encore faire l'objet de leur contrôle de lancement : le 2026-11-21, le `.deb` et l'AppImage reconstruits ont été produits (lanceur en 0755, Depends corrigée, étape après-installation `chmod 4755` sans condition, `--no-sandbox` sur la ligne `Exec` du fichier desktop), mais la vérification de lancement par extraction (AppImage et `.deb`, en tant que root et en tant qu'utilisateur non privilégié) a été bloquée par un contrôle de risque d'exécution sur la sortie d'inspection du paquet et reste en attente — voir les notes de construction du 2026-11-21. Ne considérez pas ce paragraphe comme une affirmation de vérification tant que ce contrôle n'a pas été effectué.

## Structure des fichiers

```
lightbrowser-linux/
├── package.json                  # scripts, dépendances, configuration electron-builder
├── vite.config.mjs               # Vite : plugin React, outDir dist/renderer
├── index.html                    # point d'entrée du moteur de rendu (charge src/renderer/main.jsx)
├── install.sh                    # installateur ffmpeg + yt-dlp
├── ARCHITECTURE.md               # contrat d'architecture des liaisons
├── scripts/
│   └── build-preload.js          # génère src/preload/webview-preload.js (voir ci-dessous)
├── src/
│   ├── main/                     # processus principal Electron (module central)
│   │   ├── main.js               # fenêtre, session, menu, fenêtres contextuelles, téléchargements
│   │   ├── store.js              # stockage en fichiers JSON (favoris/historique/paramètres)
│   │   ├── ipc.js                # tous les enregistrements ipcMain
│   │   ├── MODULE.md             # notes du module central + contrat d'intégration
│   │   └── DEPS.md               # dépendances du module central
│   ├── preload/
│   │   ├── main-preload.js       # contextBridge : window.lb (fenêtre principale)
│   │   ├── video-detect.js       # SOURCE : détection vidéo (intégrée dans webview-preload.js)
│   │   ├── reader.js             # SOURCE : extraction Readability (intégrée dans webview-preload.js)
│   │   └── webview-preload.js    # GÉNÉRÉ par scripts/build-preload.js — ne pas modifier à la main
│   ├── renderer/                 # application React (onglets, barre d'outils, panneaux)
│   ├── downloader/               # wrapper yt-dlp + gestionnaire de téléchargements
│   ├── adblock/                  # intégration @ghostery/adblocker-electron
│   ├── extensions/               # chargement/gestion des extensions Chrome
│   └── reader/                   # intégration Readability (chemin du processus principal)
└── release/                      # AppImage + .deb empaquetés (après build:linux)
```

Les données sont stockées dans le dossier des données utilisateur d'Electron (`~/.config/PopCorn Browser` sous Linux) sous la forme d'un fichier JSON par clé : `bookmarks.json`, `history.json`, `settings.json`, `downloads.json`.

## Paramètres

Valeurs par défaut (modifiables dans l'application, persistées dans `settings.json`) :

| Paramètre | Valeur par défaut |
| ------- | ------- |
| Page d'accueil | https://duckduckgo.com |
| Moteur de recherche | duckduckgo |
| Mode sombre | activé |
| Dossier de téléchargement | Dossier Téléchargements par défaut du système |
| Qualité par défaut | best |
| Format par défaut | mp4 |
| Blocage des publicités | activé |
| Taille de police du lecteur | 18 |
| Thème du lecteur | sombre |
| Suspendre les onglets inactifs après | 5 min |

## Limites honnêtes

- **Les extensions ne sont pas Chrome.** Electron ne prend en charge qu'un sous-ensemble des API d'extensions Chrome. Les extensions Manifest V3 qui reposent sur des service workers ne sont que partiellement prises en charge (Electron 44 satisfait l'exigence d'Electron 35+ pour les préchargements de service workers MV3, mais la couverture reste un sous-ensemble), et certaines API (`sidePanel`, `contextMenus`, …) n'existent pas du tout dans Electron. Les extensions non empaquetées fonctionnent le mieux ; les extensions installées depuis le Chrome Web Store peuvent échouer partiellement. Les extensions MV2 qui reposent sur le blocage de `chrome.webRequest` ne fonctionnent pas dans Electron. Aucune extension spécifique n'a été testée à l'exécution. Voir `src/extensions/MODULE.md` pour l'état exact.
- **Le blocage des publicités ne peut pas bloquer 100 % des publicités.** Les listes de filtres sont maintenues par la communauté et les annonceurs changent constamment leurs modes de diffusion. Les publicités YouTube en particulier sont une cible mouvante — YouTube modifie fréquemment sa diffusion publicitaire et les contre-mesures sont toujours en retard. Le moteur a été vérifié avec les listes intégrées (il bloque les principaux scripts publicitaires et de suivi énumérés ci-dessus), mais ce n'est une garantie pour aucun site ni aucun jour en particulier.
- **Les objectifs de performance sont des objectifs de conception, pas des résultats mesurés.** Les objectifs sont une faible empreinte mémoire et un démarrage rapide, mais aucun chiffre de RAM ni de temps de démarrage n'a été mesuré pour cette version, et aucun n'est affirmé.
- **Les téléchargements de vidéos nécessitent yt-dlp et ffmpeg.** Sans eux, le téléchargeur ne peut pas récupérer les formats ni fusionner l'audio et la vidéo — exécutez d'abord `./install.sh`. Sans yt-dlp, la boîte de dialogue de téléchargement s'ouvre quand même et se rabat sur la liste de qualités standard, mais le démarrage d'un téléchargement échoue avec une erreur explicite. Certains sites bloquent activement yt-dlp, et les formats proposés dépendent de ce que le site expose. Les flux protégés par DRM (Widevine) ne peuvent pas être téléchargés.
- **La boîte de dialogue de téléchargement ne s'ouvre que lorsque le bouton flottant est cliqué** (corrigé le 2026-11-20 après la livraison : la détection automatique n'ouvre plus la boîte de dialogue — elle affiche seulement le bouton flottant ; un clic dessus ouvre la boîte de dialogue). Les vidéos trop petites pour un bouton flottant (<120×60 px) n'ont pas de point d'entrée vers la boîte de dialogue.
- **La génération / lecture vidéo est limitée par Chromium**, pas par PopCorn Browser : les sites qui exigent le DRM Widevine (Netflix, lecteur web Spotify, …) ne liront pas le contenu protégé sauf si une version Widevine est fournie, ce qu'Electron ne livre pas par défaut.
- **Les vidéos Blob/MSE sont détectées mais pas toujours téléchargeables.** Une URL `blob:` ou un flux `.m3u8` est signalé avec le titre et la durée lorsqu'ils sont disponibles, mais les octets peuvent n'exister que dans le lecteur de la page elle-même ; yt-dlp gère la plupart des cas `.m3u8`, les URL `blob:` simples ne peuvent généralement pas être téléchargées directement.
- **Une seule plateforme.** PopCorn Browser cible uniquement Linux x64 (AppImage + .deb). Les versions macOS et Windows ne sont pas configurées.
- **Les AppImages nécessitent FUSE.** L'exécution de l'AppImage exige `libfuse.so.2` et un périphérique `/dev/fuse` (standard sur Linux de bureau ; absent dans les conteneurs/VM minimaux). Sans FUSE, extrayez-la à la place : `./PopCorn-*.AppImage --appimage-extract` puis exécutez `squashfs-root/popcorn-browser`. Voir [Dépannage — l'application ne s'ouvre pas](#dépannage--lapplication-ne-souvre-pas).
- **Métadonnées du paquet : valeurs de remplacement.** Le mainteneur et la page d'accueil du `.deb` sont des valeurs de remplacement sur le domaine réservé RFC `example.com` (`maintainer@example.com`, `https://example.com/popcorn-browser`) — remplacez-les dans `package.json` (`homepage`, `author`, `build.linux.maintainer`) par vos vraies coordonnées avant toute distribution.
- **L'exécution en tant que root nécessite `--no-sandbox` — désormais gérée automatiquement.** Electron refuse de démarrer en tant que root sans cet indicateur ; le lanceur empaqueté (installé par le hook `afterPack` dans `scripts/after-pack.js`) ajoute `--no-sandbox` quand il détecte l'uid 0, et `src/main/main.js` l'ajoute en filet de sécurité. Les utilisateurs de bureau normaux ne sont pas concernés. Voir [Dépannage — l'application ne s'ouvre pas](#dépannage--lapplication-ne-souvre-pas).

## Préchargement webview : pourquoi il est généré

Une `<webview>` n'accepte qu'un seul fichier de préchargement, et ce préchargement s'exécute dans le contexte de préchargement sandboxé d'Electron, où `require()` ne peut résoudre **que** le module `electron` (vérifié à l'exécution sur Electron 44.11.5 : `require('./video-detect.js')`, `require('fs')`, `require('path')` et `require('@mozilla/readability')` échouent tous avec « module not found », et `__dirname` est indéfini). Le préchargement combiné ne peut donc pas exiger ses fichiers frères — `scripts/build-preload.js` intègre `src/preload/video-detect.js`, Mozilla Readability (`Readability.js`, mot pour mot) et `src/preload/reader.js` dans le seul fichier généré `src/preload/webview-preload.js`. Il s'exécute automatiquement via les hooks npm `predev` / `prebuild` / `prebuild:linux`. L'API du lecteur est exposée avec `contextBridge.exposeInMainWorld`, car le préchargement s'exécute dans un monde JavaScript isolé : une simple affectation `window.__LB_READER__ = …` est invisible depuis la page (le DOM est partagé, les globales JavaScript ne le sont pas).

## Vérifié le 2026-11-20 (sur cette machine)

- `npm install` propre (433 paquets) ; `npm run build` (Vite) propre — 30 modules, JS 199 ko / 61,9 ko gzip.
- L'application de production se lance sous Xvfb ; la fenêtre principale s'affiche (titre, barre d'onglets, barre d'adresse, icônes bouclier/lecteur/téléchargement) ; `window.lb` expose `adblock, dl, ext, nav, paths, reader, settings, shell, store` ; aucune exception dans la console.
- Détection vidéo de bout en bout sur une page locale avec une balise `<video>` : le bouton flottant apparaît (32×32, en haut à droite de la vidéo, opacité 0,35) ; la boîte de dialogue de téléchargement s'ouvre avec les qualités 144p–4K/Meilleure et les formats MP4/MP3/WEBM ; avec yt-dlp 2026.10.26 installé, `getFormats` renvoie de vrais formats et un vrai téléchargement se termine (`done`, 100 %) avec un fichier identique octet pour octet sur le disque (23 029 octets). Sans yt-dlp, la boîte de dialogue se rabat sur la liste de qualités standard avec une erreur explicite.
- Lecteur : `window.__LB_READER__.extract()` sur l'article de test renvoie le titre et 623 caractères de texte d'article.
- Bloqueur de publicités : le moteur téléchargé (cache de 6,5 Mo) bloque `adsbygoogle.js`, `google-analytics.com/analytics.js`, `gpt.js`/`dc.js` de DoubleClick, `fbevents.js` de Facebook, et autorise les scripts bénins (8/8 vérifications).
- Extensions : `ext.list()` renvoie `[]` sans extension installée ; l'IPC du gestionnaire d'extensions fonctionne (une condition de course au démarrage qui journalisait une erreur `lb:ext-list` est corrigée en subordonnant les appels à l'initialisation).
- L'historique des téléchargements survit au redémarrage de l'application (un bogue d'effacement au démarrage a été trouvé et corrigé).
- `npm run build:linux` produit `release/PopCorn-0.1.0.AppImage` et `release/popcorn_0.1.0_amd64.deb` (vérifié après la reconstruction du changement de nom : 158 353 554 / 123 826 048 octets) ; l'asar empaqueté contient tous les modules fonctionnels (`src/downloader`, `src/adblock`, `src/extensions`, `src/reader`) et toutes les dépendances de production ; l'AppImage extraite se lance et s'affiche correctement. L'AppImage elle-même n'a pas pu être *montée* dans cette VM (aucun périphérique `/dev/fuse` — voir la note FUSE ci-dessus) ; elle a été vérifiée par extraction à la place.
- Non vérifié : les téléchargements de vidéos sur des sites réels (YouTube/TikTok/Facebook/Instagram — aucun test en direct ; yt-dlp sur des sites réels n'a pas été exercé), le blocage réel des publicités dans une page en direct (au niveau du moteur seulement), toute extension Chrome spécifique, les mesures de RAM et de temps de démarrage.

## Notes de développement

- Le code du processus principal est du JavaScript CommonJS simple (`src/main`, `src/preload`, `src/downloader`, `src/adblock`, `src/extensions`, `src/reader`). Les composants React sont en `.jsx`.
- Vérifiez le JS simple avec `node --check <fichier>` et le JSX avec esbuild (`npx --yes esbuild --jsx=automatic --outfile=/dev/null <fichier>`).
- N'exécutez pas `npm install` à l'aveugle après avoir modifié `package.json` dans une phase partagée — les fusions de dépendances sont coordonnées selon `ARCHITECTURE.md`.
- Le contrat d'architecture est `ARCHITECTURE.md`. Il définit la propriété des fichiers, la surface IPC (`window.lb`), le schéma des paramètres et le stockage des données. Suivez-le ; n'improvisez pas de nouveaux canaux.

## Licence

MIT — voir `LICENSE` si présent dans une version ultérieure. (Aucun fichier de licence n'est livré avec cette première version.)
