import { globalShortcut } from 'electron'

let currentAccelerator: string | null = null
let currentCallback: (() => void) | null = null

/** Registers the app's single global hotkey and remembers the callback so it can be rebound later. */
export function registerGlobalShortcut(accelerator: string, callback: () => void): boolean {
  currentCallback = callback
  return updateAccelerator(accelerator)
}

/** Re-registers the global hotkey under a new accelerator, reusing the callback from registerGlobalShortcut. */
export function updateAccelerator(accelerator: string): boolean {
  if (!currentCallback) {
    throw new Error('registerGlobalShortcut must be called before updateAccelerator')
  }

  if (currentAccelerator) {
    globalShortcut.unregister(currentAccelerator)
  }

  const ok = globalShortcut.register(accelerator, currentCallback)

  if (ok) {
    currentAccelerator = accelerator
  } else if (currentAccelerator) {
    // Roll back so the app doesn't end up with no hotkey registered at all.
    globalShortcut.register(currentAccelerator, currentCallback)
  }

  return ok
}

export function getCurrentAccelerator(): string | null {
  return currentAccelerator
}
