<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="static/brand/logo-dark.svg">
    <img src="static/brand/logo-light.svg" alt="DeckMark" width="300">
  </picture>
</p>

<h3 align="center">Notes and slides from the same Markdown files.</h3>

<p align="center">
  Write notes, render math and diagrams, and present slides on your own device.<br>
  DeckMark opens in a browser tab, works offline, and never asks for an account.
</p>

<p align="center">
  <a href="https://www.deckmark.dev/"><strong>Open the web app</strong></a> ·
  <a href="https://github.com/ThomasCrouzet/deckmark/releases/latest">Download for desktop</a> ·
  <a href="docs/USER_GUIDE.md">User guide</a>
</p>

<p align="center">
  <a href="https://github.com/ThomasCrouzet/deckmark/releases/latest"><img src="https://img.shields.io/github/v/release/ThomasCrouzet/deckmark?logo=github&label=web" alt="Latest web release"></a>
  <a href="https://github.com/ThomasCrouzet/deckmark/actions/workflows/deploy.yml"><img src="https://github.com/ThomasCrouzet/deckmark/actions/workflows/deploy.yml/badge.svg?branch=main" alt="Web CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/ThomasCrouzet/deckmark?color=green" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="https://www.deckmark.dev/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.webp">
      <img src="docs/hero-light.webp" alt="DeckMark in Split view: Markdown source on the left; the rendered heading, formula, Mermaid flowchart, and task list on the right." width="960">
    </picture>
  </a>
</p>

<details>
<summary><strong>&#9654; Watch the 23-second demo</strong>: write a note, edit a diagram, present a deck.</summary>

https://github.com/user-attachments/assets/1550e5d7-edff-40ca-8d1b-6028a56e43fe

</details>

<p align="center">
  <a href="#why-deckmark">Why</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="#what-you-can-do">Features</a> ·
  <a href="#private-by-design">Privacy</a> ·
  <a href="#editions-and-support">Editions</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#develop">Develop</a>
</p>

<!-- readme:section positioning -->
## Why DeckMark

- **Notes and slides, one format.** A note and a deck are both Markdown files in the
  same library. Link them, search them, export them, open them in any other editor.
- **Nothing leaves your device.** No server, no account, no telemetry. Drafts stay in
  your browser storage, and every export is a plain file you own.
- **Starts in a tab, grows with you.** Use it in a browser with no install, keep it
  offline as a PWA, or take the desktop app for native files.

<details>
<summary><strong>How DeckMark compares</strong> with Obsidian, Typora, Joplin, Marp, reveal.js, and Slidev</summary>

**Note apps**

| | DeckMark | Obsidian | Typora | Joplin |
| --- | :---: | :---: | :---: | :---: |
| License, price | MIT, free | Proprietary, free (paid Sync and Publish add-ons) | Proprietary, paid after a 15-day trial | AGPL-3.0, free |
| Use without an account or server | ✅ | ✅ | ✅ | Sync optional |
| Runs in a browser tab, install-free | ✅ | App install | App install | App install |
| Markdown presentations | Built-in slide editor and present mode | Core Slides plugin (basic) | Reveal.js export through Pandoc | Community plugins |
| Mobile apps | Installable PWA, no native app | iOS and Android | No | iOS and Android |
| Plugins and sync services | None | Community plugins, paid Sync | Themes only | Plugins, several sync services |

<sub>Checked 27 November 2026 against each project's license file, pricing page, and documentation. Verify each product's current terms.</sub>

**Slide tools**

| | DeckMark | Marp | reveal.js | Slidev |
| --- | --- | --- | --- | --- |
| License, price | MIT, free | MIT, free | MIT, free | MIT, free |
| What you need | A browser | VS Code, or the CLI (Node 18+ or a standalone binary) | A text editor and a browser; Node 20.19+ for the full setup | Node 22.22+ |
| Offline use | ✅ after the first load | Runs locally | Runs locally | Runs locally; declared web fonts load from Google Fonts by default |
| Edit in a browser, install-free | ✅ Visual and source | VS Code for the Web, without export; Marp Web is inactive | No editor in the project; Slides.com is a separate service | Online, through StackBlitz |
| Notes and slides in one library | ✅ | No, deck files only | No, deck files only | No, deck files only |
| Presenter view | Presenter console, second display, next slide, notes, timer | Separate window | Separate window, timer, next slide | Separate window, phone remote |
| Code steps and animations | No | Transitions, step-by-step lists | Code steps, fragments, auto-animate | Code steps, click animations, Vue components, live code |
| Export | Markdown, HTML, PDF | HTML, PDF, PPTX, images | HTML deck, PDF through print | HTML, PDF, PPTX, PNG |

These tools are better than DeckMark for some decks. Choose Marp to convert Markdown to
PPTX or images from a script. Choose reveal.js for animated HTML decks with fragments
and auto-animate. Choose Slidev for developer talks with live code and Vue components.

<sub>Checked 24 December 2026 against each project's license file and official documentation. "No" means that the documentation does not describe the feature. Verify each project's current state.</sub>

</details>

<!-- readme:section get-started -->
## Get started

**In your browser, in 30 seconds.** Open [deckmark.dev](https://www.deckmark.dev/)
([GitHub Pages mirror](https://thomascrouzet.github.io/deckmark/)), select
**New file &rarr; Note**, and start typing. The status bar shows
**Local drafts: saved**; reload the page and your note is still there.

**Offline.** Install the PWA and wait for **Ready offline**. Editing, rendering,
search, and export then work without a connection.
See [PWA installation](docs/USER_GUIDE.md#install-the-pwa).

**On the desktop.** DeckMark Desktop adds native file access, in-place saves, an
optional local Git panel, and OS integration on macOS, Windows, and Linux.
See [Install the desktop app](#install-the-desktop-app) for every platform.
On a Mac, install it with Homebrew:

```sh
brew install --cask thomascrouzet/tap/deckmark
```

**Coming from Obsidian or Notion.** Open **Projects**, then import a ZIP or folder.
DeckMark detects both formats, preserves wiki and Markdown links, copies assets, and
reports renamed paths and unresolved links. See
[Import an Obsidian vault or a Notion export](docs/USER_GUIDE.md#import-an-obsidian-vault-or-a-notion-export)
and [Portable projects](docs/USER_GUIDE.md#portable-projects) for limits and exceptions.

<!-- readme:section capabilities -->
<a id="notes-and-presentations"></a>
## What you can do

<table>
<tr>
  <td width="50%" valign="top">
    <strong>Write</strong><br>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme-write-dark.webp">
      <img src="docs/screenshots/readme-write-light.webp" alt="A note in Edit mode with a wiki link, a table, a checklist, and a rendered Mermaid diagram.">
    </picture>
    <sub>Edit, Source, and Read modes. Tables, task lists, KaTeX, Mermaid, front matter, tags, and wiki links with backlinks.</sub>
  </td>
  <td width="50%" valign="top">
    <strong>Find any command</strong><br>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme-palette-dark.webp">
      <img src="docs/screenshots/readme-palette-light.webp" alt="The command palette filtered to the export commands, with their shortcuts.">
    </picture>
    <sub>Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> (<kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> on macOS) to search every command.</sub>
  </td>
</tr>
<tr>
  <td width="50%" valign="top">
    <strong>Build slides</strong><br>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme-present-dark.webp">
      <img src="docs/screenshots/readme-present-light.webp" alt="The slide editor with the filmstrip, the canvas, and the properties panel.">
    </picture>
    <sub>Text, shapes, images, connectors, and presenter notes. The deck stays a readable Markdown file.</sub>
  </td>
  <td width="50%" valign="top">
    <strong>Present</strong><br>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme-present-mode-dark.webp">
      <img src="docs/screenshots/readme-present-mode-light.webp" alt="A slide in Present mode.">
    </picture>
    <sub>Full screen with keyboard or touch. Export to Markdown, HTML, or PDF.</sub>
  </td>
</tr>
</table>

Visual edits keep formatting outside the change. Some structural edits need the
**Source** view.

**Keep a library, not a pile of files.** Wiki links, backlinks, a link graph, and
search across documents. Snippets, templates, linked content blocks, and version
history. Import a folder or ZIP, check its links offline, and export a project ZIP
or a static docs site.

**More than notes.** Open code and JSON files with syntax highlighting, formatting,
and validation. Import images and annotate them, or view imported PDFs.

**Scriptable.** The Node [CLI](docs/CLI.md) validates links, anchors, and front matter
and exports projects from scripts and CI. A local [MCP server](docs/MCP.md) exposes
read, search, check, and patch-proposal tools. Standalone archives ship with each
release. See [CLI and MCP installation](docs/CLI-MCP-INSTALLATION.md).

<!-- readme:section privacy -->
<a id="privacy-and-limits"></a>
## Private by design

- **No account, no telemetry, no crash reports.** No document data leaves your device
  unless you load a remote image or send context to a provider you configure.
- **Your drafts stay local** in IndexedDB. Remote images stay blocked until you allow them.
- **AI is optional and off by default.** An OpenAI-compatible connection sends only the
  context you review. See [AI and network access](docs/USER_GUIDE.md#ai-and-network-access).
- **Back up what matters.** Browser storage is not a backup. **Settings &rarr; Export a
  backup** writes a JSON copy, optionally encrypted with AES-GCM. Exports are plain
  Markdown, self-contained HTML, PDF, and ZIP.

Data flows and controls: [SECURITY.md](SECURITY.md).

<!-- readme:section compatibility -->
## Editions and support

| Edition | Tested on | Save back to a disk file |
| --- | --- | --- |
| **Web**, Chromium | Full desktop suite and mobile workflows | File System Access API |
| **Web**, Firefox and Safari | Selected workflows | Download fallback |
| **Desktop**, macOS, Windows, Linux | Tauri app with native WebView tests | Native in-place saves |

DeckMark Web is stable and free, not a trial. Web and Desktop share one portable format.
Out of scope today: cloud sync, shared editing, accounts, and plugins. The hard limit in
DeckMark Web is 300 documents per project; the working target is 200 to 300.
Details: [edition matrix](docs/EDITIONS.md).

<a id="install-the-desktop-app"></a>
<details>
<summary><strong>Install the desktop app</strong></summary>

Each release ships the four installers, `SHA256SUMS`, its Sigstore signature bundle,
and provenance attestations. [Open the latest release](https://github.com/ThomasCrouzet/deckmark/releases/latest)
and download from **Assets**:

| Platform | File |
| --- | --- |
| macOS, Apple Silicon | `DeckMark_<version>_macOS_Apple-Silicon.dmg` |
| Windows, x64 | `DeckMark_<version>_x64-setup.exe` (NSIS) |
| Linux, Debian and Ubuntu | `DeckMark_<version>_amd64.deb` |
| Linux, portable | `DeckMark_<version>_amd64.AppImage` |

The macOS disk image is signed with a Developer ID certificate and notarized by Apple,
so Gatekeeper opens it without a warning. The Windows installer is not signed, so
SmartScreen can warn on first launch. See the
[Desktop guide](docs/USER_GUIDE.md#desktop-complete-app) for checksum, signature,
and attestation commands.

**macOS with Homebrew** (Apple Silicon, macOS 14 Sonoma or later):

```sh
brew install --cask thomascrouzet/tap/deckmark
brew upgrade --cask deckmark
```

The app does not update itself. Use `brew upgrade --cask deckmark`, or install each
release manually. The guide covers manual installation, removal, and older unsigned
macOS releases.

**Other platforms:**

- **macOS, disk image:** open the DMG and copy DeckMark to **Applications**.
- **Windows:** choose **More info > Run anyway**.
- **Linux:** install the `.deb` with your package manager, or mark the `.AppImage`
  executable.

</details>

<!-- readme:section documentation -->
## Documentation

- [User guide](docs/USER_GUIDE.md) · [Editions](docs/EDITIONS.md) ·
  [Presentation editor](docs/presentation-editor.md) · [File format](docs/presentation-format.md)
- [CLI](docs/CLI.md) · [Local MCP server](docs/MCP.md) ·
  [CLI and MCP installation](docs/CLI-MCP-INSTALLATION.md)
- [Architecture](ARCHITECTURE.md) · [Development map](docs/DEVELOPMENT.md) ·
  [Testing](docs/TESTING.md)
- [Security policy](SECURITY.md) · [Support](SUPPORT.md) · [Changelog](CHANGELOG.md) ·
  [Documentation index](docs/README.md)

Questions and ideas: [Discussions](https://github.com/ThomasCrouzet/deckmark/discussions).
Bugs: [Issues](https://github.com/ThomasCrouzet/deckmark/issues).

Contributions are welcome for bug fixes, accessibility, performance, documentation,
and translations. Read [CONTRIBUTING.md](CONTRIBUTING.md) before you start.

## Develop

Node 22 or later, npm:

```sh
git clone https://github.com/ThomasCrouzet/deckmark.git
cd deckmark
npm ci --legacy-peer-deps
npm run dev
```

Built with **Svelte 5, SvelteKit, TypeScript, Milkdown, CodeMirror, Dexie, and Tauri 2.**
Code rules, pull request checks, and module reference:
[CONTRIBUTING.md](CONTRIBUTING.md) and [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

<!-- readme:section license -->
## License

[MIT](LICENSE). Copyright (c) 2026 Thomas Crouzet.
See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for redistributed asset notices.