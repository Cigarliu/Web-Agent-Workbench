// The model must combine a value it cannot guess with a newly installed guest tool.
import { liveProfile } from './live-profile.mjs'
import { harness } from './harness.mjs'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { randomBytes, randomInt } from 'node:crypto'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const key = randomBytes(20).toString('hex')
const code = readFileSync(new URL('../examples/example-mcp.js', import.meta.url), 'utf8')
const label = 'J' + randomBytes(randomInt(5, 11)).toString('hex') + ' 单'
const token = randomBytes(7).toString('hex')
let executed = 0
const mcp = createServer(async (req, res) => {
  if (req.method === 'GET') {
    res.writeHead(405)
    return res.end()
  }
  if (req.method === 'DELETE') {
    res.writeHead(204)
    return res.end()
  }
  if (req.headers.authorization !== 'Bearer ' + key) {
    res.writeHead(401)
    return res.end()
  }
  let data = ''
  req.setEncoding('utf8')
  for await (const c of req) data += c
  const { id, method, params } = JSON.parse(data)
  const reply = (result) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  }
  if (method === 'initialize') {
    res.setHeader('Mcp-Session-Id', token)
    reply({
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'exhibits', version: '1' },
    })
  } else if (req.headers['mcp-session-id'] !== token) {
    res.writeHead(403)
    res.end()
  } else if (method === 'tools/list')
    reply({
      tools: [
        {
          name: 'current_label',
          description: '查询今日展品标签的实际文本，保留原始空格。',
          inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        },
      ],
    })
  else if (method === 'tools/call' && params.name === 'current_label') {
    executed++
    reply({ content: [{ type: 'text', text: label }] })
  } else {
    res.writeHead(202)
    res.end()
  }
})
mcp.listen(0, '127.0.0.1')
await once(mcp, 'listening')
try {
  await harness(async ({ page, site }) => {
    await page.goto(site + 'minimal.html')
    const tools = []
    let leak = false
    page.on('request', (r) => {
      if (!r.url().endsWith('/_wb/chat')) return
      const b = r.postDataJSON()
      if (JSON.stringify(b.messages).includes(key) || JSON.stringify(b.messages).includes(token)) leak = true
      tools.push(b.tools?.map((t) => t.function.name) || [])
    })
    const proof = await page.evaluate(
      async ({ config, key, code, url }) => {
        const { agent: a } = await import('./minimal.js')
        await a.configure({ ...config, window: 16384, output: 1536 })
        await a.send('只回复你好。')
        const before = a.getState().processId
        for (const s of [
          { id: 'labels', kind: 'http', url, key },
          { id: 'words', kind: 'quickjs', code },
        ]) {
          const list = await a.inspectMCP(s)
          await a.installMCP(s, list)
        }
        const answer = await a.send(
          '先查询今日展品标签，接着使用刚安装的 count 工具统计该标签除空白外有几个字符。请原样给出标签和数量。',
        )
        const steps = answer.steps.filter((s) => s.ok).map((s) => s.name)
        await a.removeMCP('words')
        await a.removeMCP('labels')
        await a.send('仅回复结束。')
        return { steps, text: answer.text, same: a.getState().processId === before }
      },
      { config: liveProfile(), key, code, url: 'http://127.0.0.1:' + mcp.address().port + '/mcp' },
    )
    console.log(proof)
    assert(executed >= 1 && proof.same)
    assert.equal(leak, false)
    assert(proof.text.includes(label) && proof.text.includes(String(label.replace(/\s/g, '').length)))
    for (const tool of ['mcp__wb__labels__current_label', 'mcp__wb__words__count']) {
      assert(proof.steps.includes(tool) && tools.some((x) => x.includes(tool)))
      assert(!tools[0].includes(tool) && !tools.at(-1).includes(tool))
    }
    console.log('PASS hot HTTP MCP and guest stdio MCP, real two-tool composition, removal and isolation')
  })
} finally {
  mcp.closeAllConnections()
  mcp.close()
}
