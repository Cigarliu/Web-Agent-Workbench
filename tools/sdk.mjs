import { build } from 'vite'
import { resolve } from 'node:path'
import { writeFileSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { cpSync, copyFileSync, existsSync, mkdirSync } from 'node:fs'
process.chdir(resolve(import.meta.dirname, '..'))
mkdirSync('site/runtime', { recursive: true })
copyFileSync('public/mark.svg', 'site/mark.svg')
for (const n of ['agentc', 'alpine.erofs']) copyFileSync('public/runtime/' + n, 'site/runtime/' + n)
writeFileSync('site/runtime/agentc.gz', gzipSync(readFileSync('site/runtime/agentc'), { level: 9 }))
await build({
  configFile: false,
  publicDir: false,
  base: './',
  build: {
    outDir: 'site/sdk',
    emptyOutDir: true,
    license: { fileName: 'licenses.txt' },
    assetsInlineLimit: 0,
    modulePreload: false,
    chunkSizeWarningLimit: 1650,
    rolldownOptions: {
      input: 'core/index.js',
      preserveEntrySignatures: 'strict',
      output: {
        entryFileNames: 'index.js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [
    {
      name: 'independent-core',
      generateBundle(_, out) {
        for (const chunk of Object.values(out))
          for (const name of Object.keys(chunk.modules || {})) {
            if (/node_modules\/(react(?:-dom)?|@json-render|lucide-react|@xterm)\/|\/app\/|\.jsx$/.test(name))
              throw Error('UI dependency in SDK: ' + name)
          }
      },
    },
  ],
})
if (existsSync('core/index.d.ts')) copyFileSync('core/index.d.ts', 'site/sdk/index.d.ts')
cpSync('examples/lab', 'site/lab', { recursive: true })
for (const file of ['minimal.html', 'minimal.js', 'example-mcp.js']) {
  if (existsSync('examples/' + file)) copyFileSync('examples/' + file, 'site/' + file)
}
// Formatting belongs to the sample UI. Keep it out of the headless SDK.
await build({
  configFile: false,
  publicDir: false,
  build: {
    outDir: 'site/lab/play',
    emptyOutDir: false,
    license: { fileName: 'licenses.txt' },
    lib: { entry: 'tools/answer.js', formats: ['es'], fileName: () => 'rich.js' },
  },
})
