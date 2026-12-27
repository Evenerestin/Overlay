# Local GIF Descriptions + RRF Search Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Describe each GIF with a local vision model (Ollama `gemma3:4b`), embed the description with `embeddinggemma`, and fuse three search signals (fuzzy tags/title/description, CLIP image vectors, description vectors) with Reciprocal Rank Fusion; descriptions are editable and the same local model proposes tags the user approves.

**Architecture:** A new `OllamaClient` talks only to the fixed loopback URL `http://127.0.0.1:11434`. A sequential `DescriptionIndexer` (modelled on `EmbeddingIndexer`) fills missing `ai_description`s and (re)embeds any description whose text hash changed, storing vectors in a new `gif_text_embeddings` table. `EnhancedSearch` replaces its 0.5/0.5 weighted mix with RRF over up to three ranked lists. Everything is opt-in behind a new `localAiEnabled` setting and degrades silently when Ollama is absent.

**Tech Stack:** Electron 39 main process, `node:sqlite`, global `fetch`, zod, sharp (existing `extractFrames`), fuse.js, React 19 + Mantine, Vitest.

**Spec:** No separate spec file. Decisions agreed in conversation on 2026-12-27 (binding):
- Vision model `gemma3:4b`; embedding model `embeddinggemma`; both via Ollama.
- Descriptions are written **in English**.
- When Ollama is not running / models missing: local-AI features are hidden or disabled, search keeps working on tags + CLIP, Settings shows status "Ollama niedostępna" with install instructions. No Claude fallback for descriptions.
- A failed/poor description must never make a GIF unfindable: three independent signals fused by RRF; description is visible and editable; editing re-embeds it.
- AI tag proposals are never applied automatically: the user approves them.

## Global Constraints

- Ollama base URL is the constant `OLLAMA_BASE_URL = 'http://127.0.0.1:11434'`. Not user-configurable (avoids turning it into an SSRF vector). No requests to any other host.
- Model constants: `OLLAMA_VISION_MODEL = 'gemma3:4b'`, `OLLAMA_EMBED_MODEL = 'embeddinggemma'` in `src/main/ai/constants.ts`.
- EmbeddingGemma prompt prefixes (required by the model): documents `"title: none | text: " + description`; queries `"task: search result | query: " + query`.
- New setting `localAiEnabled: boolean`, default `false`, in `AppSettings` (`src/shared/types.ts`), `SettingsManager` defaults, and `ipc-schemas.ts`.
- Never overwrite a non-empty `ai_description` automatically (it may be user-edited or from Claude). The indexer only generates when it is `null`/empty.
- Description length cap: reuse `MAX_DESCRIPTION_LENGTH` from `AutoTagger.ts` (export it if not exported).
- Ollama timeouts: status 1500 ms; generate 120 s; document embed 30 s; **query embed 1500 ms** with fallback (search must never hang, same pattern as `TEXT_EMBED_TIMEOUT_MS`).
- RRF constant `RRF_K = 60`. Description-vector match threshold `DESC_MATCH_THRESHOLD = 0.35` (cosine), exported constant in `EnhancedSearch.ts` so it can be tuned.
- IPC: every new channel added to all four of `ipc-contract.ts`, `ipc-schemas.ts`, `ipcHandlers.ts`, `preload/index.ts` (+ `index.d.ts`).
- Tests that import `Database.ts` or services using it follow the dynamic-import + `describe.skipIf(!sqliteAvailable)` pattern from CLAUDE.md.
- UI copy in Polish; code identifiers in English. Biome must pass. No `Co-Authored-By` trailers in commits.

## Review Focus

1. Ollama not installed / not running / model not pulled → no errors thrown into the UI, no log spam per keystroke, search returns tags+CLIP results. (Task 1 status tests, Task 5 fallback test.)
2. User edits a description → its embedding is recomputed and the old vector is never used for search afterwards. (Task 2 hash test, Task 4 re-embed test.)
3. Disabling `localAiEnabled` mid-backfill → in-flight work is discarded, nothing more is written. (Task 4 stop test.)
4. A GIF matched only by one source (e.g. only CLIP, wrong description) still appears in results. (Task 5 RRF union test.)
5. Malformed model JSON (missing fields, non-string tags, huge description) → job fails cleanly for that GIF, queue continues. (Task 3 tests.)

---

### Task 1: OllamaClient

**Files:**
- Create: `src/main/ai/OllamaClient.ts`, `src/main/ai/OllamaClient.test.ts`
- Modify: `src/main/ai/constants.ts`

**Interfaces:**
- Produces:
  - `type OllamaStatus = { running: boolean; visionModel: boolean; embedModel: boolean }`
  - `class OllamaClient { constructor(deps?: { fetch?: typeof fetch }); status(): Promise<OllamaStatus>; generateJson(args: { model: string; prompt: string; images: Buffer[]; schema: object; signal?: AbortSignal }): Promise<unknown>; embed(model: string, inputs: string[], opts?: { timeoutMs?: number; signal?: AbortSignal }): Promise<Float32Array[]> }`
  - Constants `OLLAMA_BASE_URL`, `OLLAMA_VISION_MODEL`, `OLLAMA_EMBED_MODEL`.

- [ ] **Step 1: Write failing tests** with an injected fake `fetch`:
  - `status()` → `{running:false, visionModel:false, embedModel:false}` when fetch rejects (ECONNREFUSED) or times out (>1500 ms; use fake timers).
  - `status()` parses `GET /api/tags` `{models:[{name:'gemma3:4b'},{name:'embeddinggemma:latest'}]}` → all true (match `embeddinggemma` with or without `:latest`).
  - `generateJson` POSTs `/api/generate` with `{model, prompt, images: base64[], format: schema, stream:false}` and returns `JSON.parse(body.response)`; throws a readable Error on non-2xx and on unparsable `response`.
  - `embed` POSTs `/api/embed` `{model, input}` and returns `Float32Array`s from `embeddings`; throws if counts mismatch.
  - Every request URL starts with `OLLAMA_BASE_URL`.
- [ ] **Step 2: Run** `npx vitest run src/main/ai/OllamaClient.test.ts` → FAIL.
- [ ] **Step 3: Implement** using `AbortSignal.timeout` combined with the caller's signal (`AbortSignal.any`).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(ai): Ollama client for local vision and embeddings`

### Task 2: Description embedding storage

**Files:**
- Modify: `src/main/database/schema.ts`
- Create: `src/main/ai/DescriptionStore.ts`, `src/main/ai/DescriptionStore.test.ts`

**Interfaces:**
- Produces: table `gif_text_embeddings(gif_id TEXT, gif_type TEXT CHECK IN ('local','bookmark'), model TEXT, dim INTEGER, vector BLOB, text_hash TEXT NOT NULL, status TEXT CHECK IN ('ok','failed'), error TEXT, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(gif_id, gif_type))`.
- `class DescriptionStore { upsert(key: GifKey, model: string, textHash: string, vector: Float32Array): void; markFailed(key, model, textHash, error: string): void; delete(key): void; getAllVectors(model): {key: GifKey; vector: Float32Array}[]; needsEmbedding(key, model, textHash): boolean; pruneOrphans(validKeys: GifKey[]): number }`
- `function hashDescription(text: string): string` (sha256 hex of trimmed text).

- [ ] **Step 1: Failing tests** (sqlite-gated): upsert+getAllVectors round-trip; `needsEmbedding` true when absent, false after upsert with same hash, **true after the hash changes**, false after `markFailed` with the same hash (don't retry the same failing text forever); `getAllVectors` excludes failed rows and rows of another model; `pruneOrphans`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** mirroring `EmbeddingStore`. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(ai): storage for description embeddings`

### Task 3: LocalDescriber (description + tag proposals)

**Files:**
- Create: `src/main/ai/LocalDescriber.ts`, `src/main/ai/LocalDescriber.test.ts`
- Modify: `src/main/ai/AutoTagger.ts` (export `MAX_DESCRIPTION_LENGTH` and reuse `normalizeTags`)

**Interfaces:**
- Consumes: `OllamaClient.generateJson`, `extractFrames`, `loadGifImage`, `normalizeTags`.
- Produces: `class LocalDescriber { constructor(deps: { ollama: OllamaClient; loadImage?; extractFrames? }); suggest(gif: GifItem, opts?: { signal?: AbortSignal }): Promise<TagSuggestion> }` — same `TagSuggestion` shape as `AutoTagger`, so the existing approve-UI works unchanged.

- [ ] **Step 1: Failing tests** with fake ollama: sends 3 frames and model `OLLAMA_VISION_MODEL`, a JSON schema requiring `description: string` and `tags: string[]`; prompt asks for **English**, one or two sentences covering subject, action and emotion/reaction, and 3–8 short lowercase tags; output description trimmed and capped at `MAX_DESCRIPTION_LENGTH`; tags passed through `normalizeTags(…, gif.tags)`; malformed output (missing description, tags not an array) → throws `Error` with a Polish message.
- [ ] **Step 2–4:** FAIL → implement (validate with zod) → PASS.
- [ ] **Step 5: Commit** `feat(ai): local GIF descriptions and tag proposals via Ollama`

### Task 4: DescriptionIndexer + wiring

**Files:**
- Create: `src/main/ai/DescriptionIndexer.ts`, `src/main/ai/DescriptionIndexer.test.ts`
- Modify: `src/main/ipcHandlers.ts`, `src/shared/types.ts`, `src/main/services/SettingsManager.ts`, `src/main/ipc-schemas.ts`, `src/main/index.ts` (shutdown only if needed)

**Interfaces:**
- Consumes: `LocalDescriber`, `OllamaClient.embed`, `DescriptionStore`, `GifOrganizer` (get gif, update `aiDescription`, change listener already used by `EmbeddingIndexer`).
- Produces: `class DescriptionIndexer { constructor(deps: { enabled: () => boolean; ... }); enqueue(key: GifKey): void; remove(key: GifKey): void; backfill(): void; stop(): void; getProgress(): IndexProgress; onProgress(cb): () => void; idle(): Promise<void> }`. Event `ai:describe-progress` (IndexProgress) to all windows.

Per GIF: if `aiDescription` empty → `describer.suggest` → save **only the description** via `gifOrganizer.updateGif(…, { aiDescription })` (tags are not applied; they are only proposals); then if `store.needsEmbedding(key, OLLAMA_EMBED_MODEL, hash)` → embed `"title: none | text: " + description` and upsert. Failures → `markFailed`, log once, continue.

- [ ] **Step 1: Failing tests** (fakes for all deps): generates when description empty and embeds it; **does not regenerate** when a description exists, only embeds; after the description changes (change event) the GIF is re-enqueued and re-embedded with the new hash; `enabled()` false → enqueue/backfill no-op; `stop()` during an in-flight describe → its result is not written (generation counter); one failing GIF does not stop the queue; `backfill` calls `pruneOrphans`.
- [ ] **Step 2–4:** FAIL → implement (copy the `EmbeddingIndexer` structure) → PASS.
- [ ] **Step 5: Wire up** in `ipcHandlers.ts`: create `OllamaClient`, `DescriptionStore`, `LocalDescriber`, `DescriptionIndexer` gated by `settings.localAiEnabled`; hook GIF add/update/delete change events (update → enqueue so edited text re-embeds); on enabling `localAiEnabled` → `backfill()`; on disabling → `stop()`; add `stop()` to `shutdownServices()`. Add `localAiEnabled` (default false) to `AppSettings`, `SettingsManager`, zod schema.
- [ ] **Step 6:** `npm run typecheck && npx vitest run` → PASS.
- [ ] **Step 7: Commit** `feat(ai): background description indexer`

### Task 5: RRF fusion in search

**Files:**
- Create: `src/main/ai/rrf.ts`, `src/main/ai/rrf.test.ts`
- Modify: `src/main/services/EnhancedSearch.ts` (+ its existing tests), `src/main/ipcHandlers.ts` (pass description deps)

**Interfaces:**
- Produces: `function reciprocalRankFusion(lists: string[][], k = RRF_K): Map<string, number>`; `export const RRF_K = 60`.
- `SemanticDeps` gains optional `description?: { embedQuery: (q: string) => Promise<Float32Array>; getVectors: () => { key: GifKey; vector: Float32Array }[] }` — present only when `localAiEnabled`.

Lists: (1) fuzzy matches ordered by fuse score; (2) CLIP matches with cosine ≥ `SEM_MATCH_THRESHOLD` ordered desc; (3) description matches with cosine ≥ `DESC_MATCH_THRESHOLD` ordered desc. Result = union of all lists ordered by RRF score; unavailable sources are simply omitted. Query embedding for (3) uses `"task: search result | query: " + query` and the same 1500 ms timeout/fallback/coalescing pattern as CLIP (factor a shared helper rather than duplicating).

- [ ] **Step 1: Failing tests:** `reciprocalRankFusion` — item ranked 1st in two lists beats item 1st in one; item present in only one list is still returned; empty lists → empty map. `EnhancedSearch` — a GIF found only via description vector appears; a GIF found only via CLIP appears even when the description source is present; description embed timeout → results still returned from the other sources within the timeout; with no semantic deps the order equals the fuzzy order (existing behaviour preserved).
- [ ] **Step 2–4:** FAIL → implement, remove `SEM_SCALE_*` weighted mix → PASS.
- [ ] **Step 5: Commit** `feat(search): fuse tags, CLIP and description vectors with RRF`

### Task 6: IPC + UI

**Files:**
- Modify: `src/shared/ipc-contract.ts`, `src/main/ipc-schemas.ts`, `src/main/ipcHandlers.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`, `src/renderer/src/components/AiSettingsSection.tsx`, `src/renderer/src/components/DetailsPanel.tsx`

**Interfaces:**
- New channels: `'ai:ollama-status': { args: []; result: OllamaStatus }`, `'ai:describe-status': { args: []; result: IndexProgress }`, `'ai:suggest-tags-local': { args: [GifKey]; result: TagSuggestion }`; event `ai:describe-progress`. Editing a description uses the existing gif update channel with `aiDescription`.

- [ ] **Step 1: Settings** — new subsection „Lokalne AI (Ollama)”: switch `localAiEnabled` (disabled unless status `running`); status line: „Ollama niedostępna” + text „Zainstaluj Ollamę z https://ollama.com/download, potem uruchom: `ollama pull gemma3:4b` i `ollama pull embeddinggemma`” (link opens externally via existing safe handler) / „Brakuje modelu: …” / „Gotowe”; progress bar from `ai:describe-progress`; „Sprawdź ponownie” button re-queries status.
- [ ] **Step 2: DetailsPanel** — description shown as an editable `Textarea` (label „Opis”, placeholder „Brak opisu”) with „Zapisz” that calls the gif update with `aiDescription` (empty → `null`). Tag suggestions: when `localAiEnabled` and Ollama ready, „Zaproponuj tagi” calls `ai:suggest-tags-local`; otherwise the existing Claude path; the existing approve/„Zastosuj” flow is reused unchanged (tags only added after the user clicks).
- [ ] **Step 3:** wrap any functions used in effect deps in `useCallback` (CLAUDE.md rule).
- [ ] **Step 4:** `npm run typecheck && npm run check && npx vitest run` → PASS.
- [ ] **Step 5: Commit** `feat(ui): local AI settings, editable descriptions, local tag proposals`

### Task 7: Docs

**Files:** Modify `CLAUDE.md` (AI subsystem section).

- [ ] **Step 1:** Add "Local descriptions (Ollama)" paragraph: loopback-only constant URL, models, EmbeddingGemma prefixes, `gif_text_embeddings` + text-hash re-embed, never auto-overwrites descriptions, RRF (`RRF_K`, thresholds location), `localAiEnabled` opt-in.
- [ ] **Step 2: Commit** `docs: describe local descriptions and RRF search`
