import { ElectronAPI } from '@electron-toolkit/preload'
import type { OverlayApi } from './index'

declare global {
  interface Window {
    electron: ElectronAPI
    api: OverlayApi
  }
}
