// Source checkouts pin WASM in runtime/wasm and the guest in public/runtime.
// Portable bundles reuse the matching files in the compiled site.
// Restore before Vite empties the build directory. Never overwrite a local rebuild.
import { existsSync, copyFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { imageHash, kernelHash, agentHash } from '../core/build.js'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
process.chdir(resolve(import.meta.dirname, '..'))
mkdirSync('public/runtime', { recursive: true })
const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const dir = 'node_modules/unkernel/'
const pins = JSON.parse(readFileSync(dir + 'package.json', 'utf8')).workbenchWasm
if (pins?.['unkernel.wasm'] !== kernelHash) throw Error('Use npm ci with the pinned Workbench package.')
for (const [file, sha] of Object.entries(pins)) {
  const target = dir + 'dist/' + file
  const pinned = 'runtime/wasm/' + file
  if (!existsSync(target) && existsSync(pinned)) copyFileSync(pinned, target)
  if (!existsSync(target)) {
    const assets = 'site/sdk/assets/'
    const asset = readdirSync(assets).find(
      (n) => n.startsWith(file.slice(0, -5) + '-') && n.endsWith('.wasm') && digest(assets + n) === sha,
    )
    if (!asset) throw Error('Missing pinned asset: ' + file)
    copyFileSync(assets + asset, target)
  }
  if (digest(target) !== sha) throw Error('Unexpected WASM: ' + file)
}
for (const name of ['agentc', 'alpine.erofs']) {
  const target = 'public/runtime/' + name
  if (!existsSync(target)) copyFileSync('site/runtime/' + name, target)
  const bytes = readFileSync(target)
  if (name === 'alpine.erofs' && digest(target) !== imageHash)
    throw Error('Unexpected Alpine image. Update the image pin and notices together.')
  if (name === 'agentc' && (bytes.readUInt32LE(0) !== 0x464c457f || bytes.readUInt16LE(18) !== 183))
    throw Error('Expected a Linux ARM64 ELF')
  if (name === 'agentc' && digest(target) !== agentHash)
    throw Error('Update the AgentC pin before producing a new snapshot build.')
}
