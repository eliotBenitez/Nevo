<p align="center">
  <img src="../public/logo.png" width="128" alt="Nevo Logo">
</p>

<h1 align="center">Nevo</h1>

<p align="center">
  <strong>专为你的知识打造的精致本地优先工作区。</strong><br>
  美观。极速。完全属于你。
</p>

<p align="center">
  📖
  <a href="../README.md"><strong>English</strong></a> ·
  <a href="README_RU.md"><strong>Русский</strong></a> ·
  <a href="README_DE.md"><strong>Deutsch</strong></a> ·
  <a href="README_ES.md"><strong>Español</strong></a> ·
  <a href="README_FR.md"><strong>Français</strong></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Tauri-v2-FFC131?logo=tauri&logoColor=white" alt="Tauri">
  <img src="https://img.shields.io/badge/Vue-3.5-4FC08D?logo=vue.js&logoColor=white" alt="Vue 3">
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/License-AGPL--3.0-blue.svg" alt="License">
</p>

<p align="center">
  <a href="https://github.com/eliotBenitez/Nevo/releases/latest"><strong>⬇️ 下载</strong></a>
  &nbsp;·&nbsp;
  <a href="#-功能特性"><strong>功能特性</strong></a>
  &nbsp;·&nbsp;
  <a href="#-从源码构建"><strong>从源码构建</strong></a>
</p>

---

**Nevo** 是一款用于整理知识的极简桌面应用——灵感源自 Notion、Obsidian 与 SiYuan。它将无干扰的写作体验与沉静、无边框的界面融为一体，你创建的一切都将始终保存在你自己的设备上。

## 📸 截图

<table align="center">
  <tr>
    <td colspan="2" align="center"><img src="screens/welcome.png" width="820" alt="欢迎界面"><br><sub>欢迎 — 创建或打开本地工作区</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="screens/main.png" width="400" alt="工作区主页"><br><sub>工作区主页</sub></td>
    <td align="center"><img src="screens/settings.png" width="400" alt="笔记编辑器"><br><sub>笔记编辑器</sub></td>
  </tr>
</table>

## ✨ 功能特性

- 🔒 **本地优先（Local-first）** — 你的笔记保存在自己的设备上，而非他人的云端。
- ✍️ **所见即所得编辑器** — 基于 ProseMirror 的强大编辑器，支持输入即渲染的 Markdown。
- 🧩 **丰富的块类型** — 带公式的表格、图表（Mermaid）、数学公式（KaTeX）、绘图、关系图谱等。
- ✨ **无边框设计** — 提供浅色与深色主题，以不透明表面、色调与留白替代模糊与分割线。
- ⌨️ **键盘优先** — 通过快捷键和斜杠命令（`/`）高效完成一切操作。
- 🚀 **快速轻量** — 基于 Tauri 与 Vue 3，实现瞬时启动。

## ⬇️ 下载

前往 **[发布页面（Releases）](https://github.com/eliotBenitez/Nevo/releases/latest)** 获取适用于你操作系统的最新安装包：

| 平台 | 安装包 |
| --- | --- |
| 🪟 **Windows** | `.msi` 或 `.exe` |
| 🍏 **macOS** | `.dmg`（Apple Silicon 与 Intel） |
| 🐧 **Linux** | `.deb`、`.rpm`、AppImage 或 Flatpak |
| 🤖 **Android** | 已签名的 `.apk`（手动侧载安装） |

桌面端安装后会自动更新。🎉

Android 版本以 APK 文件形式提供手动安装，不会发布到 Google Play，也不使用 Nevo 的桌面端更新器。

<details>
<summary>🤖 Android 发布签名（维护者）</summary>

发布工作流需要以下 GitHub Actions 仓库密钥（Secrets）：

- `ANDROID_KEY_BASE64` — Base64 编码的 Java keystore 文件。
- `ANDROID_KEY_ALIAS` — 该 keystore 中签名密钥的别名。
- `ANDROID_KEY_PASSWORD` — 密钥与 keystore 的密码。

每次发布请保持使用同一把签名密钥，以便 Android 能够覆盖升级现有安装。请妥善保管 keystore 及其密码；一旦丢失密钥，将无法升级使用该密钥签名的版本。

</details>

<details>
<summary>🍏 macOS：首次启动被拦截？（未公证构建）</summary>

macOS 构建采用 ad-hoc 签名但**未经过公证（notarized）**，因此 Gatekeeper 会拦截首次启动。将 **Nevo.app** 移至 `/Applications` 后，只需执行以下任一步骤一次即可：

- 右键点击应用 → **打开** → **打开**，**或者**
- 在终端（Terminal）中运行：
  ```bash
  xattr -dr com.apple.quarantine /Applications/Nevo.app
  ```

</details>

## 🧑‍💻 从源码构建

想自己从源码构建？你只需要三个工具——**Node.js v20+**、**pnpm** 和 **Rust (stable)**——外加对应平台的 WebView / 构建依赖库（详见下文）。

```bash
git clone https://github.com/eliotBenitez/Nevo.git
cd Nevo

pnpm install        # 安装前端依赖
pnpm tauri dev      # 以开发模式运行应用
pnpm tauri build    # 构建生产安装包（.deb / .rpm / AppImage / .dmg / .msi / .exe）
```

`pnpm tauri:android:init`、`pnpm tauri:android:dev` 和 `pnpm tauri:android:build` 会自动准备 Android 启动器资源。如果你直接调用 `pnpm tauri android ...`，请在 Android 初始化之后、构建之前运行 `pnpm tauri:android:icons`。

<details>
<summary>安装 Rust 与 pnpm（全平台）</summary>

```bash
# Rust (rustup) — macOS / Linux
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# 通过 Corepack 安装 pnpm（Node.js ≥ 16.10 已内置）
corepack enable && corepack prepare pnpm@latest --activate
```

在 **Windows** 上，请使用 [`rustup-init.exe`](https://rustup.rs) 安装器安装 Rust。

</details>

<details>
<summary>🐧 Linux 系统依赖库</summary>

Tauri v2 需要 `webkit2gtk-4.1`（WebView 引擎）、`libsoup-3.0`、GTK3、`librsvg2`、`openssl`、可选托盘支持（`libappindicator/ayatana`）以及编译工具链（`gcc`、`make`、`pkg-config`）。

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
# 托盘支持（可选）— 来自 AUR 的软件包：
# yay -S libappindicator-gtk3
```

**openSUSE (zypper):**
```bash
sudo zypper in -y webkit2gtk3-soup2-devel libopenssl-devel curl wget file \
  libappindicator3-1 librsvg-devel
sudo zypper in -t pattern -y devel_basis
```
> 如果你的 openSUSE 版本找不到该软件包，请使用 `zypper se webkit2gtk` 检查名称（Tauri v2 需要 soup3 变体，在部分发行版中名为 `webkit2gtk3-devel`）。

</details>

<details>
<summary>🍏 macOS 构建工具</summary>

WebView（WKWebView）已内置于操作系统中——无需单独安装引擎，只需准备编译工具。

1. **Xcode Command Line Tools**（C/clang 编译器、链接器）：
   ```bash
   xcode-select --install
   ```
2. **Node.js v20+** — 通过 [Homebrew](https://brew.sh) 或官方安装器安装：
   ```bash
   brew install node
   ```
3. **Rust** 与 **pnpm** — 见上方“安装 Rust 与 pnpm”。

> 同时支持 Apple Silicon（`aarch64`）与 Intel（`x86_64`）。如需构建通用二进制文件（universal binary），请添加第二个目标平台（例如 `rustup target add x86_64-apple-darwin`）并使用 `pnpm tauri build --target universal-apple-darwin` 进行构建。

</details>

<details>
<summary>🪟 Windows 构建工具</summary>

1. **Microsoft C++ Build Tools** — 安装 [Visual Studio 生成工具](https://visualstudio.microsoft.com/visual-cpp-build-tools/)，并勾选 **“使用 C++ 的桌面开发”** 工作负载（MSVC + Windows SDK）。
2. **WebView2 Runtime** — Windows 11 及较新的 Windows 10 已预装。如缺失，请下载 [Evergreen WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。
3. **Rust** — 运行 [`rustup-init.exe`](https://rustup.rs)（MSVC 工具链 `stable-x86_64-pc-windows-msvc`）。
4. **Node.js v20+** — 使用官方安装器或 `winget install OpenJS.NodeJS`，然后运行 `corepack enable`。

> 使用 [winget](https://learn.microsoft.com/windows/package-manager/) 一键安装全部依赖：
> ```powershell
> winget install Microsoft.VisualStudio.2022.BuildTools Rustlang.Rustup OpenJS.NodeJS Microsoft.EdgeWebView2Runtime
> ```

</details>

<details>
<summary>📦 GStreamer — 仅构建 AppImage 时需要</summary>

仅在执行 `pnpm tauri build` 打包 **AppImage** 时需要（`tauri.conf.json` 中启用了 `bundleMediaFramework`）。`pnpm tauri dev` 无需安装。

| 发行版 | 软件包 |
| --- | --- |
| Debian/Ubuntu | `libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-plugins-ugly gstreamer1.0-libav` |
| Fedora | `gstreamer1-plugins-base gstreamer1-plugins-good gstreamer1-plugins-bad-free gstreamer1-plugins-ugly-free gstreamer1-libav` |
| Arch | `gst-plugins-base gst-plugins-good gst-plugins-bad gst-plugins-ugly gst-libav` |
| openSUSE | `gstreamer-plugins-base gstreamer-plugins-good gstreamer-plugins-bad gstreamer-plugins-ugly gstreamer-plugins-libav` |

</details>

## 🛠 技术栈

| | |
| --- | --- |
| **后端** | [Tauri](https://tauri.app/) (Rust) |
| **前端** | [Vue 3](https://vuejs.org/) (Composition API) |
| **语言** | [TypeScript](https://www.typescriptlang.org/) |
| **编辑器** | [ProseMirror](https://prosemirror.net/) |
| **状态管理** | [Pinia](https://pinia.vuejs.org/) |
| **构建工具** | [Vite](https://vitejs.dev/) |
| **样式** | CSS 设计令牌（design tokens）与全局项目样式 |

## 🏗 架构

Nevo 遵循严格的架构边界以保持可维护性：

- `src/app/` — 核心应用外壳与布局。
- `packages/editor/` (`@nevo/editor`) — 隔离的 ProseMirror 逻辑（schema、插件、命令）。
- `src/features/` — 模块化功能（关系图谱、数据库、新手引导）。
- `src/ui/` — 可复用的界面原语与动画。
- `src-tauri/` — 桌面端后端的 Rust 源码。

> **注意：** ProseMirror 编辑器状态严格独立于 Vue/Pinia 之外，以避免性能与响应式问题。

## 🧩 插件开发

请从 [Plugin SDK V2 文档](../docs/plugins.md)开始，其中包含分步快速入门、
manifest 与能力参考、编辑器事务（transactions）、自定义 UI、宿主服务、测试、
安全性以及从 SDK V1 迁移的指南。

## 🤖 AI 代理

[MCP 桥接](../docs/mcp-bridge.md)允许外部编程代理（如 Claude Code 和 codex）
读取并编辑你当前打开的工作区。该功能默认关闭；可在 **设置 → AI 代理** 中启用并选择授予的访问权限级别。

## 📄 许可证

Nevo 基于 **AGPL-3.0** 许可证发布。详情请参阅 [LICENSE](../LICENSE)。
