// Run from the complete project after npm ci and npm run build. CHROME may specify a browser.
// Uses only fresh browser contexts, in-memory fixtures and 127.0.0.1.
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
const { harness } = await import(pathToFileURL(resolve('tests/harness.mjs')))
const cases = []
function check(id, ok, detail) {
  const row = { id, pass: Boolean(ok), detail }
  cases.push(row)
  console.log(JSON.stringify(row))
}
async function probe(name, test, options = {}) {
  if (process.argv.length > 2 && !process.argv.slice(2).includes(name)) return
  try {
    await harness(async ({ page, site }) => {
      await page.goto(site + 'minimal.html')
      const info = await page.evaluate(test, options)
      for (const [label, ok, detail] of info) check(name + '-' + label, ok, detail)
      await page.evaluate(async () => {
        await (await import('./minimal.js')).agent.dispose()
      })
    })
  } catch (e) {
    check(name + '-probe', false, String(e).slice(0, 400))
  }
}
await probe('store', async () => {
  const { agent: a } = await import('./minimal.js')
  const req = (r) =>
    new Promise((res, rej) => {
      r.onsuccess = () => res(r.result)
      r.onerror = () => rej(r.error)
    })
  const db = await req(indexedDB.open('agent-workbench-v7'))
  const get = (name, id) => req(db.transaction(name).objectStore(name).get(id))
  let s = a.getState().session.id
  await a.rename('第一份')
  const after = a.getState()
  const result = [
    [
      'rename',
      after.session.title === '第一份' &&
        after.sessions.some((x) => x.id === s) &&
        !!(await get('records', s)),
      {
        title: after.session.title,
        inList: after.sessions.some((x) => x.id === s),
        onDisk: !!(await get('records', s)),
      },
    ],
  ]
  await a.switchTo()
  s = a.getState().session.id
  const orig = IDBObjectStore.prototype.put
  try {
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'index') throw new DOMException('test second put', 'QuotaExceededError')
      return orig.apply(this, args)
    }
    a.draft('说明')
    await a.flush()
  } finally {
    IDBObjectStore.prototype.put = orig
  }
  const rec = await get('records', s),
    index = await get('index', s)
  result.push([
    'atomic',
    Boolean(rec) === Boolean(index) && Boolean(a.getState().warning),
    {
      record: !!rec,
      index: !!index,
      visible: a.getState().sessions.some((x) => x.id === s),
      warning: a.getState().warning,
    },
  ])
  await a.flush()
  const saved = await get('records', s)
  result.push([
    'retry',
    saved?.draft === '说明' && !!(await get('index', s)),
    { saved: saved?.draft, warning: a.getState().warning },
  ])
  const proto = IDBObjectStore.prototype.delete
  try {
    IDBObjectStore.prototype.delete = function (...args) {
      if (this.name === 'index') throw new DOMException('test second delete', 'UnknownError')
      return proto.apply(this, args)
    }
    let err = ''
    try {
      await a.remove(s)
    } catch (e) {
      err = e.message
    }
    const record = !!(await get('records', s)),
      item = !!(await get('index', s))
    result.push([
      'remove',
      record && item && a.getState().session.id === s,
      { err, record, item, current: a.getState().session.id === s },
    ])
  } finally {
    IDBObjectStore.prototype.delete = proto
  }
  db.close()
  return result
})
await probe('lifecycle', async () => {
  const { agent: a } = await import('./minimal.js')
  const { createAgent } = await import('./sdk/index.js')
  a.draft('old value')
  await a.flush()
  const f = new File(['record'], 'delayed.csv')
  let release
  const gate = new Promise((r) => (release = r))
  f.arrayBuffer = async () => {
    await gate
    return new TextEncoder().encode('record').buffer
  }
  const pending = a.attach([f]).then(
    () => 'fulfilled',
    (e) => e.name,
  )
  // A corrected host may wait for the pending file before releasing its lock.
  const allowDrain = setTimeout(release, 2000)
  await a.dispose()
  clearTimeout(allowDrain)
  const b = await createAgent()
  b.draft('second writer')
  await b.flush()
  release()
  const outcome = await pending
  const old = a.getState(),
    curr = b.getState()
  await b.dispose()
  const c = await createAgent(),
    next = c.getState()
  await c.dispose()
  return [
    [
      'upload',
      (outcome !== 'fulfilled' || next.session.input.length === 1) && next.session.draft === 'second writer',
      {
        outcome,
        disposedInput: old.session.input.length,
        newInput: curr.session.input.length,
        diskInput: next.session.input.length,
        diskDraft: next.session.draft,
      },
    ],
  ]
})
await probe(
  'modules',
  async (code) => {
    const { agent: init } = await import('./minimal.js')
    const { createAgent } = await import('./sdk/index.js')
    await init.dispose()
    const a = await createAgent({
      modules: [{ id: 'volatile', title: '临时项目', enabled: true, text: 'module-for-this-instance' }],
    })
    const before = a.getModules().map((m) => m.id)
    await a.installMCP({ kind: 'quickjs', id: 'words', code })
    await a.dispose()
    const b = await createAgent()
    const after = b.getModules().map((m) => m.id)
    const enabled = b.getServers().map((m) => m.id)
    await b.dispose()
    return [['scope', !after.includes('volatile') && enabled.includes('words'), { before, after, enabled }]]
  },
  readFileSync('examples/example-mcp.js', 'utf8'),
)
await probe('oversize', async () => {
  const { agent: a } = await import('./minimal.js')
  const run = (cmd) => a.exec('sh', ['-c', cmd])
  await run('echo baseline > base')
  const out = await run(
    'echo valuable > user.txt; dd if=/dev/zero of=large.bin bs=1 seek=67108864 count=1 2>/dev/null; wc -c large.bin',
  )
  const before = a.getState()
  const results = [
    [
      'warning',
      !!before.warning,
      { size: out.stdout, warning: before.warning, visible: before.files.map((x) => x.name) },
    ],
  ]
  let message = ''
  try {
    await a.deleteFile('large.bin')
  } catch (e) {
    message = e.message
  }
  results.push(['delete', !a.info('large.bin'), { message, largeExists: !!a.info('large.bin') }])
  if (!a.info('large.bin')) {
    // Recreate pressure even after the deletion path is fixed.
    await run('echo fresh > user.txt; dd if=/dev/zero of=large.bin bs=1 seek=67108864 count=1 2>/dev/null')
  }
  {
    const expected = new TextDecoder().decode(a.file('user.txt').bytes)
    const p = run('sleep 15').catch((e) => e.name)
    await new Promise((r) => setTimeout(r, 180))
    await a.stop()
    await p
    const s = a.getState()
    results.push([
      'stop',
      !!a.info('user.txt') &&
        new TextDecoder().decode(a.file('user.txt').bytes) === expected &&
        (!!s.warning || !a.info('large.bin')),
      { warning: s.warning, visible: s.files.map((x) => x.name), busy: s.busy },
    ])
    const bytes = a.fileBlob('large.bin').size
    const blocked = await a.switchTo().then(
      () => false,
      () => true,
    )
    await a.deleteFile('large.bin')
    await a.flush()
    await a.restart()
    const kept = (await run('cat user.txt')).stdout
    results.push([
      'cleanup',
      bytes === 67108865 && blocked && !a.getState().warning && kept === expected,
      { bytes, blocked, kept },
    ])
  }
  return results
})
await probe('tree', async () => {
  const { agent: a } = await import('./minimal.js')
  const run = async (cmd) => (await a.exec('sh', ['-ec', cmd])).stdout.trim()
  await run('echo original > data.txt')
  const saved = await a.createSnapshot('QA')
  await run('echo later > data.txt')
  const prev = a.getState().session.id
  const req = (r) =>
    new Promise((res, rej) => {
      r.onsuccess = () => res(r.result)
      r.onerror = () => rej(r.error)
    })
  const db = await req(indexedDB.open('agent-workbench-snapshots'))
  const st = db.transaction('payload', 'readwrite').objectStore('payload')
  const p = await req(st.get(saved.id))
  const node = p.trees.workspace.root.children.get('data.txt')
  node.data[0] = 88
  await req(st.put(p, saved.id))
  db.close()
  let err = ''
  try {
    await a.restoreSnapshot(saved.id)
  } catch (e) {
    err = e.message
  }
  const actual = new TextDecoder().decode(a.file('data.txt').bytes).trim()
  const read = await run('cat data.txt')
  const same = prev === a.getState().session.id
  return [['integrity', err && same && actual === 'later', { err, same, host: actual, linux: read }]]
})
await probe('restore', async () => {
  const { agent: a } = await import('./minimal.js')
  const run = async (cmd) => (await a.exec('sh', ['-ec', cmd])).stdout.trim()
  await run('echo original > data.txt')
  const saved = await a.createSnapshot('QA')
  await run('echo later > data.txt')
  const prev = a.getState().session.id
  const proto = Storage.prototype.setItem
  let err = ''
  try {
    Storage.prototype.setItem = function (k, v) {
      if (k === 'wb-current' && v !== prev) throw new DOMException('test marker', 'QuotaExceededError')
      return proto.call(this, k, v)
    }
    await a.restoreSnapshot(saved.id)
  } catch (e) {
    err = e.message
  } finally {
    Storage.prototype.setItem = proto
  }
  const req = (r) =>
    new Promise((res, rej) => {
      r.onsuccess = () => res(r.result)
      r.onerror = () => rej(r.error)
    })
  const db = await req(indexedDB.open('agent-workbench-v7'))
  const rows = await req(db.transaction('index').objectStore('index').getAll())
  db.close()
  const same = prev === a.getState().session.id
  const current = await run('cat data.txt')
  return [
    [
      'commit',
      rows.length === a.getState().sessions.length &&
        (err ? same && current === 'later' : !same && current === 'original'),
      {
        err,
        same,
        current,
        onDisk: rows.length,
        visible: a.getState().sessions.length,
        titles: rows.map((r) => r.title),
      },
    ],
  ]
})
if (process.argv.length <= 2 || process.argv.slice(2).includes('model')) {
  const server = createServer(async (req, res) => {
    let raw = ''
    req.setEncoding('utf8')
    for await (const chunk of req) raw += chunk
    const request = JSON.parse(raw)
    const latest = request.messages.at(-1).content
    const msg = Array.isArray(latest) ? latest[0].text : latest
    const event = (delta, finish_reason = null) =>
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'model-qa',
            object: 'chat.completion.chunk',
            model: 'fixture',
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          '\n\n',
      )
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    event({ role: 'assistant' })
    if (msg === 'partial') {
      event({ content: 'partial-reply' })
      res.end()
      return
    }
    if (msg === 'truncated') {
      event({ content: 'part-too-long' })
      event({}, 'length')
      res.end('data: [DONE]\n\n')
      return
    }
    if (msg === 'abnormal') {
      event({ content: 'some-output' })
      setTimeout(() => res.destroy(), 80)
      return
    }
    if (msg === 'empty') {
      event({}, 'stop')
      res.end('data: [DONE]\n\n')
      return
    }
    if (msg === 'recheck') {
      const result = JSON.stringify(request.messages).match(/partial-reply|some-output|part-too-long/g)
      event({ content: result ? 'carried: ' + result.join(',') : 'clean' })
    } else if (msg.startsWith('vision')) {
      event({
        content:
          'image-count=' + (Array.isArray(latest) ? latest.filter((x) => x.type === 'image_url').length : 0),
      })
    } else {
      event({ content: 'ok' })
    }
    event({}, 'stop')
    res.end('data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await probe(
      'model',
      async (port) => {
        const { agent: a } = await import('./minimal.js')
        const options = { endpoint: 'http://127.0.0.1:' + port + '/v1', model: 'fixture', vision: true }
        await a.configure(options)
        const results = []
        const send = async (s, files = []) => {
          try {
            const res = await a.send(s, { files })
            return { ok: true, text: res.text, status: res.status }
          } catch (e) {
            return { ok: false, error: e.message, status: e.messageRecord?.status }
          }
        }
        const normal = await send('hello')
        results.push(['normal', normal.text === 'ok', normal])
        for (const s of ['partial', 'abnormal', 'empty', 'truncated']) {
          const r = await send(s)
          results.push([s, !r.ok && r.status === 'error', r])
        }
        const recheck = await send('recheck')
        results.push(['resume', recheck.text === 'clean', recheck])
        const png = Uint8Array.from(
          atob(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l5sAAAAASUVORK5CYII=',
          ),
          (c) => c.charCodeAt(0),
        )
        for (const [id, name] of [
          ['normal', '附件.png'],
          ['quote', '草稿"1".png'],
          ['long', '样'.repeat(90) + '.png'],
        ]) {
          const file = new File([png], name, { type: 'image/png' })
          const r = await send('vision', [file])
          results.push(['image-' + id, r.text === 'image-count=1', r])
        }
        const current = a.getState().session.id
        await a.switchTo()
        await a.switchTo(current)
        const follow = await send('hello')
        results.push(['after-reload', follow.text === 'ok', follow])
        return results
      },
      server.address().port,
    )
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
if (process.argv.length <= 2 || process.argv.slice(2).includes('mapping')) {
  const { gzipSync } = await import('node:zlib')
  const plain = Buffer.from(JSON.stringify({ value: 'hello-world'.repeat(4096) }))
  const gz = gzipSync(plain)
  const source = createServer((req, res) => {
    const compressed = req.url === '/compressed'
    const body = compressed ? gz : plain
    res.writeHead(200, {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'content-length': body.length,
      ...(compressed ? { 'content-encoding': 'gzip' } : {}),
    })
    res.end(body)
  })
  source.listen(0, '127.0.0.1')
  await once(source, 'listening')
  try {
    await probe(
      'mapping',
      async ({ url, expected, compressed }) => {
        const { agent: a } = await import('./minimal.js')
        await a.setFetchRoutes({
          'data.example': url,
          'callback.example': (req) => fetch(url + new URL(req.url).pathname),
        })
        const result = []
        for (const [key, hostname, path] of [
          ['plain', 'data.example', 'plain'],
          ['gzip', 'data.example', 'compressed'],
          ['callback', 'callback.example', 'compressed'],
        ]) {
          const r = await a.exec('sh', [
            '-c',
            'wget -qT 4 -O /tmp/records.json http://' +
              hostname +
              '/' +
              path +
              '; code=$?; wc -c < /tmp/records.json; jq -e .value /tmp/records.json >/dev/null 2>&1; echo "$code $?"',
          ])
          const [actual, code, valid] = r.stdout.trim().split(/\s+/).map(Number)
          result.push([
            key,
            actual === expected && code === 0 && valid === 0,
            { expected, compressed, actual, code, jq: valid, err: r.stderr.slice(-140) },
          ])
        }
        return result
      },
      { url: 'http://127.0.0.1:' + source.address().port, expected: plain.length, compressed: gz.length },
    )
  } finally {
    source.closeAllConnections()
    source.close()
  }
}
await probe('names', async () => {
  const { agent: a } = await import('./minimal.js')
  const cases = []
  for (const [id, name] of [
    ['small', '普通.txt'],
    ['long', '中'.repeat(90) + '.txt'],
    ['extension', 'a'.repeat(109) + '.png'],
  ]) {
    await a.attach([new File(['red'], name)])
    const added = a.getState().session.input.at(-1).name
    const out = await a.exec('cat', ['/input/' + added])
    cases.push([
      id,
      out.stdout === 'red' && added.endsWith(name.slice(-4)),
      {
        hostLength: added.length,
        utf8: new TextEncoder().encode(added).length,
        extension: added.slice(-4),
        guest: out.stdout,
        exit: out.exitCode,
        reason: out.stderr.slice(-52),
      },
    ])
  }
  return cases
})
await probe('boot', async () => {
  const { agent: a } = await import('./minimal.js')
  const { createAgent } = await import('./sdk/index.js')
  await a.dispose()
  const b = await createAgent({
    model: { endpoint: 'http://127.0.0.1:8080/v1', model: 'fixture', instructions: '仅本次提供' },
  })
  let refused = false
  try {
    await b.setModules([])
  } catch {
    refused = true
  }
  await b.dispose()
  let err = ''
  try {
    const c = await createAgent()
    await c.dispose()
  } catch (e) {
    err = e.message
  }
  return [['reopen', !err, { refused, err }]]
})
if (process.argv.length <= 2 || process.argv.slice(2).includes('ui')) {
  const calls = []
  const server = createServer(async (req, res) => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ data: [{ id: 'auditor' }] }))
    }
    let raw = ''
    req.setEncoding('utf8')
    for await (const buf of req) raw += buf
    const r = JSON.parse(raw),
      latest = r.messages.at(-1)
    calls.push(latest)
    if (calls.length === 1) {
      res.writeHead(400)
      return res.end()
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const write = (delta, finish_reason = null) =>
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'ui-review',
            object: 'chat.completion.chunk',
            model: 'auditor',
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          '\n\n',
      )
    write({ role: 'assistant' })
    const path = latest.role === 'user' && latest.content.match(/\/input\/[^"\n]+\.txt/)?.[0]
    if (path) {
      write({
        tool_calls: [
          {
            index: 0,
            id: 'read_1',
            type: 'function',
            function: { name: 'read', arguments: JSON.stringify({ path }) },
          },
        ],
      })
      write({}, 'tool_calls')
    } else {
      write({ content: latest.role === 'tool' ? 'read: ' + latest.content : 'ok' })
      write({}, 'stop')
    }
    res.end('data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await harness(async ({ page, start, configure, send, btn }) => {
      await start()
      const draft = '请保留这个编辑到一半的草稿'
      const input = page.getByLabel('消息', { exact: true })
      await input.fill(draft)
      await btn('画一组图表').click()
      const template = await input.inputValue()
      check('ui-template', template.includes(draft), { retained: template.includes(draft) })
      await input.fill('')
      await configure('http://127.0.0.1:' + server.address().port + '/v1', 'auditor')
      async function add(text) {
        await page
          .locator('input[type=file]')
          .setInputFiles({ name: 'source.txt', mimeType: 'text/plain', buffer: Buffer.from(text) })
        await page.locator('.chips').waitFor()
        await btn('发送').waitFor()
      }
      await add('VERSION-A-old')
      await send('请读取最初的附件 A')
      await btn('重新发送').waitFor({ timeout: 60000 })
      await page.getByTitle('打开文件').click()
      await btn('删除 source.txt').click()
      await btn('确认删除').click()
      await btn('删除 source.txt').waitFor({ state: 'hidden' })
      await add('VERSION-B-new')
      await btn('取消引用').click()
      await btn('关闭工作区').click()
      const reference = page.locator('.userMsg button').first()
      if ((await reference.isVisible()) && (await reference.isEnabled())) await reference.click()
      const preview = page.locator('.previewPane .source')
      await preview.waitFor({ timeout: 2400 }).catch(() => {})
      const shown = await preview.allInnerTexts()
      check('ui-reference', !shown.includes('VERSION-B-new'), { shown })
      if (await btn('关闭工作区').isVisible()) await btn('关闭工作区').click()
      await input.fill(draft)
      if ((await btn('重新发送').isVisible()) && (await btn('重新发送').isEnabled()))
        await btn('重新发送').click()
      await btn('发送').waitFor({ timeout: 60000 })
      const returned = calls.filter((m) => m.role === 'tool').map((m) => m.content)
      check('ui-retry', !returned.includes('VERSION-B-new'), { requests: calls.length, returned })
      check('ui-draft', (await input.inputValue()) === draft, {
        retained: (await input.inputValue()) === draft,
      })
    })
  } catch (e) {
    check('ui-probe', false, String(e).slice(0, 350))
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
if (process.argv.length <= 2 || process.argv.slice(2).includes('chart')) {
  try {
    await harness(async ({ page, site }) => {
      await page.goto(site + 'minimal.html')
      await page.evaluate(async () => {
        const { agent: a } = await import('./minimal.js')
        a.draft('ready')
        await a.flush()
        const id = a.getState().session.id
        await a.dispose()
        const req = (r) =>
          new Promise((res, rej) => {
            r.onsuccess = () => res(r.result)
            r.onerror = () => rej(r.error)
          })
        const db = await req(indexedDB.open('agent-workbench-v7'))
        const tx = db.transaction('records', 'readwrite')
        const s = tx.objectStore('records')
        const record = await req(s.get(id))
        for (let i = 0; i < 3; i++) {
          const data = {
            values: [
              { x: 'a', y: 2 },
              { x: 'b', y: 3 },
            ],
          }
          const spec = {
            data,
            mark: 'bar',
            encoding: { x: { field: 'x', type: 'nominal' }, y: { field: 'y', type: 'quantitative' } },
          }
          const part = {
            kind: 'report',
            spec: {
              root: 'root',
              elements: {
                root: { type: 'Report', props: { title: 'Example ' + i }, children: ['part0'] },
                part0: { type: 'chart', props: { type: 'chart', spec }, children: [] },
              },
            },
          }
          record.messages.push(
            { role: 'user', text: 'map', attached: [] },
            {
              role: 'assistant',
              model: 'qa',
              parts: [part],
              steps: [],
              status: 'done',
              started: Date.now(),
              compact: false,
            },
          )
        }
        await req(s.put(record, id))
        await new Promise((res, rej) => {
          tx.oncomplete = res
          tx.onabort = rej
        })
        db.close()
      })
      await page.addInitScript(() => {
        const f = HTMLCanvasElement.prototype.toDataURL
        window.renderCount = 0
        HTMLCanvasElement.prototype.toDataURL = function (...args) {
          window.renderCount++
          return f.apply(this, args)
        }
      })
      await page.goto(site)
      await page.locator('.plot img').nth(2).waitFor()
      await page.waitForTimeout(1200)
      const begin = await page.evaluate(() => window.renderCount)
      await page.getByLabel('消息', { exact: true }).fill('ready!')
      await page.waitForTimeout(1500)
      const end = await page.evaluate(() => window.renderCount)
      check('chart-refresh', begin === end, { plots: 3, begin, end, newExports: end - begin })
    })
  } catch (e) {
    check('chart-probe', false, String(e).slice(0, 360))
  }
}
await probe('ready', async () => {
  const { agent: a } = await import('./minimal.js')
  const { AgentHost } = await import('./sdk/index.js')
  await a.configure({ model: 'last-local', endpoint: 'http://127.0.0.1:8080/v1' })
  await a.dispose()
  const observed = []
  const b = new AgentHost({
    model: { model: 'active-host', endpoint: 'http://127.0.0.1:8081/v1' },
    fetchRoutes: { 'host.example': () => new Response('ok') },
  })
  b.subscribe(() => {
    const s = b.getState()
    if (s.ready && !s.locked) observed.push([s.model.model, s.fetchRoutes.join(',')])
  })
  await b.open()
  const initial = observed.slice()
  await b.dispose()
  return [
    [
      'published',
      initial.length > 0 && initial.every(([id, r]) => id === 'active-host' && r === 'host.example'),
      initial,
    ],
  ]
})
if (!cases.length) throw Error('No matching cases')
const failed = cases.filter((r) => !r.pass)
console.log(
  JSON.stringify({ total: cases.length, passed: cases.length - failed.length, failed: failed.length }),
)
if (failed.length) process.exitCode = 1
