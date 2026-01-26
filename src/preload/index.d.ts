import { ElectronAPI } from '@electron-toolkit/preload'

interface GifManagerAPI {
  invoke: (channel: string, ...args: any[]) => Promise<any>
  send: (channel: string, ...args: any[]) => void
  on: (channel: string, callback: (...args: any[]) => void) => void
}

declare global {
  interface Window {
    electron: ElectronAPI & GifManagerAPI
    api: unknown
  }
}
