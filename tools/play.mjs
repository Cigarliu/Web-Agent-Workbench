// Produce a portable, credential-free, manual edition. No SDK runtime or network calls.
import { readFileSync, writeFileSync } from 'node:fs'
import { build } from 'vite'
const src = 'examples/lab/play/'
const [bundle] = await build({
  configFile: false,
  publicDir: false,
  build: { write: false, lib: { entry: src + 'standalone.js', formats: ['iife'], name: 'WorkbenchPlay' } },
})
const code = bundle.output.find((e) => e.type === 'chunk').code
const html = readFileSync(src + 'hub.html', 'utf8')
  .replace(
    /<link rel="stylesheet" href="\.\/play\.css"\s*\/?>/,
    () => '<style>' + readFileSync(src + 'play.css', 'utf8') + '</style>',
  )
  .replace(
    '<script type="module" src="./live.js"></script>',
    () => '<script>' + code.replace(/<\/script/gi, '<\\/script') + '</script>',
  )
if (!html.includes('<style>') || !html.includes('<script>') || /<script[^>]* src=/.test(html))
  throw Error('Playground is missing inline assets')
writeFileSync(process.argv[2] || 'Agent-Workbench-Playground.html', html)
