import { shareSDK } from './tools/shared.mjs'
import { defineConfig } from 'vite'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
export default defineConfig({
  base: './',
  server: {
    headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
  },
  build: {
    outDir: 'site',
    rolldownOptions: { external: ['../sdk/index.js'] },
    emptyOutDir: true,
    license: { fileName: 'licenses.txt' },
    chunkSizeWarningLimit: 1600,
  },
  plugins: [
    shareSDK('../sdk/'),
    {
      name: 'sdk-in-development',
      apply: 'serve',
      resolveId(id) {
        if (id === '../sdk/index.js') return process.cwd() + '/core/index.js'
      },
    },
    {
      name: 'precompress-agent',
      writeBundle({ dir }) {
        writeFileSync(
          dir + '/runtime/agentc.gz',
          gzipSync(readFileSync(dir + '/runtime/agentc'), { level: 9 }),
        )
      },
    },
  ],
})
