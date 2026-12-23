# Task 4 report: hybrid semantic search + settings + UI

Status: DONE. Commit b898b0b `feat(ai): hybrid semantic search` on feature/ai-search.

## TDD evidence
- RED: 5 new tests in `EnhancedSearch (hybrid semantic search)`. Before the implementation, 2 failed as expected: "returns semantic-only match above threshold" and "respects folder filter for semantic matches". The other 3 already passed because the old fuzzy-only behavior satisfies them; they guard against regressions. Run result: "Tests 2 failed | 14 passed (16)".
- GREEN: after the implementation, 16/16 in that file pass. Full suite: 9 files, 87 tests passed.
- Extra test beyond the brief: "falls back to fuzzy only when embedText throws".

## Changes
- `EnhancedSearch`: optional `semantic` deps `{ store, embedder, enabled }`. `hybridSearch` uses fuzzy = 1 - fuseScore and sem = dot. The final score is 0.5*fuzzy + 0.5*clamp((sem-0.15)/0.20), with a missing component counted as 0. A GIF is included when fuzzy matches or sem >= 0.22. Results are ordered by this score, so `relevance` sort keeps that order. Filters and folders still apply first. If `embedText` throws, `log.warn` is called and search continues fuzzy-only.
- `IndexProgress` moved to `src/shared/types.ts` and is re-exported from EmbeddingIndexer. Added `EmbeddingIndexer.getProgress()`.
- `AppSettings` += `semanticSearchEnabled` and `aiTaggingEnabled`, both defaulting to false in SettingsManager. Both are also added to the zod schema.
- IPC: `ai:index-status` → IndexProgress, `ai:reindex` → void. `ai:reindex` throws when semantic search is disabled. The push event `ai:index-progress` goes to all windows. Preload exposes `window.api.ai.{getIndexStatus, reindex, onIndexProgress}`.
- `initializeServices`: the indexer and search share `enabled: () => settings.semanticSearchEnabled`. Backfill runs at startup when enabled, and `update-settings` calls backfill() when the setting goes from false to true.
- UI: new `AiSettingsSection.tsx` (Polish copy) with the switch, a note about the ~150 MB download, a Mantine `Progress` bar while indexing runs, and a "Przebuduj indeks" button. It is rendered in Settings.tsx before the Danger Zone. A comment marks where Task 6 adds the API key field and the auto-tag switch.

## Verification
typecheck OK, `npm run check` OK (the only warning is a pre-existing one outside this diff), test 87/87, build OK.
Not done here: the manual check in `npm run dev` (query "happy") is left to the user.

## Concerns
- Each search with a query loads all vectors from SQLite and computes a text embedding. That's fine for a personal library, but a cache would help with very large ones.
- The first query after enabling may wait for the model to load. A load timeout is caught by the fallback.

---

## Fix round 1

### I1: search must not block on model load
- `EnhancedSearch` races `embedText` against `TEXT_EMBED_TIMEOUT_MS = 1500` (exported constant). Tests can override it with `SemanticDeps.textEmbedTimeoutMs`.
- On timeout or error, search returns fuzzy-only results. The fallback `log.warn` fires at most once per 60 s; repeats within that window go to `log.debug`.
- A late rejection from `embedText` is swallowed, so it can't become an unhandled rejection.
- New test: "falls back to fuzzy only when embedText never resolves (timeout)" (20 ms injected timeout). I wrote it after the implementation, so RED was not observed. Without the fix, embedText never resolves and the test would hang until Vitest's timeout.

### S1: SSRF
- New pure module `src/main/ai/netGuard.ts`:
  - `isBlockedAddress(ip)` blocks loopback, 10/8, 172.16/12, 192.168/16, 169.254/16, 0/8, ::, ::1, fe80::/10, fc00::/7 and the IPv4-mapped forms of these. It fails closed on anything that isn't an IP.
  - `assertPublicUrl(url, lookup?)` accepts only http(s) URLs and rejects them if any address from `dns.lookup({all:true})` is blocked.
- `frames.loadGifImage` uses `redirect: 'manual'` and runs the check again on every hop, with at most 3 redirects. A single timeout signal covers all hops.
- The zod schema for `add-bookmark` now restricts `url` and `thumbnailUrl` to http(s).
- Known gap: `update-bookmark` still accepts a free-form record, so it can change `url` to anything. The fetch-time guard still blocks those URLs. There is also a DNS-rebinding window between our lookup and fetch's own lookup; closing it would need a custom dispatcher.
- Tests: netGuard.test.ts (24), frames.test.ts (+6), ipc-schemas.test.ts (+1).

### S2: stop indexing when disabled
- New `EmbeddingIndexer.stop()` empties the queue and marks the in-flight item cancelled. It bumps a generation counter so the in-flight item doesn't count toward progress, resets done/total and emits `{0,0,running:false}`.
- `drain()` checks `enabled()` again before each item and calls stop() if it returns false. `indexOne` also drops the result when the indexer was disabled while the item was in flight.
- `update-settings` calls stop() when semantic search goes from on to off.
- Also fixed: a `continue` in drain's catch block for cancelled items skipped the queued/cancelled bookkeeping (and would now also leave `inFlight` set). It now falls through.
- Tests: "stop() drops the queue…", "re-checks enabled() between items". RED was observed (2 failed) before the implementation.

### S3: size cap
- `MAX_REMOTE_IMAGE_BYTES = 25 MiB`. A download is rejected up front when Content-Length is over the cap. Otherwise the body is read as a stream and cancelled once it passes 25 MiB.
- Tests use a fake fetch, including an endless stream that gets aborted.

### Commands
- `npx vitest run src/main/ai src/main/services/EnhancedSearch.test.ts src/main/ipc-schemas.test.ts`: 7 files, 84 tests passed
- `npm run typecheck`: OK
- `npm run check`: 1 warning, the same pre-existing one outside this diff
- `npm run test`: 10 files, 121 tests passed
- `npm run build`: OK

---

## Fix round 2

### S4: DNS rebinding / TOCTOU
- undici is not installed (`npm ls undici` shows it as empty), and Node 22 doesn't export its `Agent` from a public module. I used the fallback the round asked for: Node `http`/`https.request` with a custom `lookup`.
- New `src/main/ai/pinnedFetch.ts`:
  - `guardedLookup(resolve?, isBlocked?)` resolves the host at connect time and rejects the connection if any resolved address is blocked. It hands the checked address to the socket and supports both the `all:true` and single-address callback forms.
  - `createPinnedFetch(lookup)` makes a single-hop GET and returns a WHATWG `Response` with a streamed body. The Host header and TLS SNI stay the original hostname.
- `frames.loadGifImage` now uses the pinned fetch by default. The `assertPublicUrl` pre-check stays as an early, clear error. The injectable `fetchFn: PinnedFetch` seam is kept for tests.
- Minor fix folded in: each redirect response body is cancelled before the next hop.
- Tests (`pinnedFetch.test.ts`, against a real local HTTP server):
  - When the connect-time lookup returns 127.0.0.1, the request is rejected and the server never sees it.
  - With the address allowed, the request connects to the pinned IP and the Host header is the original hostname.

### S5: global-unicast allow-list
- IPv4 now also blocks 100.64/10, 192.0.0/24, 198.18/15 and 224/3.
- IPv6 accepts only 2000::/3.
- Embedded IPv4 is decoded and judged by the IPv4 rules for ::ffff:0:0/96, the IPv4-compatible ::/96 (:: and ::1 stay blocked) and 64:ff9b::/96.
- 2002::/16 (6to4) and 2001::/32 (Teredo) are rejected outright; this choice is documented in a JSDoc comment.
- Boundary tests on both sides of each new range: netGuard has 42 tests.

### Commands
- `npx vitest run src/main/ai`: 6 files, 75 tests passed
- `npm run typecheck`: OK
- `npm run check`: 1 warning, the same pre-existing one
- `npm run test`: 11 files, 141 tests passed
- `npm run build`: OK
