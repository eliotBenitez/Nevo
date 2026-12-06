<p align="center">
  <img src="../public/logo.png" width="128" alt="Nevo Logo">
</p>

<h1 align="center">Nevo</h1>

<p align="center">
  <strong>Ein hochwertiger, local-first Arbeitsbereich für dein Wissen.</strong><br>
  Schön. Schnell. Deins.
</p>

<p align="center">
  📖
  <a href="../README.md"><strong>English</strong></a> ·
  <a href="README_RU.md"><strong>Русский</strong></a> ·
  <a href="README_ES.md"><strong>Español</strong></a> ·
  <a href="README_FR.md"><strong>Français</strong></a> ·
  <a href="README_ZH.md"><strong>简体中文</strong></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Tauri-v2-FFC131?logo=tauri&logoColor=white" alt="Tauri">
  <img src="https://img.shields.io/badge/Vue-3.5-4FC08D?logo=vue.js&logoColor=white" alt="Vue 3">
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/License-AGPL--3.0-blue.svg" alt="License">
</p>

<p align="center">
  <a href="https://github.com/eliotBenitez/Nevo/releases/latest"><strong>⬇️ Download</strong></a>
  &nbsp;·&nbsp;
  <a href="#-funktionen"><strong>Funktionen</strong></a>
  &nbsp;·&nbsp;
  <a href="#-aus-dem-quellcode-kompilieren"><strong>Aus dem Quellcode kompilieren</strong></a>
</p>

---

**Nevo** ist eine minimalistische Desktop-App zur Organisation deines Wissens — inspiriert von Notion, Obsidian und SiYuan. Sie verbindet ein ablenkungsfreies Schreiberlebnis mit einer ruhigen, rahmenlosen Oberfläche, und alles, was du erstellst, bleibt auf deinem eigenen Gerät.

## 📸 Screenshots

<table align="center">
  <tr>
    <td colspan="2" align="center"><img src="screens/welcome.png" width="820" alt="Willkommensbildschirm"><br><sub>Willkommen — lokalen Arbeitsbereich erstellen oder öffnen</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="screens/main.png" width="400" alt="Startseite des Arbeitsbereichs"><br><sub>Startseite des Arbeitsbereichs</sub></td>
    <td align="center"><img src="screens/settings.png" width="400" alt="Notiz-Editor"><br><sub>Notiz-Editor</sub></td>
  </tr>
</table>

## ✨ Funktionen

- 🔒 **Local-first** — deine Notizen bleiben auf deinem Gerät, nicht in einer fremden Cloud.
- ✍️ **WYSIWYG-Editor** — ein leistungsstarker ProseMirror-Editor mit Markdown, das direkt beim Tippen formatiert wird.
- 🧩 **Vielfältige Blöcke** — Tabellen mit Formeln, Diagramme (Mermaid), Mathematik (KaTeX), Zeichnungen, Graphen und mehr.
- ✨ **Rahmenloses Design** — opake Flächen, abgestimmte Farbtöne und Abstände statt Unschärfe und Trennlinien, im hellen und dunklen Design.
- ⌨️ **Keyboard-first** — steuere alles blitzschnell mit Tastenkürzeln und Slash-Befehlen.
- 🚀 **Schnell & leichtgewichtig** — sofortiger Start dank Tauri und Vue 3.

## ⬇️ Download

Lade das aktuelle Installationsprogramm für dein Betriebssystem von der **[Releases-Seite](https://github.com/eliotBenitez/Nevo/releases/latest)** herunter:

| Plattform | Installationsprogramm |
| --- | --- |
| 🪟 **Windows** | `.msi` oder `.exe` |
| 🍏 **macOS** | `.dmg` (Apple Silicon & Intel) |
| 🐧 **Linux** | `.deb`, `.rpm`, AppImage oder Flatpak |
| 🤖 **Android** | Signierte `.apk` (Sideload) |

Desktop-Installationen werden automatisch aktualisiert. 🎉

Android-Releases werden als APK-Dateien zur manuellen Installation bereitgestellt. Sie werden nicht über Google Play veröffentlicht und nutzen nicht den Desktop-Updater von Nevo.

<details>
<summary>🤖 Android-Release-Signierung (Maintainer)</summary>

Der Release-Workflow benötigt diese GitHub-Actions-Repository-Secrets:

- `ANDROID_KEY_BASE64` — Base64-kodierte Java-Keystore-Datei.
- `ANDROID_KEY_ALIAS` — Alias des Signaturschlüssels in diesem Keystore.
- `ANDROID_KEY_PASSWORD` — Passwort für den Schlüssel und den Keystore.

Verwende für jedes Release denselben Signaturschlüssel, damit Android eine bestehende Installation aktualisieren kann. Bewahre den Keystore und die Passwörter sicher auf; bei Verlust des Schlüssels können damit signierte Installationen nicht mehr aktualisiert werden.

</details>

<details>
<summary>🍏 macOS: Erster Start blockiert? (nicht notarisierter Build)</summary>

macOS-Builds sind ad-hoc signiert, aber **nicht notarisiert**, weshalb Gatekeeper den ersten Start blockiert. Nachdem du **Nevo.app** in `/Applications` verschoben hast, führe einmalig einen der folgenden Schritte aus:

- Rechtsklick auf die App → **Öffnen** → **Öffnen**, **oder**
- Im Terminal ausführen:
  ```bash
  xattr -dr com.apple.quarantine /Applications/Nevo.app
  ```

</details>

## 🧑‍💻 Aus dem Quellcode kompilieren

Du möchtest es selbst kompilieren? Du brauchst nur drei Werkzeuge — **Node.js v20+**, **pnpm** und **Rust (stable)** — sowie die WebView-/Build-Bibliotheken deiner Plattform (Details unten).

```bash
git clone https://github.com/eliotBenitez/Nevo.git
cd Nevo

pnpm install        # Frontend-Abhängigkeiten installieren
pnpm tauri dev      # App im Entwicklungsmodus starten
pnpm tauri build    # Produktions-Installer bauen (.deb / .rpm / AppImage / .dmg / .msi / .exe)
```

Android-Launcher-Ressourcen werden automatisch durch `pnpm tauri:android:init`, `pnpm tauri:android:dev` und `pnpm tauri:android:build` vorbereitet. Wenn du `pnpm tauri android ...` direkt aufrufst, führe nach der Android-Initialisierung und vor dem Build `pnpm tauri:android:icons` aus.

<details>
<summary>Rust & pnpm installieren (alle Plattformen)</summary>

```bash
# Rust (rustup) — macOS / Linux
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# pnpm über Corepack (in Node.js ≥ 16.10 enthalten)
corepack enable && corepack prepare pnpm@latest --activate
```

Unter **Windows** installierst du Rust mit dem [`rustup-init.exe`](https://rustup.rs)-Installer.

</details>

<details>
<summary>🐧 Linux-Systembibliotheken</summary>

Tauri v2 benötigt `webkit2gtk-4.1` (WebView-Engine), `libsoup-3.0`, GTK3, `librsvg2`, `openssl`, ein optionales Tray-Paket (`libappindicator/ayatana`) und eine Build-Toolchain (`gcc`, `make`, `pkg-config`).

**Debian / Ubuntu (apt):**
```bash
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

**Fedora (dnf):**
```bash
sudo dnf install -y webkit2gtk4.1-devel openssl-devel curl wget file \
  libappindicator-gtk3-devel librsvg2-devel
sudo dnf group install -y "c-development" "development-tools"
```

**Arch / Manjaro (pacman):**
```bash
sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl \
  appmenu-gtk-module librsvg
# Tray-Unterstützung (optional) — Paket aus dem AUR:
# yay -S libappindicator-gtk3
```

**openSUSE (zypper):**
```bash
sudo zypper in -y webkit2gtk3-soup2-devel libopenssl-devel curl wget file \
  libappindicator3-1 librsvg-devel
sudo zypper in -t pattern -y devel_basis
```
> Falls das Paket in deiner openSUSE-Version nicht gefunden wird, prüfe den Namen mit `zypper se webkit2gtk` (Tauri v2 benötigt die soup3-Variante, die in manchen Releases `webkit2gtk3-devel` heißt).

</details>

<details>
<summary>🍏 macOS-Build-Werkzeuge</summary>

WebView (WKWebView) ist bereits im Betriebssystem integriert — keine separate Engine nötig, nur Kompilierungswerkzeuge.

1. **Xcode Command Line Tools** (C/clang-Compiler, Linker):
   ```bash
   xcode-select --install
   ```
2. **Node.js v20+** — über [Homebrew](https://brew.sh) oder das offizielle Installationsprogramm:
   ```bash
   brew install node
   ```
3. **Rust** und **pnpm** — siehe „Rust & pnpm installieren“ oben.

> Sowohl Apple Silicon (`aarch64`) als auch Intel (`x86_64`) werden unterstützt. Für eine Universal Binary füge das zweite Ziel hinzu (z. B. `rustup target add x86_64-apple-darwin`) und kompiliere mit `pnpm tauri build --target universal-apple-darwin`.

</details>

<details>
<summary>🪟 Windows-Build-Werkzeuge</summary>

1. **Microsoft C++ Build Tools** — installiere [Build Tools for Visual Studio](https://visualstudio.microsoft.com/visual-cpp-build-tools/) mit der Workload **„Desktopentwicklung mit C++“** (MSVC + Windows SDK).
2. **WebView2 Runtime** — unter Windows 11 und aktuellen Windows-10-Versionen vorinstalliert. Falls sie fehlt, lade die [Evergreen WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) herunter.
3. **Rust** — führe [`rustup-init.exe`](https://rustup.rs) aus (MSVC-Toolchain `stable-x86_64-pc-windows-msvc`).
4. **Node.js v20+** — offizielles Installationsprogramm oder `winget install OpenJS.NodeJS`; anschließend `corepack enable`.

> Alles auf einmal über [winget](https://learn.microsoft.com/windows/package-manager/) installieren:
> ```powershell
> winget install Microsoft.VisualStudio.2022.BuildTools Rustlang.Rustup OpenJS.NodeJS Microsoft.EdgeWebView2Runtime
> ```

</details>

<details>
<summary>📦 GStreamer — nur für AppImage-Builds erforderlich</summary>

Wird nur für `pnpm tauri build` beim Paketieren eines **AppImage** benötigt (`bundleMediaFramework` ist in `tauri.conf.json` aktiviert). Für `pnpm tauri dev` nicht erforderlich.

| Distribution | Pakete |
| --- | --- |
| Debian/Ubuntu | `libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-plugins-ugly gstreamer1.0-libav` |
| Fedora | `gstreamer1-plugins-base gstreamer1-plugins-good gstreamer1-plugins-bad-free gstreamer1-plugins-ugly-free gstreamer1-libav` |
| Arch | `gst-plugins-base gst-plugins-good gst-plugins-bad gst-plugins-ugly gst-libav` |
| openSUSE | `gstreamer-plugins-base gstreamer-plugins-good gstreamer-plugins-bad gstreamer-plugins-ugly gstreamer-plugins-libav` |

</details>

## 🛠 Tech-Stack

| | |
| --- | --- |
| **Backend** | [Tauri](https://tauri.app/) (Rust) |
| **Frontend** | [Vue 3](https://vuejs.org/) (Composition API) |
| **Sprache** | [TypeScript](https://www.typescriptlang.org/) |
| **Editor** | [ProseMirror](https://prosemirror.net/) |
| **State** | [Pinia](https://pinia.vuejs.org/) |
| **Build** | [Vite](https://vitejs.dev/) |
| **Styling** | CSS-Design-Tokens & globale Projektstile |

## 🏗 Architektur

Nevo folgt klaren Architekturgrenzen, um wartbar zu bleiben:

- `src/app/` — Kern-Shell der Anwendung und Layouts.
- `packages/editor/` (`@nevo/editor`) — isolierte ProseMirror-Logik (Schema, Plugins, Befehle).
- `src/features/` — modulare Funktionen (Graphen, Datenbanken, Onboarding).
- `src/ui/` — wiederverwendbare UI-Primitiven und Animationen.
- `src-tauri/` — Rust-Quellcode für das Desktop-Backend.

> **Hinweis:** Der ProseMirror-Editor-State wird strikt außerhalb von Vue/Pinia gehalten, um Leistungs- und Reaktivitätsprobleme zu vermeiden.

## 🧩 Plugin-Entwicklung

Beginne mit der [Plugin SDK V2-Dokumentation](../docs/plugins.md) für einen geführten
Schnellstart, Manifest- und Capability-Referenz, Editor-Transaktionen, benutzerdefinierte UI,
Host-Services, Testing, Sicherheit und die Migration von SDK V1.

## 🤖 KI-Agenten

Die [MCP-Bridge](../docs/mcp-bridge.md) ermöglicht es externen Coding-Agenten wie Claude
Code und codex, deinen geöffneten Arbeitsbereich zu lesen und zu bearbeiten. Sie ist standardmäßig
deaktiviert; aktiviere sie unter **Einstellungen → KI-Agenten** und wähle die gewünschte Zugriffsebene.

## 📄 Lizenz

Nevo steht unter der **AGPL-3.0**-Lizenz. Details findest du in [LICENSE](../LICENSE).
