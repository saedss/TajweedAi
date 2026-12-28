import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { build } from 'esbuild'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
export default defineConfig({
  root: 'web',
  plugins: [
    react(),
    {
      name: 'bundle-audio-worklet',
      resolveId(id) {
        if (id === 'virtual:mic-source') return '\0virtual:mic-source'
      },
      async load(id) {
        if (id !== '\0virtual:mic-source') return
        // Include the resampler in the initial application bundle so the first
        // recording can start after network loss, including on WebKit.
        const entry = fileURLToPath(new URL('./web/src/mic.worker.ts', import.meta.url))
        const out = await build({
          entryPoints: [entry],
          bundle: true,
          write: false,
          minify: true,
          metafile: true,
          format: 'esm',
          target: 'es2022',
        })
        for (const input of Object.keys(out.metafile.inputs)) this.addWatchFile(resolve(input))
        return 'export default ' + JSON.stringify(out.outputFiles[0].text)
      },
    },
  ],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:8787', ws: true, changeOrigin: false } },
    fs: {
      allow: ['..'],
      deny: [
        '**/.env*',
        '**/*.local.*',
        '**/*.{crt,pem,key}',
        '**/.git/**',
        '**/private/**',
        '**/server/**',
      ],
    },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    // Cache spoken tips independently from UI releases. The static import
    // still loads both clips before the app can be taken offline.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'example-guidance', test: /guidance\/[^/]+\.mp3/ }],
        },
      },
    },
  },
})
