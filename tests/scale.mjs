// Synthetic loopback model. No real files, remote calls or host credentials.
import { once } from 'node:events'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { harness } from './harness.mjs'

const turns = Number(process.env.WB_SOAK_TURNS || 24)
assert(Number.isSafeInteger(turns) && turns > 1)
let calls = 0
const service = createServer(async (req, res) => {
  for await (const _ of req) {
    /* drain the request */
  }
  const id = String(++calls)
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const chunk = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({
          id,
          model: 'bench',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  chunk({ role: 'assistant' })
  for (let i = 0; i < 8; i++) chunk({ content: 'benchmark data '.repeat(8) })
  chunk({}, 'stop')
  res.end('data: [DONE]\n\n')
})
service.listen(0, '127.0.0.1')
await once(service, 'listening')
try {
  const endpoint = 'http://127.0.0.1:' + service.address().port + '/v1'
  await harness(async ({ page, site }) => {
    await page.goto(site + 'minimal.html')
    const cdp = await page.context().newCDPSession(page)
    let peak = 0,
      samples = 0,
      pending = false
    const sample = async () => {
      if (pending) return
      pending = true
      try {
        const { usedSize } = await cdp.send('Runtime.getHeapUsage')
        peak = Math.max(peak, usedSize)
        samples++
      } finally {
        pending = false
      }
    }
    await sample()
    const ticker = setInterval(() => sample().catch(() => {}), 100)
    let result
    try {
      result = await page.evaluate(
        async ({ endpoint, turns }) => {
          const { agent } = await import('./minimal.js')
          await agent.dispose()
          const { createAgent } = await import('./sdk/index.js')
          const a = await createAgent({
            applicationId: 'qa-long-session',
            model: { endpoint, model: 'bench', window: 65536, output: 2048 },
          })
          const times = [],
            payloads = [],
            enc = new TextEncoder()
          let signals = 0,
            signalArgs = 0
          const detach = a.subscribe((...args) => {
            signals++
            signalArgs += args.length
          })
          const off = a.onEvent((e) => payloads.push(enc.encode(JSON.stringify(e)).length))
          const start = performance.now()
          try {
            await a.attach([new File([new Uint8Array(4 * 1024 * 1024)], 'empty.bin')])
            for (let i = 0; i < turns; i++) {
              const t = performance.now()
              const reply = await a.send('run ' + (i + 1))
              if (reply.status !== 'done' || reply.text.length < 900) throw Error('incomplete reply')
              await a.commit()
              times.push(Math.round(performance.now() - t))
            }
            const state = a.getState()
            const id = state.session.id
            const totalMs = Math.round(performance.now() - start)
            const result = {
              signals,
              signalArgs,
              events: payloads.length,
              peakEventBytes: Math.max(...payloads),
              eventBytes: payloads.reduce((a, b) => a + b, 0),
              finalStateBytes: enc.encode(JSON.stringify(state)).length,
              firstMs: times[0],
              warmP95Ms: times.slice(1).sort((a, b) => a - b)[Math.ceil((times.length - 1) * 0.95) - 1],
              totalMs,
            }
            off()
            detach()
            await a.dispose()
            const b = await createAgent({ applicationId: 'qa-long-session' })
            try {
              const restored = b.getState().session
              return {
                ...result,
                restored: restored.id === id,
                messages: restored.messages.length,
                inputBytes: restored.input[0]?.size,
              }
            } finally {
              await b.dispose()
            }
          } finally {
            off()
            detach()
            await a.dispose()
          }
        },
        { endpoint, turns },
      )
    } finally {
      clearInterval(ticker)
    }
    console.log(JSON.stringify({ turns, calls, ...result, peakPageJsHeap: peak, samples }))
    assert.equal(calls, turns)
    assert(result.signals > 0 && result.signalArgs === 0 && result.events > 0)
    assert(result.restored && result.messages === 2 * turns && result.inputBytes === 4194304)
    // These guard against accidental propagation of the entire attachment, not machine speed.
    assert(result.peakEventBytes < 1024 * 1024 && result.finalStateBytes < 1024 * 1024)
    console.log(
      'PASS revision-only subscriptions, bounded event payloads and restored session after long conversation',
    )
  })
} finally {
  service.closeAllConnections()
  service.close()
}
