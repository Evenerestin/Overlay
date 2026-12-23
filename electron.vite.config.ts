import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { resolve } from 'path'

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          // CLIP embedding worker, launched via utilityProcess.fork() (src/main/ai/Embedder.ts)
          embedderWorker: resolve('src/main/ai/embedderWorker.ts')
        }
      }
    }
  },
  preload: {
    // The preload script runs under sandbox: true, whose require() shim only
    // resolves a small built-in whitelist (electron/events/timers/url) — it
    // cannot load npm packages at runtime. electron-vite's default
    // externalizeDeps leaves node_modules imports (e.g.
    // @electron-toolkit/preload, electron-log/preload) as unresolved
    // require() calls, which throws before contextBridge.exposeInMainWorld
    // ever runs. Disabling it bundles everything the preload script needs.
    build: {
      externalizeDeps: false
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [react()]
  }
})
