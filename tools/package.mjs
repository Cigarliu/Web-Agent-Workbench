import { readFileSync, writeFileSync, lstatSync, readdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { zipSync } from 'fflate'
process.chdir(resolve(import.meta.dirname, '..'))
const sdkOnly = process.argv.includes('--sdk')
const product =
  (sdkOnly ? 'Agent-Workbench-SDK-' : 'Agent-Workbench-') +
  JSON.parse(readFileSync('package.json', 'utf8')).version
const files = Object.create(null),
  hashes = []
function add(path, source = path) {
  const stats = lstatSync(source)
  if (stats.isSymbolicLink()) throw Error('Symbolic links not allowed: ' + path)
  if (stats.isDirectory()) {
    for (const item of readdirSync(path).sort()) if (!item.startsWith('.')) add(path + '/' + item)
    return
  }
  if (!stats.isFile() || /\.env|\.pem|\.key|\.log|\.gguf|\.bak|\.jsonl/.test(path))
    throw Error('Unexpected file: ' + path)
  const raw = readFileSync(source)
  // The API reference doubles as the standalone archive's entry point, one level above docs/.
  const buffer =
    sdkOnly && path === 'README.md' ? Buffer.from(raw.toString('utf8').replaceAll('](./', '](docs/')) : raw
  const mode =
    path.endsWith('.sh') || path === 'workbench-linux' || path === 'site/runtime/agentc' ? 0o100755 : 0o100644
  files[product + '/' + path] = [
    buffer,
    { os: 3, attrs: (mode << 16) >>> 0, level: path.endsWith('.gz') ? 0 : 6 },
  ]
  hashes.push(createHash('sha256').update(buffer).digest('hex') + '  ' + path + '\n')
}
if (sdkOnly) {
  add('site/index.html', 'site/minimal.html')
  add('README.md', 'docs/SDK.md')
}
for (const p of sdkOnly
  ? [
      'docs',
      'site/sdk',
      'site/runtime',
      'site/mark.svg',
      'site/lab',
      'site/minimal.html',
      'site/skills.html',
      'site/skills.js',
      'site/interactive.html',
      'site/interactive.js',
      'site/minimal.js',
      'site/example-mcp.js',
      'notices',
      'start.cmd',
      'start.sh',
      'workbench.exe',
      'workbench-linux',
      'QA.md',
    ]
  : [
      'README.md',
      'QA.md',
      'start.cmd',
      'start.sh',
      'workbench.exe',
      'workbench-linux',
      'site',
      'docs',
      'notices',
      'app',
      'ui',
      'core',
      'examples',
      'index.html',
      'vite.config.js',
      'package.json',
      'package-lock.json',
      'public/mark.svg',
      'tools',
      'tests',
      'launcher',
    ])
  add(p)
for (const n of ['agentc', 'alpine.erofs']) {
  if (
    existsSync('public/runtime/' + n) &&
    !readFileSync('site/runtime/' + n).equals(readFileSync('public/runtime/' + n))
  )
    throw Error('Build the site before packaging')
}
files[product + '/SHA256SUMS'] = Buffer.from(hashes.join(''))
const result = zipSync(files, { mtime: new Date(2026, 11, 15, 12, 0, 0) })
const zip = resolve(process.argv.slice(2).find((p) => p !== '--sdk') || product + '.zip')
writeFileSync(zip, result)
console.log(zip, result.length, 'bytes', hashes.length, 'entries with checksums')
console.log(createHash('sha256').update(result).digest('hex'))
