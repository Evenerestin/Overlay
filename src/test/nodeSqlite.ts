/**
 * node:sqlite ships in Node 22.5+/Electron 39, but the environment running
 * `npm test` may still be on an older Node. Tests that need a real database
 * gate themselves on this instead of crashing on import.
 */
export async function hasNodeSqlite(): Promise<boolean> {
  try {
    await import('node:sqlite')
    return true
  } catch {
    return false
  }
}
