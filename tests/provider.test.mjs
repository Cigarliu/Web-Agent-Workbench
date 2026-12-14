import test from 'node:test'
import assert from 'node:assert/strict'
import { request, endpoint, discover } from '../core/provider.js'

const base = 'https://opencode.ai/inference/go/openai/v1'

test('Normalize only the official OpenCode Go roots, leaving custom providers alone', () => {
  for (const prefix of [
    '/zen/go/v1',
    '/inference/go',
    '/inference/go/v1/',
    '/inference/go/openai/v1/chat/completions',
  ])
    assert.equal(endpoint('https://opencode.ai' + prefix), base)
  for (const value of [
    'http://opencode.ai/zen/go/v1',
    'https://opencode.ai.example/zen/go/v1',
    'https://opencode.ai:444/inference/go',
    'https://opencode.ai/zen/v1',
  ])
    assert.equal(endpoint(value), value)
})

test('Each conversation has a stable opaque Go routing ID, scoped to its chat endpoint', async (t) => {
  const sent = [],
    nonce = 'n'.repeat(43)
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    if (url === '/_wb/health') return new Response(nonce)
    sent.push(headers)
    return new Response('ok')
  })
  const call = async (id, address = base, path = 'chat', transport = 'auto') =>
    request(
      { endpoint: address, key: '', transport },
      path,
      path === 'chat' ? {} : null,
      new AbortController().signal,
      id,
    )
  const first = crypto.randomUUID()
  await call(first)
  await call(first, 'https://opencode.ai/zen/go/v1')
  await call(crypto.randomUUID())
  await call(first, base, 'models')
  await call(first, 'https://opencode.ai.example/inference/go/openai/v1')
  await call(first, 'https://example.com/v1')
  await assert.rejects(call(undefined), /对话标识/)
  await assert.rejects(call(first, base, 'chat', 'direct'), /自动连接/)
  assert.equal(sent.length, 6)
  const ids = sent.map((h) => h['X-OpenCode-Session'])
  assert.match(ids[0], /^[a-f0-9]{32}$/)
  assert.notEqual(ids[0], first.replaceAll('-', ''))
  assert.notEqual(ids[0], nonce)
  assert.equal(ids[0], ids[1])
  assert.notEqual(ids[0], ids[2])
  assert.deepEqual(ids.slice(3), [undefined, undefined, undefined])
})

test('Go discovery reads context, output and image support for chat models', async (t) => {
  const data = [
    {
      id: 'demo',
      type: 'chat',
      limit: { context: 65536, output: 16384 },
      modalities: { input: ['text', 'image/png'] },
    },
    { id: 'embed', type: 'embedding' },
    { id: 'classifier', type: 'decision' },
  ]
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data }))
  assert.deepEqual(await discover({ endpoint: base, transport: 'direct' }), [
    { id: 'demo', window: 65536, output: 16384, vision: true },
  ])
  assert.equal((await discover({ endpoint: 'https://example.org/v1', transport: 'direct' })).length, 3)
})
