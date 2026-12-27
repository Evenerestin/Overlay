/**
 * CLIP embedding worker, run via Electron's utilityProcess (see Embedder.ts).
 *
 * @huggingface/transformers' Node build unconditionally require()s the native
 * `onnxruntime-node` binding at module load. Native modules are off-limits for
 * this project, so before transformers is loaded we intercept that require and
 * hand it `onnxruntime-web` (pure WASM) instead. transformers then maps its
 * default 'cpu' device to an execution provider onnxruntime-web serves with
 * its wasm backend. `device: 'wasm'` cannot be used: transformers' Node code
 * path rejects it as unsupported.
 */
import Module from 'node:module'
import * as ortWeb from 'onnxruntime-web'
import { MODEL_ID, MODEL_REVISION } from './constants'

type ModuleWithLoad = typeof Module & {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown
}
const mod = Module as ModuleWithLoad
const originalLoad = mod._load
mod._load = function (request: string, parent: unknown, isMain: boolean): unknown {
  if (request === 'onnxruntime-node') return ortWeb
  return originalLoad.call(this, request, parent, isMain)
}

export type WorkerRequest = {
  id: number
  kind: 'load' | 'image' | 'text'
  payload: Uint8Array | string
}
export type WorkerResponse =
  | { id: number; ok: true; vector: number[] }
  | { id: number; ok: false; error: string }

type Transformers = typeof import('@huggingface/transformers')
type Models = {
  t: Transformers
  // biome-ignore lint/suspicious/noExplicitAny: transformers.js model/processor types are loosely typed
  tokenizer: any
  // biome-ignore lint/suspicious/noExplicitAny: see above
  processor: any
  // biome-ignore lint/suspicious/noExplicitAny: see above
  textModel: any
  // biome-ignore lint/suspicious/noExplicitAny: see above
  visionModel: any
}

let modelsPromise: Promise<Models> | null = null

function loadModels(): Promise<Models> {
  if (!modelsPromise) {
    modelsPromise = (async () => {
      const t = await import('@huggingface/transformers')
      const modelsDir = process.env.OVERLAY_MODELS_DIR
      if (modelsDir) t.env.cacheDir = modelsDir
      t.env.allowRemoteModels = true
      // Load ORT's wasm files from the local onnxruntime-web package, not the CDN.
      t.env.useWasmCache = false
      const wasm = t.env.backends.onnx.wasm
      if (wasm) {
        wasm.wasmPaths = undefined
        wasm.numThreads = 1
      }
      const opts = { device: 'cpu', dtype: 'q8', revision: MODEL_REVISION } as const
      const rev = { revision: MODEL_REVISION }
      const [tokenizer, processor, textModel, visionModel] = await Promise.all([
        t.AutoTokenizer.from_pretrained(MODEL_ID, rev),
        t.AutoProcessor.from_pretrained(MODEL_ID, rev),
        t.CLIPTextModelWithProjection.from_pretrained(MODEL_ID, opts),
        t.CLIPVisionModelWithProjection.from_pretrained(MODEL_ID, opts)
      ])
      return { t, tokenizer, processor, textModel, visionModel }
    })()
    modelsPromise.catch(() => {
      modelsPromise = null
    })
  }
  return modelsPromise
}

async function embed(req: WorkerRequest): Promise<number[]> {
  const m = await loadModels()
  // 'load' is the warm-up handshake: models loaded (downloading if needed), no vector.
  if (req.kind === 'load') return []
  if (req.kind === 'text') {
    const inputs = m.tokenizer([String(req.payload)], { padding: true, truncation: true })
    const { text_embeds } = await m.textModel(inputs)
    return Array.from(text_embeds.normalize(2, -1).data as Float32Array)
  }
  const bytes = req.payload as Uint8Array
  const image = await m.t.RawImage.fromBlob(new Blob([new Uint8Array(bytes)]))
  const inputs = await m.processor(image)
  const { image_embeds } = await m.visionModel(inputs)
  return Array.from(image_embeds.normalize(2, -1).data as Float32Array)
}

process.parentPort.on('message', (e) => {
  const req = e.data as WorkerRequest
  embed(req).then(
    (vector) =>
      process.parentPort.postMessage({ id: req.id, ok: true, vector } satisfies WorkerResponse),
    (err: unknown) =>
      process.parentPort.postMessage({
        id: req.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      } satisfies WorkerResponse)
  )
})
