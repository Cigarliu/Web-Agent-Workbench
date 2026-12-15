import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { version } from '../core/build.js'
import { serveTools } from '../core/harness.js'

test('package, lockfile and browser SDK agree on the release version', () => {
  const read = (name) => JSON.parse(readFileSync(new URL('../' + name, import.meta.url), 'utf8'))
  const lock = read('package-lock.json')
  assert.equal(read('package.json').version, version)
  assert.equal(lock.version, version)
  assert.equal(lock.packages[''].version, version)
})

test('guest MCP handshake identifies the current SDK', { timeout: 5000 }, async () => {
  const init = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'fixture', version: '1' },
    },
  }
  const reply = Promise.withResolvers()
  let input
  const stdin = new ReadableStream({
    start(controller) {
      input = controller
      controller.enqueue(new TextEncoder().encode(JSON.stringify(init) + '\n'))
    },
  })
  const stdout = new WritableStream({
    write(chunk) {
      reply.resolve(new TextDecoder().decode(chunk))
      input.close()
    },
  })
  await serveTools({ stdin, stdout }, [])
  const data = JSON.parse(await reply.promise)
  assert.deepEqual(data.result.serverInfo, { name: 'workbench', version })
})
