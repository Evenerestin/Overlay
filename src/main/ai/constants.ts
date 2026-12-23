/** CLIP model used for image/text embeddings, shared by Embedder and its worker. */
export const MODEL_ID = 'Xenova/clip-vit-base-patch32'
/** Pinned Hugging Face commit of MODEL_ID, so downloads can't change underneath us. */
export const MODEL_REVISION = '6b7c523703ae26e39be4b03774966f8571c7f523'
export const EMBEDDING_DIM = 512
