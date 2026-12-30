# Overleaf Personal Tools

[简体中文](README.md) | **English**

**macOS 0.12.38** · [Download the extension and matching source](https://github.com/FuXihhy/overleaf-personal-tools/releases/tag/v0.12.38) · [Upgrade](docs/installation.md#5-更新) · [Shared fixes and macOS verification (Chinese)](docs/mac-sync-0.12.38.md)

**Windows 0.12.37** · [Download the extension and matching source](https://github.com/FuXihhy/overleaf-personal-tools/releases/tag/v0.12.37-windows) · [Upgrade and local preferences](docs/windows.md) · [Sync log and test coverage](docs/windows-sync-0.12.37.md)

A Chrome extension that adds project-aware command completion, formula previews, and manuscript Q&A to Overleaf. It supports both the English and Chinese Overleaf sites. Its settings appear under **Settings → Extension**, and the interface follows the site's language and theme.

This is an independent, unofficial tool with no affiliation with or endorsement from Overleaf, OpenAI, or any API provider. It is currently distributed through GitHub as source code and an unpacked extension; it is not listed in the Chrome Web Store.

**Get started: [Installation guide](docs/installation.md) · [Usage guide](docs/usage.md) · [Data and permissions](docs/privacy.md) · [Download releases](https://github.com/FuXihhy/overleaf-personal-tools/releases)**

The detailed guides linked from this README are currently primarily in Chinese.

## Features

- **Project-aware command completion:** reads the main file, packages, and custom macros to show command sources and argument templates in Overleaf's existing completion list. Accept a suggestion to insert it; normal undo remains available.
- **LaTeX Tools:** previews formulas in both Code and LaTeX Visual editing modes. MathJax provides an immediate preview. In TeX mode, compilation runs on Overleaf or a local TeX Live installation, and the compiled result replaces the initial preview after a pause.
- **Codex Assistant:** ask questions about a selection, nearby text, or the full project. It supports manuscript and answer references, streamed responses, history, queued requests, steering where supported, and copying with LaTeX preserved. Hover over the marks on the right to preview questions, then click or drag to jump between turns. Choose local Codex (default), Antigravity or your own DeepSeek / compatible API.
- **Project cache controls:** choose ordinary context, on-demand caching, or local retention. The extension provides version and storage checks and explicit source-cache cleanup. Chat history and source caches are managed separately.

The extension provides reading, previews, and Q&A. It does not automatically write model responses back to Overleaf. Review suggestions and edit your manuscript yourself before adopting them.

## Choose the components you need

| Feature | Browser extension | Local helper | Other requirements |
| --- | --- | --- | --- |
| Command completion and MathJax | Required | Not needed | Chrome 145+ and a signed-in Overleaf project |
| Overleaf cloud TeX | Required | Not needed | A dedicated cloud preview project and compilation resources on your account |
| Codex Q&A | Required | Codex/API helper | A working, signed-in local Codex installation |
| Antigravity Q&A | Required | Codex/API helper | Signed-in [Antigravity CLI](https://antigravity.google/docs/cli/installation/) (agy) |
| Q&A through your own API | Required | Codex/API helper | Your own API endpoint, model, and key; Codex is not required |
| Local TeX | Required | TeX helper | TeX Live; the macOS sandbox or Windows AppContainer |

**Local helpers are implemented for both macOS and Windows.** For the scope of Windows testing, see the [acceptance record](docs/windows-connection-acceptance.md) and [synthetic-project evidence](acceptance/evidence/2026-11-06/README.md). On macOS, version 0.12.18 completed automated regression checks and real Chrome checks for two-file synchronization, cross-file Q&A, retaining partial responses after stopping and restoring them after a refresh, and local TeX previews. See the [Mac acceptance scope](docs/mac-acceptance.md) for details. Linux, browsers not listed in this repository, and self-hosted Overleaf are not currently covered by the installation and acceptance scope.

For completion and browser-based previews, the prebuilt extension ZIP is sufficient. For Q&A or local TeX, you also need the source code for the **same version** and must register the corresponding helper using the installation guide. Loading the extension in Chrome does not install the local helpers.

## Quick start

1. Download the version you need from [Releases](https://github.com/FuXihhy/overleaf-personal-tools/releases), or obtain the repository source and run `pnpm install --frozen-lockfile` followed by `pnpm build`. Building from source requires Node.js 22+ and pnpm.
2. Open `chrome://extensions` in Chrome, enable Developer mode, and select **Load unpacked**. For a prebuilt ZIP, select the extracted directory containing `manifest.json`. For a source build, select `dist`.
3. Refresh your Overleaf project page, open **Settings → Extension**, and select **LaTeX Tools** or **Codex Assistant**. For local features, continue with the [macOS / Windows installation steps](docs/installation.md).
4. Run your initial checks with the [synthetic project included in this repository](acceptance/project). A successful background health check only confirms that the background component is healthy. Actual Q&A, source reads, history retention after stopping, and formula previews need to be verified separately.

Before updating, save any unsent drafts and wait for the current response to finish. Update the extension and any helpers that require an update, then reload the extension in Chrome and refresh the project page. You do not need to uninstall the extension to update it. After initially registering or updating the Codex project reader, fully quit and reopen Codex as well.

The composer lets you choose the model, reasoning effort and Codex access mode. Each project remembers its choices for each provider. Switching back to Codex restores the previous access mode, including Research or Full Codex if selected. Search saved titles, notes and messages from project history. While a reply is running, other conversations open read-only.

## Data and limitations

Codex defaults to **Project only**. **Research** allows live web searches and may share queries with search providers. **Full Codex** uses local Codex tools and permissions, which may allow commands, file changes, or external services. Use it only for trusted projects. The extension cannot grant approvals on your behalf.

Completion and MathJax processing run in the browser. Cloud TeX synchronizes the formula, preamble, and required text dependencies to a dedicated Overleaf preview project under your account. The assistant sends your question and selected context to your chosen Codex, Antigravity or API service only when you send a request or continue the queue. A local connection does not mean the model runs offline.

To use Antigravity, install the official CLI, run `agy login`, then choose **Settings → Extension → Codex Assistant → Model source → Antigravity**. Choose **Follow Antigravity** or a listed model, then pick **Reasoning effort** below it. Models with a fixed budget disable this control. The helper sends the selection with nearby text or the full project text in one request, including recent conversation context (about 1.4 MB total). The extension keeps separate local history. The CLI may retain its own records. See [Antigravity details](docs/codex-backend.md#antigravity).

For compatible APIs, **Default** omits the effort parameter. An explicit level sends `reasoning_effort` on every Chat Completions round unless the service lists separate model variants. When an API provides no level information, verify its support before choosing a non-default value.

The local helper stores API keys in a file with restricted permissions, rather than in the Overleaf page or Chrome storage. This file is not a system credential vault. API chats and Codex chats are separate; API history does not appear in Codex Desktop. Source caches, chats, API configuration, and cloud preview projects have separate retention rules. Uninstalling does not erase all data. See [Data and permissions](docs/privacy.md).

The tool depends on Overleaf editor interfaces and some internal Codex Desktop interfaces, so website or desktop updates may affect compatibility. MathJax does not execute arbitrary TeX. Single-formula TeX previews cannot fully reproduce the document's surrounding state, external tools, or all binary resources. Full-project context currently supports text files only, with limits of 2,000 files, 2 MiB per file, and 16 MiB in total. Incomplete or unverifiable source content is not presented as a complete project.

## Development and feedback

```sh
pnpm install --frozen-lockfile
pnpm check
python3 -m unittest discover -s native/tests -v
python3 -m unittest discover -s scripts/tests -v
```

On Windows, replace `python3` above with `python -X utf8`. Tests explicitly report platform-specific skips; a skipped test is not a passed test. `pnpm check` runs type checking, frontend tests, and the build. It does not install helpers or send model requests. See [dev/README.md](dev/README.md) for development pages and the [architecture guide](docs/architecture.md) for the architecture.

Report problems through [Issues](https://github.com/FuXihhy/overleaf-personal-tools/issues). Include the extension, operating system, Chrome, and relevant backend versions, along with reproduction steps and a synthetic project. Remove keys, login files, real manuscripts, and private chats first. See the [CHANGELOG](CHANGELOG.md) for version changes.

This project uses a custom [source-available license](LICENSE). Use for ordinary work, teaching, and academic writing is free of charge. Selling the extension, incorporating it into a commercial product, or offering paid services requires prior written authorization. If you distribute a modified version or provide an online service using a modified version, you must provide the complete corresponding source code to recipients or service users. Private local modifications do not need to be published. See [Licensing and authorization contact](docs/licensing.md) for details. This is not an OSI-approved open-source license. Third-party dependencies, assets, and trademarks are outside the scope of this project's license.
