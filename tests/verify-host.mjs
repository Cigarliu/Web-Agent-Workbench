// Exercise the real release launcher, guest AgentC, RPC, MCP and storage.
// Only the OpenAI-compatible SSE provider is scripted. Never send data to the internet.
import { harness } from './harness.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

let serial = 0, historyLeak = false, retained = false, writeTurns = 0, staged = false
const requests = {}
const plans = {
  wrong: ['count_load', {}],
  right: ['count_load', {}],
  repeat: ['count_load', {}],
  report: ['present', { title: 'PRIVATE_CARD', blocks: [{ type: 'text', body: 'PRIVATE_CELL' }] }],
  commit: ['put_note', { key: 'saved' }],
  uncertain: ['put_note', { key: 'uncertain' }],
}
const server = createServer(async (req, res) => {
  let body = ''
  req.setEncoding('utf8')
  for await (const chunk of req) body += chunk
  const { messages } = JSON.parse(body)
  const pos = messages.findLastIndex((m) => m.role === 'user')
  const input = messages[pos].content
  const past = JSON.stringify(messages.slice(0, pos))
  historyLeak ||= /PRIVATE_|WRONG_COUNT|SECRET_RECEIPT/.test(past)
  if (input === 'after') retained = past.includes('COUNT=2')
  requests[input] = (requests[input] || 0) + 1
  const replies = messages.slice(pos).filter((m) => m.role === 'tool')
  if (input === 'report' && replies.length) staged = JSON.stringify(replies).includes('staged')
  const emit = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
    id: 'fixture', model: 'test', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n')
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  emit({ role: 'assistant' })
  if (plans[input] && !replies.length) {
    const [name, args] = plans[input]
    const calls = Array.from({ length: input === 'repeat' ? 2 : 1 }, (_, index) => ({
      id: 'op-' + ++serial, index, type: 'function',
      function: { name: 'mcp__wb__' + name, arguments: JSON.stringify(args) },
    }))
    emit({ tool_calls: calls })
    emit({}, 'tool_calls')
  } else {
    const outputs = { wrong: 'WRONG_COUNT=3', right: 'COUNT=2', repeat: 'COUNT=2', after: 'ok' }
    if (input === 'commit') outputs.commit = ++writeTurns === 1 ? 'PRIVATE_COMMIT' : 'saved'
    const answer = outputs[input] || 'PRIVATE_' + input
    emit({ content: answer.slice(0, 3) })
    emit({ content: answer.slice(3) })
    emit({}, 'stop')
  }
  res.end('data: [DONE]\n\n')
})

async function open({ endpoint, gated }) {
  const { agent } = await import('./minimal.js')
  await agent.dispose()
  const { createAgent } = await import('./sdk/index.js')
  const check = (ok, msg) => { if (!ok) throw Error(msg) }
  const privateDraft = (data) => /WRONG_COUNT|PRIVATE_/.test(JSON.stringify(data))
  let writes = 0, leaked = false, rawEvents = 0, pending = false, confirms = 0
  let aborts = 0, checked = 0, settled = 0, starts = 0, linked = 0, reportSeen = false
  const entered = Promise.withResolvers(), release = Promise.withResolvers()
  const verifyAnswer = async (c, signal) => {
    checked++
    const live = a.getState().session
    const current = live.messages.at(-1)
    check(current.status === 'running' && current.runId === c.runId && live.id === c.sessionId, 'candidate scope')
    check(!current.parts.length && !current.steps.length && !privateDraft(live), 'draft visible during check')
    check(current.intentId === c.intentId && current.capabilityRevision === c.capabilityRevision, 'wrong turn')
    signal.addEventListener('abort', () => aborts++, { once: true })
    if (c.input === 'wrong' || c.input === 'right') {
      const result = c.results[0], step = c.steps[0]
      if (!result?.ok || result.state !== 'succeeded' || result.name !== 'count_load' ||
        result.runId !== c.runId || !step?.ok || step.id !== result.toolCallId || step.mcpRequestId == null)
        throw Error('tool association')
      linked++
      const correct = c.text === 'COUNT=' + result.modelContent.count
      c.parts[0].text = 'PRIVATE_MUTATION'
      result.modelContent.count = 99
      return correct
    }
    if (c.input === 'repeat') {
      // A single model message asks twice for the same tool and arguments.
      // Both actual invocations must complete in order with distinct native IDs.
      return c.text === 'COUNT=2' && c.results.length === 2 && c.steps.length === 2 &&
        c.steps[0].id !== c.steps[1].id && c.steps.every((s, i) =>
          s.ok && s.mcpRequestId != null && s.id === c.results[i].toolCallId &&
          c.results[i].state === 'succeeded' && c.results[i].modelContent.count === 2)
    }
    if (c.input === 'report') {
      reportSeen = c.parts.some((p) => p.kind === 'report' && p.spec.title === 'PRIVATE_CARD')
      return false
    }
    if (c.input === 'commit') return c.operationSummary.committed === 1 && c.text === 'saved'
    if (c.input === 'uncertain') {
      pending = c.operationSummary.status === 'pending'
      return false
    }
    if (c.input === 'exception') throw Error('PRIVATE_HOST_ERROR')
    if (c.input === 'malformed') return { allow: true }
    if (c.input === 'timeout') return new Promise(() => {})
    if (c.input === 'cancel') {
      entered.resolve()
      return release.promise
    }
    return c.input === 'after' && c.text === 'ok'
  }
  const a = await createAgent({
    applicationId: gated ? 'host-check' : 'host-control',
    model: { model: 'test', endpoint, window: 32768, output: 1024 },
    ...(gated ? { verifyAnswer, verificationTimeoutMs: 1200 } : {}),
    confirmReport: () => { confirms++; return true },
    tools: [
      { name: 'count_load', description: 'Get count', inputSchema: { type: 'object' }, run: () => ({ count: 2 }) },
      { name: 'put_note', description: 'Save note', effect: 'write',
        inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
        authorize: () => true,
        run: ({ key }) => {
          writes++
          if (key === 'uncertain') throw Error('receipt lost')
          return { ok: true, receipt: { ref: 'SECRET_RECEIPT' }, modelContent: { saved: true } }
        } },
    ],
    onEvent: (e) => {
      if (gated && privateDraft(e)) leaked = true
      if (['agent', 'part'].includes(e.type)) rawEvents++
      if (e.type === 'verification-started') starts++
      if (e.type === 'settled') settled++
    },
  })
  check(!privateDraft(a.getState()), 'persisted draft on reopen')
  a.subscribe(() => { if (gated && privateDraft(a.getState())) leaked = true })
  const turn = async (input, expected) => {
    const before = settled
    let m
    try {
      m = await (input === 'retry' ? a.retry() : a.send(input))
    } catch (e) {
      if (!e.messageRecord) throw e
      m = e.messageRecord
    }
    const entry = { input, status: m.status, verdict: m.verification?.status ?? 'off',
      durationMs: m.elapsed, verificationMs: m.verification?.elapsedMs ?? null,
      operations: m.operationSummary.status, replayed: !!m.results[0]?.replayed,
      hostResults: m.results.length, published: m.parts.length > 0 }
    check(entry.verdict === expected, 'unexpected verdict ' + JSON.stringify(entry) + ' ' + (m.error ?? ''))
    check(before + 1 === settled && starts === checked && !leaked, input + ': events or exposure')
    if (gated) {
      check(!privateDraft(m) && !privateDraft(a.getState()) && !rawEvents, input + ': unapproved output')
      if (expected !== 'approved') {
        check(m.status === (expected === 'cancelled' ? 'stopped' : 'error') &&
          !m.text && !m.steps.length && !m.parts.length, input + ': failed open')
      } else check(m.status === 'done', input + ': missing publication')
    }
    if (input === 'wrong' || input === 'right') {
      check(m.results[0].modelContent.count === 2, 'corrupt evidence')
      if (gated) check(linked === (input === 'wrong' ? 1 : 2), 'native/MCP pair missing')
      else check(m.text === 'WRONG_COUNT=3' && rawEvents && !starts, 'control did not stream')
    }
    if (input === 'right') check(m.text === 'COUNT=2' && m.parts.length === 1, 'wrong published answer')
    if (input === 'report') check(reportSeen && !confirms, 'premature display or missing draft report')
    if (input === 'commit' || input === 'retry') {
      const result = m.results[0]
      check(result.state === 'committed' && result.receipt.ref === 'SECRET_RECEIPT' && writes === 1,
        'lost receipt or duplicate write')
      if (input === 'commit') window.previous = [m.intentId, result.operationId]
      else check(result.replayed && m.intentId === previous[0] && result.operationId === previous[1], 'not replayed')
    }
    if (input === 'uncertain') {
      check(pending && entry.operations === 'pending' && writes === 2 &&
        (await a.pendingOperations()).length === 1, 'pending write was hidden or resubmitted')
    }
    return entry
  }
  window.runCase = turn
  window.cancelCase = async () => {
    const work = turn('cancel', 'cancelled')
    await Promise.race([entered.promise, work.then(() => { throw Error('no verification') })])
    await a.flush()
    await a.stop()
    release.resolve(true)
    const entry = await work
    check(aborts === 2 && !privateDraft(a.getState()), 'late acceptance or lost abort signal')
    return entry
  }
  return a.getState().session.id
}

server.listen(0, '127.0.0.1')
await once(server, 'listening')
const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1'
const results = []
try {
  await harness(async ({ page, site }) => {
    const launch = async (gated) => {
      await page.goto(site + 'minimal.html')
      return page.evaluate(open, { endpoint, gated })
    }
    const run = async (input, expected) => {
      const row = await page.evaluate(([i, e]) => i === 'cancel' ? window.cancelCase() : window.runCase(i, e),
        [input, expected])
      console.log('PASS', JSON.stringify(row))
      results.push(row)
    }
    await launch(false)
    await run('wrong', 'off')
    const id = await launch(true)
    await run('wrong', 'rejected')
    await run('right', 'approved')
    await run('repeat', 'approved')
    await run('report', 'rejected')
    await run('exception', 'error')
    await run('malformed', 'rejected')
    await run('timeout', 'timeout')
    await run('cancel', 'cancelled')
    assert.equal(await launch(true), id)
    await run('after', 'approved')
    await run('commit', 'rejected')
    await run('retry', 'approved')
    await run('uncertain', 'rejected')
    assert(staged && retained && !historyLeak, 'staging or history isolation failed')
    assert.equal(writeTurns, 2)
    assert.deepEqual(requests, { wrong: 4, right: 2, repeat: 2, report: 2, exception: 1, malformed: 1, timeout: 1,
      cancel: 1, after: 1, commit: 4, uncertain: 2 })
  })
  console.log('PASS real guest / controlled SSE; no rejected text in history; manual retry reused one receipt')
  if (process.env.WB_EVAL_OUT) writeFileSync(process.env.WB_EVAL_OUT,
    JSON.stringify({ provider: 'loopback SSE fixture', results, retained, historyLeak, staged }, null, 2) + '\n')
} finally {
  server.closeAllConnections()
  server.close()
}
