// A repeatable mixed workload against the real SDK / guest and a deterministic loopback model.
// Increase WB_SOAK_CYCLES for an overnight run. Each cycle contains 10 turns and two deliberate faults.
import { harness } from './harness.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const cycles = Number(process.env.WB_SOAK_CYCLES || 30)
assert(Number.isSafeInteger(cycles) && cycles > 0)
let calls = 0,
  seq = 0
const server = createServer(async (req, res) => {
  let raw = ''
  req.setEncoding('utf8')
  for await (const bytes of req) raw += bytes
  const { messages } = JSON.parse(raw)
  calls++
  const input = messages.findLast((m) => m.role === 'user').content
  const [label, cycle, index] = input.split('\n')[0].split('/')
  const last = messages.at(-1)
  const event = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'soak',
          model: 'test',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  event({ role: 'assistant' })
  if (label === 'sample' && last.role === 'user') {
    const key = [0, 1, 3].includes(Number(index)) ? cycle + '/A' : cycle + '/' + index
    event({
      tool_calls: [
        {
          id: 'trace-' + ++seq,
          index: 0,
          type: 'function',
          function: {
            name: 'mcp__wb__record',
            arguments: JSON.stringify({ key }),
          },
        },
      ],
    })
    event({}, 'tool_calls')
  } else {
    event({ content: 'Recorded.' })
    event({}, 'stop')
  }
  res.end('data: [DONE]\n\n')
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1'
const began = Date.now()
try {
  await harness(async ({ page, site }) => {
    await page.goto(site + 'minimal.html')
    const samples = []
    const cdp = await page.context().newCDPSession(page)
    await page.evaluate(async (endpoint) => {
      const { agent } = await import('./minimal.js')
      await agent.dispose()
      const { createAgent } = await import('./sdk/index.js')
      const commits = new Map()
      const rows = new Set()
      let checks = 0,
        dispatches = 0,
        writes = 0
      const config = {
        applicationId: 'soak',
        model: { endpoint, model: 'test', window: 65536, output: 1024 },
        tools: [
          {
            name: 'record',
            description: 'Record one value',
            effect: 'write',
            inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
            resourceKey: ({ key }) => key,
            idempotencyKey: ({ key }) => key,
            run: ({ key }, { operationId }) => {
              dispatches++
              if (key.endsWith('/4')) return { ok: false, code: 'REJECTED' }
              if (rows.has(key)) throw Error('Duplicate delivery')
              rows.add(key)
              const result = { ok: true, receipt: { key }, modelContent: { written: true } }
              commits.set(operationId, result)
              writes++
              if (key.endsWith('/A')) throw Error('Simulated lost response')
              return result
            },
            reconcile: ({ operationId }) => {
              checks++
              if (!commits.has(operationId)) throw Error('unknown key')
              return { state: 'committed', result: commits.get(operationId) }
            },
          },
        ],
      }
      let a = await createAgent(config)
      window.cycle = async (n) => {
        if (n % 5 === 0) {
          if (n) await a.switchTo()
          await a.attach([new File([new Uint8Array(1024 * 1024)], 'session.bin')])
        }
        for (let i = 0; i < 10; i++) {
          const r = await a.send('sample/' + n + '/' + i)
          const expected = i < 2 ? 'pending' : i === 4 ? 'failed' : 'succeeded'
          if (r.operationSummary.status !== expected || (i === 3 && !r.results[0].replayed))
            throw Error('Incorrect write outcome ' + n + '/' + i + ': ' + JSON.stringify(r.results))
          if (i === 2) {
            const pending = await a.pendingOperations()
            if (pending.length !== 1) throw Error('Wrong pending count')
            if (n % 5 === 4) {
              const id = a.getState().session.id
              await a.dispose()
              a = await createAgent(config)
              if (a.getState().session.id !== id || (await a.pendingOperations()).length !== 1)
                throw Error('Restore lost pending record')
            }
            const row = await a.reconcileOperation(pending[0].operationId)
            if (row.state !== 'committed') throw Error('Expected receipt')
          }
        }
        await a.commit()
        if ((await a.pendingOperations({ scope: 'workspace' })).length) throw Error('Pending leak')
        const { session } = a.getState()
        if (session.messages.length !== ((n % 5) + 1) * 20 || session.input[0].size !== 1024 * 1024)
          throw Error('Lost state')
        return { writes, checks, dispatches }
      }
      window.shutdown = () => a.dispose()
    }, endpoint)
    for (let cycle = 0; cycle < cycles; cycle++) {
      const outcome = await page.evaluate((n) => window.cycle(n), cycle)
      assert.deepEqual(outcome, { writes: (cycle + 1) * 7, checks: cycle + 1, dispatches: (cycle + 1) * 8 })
      if ((cycle + 1) % 5 === 0 || cycle + 1 === cycles) {
        const { usedSize } = await cdp.send('Runtime.getHeapUsage')
        samples.push(usedSize)
        console.log(
          JSON.stringify({
            turns: (cycle + 1) * 10,
            calls,
            ...outcome,
            pageHeap: usedSize,
            ms: Date.now() - began,
          }),
        )
      }
    }
    await page.evaluate(() => window.shutdown())
    assert.equal(calls, cycles * 20)
    console.log(
      'PASS soak, no duplicate deliveries or lost operations, sampled peak page heap',
      Math.max(...samples),
    )
  })
} finally {
  server.closeAllConnections()
  server.close()
}
