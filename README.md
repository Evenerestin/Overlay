# Overlay

A desktop GIF manager with a global-hotkey overlay for sending GIFs to Discord and other chat apps. Press `Ctrl+Shift+Space`, find a GIF and click it. Overlay copies it to the clipboard and can paste it straight into the conversation.

You search your library by meaning, not by file name: "cat", "heart" or "surprised" finds the right GIFs even when they have no title or tags. Vision models run locally, and the cloud model is opt-in.

<!-- Screenshots: add docs/screenshots/overlay.png, search.png, details.png and uncomment.
![Overlay](docs/screenshots/overlay.png)
![Search by meaning](docs/screenshots/search.png)
![Details panel with an AI description](docs/screenshots/details.png)
-->

## Features

- **Overlay picker.** A frameless, always-on-top window, opened with a global hotkey (configurable). Click a GIF to send it; with auto-paste on (Windows), it is pasted into the window you were typing in.
- **Library.** Local GIF files and bookmarked URLs, folders (one GIF can be in several), tags, favourites, recent and most-used views, drag-and-drop import.
- **Search by meaning.** CLIP image embeddings match a text query against what the GIF shows. Optionally, local AI writes a description of every GIF and that text is searched too.
- **Hybrid ranking.** Fuzzy text search, CLIP and description vectors are combined with Reciprocal Rank Fusion.
- **AI descriptions and tags.** A local vision model (Ollama) describes each GIF in English; you can edit the description and accept or dismiss suggested tags. Claude can tag new GIFs instead, if you add an API key.
- **Library insights.** Duplicate detection, folder suggestions and clusters of unsorted GIFs, from the same image vectors.
- **KLIPY and GIPHY.** Browse trending and search results from KLIPY (default) or GIPHY in the overlay and send them as links. Nothing from them is stored in your library.
- **Tray app.** Closing the window hides it; the app keeps running in the tray. Auto-updates from GitHub Releases.

## How the AI works

| Part | Model | Where it runs | Default |
| --- | --- | --- | --- |
| Image search | CLIP ViT-B/32 (`Xenova/clip-vit-base-patch32`, 8-bit) | On your machine: ONNX Runtime (WASM) in a separate utility process | Off |
| GIF descriptions and tag suggestions | `gemma3:4b` via [Ollama](https://ollama.com) | On your machine | Off |
| Description search | `embeddinggemma` via Ollama | On your machine | Off (with descriptions) |
| Auto-tagging new GIFs | Claude (`claude-opus-5-5`) | Anthropic API, your key | Off |

- **Retrieval.** Each GIF gets a CLIP image vector, built from sampled frames, and, with local AI, a text vector of its description. A query is embedded the same way. Cosine similarity ranks the candidates. CLIP text-to-image scores sit in a narrow band, so a match needs both an absolute score and a score close to the best one.
- **Fusion.** The three ranked lists (fuzzy text, CLIP, description) are merged with Reciprocal Rank Fusion (k = 60). No single source has to be calibrated against the others.
- **Robustness.**
  - Each source is optional: if a model is not downloaded or Ollama is not running, search continues with the remaining sources.
  - Query embedding has a 1.5 s budget, so search never waits on a cold model, and the models are warmed up when the overlay opens.
  - Descriptions you write are never overwritten.

## Privacy

- With the AI features off and no KLIPY/GIPHY key, nothing leaves your computer except update checks.
- CLIP and Ollama run locally. The CLIP model (about 150 MB) is downloaded from Hugging Face on first use, pinned to a fixed revision.
- Claude auto-tagging is opt-in and needs your own API key. When on, three frames of each new GIF are sent to Anthropic.
- API keys (Anthropic, KLIPY, GIPHY) are encrypted with the operating system's key store (Electron `safeStorage`) and never shown in the UI after saving.
- KLIPY/GIPHY results are not stored, cached or proxied. The app follows the providers' terms, including their attribution.
- Bookmarked images are fetched with SSRF protection: only public addresses, DNS pinned per connection, redirects re-checked, size capped.

## Install

Download the installer for your system from [Releases](https://github.com/Evenerestin/Overlay/releases).

The installers are not code-signed yet:
- **Windows:** SmartScreen shows "Windows protected your PC". Choose **More info**, then **Run anyway**.
- **macOS:** right-click the app and choose **Open** the first time.

## Setup

All of this is in **Settings**.

- **Search by meaning:** turn on *Wyszukiwanie semantyczne*. The first time, the model is downloaded and your library is indexed.
- **Local descriptions (Ollama):**
  1. Install [Ollama](https://ollama.com/download).
  2. Run `ollama pull gemma3:4b` and `ollama pull embeddinggemma` (about 4 GB in total).
  3. Turn on *Lokalne AI (Ollama)* in Settings.

  Descriptions are written in the background. With a 4 GB GPU, the first model load takes about a minute, then each GIF takes about 10 s.
- **KLIPY / GIPHY:** in *Źródło GIF-ów*, choose a provider and paste a free key from [KLIPY](https://partner.klipy.com/) or [GIPHY](https://developers.giphy.com/dashboard/). Test keys allow about 100 requests an hour.
- **Claude auto-tagging:** paste an [Anthropic API key](https://console.anthropic.com/) in *Klucz API Anthropic* and turn on *Automatycznie taguj nowe GIF-y*.
- **Auto-paste:** turn on *Auto-paste GIFs from the overlay* to paste right after sending.
  - Windows only.
  - It does not work into apps running as administrator. The GIF is still on the clipboard.

The UI is partly in Polish. CLIP understands English best, so search in English (`cat`, not `kot`).

## Development

Stack: Electron 39, React 19, TypeScript, Mantine, electron-vite, SQLite (`node:sqlite`), Vitest, Playwright, Biome.

```bash
npm install
npm run dev          # app with hot reload
npm run test         # unit tests (Vitest)
npm run typecheck
npm run check        # Biome lint + format check
npm run build        # typecheck + production bundle
npm run test:e2e     # Playwright, after npm run build
npm run build:win    # installer; also build:mac, build:linux
```

Architecture notes for contributors are in [CLAUDE.md](CLAUDE.md).

## Releasing

Pushing a tag matching `v*` (e.g. `v1.0.0`) triggers `.github/workflows/release.yml`, which builds installers for Windows, macOS and Linux and publishes them to GitHub Releases via electron-builder. Auto-updates use `electron-updater`, pointed at this repo (see the `publish` block in `electron-builder.yml` and `dev-app-update.yml`).

### Code signing and notarization

electron-builder skips signing and notarization when the secrets below are missing: it logs a warning and the release still succeeds, with unsigned installers. To ship signed builds, add these as repository secrets:

| Secret | Platform | Purpose |
| --- | --- | --- |
| `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` | Windows | Base64-encoded `.pfx` code-signing certificate and its password. Avoids SmartScreen warnings on install. |
| `MAC_CSC_LINK` / `MAC_CSC_KEY_PASSWORD` | macOS | Base64-encoded Developer ID Application `.p12` certificate and its password. |
| `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` | macOS | Apple ID with a paid Apple Developer Program membership, an [app-specific password](https://support.apple.com/en-us/102654) and your team ID. Required for notarization. |

`GH_TOKEN` (the workflow's `secrets.GITHUB_TOKEN`) is provided by GitHub Actions automatically.
