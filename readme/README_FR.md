<p align="center">
  <img src="../public/logo.png" width="128" alt="Nevo Logo">
</p>

<h1 align="center">Nevo</h1>

<p align="center">
  <strong>Un espace de travail local-first haut de gamme pour vos connaissances.</strong><br>
  Élégant. Rapide. À vous.
</p>

<p align="center">
  📖
  <a href="../README.md"><strong>English</strong></a> ·
  <a href="README_RU.md"><strong>Русский</strong></a> ·
  <a href="README_DE.md"><strong>Deutsch</strong></a> ·
  <a href="README_ES.md"><strong>Español</strong></a> ·
  <a href="README_ZH.md"><strong>简体中文</strong></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Tauri-v2-FFC131?logo=tauri&logoColor=white" alt="Tauri">
  <img src="https://img.shields.io/badge/Vue-3.5-4FC08D?logo=vue.js&logoColor=white" alt="Vue 3">
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/License-AGPL--3.0-blue.svg" alt="License">
</p>

<p align="center">
  <a href="https://github.com/eliotBenitez/Nevo/releases/latest"><strong>⬇️ Télécharger</strong></a>
  &nbsp;·&nbsp;
  <a href="#-fonctionnalités"><strong>Fonctionnalités</strong></a>
  &nbsp;·&nbsp;
  <a href="#-compiler-depuis-les-sources"><strong>Compiler depuis les sources</strong></a>
</p>

---

**Nevo** est une application de bureau minimaliste pour organiser vos connaissances — inspirée de Notion, Obsidian et SiYuan. Elle associe une écriture sans distraction à une interface apaisante sans bordures, et tout ce que vous créez reste sur votre propre appareil.

## 📸 Captures d'écran

<table align="center">
  <tr>
    <td colspan="2" align="center"><img src="screens/welcome.png" width="820" alt="Écran d'accueil"><br><sub>Accueil — créer ou ouvrir un espace de travail local</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="screens/main.png" width="400" alt="Accueil de l'espace de travail"><br><sub>Accueil de l'espace de travail</sub></td>
    <td align="center"><img src="screens/settings.png" width="400" alt="Éditeur de notes"><br><sub>Éditeur de notes</sub></td>
  </tr>
</table>

## ✨ Fonctionnalités

- 🔒 **Local-first** — vos notes restent sur votre appareil, pas dans le cloud de quelqu'un d'autre.
- ✍️ **Éditeur WYSIWYG** — un puissant éditeur ProseMirror avec du Markdown mis en forme à la volée.
- 🧩 **Blocs riches** — tableaux avec formules, diagrammes (Mermaid), mathématiques (KaTeX), dessins, graphes, et plus encore.
- ✨ **Design sans bordures** — des surfaces opaques, des nuances et des espacements plutôt que du flou et des séparateurs, en thèmes clair et sombre.
- ⌨️ **Keyboard-first** — parcourez tout rapidement grâce aux raccourcis clavier et aux commandes slash (`/`).
- 🚀 **Rapide et léger** — démarrage instantané grâce à Tauri et Vue 3.

## ⬇️ Télécharger

Récupérez le dernier installateur pour votre système d'exploitation depuis la **[page des versions](https://github.com/eliotBenitez/Nevo/releases/latest)** :

| Plateforme | Installateur |
| --- | --- |
| 🪟 **Windows** | `.msi` ou `.exe` |
| 🍏 **macOS** | `.dmg` (Apple Silicon et Intel) |
| 🐧 **Linux** | `.deb`, `.rpm`, AppImage ou Flatpak |
| 🤖 **Android** | `.apk` signé (installation manuelle) |

Les installations de bureau se mettent à jour automatiquement. 🎉

Les versions Android sont distribuées sous forme de fichiers APK à installer manuellement. Elles ne sont pas publiées sur Google Play et n'utilisent pas le module de mise à jour de bureau de Nevo.

<details>
<summary>🤖 Signature des versions Android (mainteneurs)</summary>

Le workflow de publication nécessite ces secrets de dépôt GitHub Actions :

- `ANDROID_KEY_BASE64` — fichier Java keystore encodé en base64.
- `ANDROID_KEY_ALIAS` — alias de la clé de signature dans ce keystore.
- `ANDROID_KEY_PASSWORD` — mot de passe de la clé et du keystore.

Conservez la même clé de signature pour chaque version afin qu'Android puisse mettre à jour une installation existante. Stockez le keystore et ses mots de passe en lieu sûr ; perdre la clé empêche toute mise à jour signée avec celle-ci.

</details>

<details>
<summary>🍏 macOS : premier lancement bloqué ? (build non notarié)</summary>

Les builds macOS sont signés ad-hoc mais **ne sont pas notariés**, Gatekeeper bloque donc le premier lancement. Après avoir déplacé **Nevo.app** dans `/Applications`, effectuez l'une des actions suivantes une seule fois :

- Clic droit sur l'application → **Ouvrir** → **Ouvrir**, **ou**
- Exécutez dans Terminal :
  ```bash
  xattr -dr com.apple.quarantine /Applications/Nevo.app
  ```

</details>

## 🧑‍💻 Compiler depuis les sources

Vous préférez le compiler vous-même ? Il vous suffit de trois outils — **Node.js v20+**, **pnpm** et **Rust (stable)** — ainsi que des bibliothèques WebView/build de votre plateforme (détails ci-dessous).

```bash
git clone https://github.com/eliotBenitez/Nevo.git
cd Nevo

pnpm install        # installer les dépendances frontend
pnpm tauri dev      # lancer l'application en mode développement
pnpm tauri build    # compiler les installateurs de production (.deb / .rpm / AppImage / .dmg / .msi / .exe)
```

Les ressources du lanceur Android sont préparées automatiquement par `pnpm tauri:android:init`, `pnpm tauri:android:dev` et `pnpm tauri:android:build`. Si vous appelez `pnpm tauri android ...` directement, exécutez `pnpm tauri:android:icons` après l'initialisation Android et avant la compilation.

<details>
<summary>Installer Rust et pnpm (toutes plateformes)</summary>

```bash
# Rust (rustup) — macOS / Linux
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# pnpm via Corepack (inclus dans Node.js ≥ 16.10)
corepack enable && corepack prepare pnpm@latest --activate
```

Sous **Windows**, installez Rust avec l'installateur [`rustup-init.exe`](https://rustup.rs).

</details>

<details>
<summary>🐧 Bibliothèques système Linux</summary>

Tauri v2 nécessite `webkit2gtk-4.1` (moteur WebView), `libsoup-3.0`, GTK3, `librsvg2`, `openssl`, un indicateur de barre système optionnel (`libappindicator/ayatana`) et une chaîne de compilation (`gcc`, `make`, `pkg-config`).

**Debian / Ubuntu (apt) :**
```bash
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

**Fedora (dnf) :**
```bash
sudo dnf install -y webkit2gtk4.1-devel openssl-devel curl wget file \
  libappindicator-gtk3-devel librsvg2-devel
sudo dnf group install -y "c-development" "development-tools"
```

**Arch / Manjaro (pacman) :**
```bash
sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl \
  appmenu-gtk-module librsvg
# Support de la barre système (optionnel) — paquet AUR :
# yay -S libappindicator-gtk3
```

**openSUSE (zypper) :**
```bash
sudo zypper in -y webkit2gtk3-soup2-devel libopenssl-devel curl wget file \
  libappindicator3-1 librsvg-devel
sudo zypper in -t pattern -y devel_basis
```
> Si le paquet est introuvable sur votre version d'openSUSE, vérifiez son nom avec `zypper se webkit2gtk` (Tauri v2 nécessite la variante soup3, nommée `webkit2gtk3-devel` dans certaines versions).

</details>

<details>
<summary>🍏 Outils de compilation macOS</summary>

WebView (WKWebView) est intégré au système — aucun moteur séparé n'est requis, seulement les outils de compilation.

1. **Xcode Command Line Tools** (compilateur C/clang, éditeur de liens) :
   ```bash
   xcode-select --install
   ```
2. **Node.js v20+** — via [Homebrew](https://brew.sh) ou l'installateur officiel :
   ```bash
   brew install node
   ```
3. **Rust** et **pnpm** — voir « Installer Rust et pnpm » ci-dessus.

> Apple Silicon (`aarch64`) et Intel (`x86_64`) sont tous deux pris en charge. Pour un binaire universel, ajoutez la seconde cible (par ex. `rustup target add x86_64-apple-darwin`) et compilez avec `pnpm tauri build --target universal-apple-darwin`.

</details>

<details>
<summary>🪟 Outils de compilation Windows</summary>

1. **Microsoft C++ Build Tools** — installez [Build Tools for Visual Studio](https://visualstudio.microsoft.com/visual-cpp-build-tools/) avec la charge de travail **« Développement Desktop en C++ »** (MSVC + Windows SDK).
2. **WebView2 Runtime** — préinstallé sur Windows 11 et les versions récentes de Windows 10. S'il est absent, téléchargez [Evergreen WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
3. **Rust** — lancez [`rustup-init.exe`](https://rustup.rs) (chaîne MSVC `stable-x86_64-pc-windows-msvc`).
4. **Node.js v20+** — installateur officiel ou `winget install OpenJS.NodeJS` ; puis `corepack enable`.

> Tout installer d'un coup avec [winget](https://learn.microsoft.com/windows/package-manager/) :
> ```powershell
> winget install Microsoft.VisualStudio.2022.BuildTools Rustlang.Rustup OpenJS.NodeJS Microsoft.EdgeWebView2Runtime
> ```

</details>

<details>
<summary>📦 GStreamer — nécessaire uniquement pour les builds AppImage</summary>

Requis uniquement pour `pnpm tauri build` lors de la création d'un **AppImage** (`bundleMediaFramework` est activé dans `tauri.conf.json`). Inutile pour `pnpm tauri dev`.

| Distribution | Paquets |
| --- | --- |
| Debian/Ubuntu | `libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-plugins-ugly gstreamer1.0-libav` |
| Fedora | `gstreamer1-plugins-base gstreamer1-plugins-good gstreamer1-plugins-bad-free gstreamer1-plugins-ugly-free gstreamer1-libav` |
| Arch | `gst-plugins-base gst-plugins-good gst-plugins-bad gst-plugins-ugly gst-libav` |
| openSUSE | `gstreamer-plugins-base gstreamer-plugins-good gstreamer-plugins-bad gstreamer-plugins-ugly gstreamer-plugins-libav` |

</details>

## 🛠 Stack technique

| | |
| --- | --- |
| **Backend** | [Tauri](https://tauri.app/) (Rust) |
| **Frontend** | [Vue 3](https://vuejs.org/) (Composition API) |
| **Langage** | [TypeScript](https://www.typescriptlang.org/) |
| **Éditeur** | [ProseMirror](https://prosemirror.net/) |
| **État** | [Pinia](https://pinia.vuejs.org/) |
| **Build** | [Vite](https://vitejs.dev/) |
| **Styles** | Jetons de design CSS et styles globaux du projet |

## 🏗 Architecture

Nevo respecte des frontières architecturales strictes pour rester maintenable :

- `src/app/` — shell principal de l'application et mises en page.
- `packages/editor/` (`@nevo/editor`) — logique ProseMirror isolée (schéma, plugins, commandes).
- `src/features/` — fonctionnalités modulaires (graphes, bases de données, prise en main).
- `src/ui/` — primitives d'interface réutilisables et animations.
- `src-tauri/` — code source Rust du backend desktop.

> **Remarque :** L'état de l'éditeur ProseMirror est strictement maintenu hors de Vue/Pinia afin d'éviter les problèmes de performance et de réactivité.

## 🧩 Développement de plugins

Commencez avec la [documentation du SDK V2 pour plugins](../docs/plugins.md) pour un
démarrage rapide guidé, la référence du manifeste et des capacités, les transactions de l'éditeur,
l'interface personnalisée, les services hôtes, les tests, la sécurité et la migration depuis le SDK V1.

## 🤖 Agents IA

Le [pont MCP](../docs/mcp-bridge.md) permet à des agents de codage externes tels que Claude
Code et codex de lire et modifier l'espace de travail ouvert. Il est désactivé par défaut ;
activez-le dans **Réglages → Agents IA** et choisissez le niveau d'accès à accorder.

## 📄 Licence

Nevo est publié sous licence **AGPL-3.0**. Consultez [LICENSE](../LICENSE) pour plus de détails.
