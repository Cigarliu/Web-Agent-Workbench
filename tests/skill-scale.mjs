// Compare the actual outbound SDK requests to the same extension with tools left resident.
// No provider needed. A tool declaration counts as UTF-8 bytes of JSON, not tokens or cost.
import assert from 'node:assert/strict'
import { harness } from './harness.mjs'

await harness(async ({ page, site }) => {
  const rows = []
  let trace = [],
    activate = false,
    n = 0
  await page.route('**/v1/chat/completions', async (route) => {
    const req = route.request().postDataJSON()
    const system = req.messages[0].content
    const len = (x) => Buffer.byteLength(JSON.stringify(x))
    const path = system.split('<name>group-0</name>')[1]?.match(/<location>([^<]+)<\/location>/)?.[1]
    trace.push({
      count: req.tools.filter((t) => t.function.name.startsWith('mcp__wb__lookup_')).length,
      declaration: len(req.tools),
      systemAndTools: len([system, req.tools]),
      whole: len(req),
    })
    const load = activate && trace.length === 1
    const delta = load
      ? {
          tool_calls: [
            {
              id: 'call' + ++n,
              index: 0,
              type: 'function',
              function: { name: 'read', arguments: JSON.stringify({ path }) },
            },
          ],
        }
      : { content: 'OK' }
    const lines = [{ role: 'assistant' }, delta, {}].map(
      (d, i) =>
        'data: ' +
        JSON.stringify({
          model: 'scale',
          object: 'chat.completion.chunk',
          id: 'c',
          choices: [{ index: 0, delta: d, finish_reason: i === 2 ? (load ? 'tool_calls' : 'stop') : null }],
        }) +
        '\n\n',
    )
    await route.fulfill({ contentType: 'text/event-stream', body: lines.join('') + 'data: [DONE]\n\n' })
  })
  await page.goto(site + 'minimal.html')
  await page.evaluate(async () => {
    const a = (window.a = (await import('./minimal.js')).agent)
    await a.configure({
      endpoint: location.origin + '/v1',
      model: 'scale',
      transport: 'direct',
      window: 262144,
      output: 8192,
    })
    window.measure = async (size, linked) => {
      const tools = Array.from({ length: size }, (_, i) => ({
        name: 'lookup_' + i,
        description: '读取对应目录中指定记录最新状态和修订号。仅限当前工作区。编号 ' + i,
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string', description: '记录编号' },
            revision: { type: 'integer', minimum: 0 },
          },
          required: ['id'],
          additionalProperties: false,
        },
        run: () => ({}),
      }))
      const skills = Array.from({ length: size / 5 }, (_, i) => ({
        name: 'group-' + i,
        description: '查看第 ' + i + ' 组目录的记录。',
        body: '请核对最新修订号。',
        ...(linked ? { tools: tools.slice(i * 5, i * 5 + 5).map((t) => t.name) } : {}),
      }))
      await a.mount({ id: 'directory', version: '1', skills, tools }, { replace: true })
      const { status } = await a.send('test')
      return status
    }
  })
  for (const size of [15, 30, 60, 120]) {
    async function measure(linked) {
      activate = linked
      trace = []
      assert.equal(await page.evaluate(([n, g]) => window.measure(n, g), [size, linked]), 'done')
      return trace
    }
    const [resident] = await measure(false)
    const [initial, afterRead] = await measure(true)
    assert.deepEqual([resident.count, initial.count, afterRead.count], [size, 0, 5])
    assert(initial.systemAndTools < resident.systemAndTools)
    const row = {
      size,
      resident: resident.declaration,
      initial: initial.declaration,
      afterRead: afterRead.declaration,
      fullSystemTools: resident.systemAndTools,
      initialSystemTools: initial.systemAndTools,
      percentRemoved: Math.round((1 - initial.systemAndTools / resident.systemAndTools) * 1000) / 10,
    }
    rows.push(row)
    console.log(JSON.stringify(row))
  }
  await page.evaluate(() => window.a.dispose())
  assert.equal(rows.length, 4)
}, true)
