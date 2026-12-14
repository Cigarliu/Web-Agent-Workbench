import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryFs } from 'unkernel/web'
import { Channel, record } from '../core/rpc.js'
import {
  limits,
  normalize,
  safeSettings,
  readRequest,
  wireBody,
  endpoint,
  modelError,
} from '../core/provider.js'
import { fileAt, loadFs, snapshot, uniqueName, inspectFile, paths } from '../core/files.js'
import { fresh, recover } from '../core/storage.js'
import { toRender, checkedChart } from '../core/visual.js'
import { toolsFor } from '../core/harness.js'
const bytes = (s) => new TextEncoder().encode(s)
const model = normalize({ model: ' qwen-test ', key: 'temporary', extra: '{"temperature":0.3}' })
test('Every file stays visible while checkpointing is paused above 4000 entries', () => {
  const fs = new MemoryFs()
  for (let i = 0; i <= 4000; i++) fs.writeFile('/' + i, bytes('x'))
  assert.throws(() => snapshot(fs), /4000/)
  assert.equal(paths(fs).length, 4001)
  assert.equal(fileAt({ workspace: fs }, '4000').bytes[0], 120)
  fs.rm('/4000')
  assert.equal(snapshot(fs).length, 4000)
})
test('A repeated long Unicode name fits a Linux filename including its duplicate suffix and extension', () => {
  const raw = '坐标🌊'.repeat(90) + '.bin'
  const first = uniqueName(raw, [])
  const second = uniqueName(raw, [first])
  assert(first.endsWith('.bin'))
  assert(second.endsWith(' (2).bin'))
  assert([first, second].every((n) => n.isWellFormed() && bytes(n).length <= 255))
})
test('Explain native stream failures without losing the error code or a provider diagnostic', () => {
  assert.match(modelError('transport error -104'), /断开.*-104.*核对/)
  assert.match(modelError('transport error -110'), /超时.*-110.*核对/)
  assert.equal(modelError('HTTP 401'), 'HTTP 401')
})
test('API base normalization and destination controls', () => {
  assert.equal(endpoint('https://example.test/v1/models/'), 'https://example.test/v1')
  assert.equal(endpoint('http://127.0.0.1:8000/chat/completions'), 'http://127.0.0.1:8000/v1')
  for (const bad of [
    'https://user:x@host',
    'https://host/api?k=t',
    'file:///local',
    'ftp://x',
    'http://host/#x',
  ])
    assert.throws(() => endpoint(bad))
  assert.throws(() => normalize({ ...model, extra: '{"messages":[]}' }))
  assert.throws(() => normalize({ ...model, extra: '{"model":"test"}' }))
  assert.throws(() => normalize({ ...model, extra: '{"stream":false}' }))
})
test('Do not persist the API key or extra JSON in the settings record', () => {
  const safe = safeSettings(model)
  assert.equal(safe.model, 'qwen-test')
  assert.equal(safe.key, undefined)
  assert.equal(safe.needsKey, true)
  assert.equal(safe.extra, undefined)
  assert.equal(model.key, 'temporary')
})
test('Compaction fits within the actual window', () => {
  const l = limits({ ...model, window: 524288, output: 131072 })
  assert(l.reserve > 131072 && l.keep < l.threshold)
  assert.deepEqual(limits({ ...model, window: 8192, output: 3000, reserve: 3200, keep: 1010 }), {
    window: 8192,
    output: 3000,
    reserve: 3200,
    keep: 1010,
    threshold: 4992,
  })
  for (const v of [
    { output: 0 },
    { output: 70000 },
    { reserve: 20 },
    { keep: 59999 },
    { window: 100 },
    { keep: -2 },
  ])
    assert.throws(() => limits({ ...model, ...v }))
})
test('Model alias, output limit, Qwen thinking, explicit image references only', () => {
  const image = { path: '/input/1.png', url: 'data:image/png;base64,dGVzdA==' }
  const p = { ...model, thinking: 'off', vision: true }
  const r = {
    model: 'foreign',
    messages: [{ role: 'user', content: 'other' }],
    max_tokens: 65536,
    headers: ['x'],
  }
  const body = wireBody(p, r, [image])
  assert.equal(body.model, 'qwen-test')
  assert.equal(body.max_completion_tokens, 4096)
  assert.equal(body.temperature, 0.3)
  assert(!body.headers && body.stream && !body.chat_template_kwargs.enable_thinking)
  assert.equal(body.messages[0].content, 'other')
  r.messages.push({ role: 'user', content: image.path })
  const pictured = wireBody({ ...p, thinking: 'high' }, r, [image])
  assert.equal(pictured.reasoning_effort, 'high')
  assert.equal(pictured.messages.at(-1).content[1].image_url.url, image.url)
})
function stream(buffer) {
  return new ReadableStream({
    start(c) {
      for (const b of buffer) c.enqueue(Uint8Array.of(b))
      c.close()
    },
  })
}
test('HTTP framing counts UTF-8 bytes across buffer boundaries and rejects other paths', async () => {
  const body = JSON.stringify({ question: '你好吗😊' })
  const text =
    'POST /v1/chat/completions HTTP/1.1\r\nContent-Length: ' + bytes(body).length + '\r\n\r\n' + body
  assert.equal((await readRequest(stream(bytes(text)))).question, '你好吗😊')
  for (const bad of [
    text.slice(0, -1),
    text.replace('POST', 'GET'),
    text.replace('chat/completions', 'models'),
    text.replace('Content-Length', 'No-Length'),
  ])
    await assert.rejects(readRequest(stream(bytes(bad))))
})
test('RPC replies are matched by id and UTF-8 events survive fragmentation', async () => {
  const pipe = new TransformStream(),
    events = []
  const chan = new Channel(
    { stdin: new WritableStream(), stdout: pipe.readable },
    (e) => events.push(e),
    () => {},
  )
  const w = pipe.writable.getWriter()
  const a = chan.request('first'),
    b = chan.request('second')
  for (const n of bytes(
    '{"type":"event","label":"模型"}\n{"type":"response","id":2,"success":true,"data":"b"}\n{"type":"response","id":1,"success":true,"data":"a"}\n',
  ))
    await w.write(Uint8Array.of(n))
  assert.deepEqual(await Promise.all([a, b]), ['a', 'b'])
  assert.equal(events[0].label, '模型')
  const pending = chan.request('closed')
  const check = assert.rejects(pending)
  await w.close()
  await check
})
test('Retry clears only the current partial message and preserves tool failure', () => {
  const m = { parts: [{ kind: 'text', text: 'prior' }], steps: [] }
  record(m, { type: 'message_start' })
  record(m, { type: 'message_update', delta: { type: 'text', text: 'partial' } })
  record(m, { type: 'message_update', delta: { type: 'tool_args', text: '{"path":' } })
  assert.equal(m.streamKind, 'tool_args')
  record(m, { type: 'message_reset' })
  assert.equal(m.streamKind, undefined)
  record(m, { type: 'tool_execution_start', tool_name: 'read', tool_call_id: 'x' })
  record(m, { type: 'tool_execution_end', tool_call_id: 'x', is_error: true, result: 'missing' })
  assert.deepEqual(m.parts, [{ kind: 'text', text: 'prior' }])
  assert.equal(m.steps[0].ok, false)
})
test('Interrupted turns are marked. Original history is preserved.', () => {
  const a = fresh(),
    b = fresh()
  assert.notEqual(a.id, b.id)
  a.messages.push({ status: 'running' })
  a.history.push({ name: 'last.jsonl', bytes: bytes('{}') })
  assert.equal(recover(a).messages[0].status, 'interrupted')
  assert.equal(a.history.length, 1)
  assert.equal(b.history.length, 0)
})
test('Restore nested files and executable permissions. Validate roots and sizes.', async () => {
  const fs = new MemoryFs()
  fs.writeFile('/dir/例子.js', bytes('print(1)'), { mode: 0o755 })
  const workspace = loadFs(new MemoryFs(), snapshot(fs))
  assert.equal(workspace.stat('/dir/例子.js').mode & 0o777, 0o755)
  const file = fileAt({ workspace }, 'dir/例子.js')
  assert.equal((await inspectFile(file)).text, 'print(1)')
  for (const path of [
    '/etc/passwd',
    '/workspace/../etc',
    '/workspace//dir/例子.js',
    './../a',
    '/history/secret',
  ])
    assert.throws(() => fileAt({ workspace }, path))
  assert.throws(() => fileAt({ workspace }, 'dir/例子.js', 2))
  assert.equal(uniqueName('a.csv', ['a.csv']), 'a (2).csv')
  assert.equal(uniqueName('..', []), 'attachment')
  await assert.rejects(inspectFile({ name: 'a.dat', bytes: Uint8Array.of(0, 1) }))
})
const spec = {
  data: { values: [{ x: 4 }, { x: 8 }] },
  layer: [{ mark: 'bar' }, { mark: { type: 'point' } }],
  encoding: { x: { field: 'x', type: 'quantitative' } },
}
test('Compose a real catalog tree and reject invalid row widths', () => {
  const t = toRender({
    title: '报告',
    blocks: [
      { type: 'metric', label: '值', value: 4 },
      { type: 'chart', spec },
    ],
  })
  assert.equal(t.elements.root.children.length, 2)
  assert.equal(t.elements.part1.props.spec.layer.length, 2)
  assert.throws(() => toRender({ title: '错', blocks: [{ type: 'table', columns: ['x'], rows: [[1, 2]] }] }))
})
test('Static charts reject external data, scripts and unbounded subjects', () => {
  for (const s of [
    { data: { url: 'https://example.test/file' } },
    { transform: [{ calculate: '2+3' }] },
    { layer: [{ mark: 'image' }] },
    { width: 90000 },
    { encoding: { x: { field: 'prototype' } } },
    { data: { values: new Array(2001).fill({ x: 1 }) } },
  ])
    assert.throws(() => checkedChart({ ...spec, ...s }))
})
test('MCP report returns success only after publication', async () => {
  const tool = toolsFor({
    publish: async () => {
      throw Error('refused')
    },
  }).find((t) => t.name === 'present')
  await assert.rejects(tool.run({ title: '报告', blocks: [{ type: 'text', body: 'ok' }] }), /refused/)
})

test('Redundant inline JSON format is accepted without broadening the data source boundary', () => {
  for (const format of ['json', { type: 'json' }]) {
    const input = { ...spec, data: { ...spec.data, format } }
    assert.deepEqual(checkedChart(input).data, spec.data)
    assert.equal(input.data.format, format)
  }
  assert.throws(() => checkedChart({ ...spec, data: { ...spec.data, format: 'csv' } }))
  assert.throws(() =>
    checkedChart({ ...spec, data: { ...spec.data, format: 'json', url: 'https://example.test/data' } }),
  )
})

import { composePrompt, defaultModules, validateModules } from '../core/prompts.js'
import { networkOptions } from '../core/network.js'
import { definition, extensionTools } from '../core/extensions.js'
test('Ordered prompt modules report only the network policy and keep user text isolated', () => {
  const [a, b] = defaultModules()
  const rows = [
    { ...b, text: 'policy={{network}}' },
    { ...a, text: 'disabled', enabled: false },
  ]
  assert.equal(composePrompt(rows, { mode: 'off' }, 'custom'), 'policy=无外网\n\ncustom')
  assert.throws(() => validateModules([a, a]), /重复/)
  assert.throws(() => composePrompt([]), /非空/)
  assert(
    !composePrompt(defaultModules(), { mode: 'wisp', url: 'wss://private.test/' }).includes('private.test'),
  )
})
test('Endpoint, network and tool composition guards', () => {
  assert.deepEqual(networkOptions(), { mode: 'off' })
  assert.deepEqual(networkOptions({ mode: 'local', targets: ['A.Example:80', 'a.example:80'] }), {
    mode: 'local',
    targets: ['a.example:80'],
  })
  assert.throws(() => networkOptions({ mode: 'local', targets: ['192.168.0.1:99999'] }))
  assert.throws(() => definition({ id: 'sample', kind: 'http', url: 'https://example.org/mcp?k=secret' }))
  const spec = { name: 'echo', description: 'echo', inputSchema: { type: 'object' }, run: () => 1 }
  assert.throws(() => extensionTools([], null, [spec, spec]), /重名/)
  assert.throws(() => extensionTools([], null, [{ ...spec, name: 'quickjs' }]), /重名/)
  assert.equal(toolsFor({ online: false })[0].network, false)
  assert.equal(toolsFor({ online: true })[0].network, true)
})
test('Aborted host tools cannot run or surface a late result', async () => {
  const controller = new AbortController()
  let count = 0
  const [tool] = extensionTools(
    [],
    null,
    [
      {
        name: 'noop',
        inputSchema: { type: 'object' },
        run: () => {
          count++
          controller.abort()
          return 1
        },
      },
    ],
    () => controller.signal,
  )
  await assert.rejects(tool.call({}), { name: 'AbortError' })
  await assert.rejects(tool.call({}), { name: 'AbortError' })
  assert.equal(count, 1)
})

import { makeRoutes } from '../core/routes.js'
test('Only allow explicit guest host names and safe credential-free route bases', () => {
  const cb = (req) => Response.json({ method: req.method })
  const table = makeRoutes({ 'Example.Internal': cb, 'static.test': 'https://example.org/path/' })
  assert.equal(table['example.internal'], cb)
  assert.equal(table['static.test'], 'https://example.org/path')
  assert(Object.isFrozen(table))
  for (const key of [
    '',
    'localhost',
    '127.0.0.1',
    'invalid:8080',
    'host/dir',
    '*.example.org',
    ' bad name',
    'evil..test',
  ]) {
    assert.throws(() => makeRoutes({ [key]: cb }))
  }
  for (const url of [
    'file:///tmp',
    'https://user:password@example.org/',
    'https://example.org?token=key',
    'http://example.com',
    'https://example.org/path#frag',
  ]) {
    assert.throws(() => makeRoutes({ 'example.internal': url }))
  }
  assert.throws(() => makeRoutes({ 'X.test': cb, 'x.test': cb }))
  assert.throws(() =>
    makeRoutes(Object.fromEntries(Array.from({ length: 255 }, (_, i) => ['h' + i + '.test', cb]))),
  )
})
test('Mounted tree cloning preserves inode ids and stale-file detection independently', () => {
  const source = new MemoryFs()
  source.writeFile('/one', 'abc')
  source.rm('/one')
  source.writeFile('/two/sub', '123')
  source.symlink('/link', 'two/sub')
  const state = source.exportTree()
  const saved = MemoryFs.fromTree(state)
  source.writeFile('/two/sub', '456')
  assert.equal(new TextDecoder().decode(saved.readFile('/two/sub')), '123')
  assert.equal(saved.readlink('/link'), 'two/sub')
  assert.equal(saved.stat('/two/sub').ino, source.stat('/two/sub').ino)
  assert(!Object.is(saved.stat('/two/sub').version, source.stat('/two/sub').version))
  saved.writeFile('/new', 'ok')
  assert.notEqual(saved.stat('/new').ino, saved.stat('/link').ino)
})
