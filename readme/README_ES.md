<p align="center">
  <img src="../public/logo.png" width="128" alt="Nevo Logo">
</p>

<h1 align="center">Nevo</h1>

<p align="center">
  <strong>Un espacio de trabajo local-first de primer nivel para tu conocimiento.</strong><br>
  Elegante. Rápido. Tuyo.
</p>

<p align="center">
  📖
  <a href="../README.md"><strong>English</strong></a> ·
  <a href="README_RU.md"><strong>Русский</strong></a> ·
  <a href="README_DE.md"><strong>Deutsch</strong></a> ·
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
  <a href="https://github.com/eliotBenitez/Nevo/releases/latest"><strong>⬇️ Descargar</strong></a>
  &nbsp;·&nbsp;
  <a href="#-características"><strong>Características</strong></a>
  &nbsp;·&nbsp;
  <a href="#-compilar-desde-el-código-fuente"><strong>Compilar desde el código fuente</strong></a>
</p>

---

**Nevo** es una aplicación de escritorio minimalista para organizar tu conocimiento — inspirada en Notion, Obsidian y SiYuan. Combina una experiencia de escritura sin distracciones con una interfaz serena y sin bordes, y todo lo que creas permanece en tu propio dispositivo.

## 📸 Capturas de pantalla

<table align="center">
  <tr>
    <td colspan="2" align="center"><img src="screens/welcome.png" width="820" alt="Pantalla de bienvenida"><br><sub>Bienvenida — crea o abre un espacio de trabajo local</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="screens/main.png" width="400" alt="Inicio del espacio de trabajo"><br><sub>Inicio del espacio de trabajo</sub></td>
    <td align="center"><img src="screens/settings.png" width="400" alt="Editor de notas"><br><sub>Editor de notas</sub></td>
  </tr>
</table>

## ✨ Características

- 🔒 **Local-first** — tus notas viven en tu dispositivo, no en la nube de otra persona.
- ✍️ **Editor WYSIWYG** — un potente editor basado en ProseMirror con Markdown que da formato mientras escribes.
- 🧩 **Bloques enriquecidos** — tablas con fórmulas, diagramas (Mermaid), matemáticas (KaTeX), dibujos, grafos y más.
- ✨ **Diseño sin bordes** — superficies opacas, tono y espaciado en lugar de desenfoque y divisores, en temas claro y oscuro.
- ⌨️ **Keyboard-first** — muévete por todo con atajos de teclado y comandos de barra (`/`).
- 🚀 **Rápido y ligero** — inicio instantáneo impulsado por Tauri y Vue 3.

## ⬇️ Descargar

Obtén el instalador más reciente para tu sistema operativo desde la **[página de lanzamientos](https://github.com/eliotBenitez/Nevo/releases/latest)**:

| Plataforma | Instalador |
| --- | --- |
| 🪟 **Windows** | `.msi` o `.exe` |
| 🍏 **macOS** | `.dmg` (Apple Silicon e Intel) |
| 🐧 **Linux** | `.deb`, `.rpm`, AppImage o Flatpak |
| 🤖 **Android** | `.apk` firmado (instalación manual) |

Las instalaciones de escritorio se actualizan automáticamente. 🎉

Las versiones de Android se distribuyen como archivos APK para instalación manual. No se publican en Google Play ni utilizan el actualizador de escritorio de Nevo.

<details>
<summary>🤖 Firma de versiones de Android (mantenedores)</summary>

El flujo de lanzamiento necesita estos secretos de repositorio en GitHub Actions:

- `ANDROID_KEY_BASE64` — archivo Java keystore codificado en base64.
- `ANDROID_KEY_ALIAS` — alias de la clave de firma en ese keystore.
- `ANDROID_KEY_PASSWORD` — contraseña para la clave y el keystore.

Conserva la misma clave de firma en cada lanzamiento para que Android pueda actualizar una instalación existente. Guarda el keystore y sus contraseñas de forma segura; perder la clave impide actualizar instalaciones firmadas con ella.

</details>

<details>
<summary>🍏 macOS: ¿se bloquea el primer inicio? (compilación sin notarizar)</summary>

Las compilaciones de macOS tienen firma ad-hoc, pero **no están notarizadas**, por lo que Gatekeeper bloquea el primer inicio. Después de mover **Nevo.app** a `/Applications`, haz una de las siguientes opciones una sola vez:

- Haz clic derecho en la app → **Abrir** → **Abrir**, **o**
- Ejecuta en Terminal:
  ```bash
  xattr -dr com.apple.quarantine /Applications/Nevo.app
  ```

</details>

## 🧑‍💻 Compilar desde el código fuente

¿Prefieres compilarlo tú mismo? Solo necesitas tres herramientas — **Node.js v20+**, **pnpm** y **Rust (stable)** — además de las bibliotecas de WebView/compilación de tu plataforma (detalles abajo).

```bash
git clone https://github.com/eliotBenitez/Nevo.git
cd Nevo

pnpm install        # instalar dependencias del frontend
pnpm tauri dev      # ejecutar la aplicación en modo desarrollo
pnpm tauri build    # compilar instaladores de producción (.deb / .rpm / AppImage / .dmg / .msi / .exe)
```

Los recursos del lanzador de Android se preparan automáticamente mediante `pnpm tauri:android:init`, `pnpm tauri:android:dev` y `pnpm tauri:android:build`. Si ejecutas `pnpm tauri android ...` directamente, ejecuta `pnpm tauri:android:icons` después de la inicialización de Android y antes de compilar.

<details>
<summary>Instalar Rust y pnpm (todas las plataformas)</summary>

```bash
# Rust (rustup) — macOS / Linux
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# pnpm mediante Corepack (incluido en Node.js ≥ 16.10)
corepack enable && corepack prepare pnpm@latest --activate
```

En **Windows**, instala Rust con el instalador [`rustup-init.exe`](https://rustup.rs).

</details>

<details>
<summary>🐧 Bibliotecas del sistema en Linux</summary>

Tauri v2 necesita `webkit2gtk-4.1` (motor WebView), `libsoup-3.0`, GTK3, `librsvg2`, `openssl`, soporte opcional de bandeja (`libappindicator/ayatana`) y herramientas de compilación (`gcc`, `make`, `pkg-config`).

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
# Soporte de bandeja (opcional) — paquete de AUR:
# yay -S libappindicator-gtk3
```

**openSUSE (zypper):**
```bash
sudo zypper in -y webkit2gtk3-soup2-devel libopenssl-devel curl wget file \
  libappindicator3-1 librsvg-devel
sudo zypper in -t pattern -y devel_basis
```
> Si el paquete no se encuentra en tu versión de openSUSE, comprueba su nombre con `zypper se webkit2gtk` (Tauri v2 necesita la variante soup3, llamada `webkit2gtk3-devel` en algunas versiones).

</details>

<details>
<summary>🍏 Herramientas de compilación en macOS</summary>

WebView (WKWebView) viene integrado en el sistema operativo — no hace falta un motor aparte, solo herramientas de compilación.

1. **Xcode Command Line Tools** (compilador C/clang, enlazador):
   ```bash
   xcode-select --install
   ```
2. **Node.js v20+** — mediante [Homebrew](https://brew.sh) o el instalador oficial:
   ```bash
   brew install node
   ```
3. **Rust** y **pnpm** — consulta «Instalar Rust y pnpm» arriba.

> Se admiten tanto Apple Silicon (`aarch64`) como Intel (`x86_64`). Para un binario universal, añade el segundo destino (p. ej. `rustup target add x86_64-apple-darwin`) y compila con `pnpm tauri build --target universal-apple-darwin`.

</details>

<details>
<summary>🪟 Herramientas de compilación en Windows</summary>

1. **Microsoft C++ Build Tools** — instala [Build Tools for Visual Studio](https://visualstudio.microsoft.com/visual-cpp-build-tools/) con la carga de trabajo **«Desarrollo para el escritorio con C++»** (MSVC + Windows SDK).
2. **WebView2 Runtime** — preinstalado en Windows 11 y versiones recientes de Windows 10. Si falta, descarga [Evergreen WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
3. **Rust** — ejecuta [`rustup-init.exe`](https://rustup.rs) (toolchain MSVC `stable-x86_64-pc-windows-msvc`).
4. **Node.js v20+** — instalador oficial o `winget install OpenJS.NodeJS`; luego `corepack enable`.

> Instala todo de una vez con [winget](https://learn.microsoft.com/windows/package-manager/):
> ```powershell
> winget install Microsoft.VisualStudio.2022.BuildTools Rustlang.Rustup OpenJS.NodeJS Microsoft.EdgeWebView2Runtime
> ```

</details>

<details>
<summary>📦 GStreamer — necesario solo para compilaciones AppImage</summary>

Solo se requiere para `pnpm tauri build` al empaquetar un **AppImage** (`bundleMediaFramework` está habilitado en `tauri.conf.json`). No es necesario para `pnpm tauri dev`.

| Distribución | Paquetes |
| --- | --- |
| Debian/Ubuntu | `libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-plugins-ugly gstreamer1.0-libav` |
| Fedora | `gstreamer1-plugins-base gstreamer1-plugins-good gstreamer1-plugins-bad-free gstreamer1-plugins-ugly-free gstreamer1-libav` |
| Arch | `gst-plugins-base gst-plugins-good gst-plugins-bad gst-plugins-ugly gst-libav` |
| openSUSE | `gstreamer-plugins-base gstreamer-plugins-good gstreamer-plugins-bad gstreamer-plugins-ugly gstreamer-plugins-libav` |

</details>

## 🛠 Stack tecnológico

| | |
| --- | --- |
| **Backend** | [Tauri](https://tauri.app/) (Rust) |
| **Frontend** | [Vue 3](https://vuejs.org/) (Composition API) |
| **Lenguaje** | [TypeScript](https://www.typescriptlang.org/) |
| **Editor** | [ProseMirror](https://prosemirror.net/) |
| **Estado** | [Pinia](https://pinia.vuejs.org/) |
| **Compilación** | [Vite](https://vitejs.dev/) |
| **Estilos** | Tokens de diseño CSS y estilos globales del proyecto |

## 🏗 Arquitectura

Nevo sigue límites arquitectónicos estrictos para mantenerse fácil de mantener:

- `src/app/` — shell principal de la aplicación y diseños.
- `packages/editor/` (`@nevo/editor`) — lógica aislada de ProseMirror (esquema, plugins, comandos).
- `src/features/` — funciones modulares (grafos, bases de datos, incorporación).
- `src/ui/` — primitivas de interfaz reutilizables y animaciones.
- `src-tauri/` — código Rust del backend de escritorio.

> **Nota:** El estado del editor ProseMirror se mantiene estrictamente fuera de Vue/Pinia para evitar problemas de rendimiento y reactividad.

## 🧩 Desarrollo de plugins

Comienza con la [documentación del SDK V2 de plugins](../docs/plugins.md) para una
guía de inicio rápido, referencia de manifiesto y capacidades, transacciones del editor,
UI personalizada, servicios del host, pruebas, seguridad y migración desde el SDK V1.

## 🤖 Agentes de IA

El [puente MCP](../docs/mcp-bridge.md) permite que agentes de programación externos como Claude
Code y codex lean y editen el espacio de trabajo que tienes abierto. Está desactivado por defecto;
actívalo en **Ajustes → Agentes de IA** y elige cuánto acceso conceder.

## 📄 Licencia

Nevo se distribuye bajo la licencia **AGPL-3.0**. Consulta [LICENSE](../LICENSE) para más detalles.
