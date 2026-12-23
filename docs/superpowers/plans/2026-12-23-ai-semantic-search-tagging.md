# AI: wyszukiwanie semantyczne, auto-tagowanie, funkcje wektorowe — plan implementacji

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dodać do Overlay (1) wyszukiwanie semantyczne GIF-ów na lokalnych embeddingach CLIP, (2) opcjonalne auto-tagowanie przez Claude API z obsługą obrazu oraz (4) wykrywanie duplikatów, sugestie folderów i grupowanie nieposortowanych GIF-ów na podstawie wektorów.

**Architecture:** Embeddingi CLIP (obraz i tekst w jednej przestrzeni) liczy `transformers.js` w `utilityProcess` (backend WASM, bez natywnych modułów), żeby inferencja nie blokowała main procesu. Wektory (Float32, znormalizowane L2) trafiają jako BLOB do nowej tabeli SQLite. Wyszukiwanie to brute-force iloczyn skalarny w JS, łączony z obecnym wynikiem fuse.js w `EnhancedSearch`. Auto-tagowanie to osobny serwis wołający Claude API, wyłączony domyślnie (tak jak `autoPasteEnabled`). Funkcje z punktu 4 to czyste funkcje nad wektorami w jednym module.

**Tech Stack:** `@huggingface/transformers` (model `Xenova/clip-vit-base-patch32`, ONNX/WASM), `node:sqlite`, `sharp` (już w projekcie; wyciąganie klatek), `@anthropic-ai/sdk` (model `claude-haiku-5-5`), Electron `utilityProcess` + `safeStorage`, zod, Vitest.

**Spec:** brak osobnego dokumentu. Zakres ustalono w rozmowie: punkty 1, 2 i 4 z listy pomysłów (punkt 3, czyli RAG „reakcja na wiadomość”, jest poza zakresem).

## Global Constraints

- Żadnych natywnych modułów node: `onnxruntime-node` i `sqlite-vec` są wykluczone (patrz CLAUDE.md). Inferencja działa wyłącznie na backendzie WASM.
- Model **nie** jest dołączany do instalatora. Pobiera się przy pierwszym włączeniu funkcji do `app.getPath('userData')/models`.
- Każdy nowy kanał IPC wymaga 4 zmian w tym samym commicie: `ipc-contract.ts`, `ipc-schemas.ts`, `ipcHandlers.ts` i `preload/index.ts`.
- Testy importujące `Database.ts` (lub serwisy, które go importują) muszą używać dynamicznego `await import()` w `beforeAll` i `describe.skipIf(!sqliteAvailable)`.
- Kod współdzielony (`src/shared`) nie importuje niczego z `main/` ani z `renderer/`.
- Funkcje przekazywane do tablic zależności `useEffect` muszą być opakowane w `useCallback`.
- Klucz API Anthropic nigdy nie wraca do renderera. Renderer dostaje tylko `hasApiKey: boolean`.
- Auto-tagowanie jest domyślnie wyłączone (`aiTaggingEnabled: false`). Wyszukiwanie semantyczne też jest domyślnie wyłączone (`semanticSearchEnabled: false`), bo wymaga pobrania ok. 150 MB.
- Logowanie wyłącznie przez `log` z `src/main/logger.ts`.
- Lint/format: Biome (`npm run check`). Każdy task kończy się zielonymi `npm run typecheck`, `npm run check` i `npm run test`.

## Review Focus

- **GIF bez embeddingu** (dodany przed włączeniem funkcji albo indeksowanie się nie powiodło): wyszukiwanie dalej zwraca go przez fuse.js, a nie gubi. Test: Task 4 `keeps fuzzy-only matches for gifs without embeddings`.
- **Zakładka offline / niedostępny `thumbnailUrl`**: indeksowanie zakładki kończy się `status='failed'` i nie blokuje kolejki. Test: Task 3 `marks bookmark as failed when image fetch rejects`.
- **Usunięcie GIF-a**: jego wektor znika i nie pojawia się w duplikatach ani sugestiach. Test: Task 2 `deleteEmbedding removes vector`, a w Task 3 hook na `deleteLocalGif`/`deleteBookmark`.
- **Zmiana modelu w przyszłości**: wektory z innym `model` są ignorowane przy wyszukiwaniu i trafiają do reindeksacji. Test: Task 2 `getAllVectors filters by model`.
- **Odpowiedź LLM spoza schematu** (pusta, za dużo tagów, wielkie litery, duplikaty): tagi są normalizowane i obcinane, istniejące tagi użytkownika nie są nadpisywane, tylko scalane. Test: Task 6 `normalizes and merges model tags with existing ones`.

---

## Struktura plików

| Plik | Odpowiedzialność |
|---|---|
| `src/main/ai/vectorMath.ts` | Czyste funkcje: `normalize`, `dot`, `toBlob`, `fromBlob`, `centroid` |
| `src/main/ai/EmbeddingStore.ts` | CRUD tabeli `gif_embeddings` |
| `src/main/ai/embedderWorker.ts` | Wejście `utilityProcess`: ładuje CLIP i liczy wektory obrazu i tekstu |
| `src/main/ai/Embedder.ts` | Interfejs `Embedder` + `WorkerEmbedder` (komunikacja z workerem przez `postMessage`) |
| `src/main/ai/frames.ts` | Wyciąganie klatek GIF-a do PNG (sharp), pobieranie obrazów zakładek |
| `src/main/ai/EmbeddingIndexer.ts` | Kolejka indeksowania, backfill, emitowanie postępu |
| `src/main/ai/vectorInsights.ts` | Duplikaty, sugestie folderów, grupowanie |
| `src/main/ai/AutoTagger.ts` | Wywołanie Claude API i normalizacja tagów |
| `src/main/ai/apiKeyStore.ts` | Szyfrowanie klucza przez `safeStorage` w electron-store |
| `src/renderer/src/components/AiSettingsSection.tsx` | Sekcja AI w `Settings.tsx` |
| `src/renderer/src/components/InsightsPanel.tsx` | UI duplikatów i grup |

---

### Task 1: Spike — CLIP przez WASM w utilityProcess

Cel: potwierdzić, zanim powstanie reszta, że `transformers.js` liczy embeddingi w spakowanej aplikacji bez natywnych modułów. Jeśli spike się nie uda, zatrzymaj się i zgłoś to (alternatywa: inferencja w ukrytym `BrowserWindow`, gdzie działa onnxruntime-web).

**Files:**
- Create: `src/main/ai/embedderWorker.ts`, `src/main/ai/Embedder.ts`
- Modify: `electron.vite.config.ts` (drugi entry w `main.build.rollupOptions.input`: `embedderWorker`), `package.json` (dependency `@huggingface/transformers`)

**Interfaces:**
- Produces:
  ```ts
  export interface Embedder {
    readonly modelId: string            // 'Xenova/clip-vit-base-patch32'
    readonly dim: number                // 512
    embedImage(png: Buffer): Promise<Float32Array>   // znormalizowany L2
    embedText(text: string): Promise<Float32Array>   // znormalizowany L2
    dispose(): void
  }
  export class WorkerEmbedder implements Embedder { constructor(modelsDir: string) }
  export function getEmbedder(): Embedder  // lazy singleton; modelsDir = userData/models
  ```
- Protokół workera: `{ id, kind: 'image' | 'text', payload }` → `{ id, ok: true, vector: number[] } | { id, ok: false, error: string }`.

- [ ] **Step 1:** `npm i @huggingface/transformers`. Sprawdź, że `npm ls onnxruntime-node` jest pusty albo że pakiet nie jest ładowany. W workerze ustaw `env.backends.onnx.wasm` i `device: 'wasm'`, `env.cacheDir = modelsDir`, `env.allowRemoteModels = true`.
- [ ] **Step 2:** Zaimplementuj worker (`CLIPVisionModelWithProjection` + `CLIPTextModelWithProjection` + `AutoProcessor`/`AutoTokenizer`, ładowane leniwie przy pierwszej wiadomości) i `WorkerEmbedder` (mapa `id → resolve/reject`, timeout 60 s na żądanie, restart workera przy `exit`).
- [ ] **Step 3:** Tymczasowy skrypt `npm run dev` + log: `embedText('a cat')` zwraca długość 512 i normę ≈ 1. Potem `npm run build:unpack` i ten sam test w spakowanej aplikacji. **Wymaga maszyny użytkownika** (sandbox nie uruchamia Electrona).
- [ ] **Step 4:** Usuń kod testowy, `npm run typecheck && npm run check`.
- [ ] **Step 5:** Commit `feat(ai): CLIP embedder in utilityProcess (wasm)`.

---

### Task 2: Matematyka wektorów + EmbeddingStore

**Files:**
- Create: `src/main/ai/vectorMath.ts`, `src/main/ai/vectorMath.test.ts`, `src/main/ai/EmbeddingStore.ts`, `src/main/ai/EmbeddingStore.test.ts`
- Modify: `src/main/database/schema.ts`

**Interfaces:**
- Produces:
  ```ts
  // vectorMath.ts
  normalize(v: Float32Array): Float32Array
  dot(a: Float32Array, b: Float32Array): number
  toBlob(v: Float32Array): Uint8Array
  fromBlob(b: Uint8Array): Float32Array
  centroid(vs: Float32Array[]): Float32Array   // znormalizowany
  // EmbeddingStore.ts
  type GifKey = { id: string; type: GifType }
  type EmbeddingStatus = 'ok' | 'failed'
  class EmbeddingStore {
    upsert(key: GifKey, model: string, vector: Float32Array): void
    markFailed(key: GifKey, model: string, error: string): void
    deleteEmbedding(key: GifKey): void
    getVector(key: GifKey, model: string): Float32Array | null
    getAllVectors(model: string): { key: GifKey; vector: Float32Array }[]   // tylko status='ok'
    getMissingKeys(model: string, all: GifKey[]): GifKey[]   // brak wiersza dla tego modelu (failed też liczy się jako „jest”)
  }
  ```
- Tabela (dopisz do `CREATE_TABLES_SQL`):
  ```sql
  CREATE TABLE IF NOT EXISTS gif_embeddings (
    gif_id TEXT NOT NULL,
    gif_type TEXT NOT NULL CHECK(gif_type IN ('local','bookmark')),
    model TEXT NOT NULL,
    dim INTEGER NOT NULL,
    vector BLOB,
    status TEXT NOT NULL CHECK(status IN ('ok','failed')),
    error TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (gif_id, gif_type)
  );
  ```

- [ ] **Step 1: Testy** (`vectorMath.test.ts`): `normalize([3,4]) ≈ [0.6,0.8]`; `dot` identycznych znormalizowanych ≈ 1; `fromBlob(toBlob(v))` równe `v` element po elemencie; `centroid([[1,0],[0,1]]) ≈ [0.7071,0.7071]`. (`EmbeddingStore.test.ts`, z dynamicznym importem/skipIf): `upsert then getVector returns same values`; `deleteEmbedding removes vector`; `getAllVectors filters by model` (wiersz z `model='old'` nie jest zwracany); `getAllVectors skips failed rows`; `getMissingKeys excludes failed rows for the same model`.
- [ ] **Step 2:** `npx vitest run src/main/ai`: FAIL (brak modułów).
- [ ] **Step 3:** Implementacja. `toBlob` = `new Uint8Array(v.buffer, v.byteOffset, v.byteLength)`; `fromBlob` kopiuje do nowego `ArrayBuffer` (wyrównanie do 4 bajtów).
- [ ] **Step 4:** Testy PASS, `npm run typecheck && npm run check`.
- [ ] **Step 5:** Commit `feat(ai): embedding storage and vector math`.

---

### Task 3: Klatki + indeksowanie w tle

**Files:**
- Create: `src/main/ai/frames.ts`, `src/main/ai/EmbeddingIndexer.ts`, `src/main/ai/EmbeddingIndexer.test.ts`
- Modify: `src/main/services/GifOrganizer.ts` (hooki), `src/main/ipcHandlers.ts` (`initializeServices`)

**Interfaces:**
- Consumes: `Embedder` (Task 1), `EmbeddingStore` (Task 2), `GifOrganizer.getAllGifs()`.
- Produces:
  ```ts
  // frames.ts
  extractFrames(input: Buffer, count: number): Promise<Buffer[]>  // PNG, równomiernie rozłożone klatki, max bok 224
  loadGifImage(gif: GifItem, fetchFn?: typeof fetch): Promise<Buffer>  // local: fs filePath; bookmark: thumbnailUrl ?? url, timeout 10 s
  // EmbeddingIndexer.ts
  type IndexProgress = { done: number; total: number; running: boolean }
  class EmbeddingIndexer {
    constructor(deps: { embedder: Embedder; store: EmbeddingStore; organizer: GifOrganizer; loadImage?: typeof loadGifImage })
    enqueue(key: GifKey): void
    remove(key: GifKey): void          // usuwa z kolejki i ze store
    backfill(): void                   // enqueue wszystkich z getMissingKeys
    onProgress(cb: (p: IndexProgress) => void): () => void
    idle(): Promise<void>              // dla testów
  }
  ```
- Wektor obrazu GIF-a = `normalize(średnia z embedImage 3 klatek)`.
- Kolejka jest przetwarzana sekwencyjnie (1 naraz). Jeśli funkcja jest wyłączona w ustawieniach, `enqueue`/`backfill` nic nie robią.
- Hooki w `GifOrganizer`: przekazywany callback `onGifChanged?: (e: { kind: 'added' | 'deleted'; key: GifKey }) => void` w konstruktorze lub przez setter (`setChangeListener`), żeby `GifOrganizer` nie importował warstwy AI.

- [ ] **Step 1: Testy** z fałszywym `Embedder` (zwraca stały wektor) i fałszywym `loadImage`: `indexes enqueued gif and stores vector`; `marks bookmark as failed when image fetch rejects` (a następny element w kolejce i tak jest zaindeksowany); `backfill only enqueues missing`; `remove deletes stored vector`; `progress reaches done === total`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implementacja. `extractFrames`: `sharp(buf, { animated: true }).metadata()` → `pages`, potem `sharp(buf, { page: i }).resize(224,224,{fit:'inside'}).png()`.
- [ ] **Step 4:** PASS. Podłącz w `initializeServices()`: utwórz indexer, `setChangeListener`, wywołaj `backfill()` po starcie, jeśli funkcja jest włączona.
- [ ] **Step 5:** Commit `feat(ai): background embedding indexer`.

---

### Task 4: Hybrydowe wyszukiwanie + ustawienia + UI

**Files:**
- Modify: `src/main/services/EnhancedSearch.ts`, `src/main/services/EnhancedSearch.test.ts`, `src/shared/types.ts`, `src/main/services/SettingsManager.ts`, `src/shared/ipc-contract.ts`, `src/main/ipc-schemas.ts`, `src/main/ipcHandlers.ts`, `src/preload/index.ts`, `src/renderer/src/views/Settings.tsx`
- Create: `src/renderer/src/components/AiSettingsSection.tsx`

**Interfaces:**
- Consumes: `EmbeddingStore.getAllVectors`, `getEmbedder().embedText`, `IndexProgress`.
- Produces:
  - `AppSettings` += `semanticSearchEnabled: boolean` (domyślnie `false`), `aiTaggingEnabled: boolean` (domyślnie `false`, używane w Task 6).
  - `EnhancedSearch` konstruktor: `(gifOrganizer, semantic?: { store: EmbeddingStore; embedder: Embedder; enabled: () => boolean })`.
  - Kanały IPC: `ai:index-status` → `IndexProgress`; `ai:reindex` → `void`. Zdarzenie push `ai:index-progress` (`webContents.send`) z `IndexProgress`, wystawione w preload jako `window.api.ai.onIndexProgress(cb): () => void`.
- Algorytm scalania, gdy `query` jest niepuste i semantyka włączona:
  ```
  fuzzy = fuse score zamieniony na podobieństwo: 1 - fuseScore   (włącz includeScore)
  sem   = dot(textVec, gifVec), przeskalowane: clamp((sem - 0.15) / 0.20, 0, 1)
  wynik = 0.5 * fuzzy + 0.5 * semScaled   (brakujący składnik = 0)
  uwzględnij GIF, jeśli pasuje fuzzy LUB sem >= 0.22
  ```
  Filtry (`applyFilters`, foldery) działają przed scoringiem, jak dziś. Sortowanie `relevance` używa tego wyniku.

- [ ] **Step 1: Testy** w `EnhancedSearch.test.ts` z fałszywym embedderem/store: `returns semantic-only match above threshold`; `keeps fuzzy-only matches for gifs without embeddings`; `semantic disabled falls back to fuzzy only`; `respects folder filter for semantic matches`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implementacja serwisu + IPC (4 pliki) + ustawienia. Gdy `embedText` rzuci wyjątek (model niepobrany), zaloguj i zwróć wynik tylko z fuzzy.
- [ ] **Step 4:** UI: sekcja „AI” w Settings, przełącznik „Wyszukiwanie semantyczne” z informacją o pobraniu ok. 150 MB i paskiem postępu indeksowania (`Progress` z Mantine) oraz przycisk „Przebuduj indeks”. Włączenie przełącznika wywołuje backfill.
- [ ] **Step 5:** `npm run test && npm run typecheck && npm run check`. Ręczna weryfikacja w `npm run dev` po stronie użytkownika: zapytanie bez pasującego tagu („happy”) zwraca sensowne GIF-y.
- [ ] **Step 6:** Commit `feat(ai): hybrid semantic search`.

---

### Task 5: Duplikaty, sugestie folderów, grupowanie (punkt 4)

**Files:**
- Create: `src/main/ai/vectorInsights.ts`, `src/main/ai/vectorInsights.test.ts`, `src/renderer/src/components/InsightsPanel.tsx`
- Modify: 4 pliki IPC, `src/renderer/src/components/DetailsPanel.tsx`, `src/renderer/src/views/Dashboard.tsx`

**Interfaces:**
- Consumes: `EmbeddingStore.getAllVectors`, `centroid`, `dot`, `GifOrganizer.getGifFolders`, `getUnorganizedGifs`.
- Produces (czyste funkcje, bez I/O):
  ```ts
  type Vec = { key: GifKey; vector: Float32Array }
  findDuplicates(vs: Vec[], threshold = 0.95): GifKey[][]     // grupy ≥2, union-find po parach
  suggestFolders(target: Float32Array, folders: { folderId: string; members: Float32Array[] }[],
                 opts?: { minMembers?: number /*3*/; minScore?: number /*0.75*/; limit?: number /*3*/ })
    : { folderId: string; score: number }[]                   // malejąco; foldery z < minMembers pominięte
  clusterVectors(vs: Vec[], opts?: { threshold?: number /*0.80*/; minSize?: number /*3*/ }): GifKey[][]
    // zachłanne: weź najstarszy nieprzypisany, dołącz wszystkie z dot >= threshold do jego wektora; odrzuć grupy < minSize
  ```
- Kanały IPC: `ai:find-duplicates` → `GifKey[][]`; `ai:suggest-folders` (`GifKey`) → `{ folderId; score }[]`; `ai:cluster-unsorted` → `GifKey[][]`. Systemowe foldery (`all`, `favorites`, `recent`, `unorganized`) są wykluczone z sugestii.
- Progi (0.95 / 0.75 / 0.80) to wartości startowe do kalibracji na prawdziwej bibliotece. Trzymaj je jako nazwane stałe na górze pliku.

- [ ] **Step 1: Testy** na ręcznie skonstruowanych wektorach 2D/3D: `groups near-identical vectors as duplicates`; `duplicate groups are transitive`; `suggestFolders skips folders below minMembers`; `suggestFolders sorts by score and applies limit`; `clusterVectors drops clusters smaller than minSize`; `clusterVectors assigns each key at most once`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementacja + handlery IPC.
- [ ] **Step 4:** UI. W `DetailsPanel` sekcja „Sugerowane foldery” z chipami (klik = `assignToFolder`). W widoku „Unsorted” przycisk „Pogrupuj” otwiera `InsightsPanel` z grupami i akcją „Utwórz folder z grupy”. Przycisk „Znajdź duplikaty” jest w Settings → AI. Wszystko ukryte, gdy `semanticSearchEnabled` jest wyłączone.
- [ ] **Step 5:** `npm run test && npm run typecheck && npm run check`. Commit `feat(ai): duplicates, folder suggestions, clustering`.

---

### Task 6: Auto-tagowanie przez Claude API (punkt 2)

**Files:**
- Create: `src/main/ai/apiKeyStore.ts`, `src/main/ai/AutoTagger.ts`, `src/main/ai/AutoTagger.test.ts`
- Modify: `src/main/database/schema.ts` (migracja), `GifOrganizer.ts` (pole `aiDescription`), `src/shared/types.ts`, `EnhancedSearch.ts` (klucz fuse `aiDescription`, waga 0.3), 4 pliki IPC, `AiSettingsSection.tsx`, `DetailsPanel.tsx`, `package.json` (`@anthropic-ai/sdk`)

**Interfaces:**
- Consumes: `extractFrames`, `loadGifImage` (Task 3), `GifOrganizer.updateLocalGif/updateBookmark`.
- Produces:
  ```ts
  // apiKeyStore.ts — safeStorage.encryptString → base64 w electron-store pod kluczem 'anthropicApiKeyEnc'
  setApiKey(key: string | null): void
  getApiKey(): string | null
  hasApiKey(): boolean
  // AutoTagger.ts
  type TagSuggestion = { tags: string[]; description: string }
  class AutoTagger {
    constructor(deps: { client: Pick<Anthropic, 'messages'>; loadImage?: typeof loadGifImage })
    suggest(gif: GifItem): Promise<TagSuggestion>
    apply(gif: GifItem, s: TagSuggestion): Promise<void>   // scala tagi, zapisuje description
  }
  normalizeTags(raw: unknown, existing: string[]): string[]  // eksportowane do testów
  ```
- Kolumna `ai_description TEXT` w `local_gifs` i `bookmarked_gifs`, dodawana idempotentnie (`ALTER TABLE ... ADD COLUMN` w try/catch, wzorem istniejącej sekcji migracji w `schema.ts`). `BaseGifItem` += `aiDescription: string | null`.
- Wywołanie: model `claude-haiku-5-5`, 3 klatki jako bloki `image` (PNG base64), wymuszone narzędzie `save_tags` ze schematem `{ tags: string[] (max 8), description: string (max 200 znaków) }`, `max_tokens: 512`. Prompt prosi o tagi po angielsku, małymi literami, opisujące emocję, akcję i obiekt.
- `normalizeTags`: lowercase, trim, usuń puste i dłuższe niż 32 znaki, deduplikuj z `existing`, maksymalnie 8 nowych, wynik = `existing` + nowe (istniejące nigdy nie są usuwane).
- Kanały IPC: `ai:set-api-key` (`string | null`) → `void`; `ai:has-api-key` → `boolean`; `ai:suggest-tags` (`GifKey`) → `TagSuggestion`; `ai:apply-tags` (`GifKey`, `TagSuggestion`) → `void`. Automatyczne tagowanie przy dodaniu GIF-a działa tylko przy `aiTaggingEnabled && hasApiKey()`, w tej samej kolejce sekwencyjnej co indexer, z osobnym `try`, bo błąd API nie może zatrzymać indeksowania.
- Po `apply` wywołaj `indexer.enqueue(key)` tylko jeśli w przyszłości embedding będzie używał opisu. Obecnie nie trzeba (wektor jest z obrazu), więc pomiń.

- [ ] **Step 1: Testy** z fałszywym `client.messages.create` zwracającym blok `tool_use`: `normalizes and merges model tags with existing ones` (wejście `['Happy', 'happy ', '', 'x'.repeat(40), 'cat']`, existing `['cat']` → `['cat','happy']`); `suggest sends three image blocks and forces save_tags tool`; `suggest throws readable error when response has no tool_use`; `apply keeps existing tags and stores description`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementacja + migracja + IPC.
- [ ] **Step 4:** UI. W Settings → AI pole na klucz API (`PasswordInput`, zapis przez `ai:set-api-key`, po zapisie pokazuje „Klucz zapisany”, bez odczytu wartości), przełącznik „Automatycznie taguj nowe GIF-y” (nieaktywny bez klucza) i informacja, że obrazy są wysyłane do Anthropic. W `DetailsPanel` przycisk „Zaproponuj tagi”, który pokazuje podgląd i „Zastosuj”.
- [ ] **Step 5:** `npm run test && npm run typecheck && npm run check && npm run build`. Ręcznie (użytkownik): zaproponuj tagi dla 2–3 GIF-ów z prawdziwym kluczem.
- [ ] **Step 6:** Commit `feat(ai): optional Claude-based auto-tagging`.

---

### Task 7: Dokumentacja

- [ ] Zaktualizuj `CLAUDE.md`: sekcja „AI” (utilityProcess + WASM, brak natywnych modułów, model w `userData/models`, tabela `gif_embeddings`, klucz w `safeStorage`, progi w `vectorInsights.ts`). Commit `docs: describe AI subsystem`.
