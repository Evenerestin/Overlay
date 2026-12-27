# Remote GIF Providers (KLIPY / GIPHY) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user browse trending GIFs and search a remote provider from the overlay and send a result straight to the chat, with KLIPY as the default provider and GIPHY selectable in Settings.

**Architecture:** A `GifProvider` interface in the main process with two implementations (`KlipyProvider` using KLIPY's documented Tenor-compatible v2 API, `GiphyProvider` using GIPHY v1). The main process makes the API calls with a user-supplied key stored via `safeStorage`; the renderer shows results as plain `<img>` loads from the provider CDN (required by both providers: media loads must come from the user's app, no proxying). Sending copies the provider's media URL to the clipboard and reuses auto-paste, exactly like bookmarked GIFs today.

**Tech Stack:** Electron 39 main (global `fetch`), zod, React 19 + Mantine, Vitest.

**Spec:** No separate spec file. Decisions agreed in conversation on 2026-12-27 (binding):
- Default provider KLIPY; Settings lets the user switch to GIPHY. Only one provider is active at a time.
- **No downloading or storing** of remote GIF files or media URLs (both providers' terms forbid it). Actions on a remote GIF: send only. No favourites, no adding to the collection.
- API keys are entered by the user (no key in the repo or the build), stored only via `safeStorage`, never sent to the renderer.
- Local collection and online results are strictly separate: remote GIFs appear only in the overlay's provider tab, never in the Dashboard, folders, local search, or AI features, and are never written to the database. The overlay opens on „Moje GIF-y”; the provider tab sends no request until it is opened.

## Global Constraints

- Provider terms (verified 2026-12-27 from docs.klipy.com and developers.giphy.com):
  - Never mix results of two providers in one list/grid.
  - Do not cache API responses or media URLs, do not store media, do not proxy media; use returned URLs unmodified; do not reorder/filter results client-side.
  - KLIPY: the search input placeholder must be exactly `Search KLIPY`.
  - GIPHY: show `Powered By GIPHY` conspicuously wherever GIPHY results are shown (text mark is acceptable for now; official logo asset can replace it later).
- Hosts (constants, not configurable): `KLIPY_API_BASE = 'https://api.klipy.com/v2'`, `GIPHY_API_BASE = 'https://api.giphy.com/v1'`.
- KLIPY endpoints (Tenor-compatible): `GET {base}/search?key&q&limit&pos&contentfilter=medium&media_filter=gif,tinygif` and `GET {base}/featured?key&limit&pos&contentfilter=medium&media_filter=gif,tinygif`. Response: `{ results: [{ id, content_description?, media_formats: { gif: {url, dims:[w,h]}, tinygif: {url, dims:[w,h]} } }], next: string }`; `next` is the cursor for `pos` (empty string = no more).
- GIPHY endpoints: `GET {base}/gifs/search?api_key&q&limit&offset&rating=pg-13` and `GET {base}/gifs/trending?api_key&limit&offset&rating=pg-13`. Response: `{ data: [{ id, title, images: { original: {url, width, height}, fixed_width: {url, width, height} } }], pagination: { offset, count, total_count? } }`; numeric fields arrive as strings. Cursor = next offset as string; none when `offset + count >= total_count` or `count === 0`.
- Page size `REMOTE_PAGE_SIZE = 24`. Request timeout 8 s. Response body cap 2 MiB. Search input debounced 400 ms (both free tiers allow ~100 requests/hour).
- Allowed media hosts for sending/displaying: KLIPY `klipy.com` and subdomains; GIPHY `giphy.com` and subdomains; `https:` only. Enforced in main before copying to the clipboard.
- New setting `gifProvider: 'klipy' | 'giphy'`, default `'klipy'`, in `AppSettings`, `SettingsManager`, `ipc-schemas.ts`.
- IPC: every new channel in all four of `ipc-contract.ts`, `ipc-schemas.ts`, `ipcHandlers.ts`, `preload/index.ts` (+ `index.d.ts`). Shared code never imports from main/renderer.
- Errors shown to the user in Polish: missing key „Brak klucza API {KLIPY|GIPHY} — dodaj go w Ustawieniach.”; 401/403 „Nieprawidłowy klucz API {provider}.”; 429 „Przekroczono limit zapytań {provider} — spróbuj za chwilę.”; network/timeout „Nie udało się połączyć z {provider}.”
- Biome must pass. Useful `useCallback` rule from CLAUDE.md applies. No `Co-Authored-By` trailers in commits.

## Review Focus

1. No key / wrong key / rate limit → a clear Polish message in the overlay, no crash, no request storm (debounce, no automatic retry loop). (Task 2 tests, Task 4.)
2. Renderer passes a forged URL to the send channel (e.g. `file://`, `http://169.254.169.254`, another domain) → rejected in main. (Task 3 test.)
3. Malformed/changed provider JSON (missing `media_formats.gif`, missing `images.original`) → item skipped, page still returned. (Task 2 tests.)
4. Switching provider in Settings while the overlay shows results → results from the old provider are never shown together with the new one. (Task 4.)
5. API key never reaches the renderer or the logs (no logging of full request URLs containing the key). (Task 2/3.)

---

### Task 1: Secrets store + provider setting

**Files:**
- Modify: `src/main/ai/apiKeyStore.ts` → generalize; keep existing exports working.
- Modify: `src/shared/types.ts`, `src/main/services/SettingsManager.ts`, `src/main/ipc-schemas.ts`
- Test: `src/main/ai/apiKeyStore.test.ts`

**Interfaces:**
- Produces: `type SecretName = 'anthropic' | 'klipy' | 'giphy'`; `setSecret(name: SecretName, value: string | null): void`; `getSecret(name): string | null`; `hasSecret(name): boolean`. Existing `setApiKey/getApiKey/hasApiKey` stay as thin wrappers for `'anthropic'` (same storage key `anthropicApiKeyEnc`, so stored keys keep working).
- `type GifProviderId = 'klipy' | 'giphy'` and `gifProvider: GifProviderId` in `AppSettings` (default `'klipy'`).

- [ ] **Step 1: Failing tests:** each secret round-trips independently; clearing one leaves others; the anthropic wrapper reads a value stored under the legacy key; plaintext never written (existing safeStorage mock).
- [ ] **Step 2–4:** FAIL → implement → PASS (`npx vitest run`, `npm run typecheck`).
- [ ] **Step 5: Commit** `feat: generic secret store and gif provider setting`

### Task 2: Providers

**Files:**
- Create: `src/main/remote/GifProvider.ts`, `src/main/remote/KlipyProvider.ts`, `src/main/remote/GiphyProvider.ts`, `src/main/remote/providerErrors.ts`, tests next to each.
- Modify: `src/shared/types.ts`

**Interfaces:**
- Shared: `interface RemoteGif { provider: GifProviderId; id: string; title: string; previewUrl: string; previewWidth: number; previewHeight: number; url: string }`; `interface RemoteGifPage { items: RemoteGif[]; next: string | null }`.
- Main: `interface GifProvider { id: GifProviderId; search(query: string, cursor: string | null, signal?: AbortSignal): Promise<RemoteGifPage>; trending(cursor: string | null, signal?: AbortSignal): Promise<RemoteGifPage> }`; constructors take `{ apiKey: string; fetch?: typeof fetch }`. `function isAllowedMediaUrl(provider: GifProviderId, url: string): boolean`.

KLIPY mapping: `previewUrl/dims` from `tinygif` (fallback `gif`), `url` from `gif`, `title` from `content_description ?? ''`. GIPHY mapping: preview from `fixed_width`, `url` from `original.url` (fallback `fixed_width.url`), dims parsed with `Number()`. Items failing validation or with a URL failing `isAllowedMediaUrl` are skipped (zod `safeParse` per item). Query trimmed; empty query → `trending`. Query capped at 50 chars (GIPHY limit).

- [ ] **Step 1: Failing tests** with injected fake fetch and fixture JSON in the shapes from Global Constraints: correct URL/params per provider (key present, `limit=24`, cursor → `pos`/`offset`); mapping incl. string→number dims; cursor logic for both (KLIPY empty `next` → null; GIPHY end-of-results → null); malformed item skipped while others returned; 401/403/429/network/timeout → Polish errors from Global Constraints; body > 2 MiB rejected; thrown errors and logs never contain the API key; `isAllowedMediaUrl` accepts `https://media.giphy.com/...`, `https://static.klipy.com/...`, rejects `http:`, `file:`, `https://giphy.com.evil.com`, `https://evil.com/giphy.com`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat: KLIPY and GIPHY providers`

### Task 3: IPC + send

**Files:**
- Modify: `src/shared/ipc-contract.ts`, `src/main/ipc-schemas.ts`, `src/main/ipcHandlers.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`

**Interfaces:**
- Channels: `'remote:search': { args: [string, string | null]; result: RemoteGifPage }`, `'remote:trending': { args: [string | null]; result: RemoteGifPage }`, `'remote:send': { args: [RemoteGif]; result: { success: boolean; method: 'clipboard'; error?: string } }`, `'remote:set-key': { args: [GifProviderId, string | null]; result: void }`, `'remote:has-key': { args: [GifProviderId]; result: boolean }`. Preload namespace `window.api.remote`.

The provider used is always `settings.gifProvider` read in main at call time. `remote:send` requires `gif.provider === settings.gifProvider` and `isAllowedMediaUrl(gif.provider, gif.url)`, then copies `gif.url` as text and runs the same auto-paste step as the existing bookmark send path (factor the shared clipboard+auto-paste code into one helper rather than duplicating).

- [ ] **Step 1: Failing test** for the send validation helper (pure function or handler-level with mocks): forged/foreign/non-https URLs and provider mismatch rejected; valid URL accepted.
- [ ] **Step 2–4:** FAIL → implement → PASS; `npm run typecheck`.
- [ ] **Step 5: Commit** `feat: IPC for remote GIF browsing and sending`

### Task 4: UI

**Files:**
- Modify: `src/renderer/index.html` (CSP), `src/renderer/src/views/Overlay.tsx`, `src/renderer/src/views/Settings.tsx` (or a new `RemoteProviderSection.tsx` component used by it)

- [ ] **Step 1: CSP** — `img-src` additionally allows `https://*.klipy.com https://*.giphy.com` (nothing else).
- [ ] **Step 2: Settings section „Źródło GIF-ów”** — segmented control KLIPY / GIPHY (`gifProvider`); per-provider password input for the key with „Zapisz” / „Usuń”, status „Klucz zapisany” via `remote:has-key`; help text with links https://partner.klipy.com/ and https://developers.giphy.com/dashboard/ ; note „Darmowy klucz testowy: ok. 100 zapytań na godzinę.”
- [ ] **Step 3: Overlay tab** — tabs „Moje GIF-y” (existing view, default) and the provider name („KLIPY” / „GIPHY”). Provider tab: search input (placeholder `Search KLIPY` for KLIPY, „Szukaj w GIPHY” for GIPHY), 400 ms debounce, trending when empty, grid of `previewUrl` images in returned order, „Pokaż więcej” using `next`, click → `remote:send` then close overlay like the existing send. `Powered By GIPHY` mark visible under the grid when GIPHY. Error states show the Polish message (and a „Przejdź do Ustawień” hint when the key is missing). Reset results whenever `gifProvider` changes (re-read settings when the overlay is shown) and discard responses that arrive for a stale provider/query (request id).
- [ ] **Step 4:** `npm run typecheck && npm run check && npx vitest run` → PASS.
- [ ] **Step 5: Commit** `feat(ui): browse and send KLIPY/GIPHY GIFs from the overlay`

### Task 5: Docs

- [ ] **Step 1:** CLAUDE.md: new "Remote GIF providers" section — provider interface, fixed hosts, user keys in safeStorage, no storing/caching/proxying media (provider terms), no mixing providers, attribution rules, send-URL allowlist, CSP entries.
- [ ] **Step 2: Commit** `docs: describe remote GIF providers`
