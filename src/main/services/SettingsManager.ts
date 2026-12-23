import Store from 'electron-store'
import { AppSettings } from '../../shared/types'

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  hotkey: 'CommandOrControl+Shift+Space',
  downloadDir: null,
  autoPasteEnabled: false
}

export class SettingsManager {
  private store: Store<AppSettings>

  constructor() {
    this.store = new Store<AppSettings>({
      name: 'settings',
      defaults: DEFAULT_SETTINGS
    })
  }

  getAll(): AppSettings {
    return {
      theme: this.store.get('theme'),
      hotkey: this.store.get('hotkey'),
      downloadDir: this.store.get('downloadDir'),
      autoPasteEnabled: this.store.get('autoPasteEnabled')
    }
  }

  set<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
    this.store.set(key, value)
  }
}
