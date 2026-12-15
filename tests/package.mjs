import { readFileSync, readdirSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { version } from '../core/build.js'
import { gunzipSync } from 'node:zlib'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const home = process.env.WB_HOME || resolve(import.meta.dirname, '..')
process.chdir(home)
for (const line of readFileSync('SHA256SUMS', 'utf8').trim().split('\n')) {
  const [hash, path] = line.split('  ')
  assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'), hash, path)
}
const exe = readFileSync('workbench.exe'),
  off = exe.readUInt32LE(60)
assert.equal(exe.readUInt16LE(0), 0x5a4d)
assert.equal(exe.readUInt32LE(off), 0x4550)
assert.equal(exe.readUInt16LE(off + 4), 0x8664)
assert(readFileSync('start.cmd', 'utf8').includes('".\\workbench.exe" -open %*\r\n'))
const guest = readFileSync('site/runtime/agentc')
assert.equal(guest.readUInt16LE(18), 183)
assert(guest.equals(gunzipSync(readFileSync('site/runtime/agentc.gz'))))
console.log('PASS checksums, Windows x64 PE and CMD reference, gzip integrity, Linux ARM64 ELF')
const win = process.platform === 'win32'
const proc = win
  ? spawn('.\\workbench.exe', ['-port', '0'])
  : spawn('./start.sh', ['-port', '0', '-open=false'])
try {
  const startup = (await once(proc.stdout, 'data'))[0].toString()
  assert(startup.startsWith('Agent Workbench ' + version + ' '))
  const home = startup.match(/http:\S+/)[0]
  const get = (path, options) => fetch(home + path, options)
  const first = await get('')
  assert.equal(first.status, 200)
  const html = await first.text()
  assert.equal(first.headers.get('Cross-Origin-Opener-Policy'), 'same-origin')
  assert.equal(first.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp')
  assert(html.includes('Agent Workbench'))
  const js = await get(html.match(/src="\.\/((?:assets\/[^"]+|minimal)\.js)"/)[1])
  assert(js.headers.get('Content-Type').includes('javascript'))
  const wasm = readdirSync('site/sdk/assets').find((f) => /^unkernel-.*\.wasm$/.test(f))
  assert(
    (await get('sdk/assets/' + wasm, { method: 'HEAD' })).headers
      .get('Content-Type')
      .includes('application/wasm'),
  )
  const data = await get('runtime/alpine.erofs', { headers: { Range: 'bytes=0-4095' } })
  assert.equal(data.status, 206)
  assert.equal((await data.arrayBuffer()).byteLength, 4096)
  const agent = await get('runtime/agentc')
  assert.equal(agent.headers.get('Content-Encoding'), 'gzip')
  assert(guest.equals(Buffer.from(await agent.arrayBuffer())))
  assert.equal((await get('app/runtime.js')).status, 404)
  assert.equal((await get('_wb/health')).status, 403)
  console.log('PASS launcher, COOP/COEP, MIME, ranges, gzip body, static root, relay boundary')
} finally {
  proc.kill()
}
