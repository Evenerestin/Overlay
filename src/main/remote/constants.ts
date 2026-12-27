export const KLIPY_API_BASE = 'https://api.klipy.com/v2'
export const GIPHY_API_BASE = 'https://api.giphy.com/v1'

export const REMOTE_PAGE_SIZE = 24
export const REMOTE_TIMEOUT_MS = 8_000
export const MAX_REMOTE_RESPONSE_BYTES = 2 * 1024 * 1024
/** GIPHY rejects longer search queries. */
export const MAX_QUERY_LENGTH = 50

/** Field limits shared with the IPC schema, so that every listed GIF can also be sent. */
export const MAX_ID_LENGTH = 200
export const MAX_TITLE_LENGTH = 500
export const MAX_MEDIA_URL_LENGTH = 2048
