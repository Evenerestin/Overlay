# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Overlay is an Electron 39 + React 19 + TypeScript desktop GIF manager with a global-hotkey overlay window (Discord-picker-style), built on electron-vite with Mantine UI.

## Commands

```bash
npm run dev              # electron-vite dev (hot reload)
npm run build             # typecheck (node+web) then electron-vite build
npm run typecheck         # both tsconfigs; typecheck:node / typecheck:web run separately
npm run check              # biome check . (lint + format check)
npm run lint                # biome lint .
npm run format             # biome format --write .
npm run build:unpack       # unpacked build via electron-builder --dir (no installer)
npm run build:win / :mac / :linux   # production installers via electron-builder
npm run test               # vitest run (unit tests, src/**/*.test.ts)
npm run test:watch         # vitest in watch mode
npx vitest run path/to/File.test.ts             # run a single unit test file
npx vitest run -t "test name substring"         # run tests matching a name
npm run test:e2e           # playwright test (requires `npm run build` first — launches out/main/index.js)
npx playwright test e2e/app.spec.ts -g "toggling" # run a single e2e test
npm run typecheck:e2e      # typechecks e2e/ + playwright.config.ts (not part of typecheck/build)
```

**Unit tests (Vitest)** live next to the code they test under `src/main/**/*.test.ts`. A catch to know about: `Database.ts` has a static top-level `import ... from 'node:sqlite'`, so merely importing it — not just calling into it — throws on Node <22.5. Any test file that imports `Database.ts` or a service that imports it (`FolderManager`, `GifOrganizer`, `EnhancedSearch`) must **dynamically** `await import(...)` inside `beforeAll`, gated by `hasNodeSqlite()` from `src/test/nodeSqlite.ts`, and wrap the `describe` block in `describe.skipIf(!sqliteAvailable)`. A static top-level import of any of those modules will crash the whole test file's module load regardless of `skipIf`. `src/test/vitest.setup.ts` mocks the `electron` module's `app.getPath` to a temp directory for every test file — services that call `getDatabaseManager()`/construct `GifOrganizer` still need this even if a test never touches the DB, since their constructors call `app.getPath`.

**E2E tests (Playwright)** in `e2e/` use `_electron.launch()` against the built `out/main/index.js`, with `OVERLAY_E2E_USER_DATA` set so runs don't touch a real developer's GIF library (`src/main/index.ts` reads this env var at module load and calls `app.setPath('userData', ...)` before anything else runs). This sandbox cannot launch a real Electron GUI process, so `npm run test:e2e` will fail here with "Process failed to launch!" — that's an environment limitation, not a test bug; verify e2e changes on a real machine.

Linting/formatting is **Biome**, not ESLint/Prettier — the project migrated off ESLint+Prettier entirely (config lives in `biome.json`). Don't reintroduce eslint/prettier configs or packages.

This sandbox generally cannot launch a real Electron GUI process, and native modules (if ever reintroduced) may fail to install here (no network access to GitHub releases, no VS Build Tools). When in doubt about runtime behavior, verify via typecheck/lint/build and ask the user to confirm via their own `npm run dev`.

## Architecture

**Three electron-vite targets**, each with its own `tsconfig`:
- `src/main` — Node/Electron main process (`tsconfig.node.json`, includes `src/shared`)
- `src/preload` — context-bridge script (also under `tsconfig.node.json` per config, but its `.d.ts` is included in web project too)
- `src/renderer/src` — React app (`tsconfig.web.json`, includes `src/shared`)
- `src/shared` — types and the IPC contract, imported by both main and renderer. **Shared code must never import from `main/` or `renderer/`** — dependency direction is one-way (e.g. `AppSettings` is defined in `shared/types.ts`, not in `main/services/SettingsManager.ts`, even though Settings "belongs" to main).

### IPC: single source of truth pattern

`src/shared/ipc-contract.ts` defines `IpcChannels`, one entry per channel mapping to `{ args: [...], result: T }`. Everything else is generated/typed against it:
- `src/preload/index.ts` exposes a curated `window.api.{folders,gifs,search,tags,system,overlay,windowControls,ai,remote}` surface — no generic `invoke(channel, ...)` passthrough is exposed to the renderer. Each method is a thin wrapper calling `ipcRenderer.invoke(channel, ...)` and unwraps the `IpcResult`.
- `src/main/ipcHandlers.ts` registers every handler through a generic `handle<C>(channel, fn)` helper that (1) validates raw args against `src/main/ipc-schemas.ts`'s zod schema for that channel, (2) calls `fn`, (3) catches any error into `{ ok: false, error }` instead of letting it reject the IPC promise with a raw stack trace.
- Both processes' `windows` run with `sandbox: true`. When adding a new IPC channel: add the entry to `IpcChannels`, add a zod schema in `ipc-schemas.ts`, add the handler in `ipcHandlers.ts`, add the wrapper method in `preload/index.ts`. All four must stay in sync — nothing enforces it automatically except type errors.
- The `overlay.toggle`/`overlay.close` and `windowControls.minimize`/`toggleMaximize`/`close` channels are fire-and-forget `ipcRenderer.send`, not `invoke` — they don't go through the `IpcResult` wrapper.

### Data layer

SQLite via **`node:sqlite`**'s `DatabaseSync` (Node's built-in module, not `better-sqlite3`) — see `src/main/database/Database.ts`. This choice was deliberate: `better-sqlite3` cannot be installed in this environment (blocked GitHub releases download, no VS Build Tools), and Electron 39 bundles a new-enough Node (22.21.1) to ship `node:sqlite`. Consequences to keep in mind:
- No `.pragma()` helper — use `db.exec('PRAGMA ...')`.
- No built-in `.transaction()` — `DatabaseManager.transaction()` manually wraps `BEGIN`/`COMMIT`/`ROLLBACK`, checking `db.isTransaction` before rolling back.
- `backup()` uses `node:sqlite`'s top-level `backup()` function.
- Schema (tables/indexes/default rows) lives in `src/main/database/schema.ts` as raw SQL strings, executed once at startup in `DatabaseManager.initialize()`.
- Four "system" views (`all`, `favorites`, `recent`, `unorganized`) are seeded as rows in the `folders` table by default, purely so they have a stable id/name/icon for the sidebar. They are **not** smart folders and gifs are never assigned into them via `gif_folder_assignments` — each is a pure computed filter evaluated directly in `EnhancedSearch.search()` (`isFavorite`/`addedAfter`/`noFolder` options) and `FolderManager.getGifCount()`. Custom rule-based smart folders (a `SmartFolderManager` service/`smart_folders` table) existed at one point but were removed as unused dead code — don't reintroduce that pattern without a real UI to drive it.
- GIFs come in two flavors sharing folder assignment via a many-to-many join table (`gif_folder_assignments`, like Gmail labels — one GIF can be in multiple folders): `local_gifs` (on-disk files, managed by `GifOrganizer`) and `bookmarked_gifs` (remote URLs). `GifItem = LocalGif | BookmarkedGif` discriminated by `type`.

Settings (`AppSettings`: theme/hotkey/downloadDir/autoPasteEnabled) are **not** in SQLite — they're persisted separately via `electron-store` (`SettingsManager.ts`). electron-store is deliberately pinned to `^8.2.0`; v9+ is ESM-only and breaks under this project's CommonJS-built main process.

### Main-process services (`src/main/services/`)

`GifOrganizer`, `FolderManager`, `EnhancedSearch` (fuse.js-based), `SettingsManager` are instantiated once in `ipcHandlers.ts`'s `initializeServices()` and referenced by the handlers.

### Sending GIFs and auto-paste (`src/main/pasteAutomation.ts`)

"Send to Discord" (`send-gif` handler in `ipcHandlers.ts`) copies the GIF (image for local files, URL for bookmarks) to the OS clipboard — this always happens and is the baseline behavior. If `AppSettings.autoPasteEnabled` is on (off by default, toggled in Settings), it additionally shells out to `powershell.exe` to restore focus to whatever window was focused before the overlay opened and simulate Ctrl+V, via Win32 `GetForegroundWindow`/`SetForegroundWindow` P/Invoke and `SendKeys` — no native node module (e.g. `robotjs`/`nut-js`) is used since those can't be compiled in this environment (see the `node:sqlite` note above). Windows-only; silently no-ops elsewhere or if the target app runs elevated (Windows UIPI blocks cross-privilege-level input injection). `index.ts`'s `toggleOverlay()` calls `captureForegroundWindow()` (fire-and-forget) right before showing the overlay, since that's the moment focus would otherwise be lost.

### Window/lifecycle model (`src/main/index.ts`)

This is a tray-resident utility, not a normal window-close-to-quit app:
- Closing the main window hides it (`event.preventDefault()` + `hide()`); only the tray's Quit item (or OS shutdown) sets `isQuitting = true` and actually quits. `window-all-closed` is intentionally a no-op.
- The overlay window is a separate frameless/transparent/always-on-top `BrowserWindow`, toggled by a global shortcut (accelerator stored in `AppSettings.hotkey`, registered/re-registered through `globalShortcutManager.ts` so main/ipcHandlers don't need a circular import to rebind it live from Settings).
- `local-file://` is a registered privileged protocol whose handler in `index.ts` strictly validates the resolved path stays under `app.getPath('userData')` before serving it — don't loosen this check.
- `setWindowOpenHandler` is shared via `createSafeWindowOpenHandler()` and only allows `http:`/`https:` through to `shell.openExternal`.

### Renderer

Mantine-based (`@mantine/core`, `@mantine/dropzone`, `@mantine/form`). `App.tsx` routes between the Dashboard view and the Overlay view based on hash (`#overlay`) — both are separate `BrowserWindow`s loading the same bundle with different `additionalArguments: ['--window-type=...']`. Key components: `Sidebar` (folder tree), `GifGrid`, `DetailsPanel`, `Header`, `Settings` (modal). Functions passed into `useEffect` dependency arrays must be wrapped in `useCallback` — Biome's `useExhaustiveDependencies` autofix will otherwise suggest adding an unstable function reference to a deps array, which causes infinite re-render loops (this has happened before; if Biome flags a missing dependency, wrap the function, don't just silence the rule). `main.tsx` wraps `<App />` in `ErrorBoundary` (`components/ErrorBoundary.tsx`), which logs render errors via `electron-log/renderer` — that forwards over IPC to the same main-process log file as everything else (see Logging below).

### AI subsystem (`src/main/ai/`)

Three independent, **opt-in** features (all default off in `AppSettings`): `semanticSearchEnabled` (local CLIP embeddings), `aiTaggingEnabled` (Claude auto-tagging) and `localAiEnabled` (local Ollama descriptions). The `ai` namespace on `window.api` / `ai:*` channels exposes them; progress goes out via the `ai:index-progress` event and `ai:describe-progress` (descriptions).

**Semantic search (local, no native modules)**
- Inference runs in an Electron `utilityProcess` (`embedderWorker.ts`, driven by `Embedder.ts`) so CPU-heavy ONNX work never blocks the main process, using `onnxruntime-web` (WASM) because native modules can't be built here. `@huggingface/transformers`' Node build unconditionally `require()`s `onnxruntime-node`, so two things stub it: `package.json` `overrides` points `onnxruntime-node` at the empty `stubs/onnxruntime-node` package (so the native binding is never installed), and the worker patches `Module._load` to hand `onnxruntime-web` to that require. Keep both; either alone breaks (install fails, or load fails). Use `device: 'cpu'` — transformers' Node path rejects `'wasm'`.
- Model is `Xenova/clip-vit-base-patch32` at the pinned commit `MODEL_REVISION` (`constants.ts`) so downloads can't change underneath us. It is downloaded to `userData/models` on first enable, not bundled.
- `Embedder` uses a `load` handshake with a 15-minute timeout (covers the first-run download) versus a 60 s timeout per image/text request — don't unify them.
- Vectors live in the `gif_embeddings` table (one row per GIF). `EmbeddingStore.pruneOrphans` runs at backfill to drop rows for deleted GIFs. `EmbeddingIndexer` is gated by an `enabled` callback (enqueue/backfill no-op when off) and `stop()` is called on disable, which also invalidates in-flight work via a generation counter.
- `EnhancedSearch` embeds the query with a 1500 ms timeout (`TEXT_EMBED_TIMEOUT_MS`); on timeout or error it falls back to fuzzy-only results, so search never hangs on a cold worker.
- Duplicate/folder-suggestion/cluster thresholds are constants in `vectorInsights.ts` — tune them there.
- Bookmark images are fetched through `pinnedFetch` + `netGuard` (`frames.ts`): only global-unicast addresses are allowed, the resolved address is pinned at connect time (defeats DNS rebinding), responses are capped at 25 MiB, and redirects are followed manually (max 3) so each hop is re-validated. This is SSRF protection — **don't loosen any of it**.

**Auto-tagging (Anthropic API)**
- `AutoTagger.ts` sends 3 frames to `AUTO_TAG_MODEL` (`claude-opus-5-5`) using structured outputs (`output_config.format` via `zodOutputFormat`) with `effort: 'low'`. Don't switch to forced `tool_choice` — it returns a 400 on this model. No server-side fallbacks (model/retry) exist yet.
- The API key is stored only via `safeStorage` (`apiKeyStore.ts`), never plaintext, and never sent to the renderer — the renderer can only `setApiKey` and ask `hasApiKey`.
- `AutoTagQueue` runs jobs sequentially; `cancelAll()` on opt-out drops queued and in-flight jobs.
- The main process enforces the opt-in: `ai:suggest-tags` throws unless `aiTaggingEnabled` is on, not only the renderer.

**Local descriptions (Ollama)**
- `OllamaClient` talks to `OLLAMA_BASE_URL` (`http://127.0.0.1:11434`, `constants.ts`), a constant that is deliberately not configurable (SSRF). Redirects are refused. Vision model `gemma3:4b` (`OLLAMA_VISION_MODEL`) writes descriptions; `embeddinggemma` (`OLLAMA_EMBED_MODEL`) embeds them. Opt-in is `localAiEnabled`; `DescriptionIndexer` and search both no-op when it is off.
- EmbeddingGemma needs prefixes: documents get `title: none | text: ` (`DescriptionIndexer.ts`), queries get `task: search result | query: ` (`queryEmbedder.ts`). Do not drop them.
- `LocalDescriber` asks for a JSON answer (`description` + `tags`) for 3 frames and validates it with zod. Descriptions are written in English.
- Vectors live in `gif_text_embeddings` (`DescriptionStore.ts`), one row per GIF, keyed by `text_hash` (sha256 of the trimmed description). Editing a description changes the hash, so it re-embeds; `enqueue` drops the stale vector even while indexing is disabled.
- `DescriptionIndexer` never overwrites a non-empty description. Timeouts and bad answers fail only that GIF (`markFailed` for embed errors; an empty description is retried on the next backfill). Only connection errors (`isConnectionError`) stop the queue.
- `EnhancedSearch.hybridSearch` fuses three ranked lists (fuzzy, CLIP, description) with RRF. `RRF_K = 60` is in `rrf.ts`. Match thresholds are in `EnhancedSearch.ts`: `SEM_MATCH_THRESHOLD` (0.25, CLIP) plus `SEM_RELATIVE_MARGIN` (0.02: a CLIP match must be within it of the best CLIP score, since text-to-image cosines are compressed) and `DESC_MATCH_THRESHOLD` (0.35, descriptions). Tune them there. `EnhancedSearch.warmUp()` loads both query models at start, when either feature is turned on and when the overlay opens, so the first query does not time out.
- Query embeds race `TEXT_EMBED_TIMEOUT_MS` (1500 ms, `queryEmbedder.ts`) and fall back to the other sources on timeout. The HTTP request itself keeps its own timeout, so a cold model load can finish in the background.

### Remote GIF providers (`src/main/remote/`)

- `GifProvider` interface (`search`/`trending` returning `RemoteGifPage`). `KlipyProvider` uses KLIPY's Tenor-compatible v2 API (`api.klipy.com/v2`); `GiphyProvider` uses GIPHY v1 (`api.giphy.com/v1`). Base URLs are fixed in `constants.ts`. A provider is built per call in `ipcHandlers.ts` `getGifProvider()` from settings `gifProvider` (default `klipy`) plus its key.
- Keys are entered by the user and stored via `safeStorage` in `apiKeyStore.ts` (generic `setSecret`/`getSecret`/`hasSecret` by `SecretName`), never sent to the renderer (`remote:set-key` / `remote:has-key` only). The key goes in the query string only; never log URLs or put them in errors (`requestJson` logs provider + status only).
- Provider terms — don't loosen: no storing, caching or proxying of media or URLs; no mixing providers in one grid; no client-side reordering or filtering of results; attribution: KLIPY search placeholder `Search KLIPY`, GIPHY `Powered By GIPHY`. Remote GIFs never enter the DB or the Dashboard; results are returned as they come.
- Send (`remote:send`): `validateRemoteSend` checks the GIF's provider matches the active setting and `isAllowedMediaUrl` (https, provider domain or subdomain, no credentials/port, no whitespace/backslash) before the URL is copied. Copy + auto-paste goes through the same `copyAndAutoPaste` helper as `send-gif`.
- CSP `img-src` in `src/renderer/index.html` adds `https://klipy.com https://*.klipy.com https://giphy.com https://*.giphy.com` (bare domain and subdomains, as `isAllowedMediaUrl` accepts) (alongside `'self' data: local-file:`). Keep these in sync with `MEDIA_DOMAINS` in `GifProvider.ts`.
- Overlay show/hide: main sends `overlay-visibility` (`window.api.overlay.onVisibilityChange`) on the overlay's `show`/`hide`. This exists because `backgroundThrottling: false` keeps the page "visible" while hidden, so `visibilitychange` can't be relied on to detect a re-show.

### Logging

`src/main/logger.ts` configures `electron-log/main` (file + console transports) and is imported as `log` everywhere in main process code instead of `console.*`. `log.errorHandler.startCatching({ showDialog: false })` replaces what used to be manual `process.on('uncaughtException'/'unhandledRejection')` handlers in `index.ts` — don't re-add those, they'd double-handle. The preload script (`src/preload/index.ts`) imports `electron-log/preload` (contextBridge-safe, works under `sandbox: true`) so the renderer's `electron-log/renderer` import can forward logs to the same file. `autoUpdater.logger` in `index.ts` is also pointed at this same `log` instance.

### CI/CD (`.github/workflows/`)

- `ci.yml` runs on push/PR to `main`: separate `lint-and-typecheck`, `test` (vitest), and `build` (matrix across ubuntu/windows; macOS is built only by `release.yml` because hosted macOS runners kept failing to start) jobs, plus an `e2e` job (Playwright) that's `continue-on-error: true` since GUI automation in CI is unproven for this project — promote it to required once it's shown to be stable across a few runs.
- `release.yml` triggers on pushing a tag matching `v*`, builds+publishes via `npm run release:win/mac/linux` (`electron-builder --publish always`) to GitHub Releases (`electron-builder.yml`'s `publish: { provider: github, owner: Evenerestin, repo: Overlay }`, matching `dev-app-update.yml`).
- Code signing/notarization secrets (`WIN_CSC_LINK`/`WIN_CSC_KEY_PASSWORD`, `MAC_CSC_LINK`/`MAC_CSC_KEY_PASSWORD`, `APPLE_ID`/`APPLE_APP_SPECIFIC_PASSWORD`/`APPLE_TEAM_ID`) are documented in README.md's "Releasing" section — electron-builder skips signing/notarization gracefully (not a failure) when they're absent, so releases work unsigned until real certs/an Apple Developer account are added.
