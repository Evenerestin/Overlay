/** CLIP model used for image/text embeddings, shared by Embedder and its worker. */
export const MODEL_ID = 'Xenova/clip-vit-base-patch32'
/** Pinned Hugging Face commit of MODEL_ID, so downloads can't change underneath us. */
export const MODEL_REVISION = '6b7c523703ae26e39be4b03774966f8571c7f523'
export const EMBEDDING_DIM = 512

/** Local Ollama server. Deliberately not user-configurable (would be an SSRF vector). */
export const OLLAMA_BASE_URL = 'http://127.0.0.1:11434'
/** Vision model that writes GIF descriptions. */
export const OLLAMA_VISION_MODEL = 'gemma3:4b'
/** Text embedding model for descriptions and search queries. */
export const OLLAMA_EMBED_MODEL = 'embeddinggemma'
