// Usage from the new, fully extracted project after npm ci:
// node tests/upgrade.mjs /path/to/extracted/Agent-Workbench-0.9.0
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(pathToFileURL(resolve('package.json')))
const { chromium } = require('playwright')
const previous = resolve(process.argv[2]),
  current = process.env.WB_HOME || process.cwd()
const expectChanged = process.argv.includes('--changed-stamp')
assert.notEqual(previous, current)
const messages = []
const server = createServer(async (req, res) => {
  let raw = ''
  req.setEncoding('utf8')
  for await (const buf of req) raw += buf
  const request = JSON.parse(raw)
  messages.push(request.messages)
  const send = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'migrate',
          object: 'chat.completion.chunk',
          model: 'test',
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  send({ role: 'assistant' })
  send({ content: messages.length === 1 ? 'old-answer' : 'new-answer' })
  send({}, 'stop')
  res.end('data: [DONE]\n\n')
})
let app, browser
async function start(dir, port = '0') {
  const name = process.platform === 'win32' ? 'workbench.exe' : 'workbench-linux'
  app = spawn(resolve(dir, name), ['-port', String(port)], { cwd: dir })
  const home = (await once(app.stdout, 'data'))[0].toString().match(/http:\S+/)[0]
  return home
}
async function stop() {
  if (!app) return
  const q = app
  app = null
  if (q.exitCode === null && q.signalCode === null) {
    const end = once(q, 'exit')
    q.kill()
    await end
  }
}
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1'
  const home = await start(previous)
  browser = await chromium.launch({
    executablePath: process.env.CHROME || undefined,
    args: ['--disable-gpu', '--disable-dev-shm-usage'],
  })
  const ctx = await browser.newContext(),
    first = await ctx.newPage()
  await first.goto(home + 'minimal.html')
  const old = await first.evaluate(async (endpoint) => {
    const { agent: a } = await import('./minimal.js')
    await a.configure({ model: 'test', endpoint, output: 1500, window: 12288 })
    await a.setModules([
      ...a.getModules(),
      { id: 'custom', title: 'QA', enabled: true, text: 'QA fixed example' },
    ])
    await a.attach([new File(['old input'], '会话.txt')])
    await a.exec('sh', ['-ec', 'mkdir sub; echo old-data >sub/old.txt'])
    const reply = await a.send('from-old')
    await a.rename('迁移案例')
    a.draft('旧草稿')
    await a.setFetchRoutes?.({ 'source.example': () => new Response('QA') })
    await a.exec('sh', ['-ec', 'echo saved > /tmp/legacy'])
    const snap = await a.createSnapshot?.('旧版环境')
    await a.flush()
    const id = a.getState().session.id
    await a.dispose()
    return { id, answer: reply.text, snap }
  }, endpoint)
  assert.equal(old.answer, 'old-answer')
  await first.close()
  await stop()
  const home2 = await start(current, new URL(home).port)
  assert.equal(home, home2)
  const second = await ctx.newPage()
  await second.goto(home + 'minimal.html')
  const result = await second.evaluate(
    async ({ expectedId, expectChanged }) => {
      const { agent: a } = await import('./minimal.js')
      const s = a.getState()
      const r = {
        id: s.session.id,
        title: s.session.title,
        draft: s.session.draft,
        model: s.model.model,
        window: s.model.window,
        source: new TextDecoder().decode(a.file('/input/会话.txt').bytes),
        fromShell: (await a.exec('cat', ['/workspace/sub/old.txt'])).stdout.trim(),
        context: s.session.hasContext,
        module: a.getModules().some((m) => m.id === 'custom'),
        network: a.getNetwork().mode,
        routes: a.getFetchRoutes(),
      }
      const reply = await a.send('from-new')
      r.answer = reply.text
      const snap = await a.createSnapshot('迁移后')
      const branch = await a.restoreSnapshot(snap.id)
      r.snapshot =
        branch !== r.id && (await a.exec('cat', ['/workspace/sub/old.txt'])).stdout.trim() === 'old-data'
      const legacy = (await a.listSnapshots()).find((x) => x.id === expectedId)
      if (expectChanged && (!expectedId || !legacy)) throw Error('previous snapshot missing')
      if (legacy) {
        expectChanged ||= legacy.filesOnly
        if (!legacy.compatible) throw Error('previous snapshot is unreadable')
        if (expectChanged) {
          if (!legacy.legacy && !legacy.filesOnly) throw Error('unexpected legacy metadata')
          const failure = await a.restoreSnapshot(legacy.id).then(
            () => '',
            (e) => e.message,
          )
          if (!failure.includes('仅恢复对话和文件') || a.getState().session.id !== branch)
            throw Error('missing recovery option: ' + failure)
        }
        const id = await a.restoreSnapshot(legacy.id, { sessionOnly: expectChanged })
        if (id === legacy.sessionId || a.getState().session.draft !== '旧草稿')
          throw Error('legacy id or draft')
        const check = await a.exec('sh', [
          '-ec',
          (expectChanged ? 'test ! -e /tmp/legacy;' : 'cat /tmp/legacy;') +
            'cat /workspace/sub/old.txt /input/会话.txt',
        ])
        if (check.exitCode || check.stdout !== (expectChanged ? '' : 'saved\n') + 'old-data\nold input')
          throw Error('legacy state lost')
        if (a.getNetwork().mode !== 'off' || a.getFetchRoutes().length) throw Error('authorization persisted')
        const restored = await a.send('resumed-old-machine')
        if (restored.text !== 'new-answer') throw Error('no response after upgrade')
        const copy = await a.createSnapshot('新版环境')
        if (copy.legacy || !copy.compatible) throw Error('wrong format')
        await a.restoreSnapshot(legacy.id, { sessionOnly: true })
        const files = await a.exec('sh', [
          '-ec',
          'test ! -e /tmp/legacy;cat /workspace/sub/old.txt /input/会话.txt',
        ])
        if (files.stdout !== 'old-data\nold input' || !a.getState().session.hasContext)
          throw Error('session restore')
        r.legacy = legacy.id
      }
      await a.dispose()
      return r
    },
    { expectedId: old.snap?.id, expectChanged },
  )
  assert.deepEqual(result, {
    id: old.id,
    title: '迁移案例',
    draft: '旧草稿',
    model: 'test',
    window: 12288,
    source: 'old input',
    fromShell: 'old-data',
    context: true,
    module: true,
    network: 'off',
    routes: [],
    answer: 'new-answer',
    snapshot: true,
    ...(old.snap ? { legacy: old.snap.id } : {}),
  })
  assert.equal(messages.length, old.snap ? 3 : 2)
  if (old.snap) {
    assert(messages[2].some((m) => m.role === 'assistant' && m.content === 'old-answer'))
    assert(!messages[2].some((m) => m.role === 'user' && m.content === 'from-new'))
    console.log('PASS legacy restoration follows runtime compatibility, original session and files intact')
  }
  assert(messages[1].some((m) => m.role === 'assistant' && m.content === 'old-answer'))
  assert(messages[1].some((m) => m.role === 'system' && m.content.includes('QA fixed example')))
  console.log(
    'PASS same origin upgrade, session identity, title, draft, model, custom module, input, nested file, history on wire and new snapshot restore',
  )
} finally {
  await browser?.close()
  await stop()
  server.closeAllConnections()
  server.close()
}
