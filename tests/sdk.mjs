import { harness } from './harness.mjs'
import { version as sdkVersion } from '../core/build.js'
import { once } from 'node:events'
import http from 'node:http'
import dgram from 'node:dgram'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const code = readFileSync(new URL('../examples/example-mcp.js', import.meta.url), 'utf8')
const clients = [],
  calls = [],
  methods = []
let seq = 0,
  served = 0,
  udpHits = 0,
  version = 1
const tcp = http.createServer(async (req, res) => {
  if (req.url === '/tcp') {
    served++
    res.setHeader('Content-Type', 'text/plain')
    res.end('Alpine HTTP via Wisp')
    return
  }
  if (req.url === '/mcp') {
    if (req.headers.authorization !== 'Bearer memory-only') {
      res.writeHead(401)
      res.end()
      return
    }
    if (req.method === 'GET') {
      res.writeHead(405)
      res.end()
      return
    }
    if (req.method === 'DELETE') {
      res.writeHead(204)
      res.end()
      return
    }
    let raw = ''
    req.setEncoding('utf8')
    for await (const c of req) raw += c
    const m = JSON.parse(raw)
    methods.push(m.method)
    const out = (r) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: r }))
    }
    if (m.method === 'initialize') {
      clients.push(m.params.clientInfo)
      res.setHeader('Mcp-Session-Id', 'session')
      out({
        protocolVersion: m.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'example', version: '1' },
      })
    } else if (req.headers['mcp-session-id'] !== 'session') {
      res.writeHead(403)
      res.end()
    } else if (m.method === 'tools/list')
      out({
        tools: [
          {
            name: 'upper',
            description: 'Uppercase v' + version,
            inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
          },
        ],
      })
    else if (m.method === 'tools/call')
      out({ content: [{ type: 'text', text: m.params.arguments.text.toUpperCase() }] })
    else {
      res.writeHead(202)
      res.end()
    }
    return
  }
  if (req.url !== '/v1/chat/completions') {
    res.writeHead(404)
    res.end()
    return
  }
  let raw = ''
  req.setEncoding('utf8')
  for await (const c of req) raw += c
  const body = JSON.parse(raw)
  calls.push(body)
  const msg = body.messages.at(-1),
    name = msg.content
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  function event(delta, finish_reason = null) {
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'test',
          object: 'chat.completion.chunk',
          model: 'fake',
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  }
  event({ role: 'assistant' })
  if (msg.role === 'user' && ['count', 'upper', 'invalid', 'injected', 'script'].includes(name)) {
    const fn =
      name === 'injected'
        ? 'mcp__wb__demo'
        : name === 'script'
          ? 'mcp__wb__quickjs'
          : name === 'count'
            ? 'mcp__wb__words__count'
            : 'mcp__wb__remote__upper'
    event({
      tool_calls: [
        {
          index: 0,
          id: 'tool' + seq++,
          type: 'function',
          function: {
            name: fn,
            arguments: JSON.stringify(
              name === 'script'
                ? { lines: ['print(6*7)'] }
                : name === 'injected'
                  ? { text: '组合' }
                  : { text: name === 'count' ? '测试 A' : name === 'upper' ? 'hello' : 42 },
            ),
          },
        },
      ],
    })
    event({}, 'tool_calls')
  } else {
    event({ content: 'reply ' + (msg.role === 'tool' ? String(msg.content) : 'ok') })
    event({}, 'stop')
  }
  res.end('data: [DONE]\n\n')
})
const udp = dgram.createSocket('udp4')
udp.on('message', (b, a) => {
  udpHits++
  udp.send(Buffer.from('ack-' + b), a.port, a.address)
})
tcp.listen(0, '127.0.0.1')
await once(tcp, 'listening')
udp.bind(0, '127.0.0.1')
await once(udp, 'listening')
const port = tcp.address().port,
  echo = udp.address().port,
  base = 'http://127.0.0.1:' + port
try {
  await harness(async ({ site, page }) => {
    const resources = []
    page.on('request', (req) => resources.push(req.url()))
    await page.goto(site + 'minimal.html')
    const start = async () =>
      page.evaluate(async () => {
        const { agent } = await import('./minimal.js')
        window.a = agent
        window.events = []
        a.onEvent((e) => events.push(e.type))
        return a.getState()
      })
    await start()
    assert(!resources.some((s) => s.startsWith(site + 'assets/')))
    const invoke = (name, ...args) =>
      page.evaluate(async ([name, args]) => await a[name](...args), [name, args])
    const exec = async (script) => {
      const r = await invoke('exec', 'sh', ['-c', script])
      assert.equal(r.exitCode, 0, r.stderr)
      return r.stdout.trim()
    }
    const send = async (s) => (await invoke('send', s)).text
    const lastTools = () => calls.at(-1).tools.map((t) => t.function.name)
    await invoke('configure', { endpoint: base + '/v1', model: 'fake' })
    assert.equal(await exec('test ! -e /sys/class/net/eth0 && echo False'), 'False')
    console.log('PASS SDK only, no React assets, offline by default')
    await page.evaluate(async () => a.send('文件', { files: [new File(['abc'], 'test.dat')] }))
    assert.match(calls[0].messages.at(-1).content, /\/input\/test.dat/)
    const id = (await invoke('getState')).session.id
    const modules = await invoke('getModules')
    await invoke('setModules', [
      { id: 'x', title: '自定义', enabled: true, text: 'SDK模块 {{network}}' },
      { id: 'silent', title: '禁用', enabled: false, text: 'NEVER INJECT' },
    ])
    await send('prompt')
    assert.match(calls.at(-1).messages[0].content, /SDK模块 无外网/)
    assert(!JSON.stringify(calls.at(-1).messages).includes('NEVER INJECT'))
    assert(JSON.stringify(calls.at(-1).messages).includes('test.dat'))
    await invoke('setModules', modules)
    await exec('echo "same guest" >/tmp/kept')
    const local = { kind: 'quickjs', id: 'words', code }
    const tools = await invoke('inspectMCP', local)
    assert.equal(tools[0].name, 'count')
    await invoke('installMCP', local, tools)
    const count = await send('count')
    assert.match(count, /3/)
    assert(lastTools().includes('mcp__wb__words__count'))
    assert.equal(await exec('cat /tmp/kept'), 'same guest')
    console.log('PASS change system prompt + hot install QuickJS stdio MCP + retained VM and native context')
    const remote = { kind: 'http', id: 'remote', url: base + '/mcp', key: 'memory-only' }
    const defs = await invoke('inspectMCP', remote)
    assert.deepEqual(clients.at(-1), { name: 'workbench', version: sdkVersion })
    version++
    await assert.rejects(invoke('installMCP', remote, defs), /清单/)
    await invoke('installMCP', remote)
    const reply = await send('upper')
    assert.match(reply, /HELLO/)
    assert.equal(methods.filter((m) => m === 'tools/call').length, 1)
    await send('invalid')
    assert.equal(methods.filter((m) => m === 'tools/call').length, 1)
    assert(!JSON.stringify(calls).includes('memory-only'))
    await invoke('setMCPEnabled', 'words', false)
    await send('disabled')
    assert(!lastTools().includes('mcp__wb__words__count'))
    await invoke('setMCPEnabled', 'words', true)
    assert.match(await send('count'), /3/)
    await invoke('removeMCP', 'words')
    await send('gone')
    assert(!lastTools().includes('mcp__wb__words__count'))
    console.log('PASS Streamable HTTP MCP, auth, catalog drift, schema, enable/disable and removal')
    await page.reload()
    const state = await start()
    assert.equal(state.session.id, id)
    assert.equal(state.session.input.length, 1)
    assert.equal((await invoke('getServers'))[0].locked, true)
    assert.equal((await invoke('getNetwork')).mode, 'off')
    assert(
      await page.evaluate(async () => {
        const r = indexedDB.open('agent-workbench-v7')
        const d = await new Promise((resolve) => (r.onsuccess = () => resolve(r.result)))
        const q = d.transaction('settings').objectStore('settings').getAll()
        return new Promise(
          (resolve) => (q.onsuccess = () => resolve(!JSON.stringify(q.result).includes('memory-only'))),
        )
      }),
    )
    await send('reloaded')
    assert(!lastTools().includes('mcp__wb__remote__upper'))
    await invoke('removeMCP', 'remote')
    console.log('PASS restored thread + file, no persisted secret or unauthenticated tools')
    const tcpCode = 'wget -T 6 -qO- ' + base.replace('127.0.0.1', 'host.workbench') + '/tcp'
    const udpCode = 'printf udp | /usr/bin/nc -u -w 2 host.workbench ' + echo
    await invoke('setNetwork', { mode: 'local', targets: ['127.0.0.1:' + port, '127.0.0.1:' + echo] })
    assert.equal(await exec(tcpCode), 'Alpine HTTP via Wisp')
    assert.match(await send('script'), /42/)
    assert.equal(await exec(udpCode), 'ack-udp')
    assert.equal(served, 1)
    assert.equal(udpHits, 1)
    console.log('PASS real Alpine TCP and UDP via local Wisp, both directions')
    await invoke('setNetwork', { mode: 'local', targets: ['example.org:443'] })
    assert.notEqual((await invoke('exec', 'sh', ['-c', tcpCode])).exitCode, 0)
    assert.equal(served, 1)
    await invoke('switchTo')
    assert.equal((await invoke('getNetwork')).mode, 'off')
    assert.equal((await invoke('getState')).session.input.length, 0)
    await invoke('switchTo', id)
    await invoke('dispose')
    await page.evaluate(async () => {
      const host = await import('./sdk/index.js')
      const ready = []
      window.a = await host.createAgent({
        onEvent: (e) => ready.push(e.type),
        tools: [
          {
            name: 'demo',
            description: 'test',
            inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
            run: ({ text }, { signal }) => {
              signal.throwIfAborted()
              return text + '-received'
            },
          },
        ],
      })
      if (!ready.includes('ready')) throw Error('missing ready')
      window.events = ready
    })
    assert.match(await send('injected'), /组合-received/)
    assert(await page.evaluate(() => events.includes('settled') && events.includes('agent')))
    console.log('PASS injected host tool with cancellation signal and public events')
    assert.equal((await invoke('getState')).session.id, id)
    console.log('PASS deny unlisted target, session isolation, dispose and reacquire')
  })
} finally {
  tcp.closeAllConnections()
  tcp.close()
  udp.close()
}
