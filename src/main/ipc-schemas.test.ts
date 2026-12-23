import { describe, expect, it } from 'vitest'
import { ipcSchemas } from './ipc-schemas'

describe('ipcSchemas', () => {
  it('accepts an empty tuple for no-arg channels', () => {
    expect(ipcSchemas['get-folder-tree'].safeParse([]).success).toBe(true)
    expect(ipcSchemas['choose-directory'].safeParse([]).success).toBe(true)
  })

  it('rejects create-folder without a name', () => {
    const result = ipcSchemas['create-folder'].safeParse([{}])
    expect(result.success).toBe(false)
  })

  it('accepts create-folder with just a name', () => {
    const result = ipcSchemas['create-folder'].safeParse([{ name: 'Reactions' }])
    expect(result.success).toBe(true)
  })

  it('rejects delete-gif with an invalid gif type', () => {
    const result = ipcSchemas['delete-gif'].safeParse(['gif-id', 'remote'])
    expect(result.success).toBe(false)
  })

  it('accepts delete-gif with a valid gif type', () => {
    const result = ipcSchemas['delete-gif'].safeParse(['gif-id', 'bookmark'])
    expect(result.success).toBe(true)
  })

  it('accepts add-local-gif with fileData as a plain number array', () => {
    const result = ipcSchemas['add-local-gif'].safeParse([
      { fileName: 'cat.gif', fileData: [1, 2, 3] }
    ])
    expect(result.success).toBe(true)
  })

  it('rejects add-local-gif with an empty fileName', () => {
    const result = ipcSchemas['add-local-gif'].safeParse([{ fileName: '', fileData: [] }])
    expect(result.success).toBe(false)
  })

  it('accepts update-settings with a partial payload', () => {
    const result = ipcSchemas['update-settings'].safeParse([{ theme: 'dark' }])
    expect(result.success).toBe(true)
  })

  it('rejects update-settings with an invalid theme value', () => {
    const result = ipcSchemas['update-settings'].safeParse([{ theme: 'purple' }])
    expect(result.success).toBe(false)
  })

  it('rejects update-settings with an empty hotkey string', () => {
    const result = ipcSchemas['update-settings'].safeParse([{ hotkey: '' }])
    expect(result.success).toBe(false)
  })

  it('coerces addedAfter to a Date in search-gifs', () => {
    const result = ipcSchemas['search-gifs'].safeParse([
      { query: 'cat', addedAfter: '2024-01-01T00:00:00.000Z' }
    ])
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data[0].addedAfter).toBeInstanceOf(Date)
    }
  })

  it('add-bookmark accepts only http(s) url/thumbnailUrl', () => {
    const base = { url: 'https://x.test/a.gif', source: 'web' }
    expect(ipcSchemas['add-bookmark'].safeParse([base]).success).toBe(true)
    expect(ipcSchemas['add-bookmark'].safeParse([{ ...base, url: 'file:///c:/x' }]).success).toBe(
      false
    )
    expect(
      ipcSchemas['add-bookmark'].safeParse([{ ...base, thumbnailUrl: 'javascript:alert(1)' }])
        .success
    ).toBe(false)
  })
})
