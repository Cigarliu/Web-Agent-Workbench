// Run against an extracted release with WB_HOME or the local build. No external credentials.
import { harness } from './harness.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const host = new Map()
let serial = 0,
  failed = false,
  original,
  foreign,
  calls = 0
const writes = (id, value = 1, name = 'put') => [name, { id, value }]
const status = (operationId) => ['write_status', operationId ? { operationId } : {}]
const model = createServer(async (req, res) => {
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) raw += chunk
  const { messages } = JSON.parse(raw)
  assert(!raw.includes('PRIVATE_RECEIPT') && !raw.includes('KEY_SECRET'))
  const pos = messages.findLastIndex((m) => m.role === 'user')
  const input = messages[pos].content
  const replies = messages.slice(pos).filter((m) => m.role === 'tool')
  const n = replies.length
  const plans = {
    lost: [writes('one'), writes('one', 2), writes('two'), ['read', {}]],
    resend: [writes('one'), writes('one', 4, 'edit')],
    inspect: [status(), status(original)],
    evidence: [status(original), writes('one')],
    recover: [status(original), writes('one')],
    conflict: [writes('one', 2)],
    reject: [writes('no'), writes('fixed')],
    verify: [writes('gone'), status(), status(foreign)],
    permissions: ['object', 'string', 'number', 'exception', 'coded'].map((id) => writes(id)),
    again: [writes('one')],
    legacy: [writes('plain', 1, 'plain')],
    hole: failed ? [writes('yes', 1, 'plain')] : [writes('deny', 1, 'plain'), writes('yes', 1, 'plain')],
    unavailable: [writes('bad')],
    decline: [writes('refused')],
    migration: [writes('legacy', 1, 'plain')],
    interruption: [writes('stop')],
  }
  if (input === 'hole' && n === 2 && !failed) {
    failed = true
    res.writeHead(400, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ error: { message: 'Simulated response failure' } }))
  }
  const plan = plans[input] || (input.startsWith('fault-') ? [writes(input)] : [])
  const event = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'fixture',
          model: 'test',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  event({ role: 'assistant' })
  if (plan[n]) {
    const [name, args] = plan[n]
    event({
      tool_calls: [
        {
          id: 'op-' + ++serial,
          index: 0,
          type: 'function',
          function: { name: 'mcp__wb__' + name, arguments: JSON.stringify(args) },
        },
      ],
    })
    event({}, 'tool_calls')
  } else {
    event({ content: 'done' })
    event({}, 'stop')
  }
  res.end('data: [DONE]\n\n')
})
model.listen(0, '127.0.0.1')
await once(model, 'listening')
const endpoint = 'http://127.0.0.1:' + model.address().port + '/v1'
async function open(endpoint) {
  const { agent } = await import('./minimal.js')
  await agent.dispose()
  const { createAgent } = await import('./sdk/index.js')
  window.checks = []
  window.auth = []
  window.checkMode = 'unknown'
  window.events = []
  const tool = (name) => ({
    name,
    effect: 'write',
    description: 'Save a note',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, value: { type: 'integer' } },
      required: ['id'],
    },
    ...(name === 'plain' ? {} : { resourceKey: ({ id }) => 'KEY_SECRET/' + id }),
    ...(name === 'put' ? { idempotencyKey: ({ id }) => 'KEY_SECRET/' + id } : {}),
    authorize: ({ id }) => {
      auth.push(id)
      if (id === 'object') return { allowed: false }
      if (id === 'string') return 'false'
      if (id === 'number') return 1
      if (id === 'exception') throw Error('PRIVATE_RECEIPT')
      if (id === 'coded') throw Object.assign(Error('PRIVATE_RECEIPT'), { code: 'ITEM_READ_ONLY' })
      return id !== 'deny'
    },
    run: async ({ id }, ctx) => {
      if (id === 'no' || id === 'refused') return { ok: false, code: 'INVALID', retryable: false }
      await window.commitHost({ id, key: ctx.operationId })
      if (id === 'stop') {
        window.entered.resolve()
        await new Promise((resolve) => ctx.signal.addEventListener('abort', resolve, { once: true }))
        ctx.assertActive()
      }
      if (['one', 'gone', 'bad', 'plain'].includes(id)) throw Error('lost reply')
      return { ok: true, receipt: { id, private: 'PRIVATE_RECEIPT' }, modelContent: { written: true } }
    },
    reconcile: ({ operationId, sessionId }) => {
      checks.push([operationId, sessionId])
      if (checkMode === 'throw')
        throw Object.assign(Error('PRIVATE_RECEIPT'), { code: 'OPERATION_NOT_FOUND' })
      if (checkMode === 'contradiction')
        return { state: 'not_committed', result: { ok: true, receipt: 'PRIVATE_RECEIPT' } }
      if (checkMode === 'committed')
        return {
          state: 'committed',
          result: { ok: true, receipt: { private: 'PRIVATE_RECEIPT' }, modelContent: { confirmed: true } },
        }
      return { state: checkMode }
    },
  })
  const a = (window.qa = await createAgent({
    applicationId: 'reliability',
    model: { model: 'test', endpoint, window: 32768, output: 1024 },
    tools: [
      tool('put'),
      tool('edit'),
      tool('plain'),
      { name: 'read', description: 'Read a note', inputSchema: { type: 'object' }, run: () => 42 },
    ],
    onEvent: (e) => {
      if (e.type === 'settled') events.push(e.message.operationSummary)
    },
  }))
  return a.getState().session.id
}
try {
  await harness(async ({ page, site }) => {
    await page.exposeFunction('commitHost', ({ id, key }) => {
      calls++
      if (!host.has(key)) host.set(key, id)
    })
    await page.goto(site + 'minimal.html')
    const session = await page.evaluate(open, endpoint)
    const send = (input) =>
      page.evaluate(async (input) => {
        const m = await qa.send(input)
        if (JSON.stringify(m.operationSummary) !== JSON.stringify(events.at(-1)))
          throw Error('settled mismatch')
        return { status: m.status, summary: m.operationSummary, results: m.results }
      }, input)
    const pending = (scope = 'session') => page.evaluate((scope) => qa.pendingOperations({ scope }), scope)
    const first = await send('lost')
    original = first.results[0].operationId
    assert.equal(first.results[1].code, 'PENDING_WRITE')
    assert.equal(first.results[2].state, 'committed', 'unrelated resources must stay writable')
    assert.equal(first.results[3].state, 'succeeded')
    assert.equal(first.results[1].blockedByOperationId, original)
    assert.equal(first.results[0].modelContent.recovery.retryable, false)
    assert.equal(first.results[0].modelContent.recovery.waitingHelps, false)
    assert.equal(first.status, 'done')
    assert.equal(first.summary.status, 'pending')
    assert.equal(first.summary.committed, 1)
    assert.equal(first.summary.pending, 1)
    assert.equal(host.size, 2)
    await page.reload()
    assert.equal(await page.evaluate(open, endpoint), session)
    assert.equal((await pending()).length, 1)
    const again = await send('resend')
    assert(again.results.every((r) => r.code === 'PENDING_WRITE'))
    assert.equal(again.summary.status, 'pending')
    assert.equal(calls, 2)
    assert.deepEqual(await page.evaluate(() => auth), [])
    const inspected = await send('inspect')
    assert.equal(inspected.results[0].modelContent.pending[0].operationId, original)
    assert.equal(inspected.results[1].modelContent.state, 'unknown')
    assert.deepEqual(await page.evaluate(() => checks), [[original, session]])
    for (const mode of ['throw', 'contradiction']) {
      await page.evaluate((mode) => {
        window.checkMode = mode
      }, mode)
      const check = await send('evidence')
      assert(!check.results[0].ok)
      assert.equal(check.results[1].code, 'PENDING_WRITE')
      assert.equal((await pending()).length, 1)
      assert.equal(calls, 2)
    }
    await page.evaluate(() => {
      window.checkMode = 'committed'
    })
    const reconciled = await send('recover')
    assert.equal(reconciled.results[0].modelContent.state, 'committed')
    assert.equal(reconciled.results[1].replayed, true)
    assert.equal(reconciled.summary.status, 'succeeded')
    assert.equal((await pending()).length, 0)
    assert.equal((await send('conflict')).results[0].code, 'IDEMPOTENCY_CONFLICT')
    assert.deepEqual(
      (await send('permissions')).results.map((x) => x.code),
      ['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN', 'AUTHORIZATION_FAILED', 'ITEM_READ_ONLY'],
    )
    assert.equal(calls, 2)
    assert.equal((await send('reject')).summary.status, 'partial')
    assert.equal((await send('decline')).summary.status, 'failed')
    assert.equal((await send('chat')).summary.status, 'none')
    console.log(
      'PASS lost reply, unrelated resources, reload, model reconciliation, idempotency and independent statuses',
    )

    const before = calls
    const hole = await page.evaluate(async () => {
      const msg = await qa.send('hole').catch((e) => e.messageRecord)
      const retry = await qa.retry()
      return [
        msg.status,
        msg.operationSummary.status,
        retry.results[0].replayed,
        msg.results[0].operationId !== msg.results[1].operationId,
      ]
    })
    assert.deepEqual(hole, ['error', 'partial', true, true])
    assert.equal(calls, before + 1)
    const stop = await page.evaluate(async () => {
      window.entered = Promise.withResolvers()
      const done = qa.send('interruption').catch((e) => e.messageRecord)
      await entered.promise
      await qa.stop()
      const msg = await done
      window.checkMode = 'committed'
      const retried = await qa.retry()
      return [msg.status, msg.operationSummary.status, retried.results[0].replayed]
    })
    assert.deepEqual(stop, ['stopped', 'pending', true])
    assert.equal(calls, before + 2)
    console.log('PASS denial before committed slot, retry after interruption, no redelivery')

    const lost = await send('unavailable')
    foreign = lost.results[0].operationId
    await page.evaluate(() => qa.switchTo())
    assert.equal((await pending()).length, 0)
    assert.equal(await page.evaluate((id) => qa.operation(id), foreign), null)
    assert.equal((await pending('workspace')).length, 1)
    const checkCount = await page.evaluate(() => checks.length)
    const isolated = await send('verify')
    assert.equal(isolated.results[1].modelContent.pending.length, 1)
    assert(!JSON.stringify(isolated.results[1]).includes(foreign))
    assert.equal(isolated.results[2].code, 'OPERATION_NOT_FOUND')
    assert.equal(await page.evaluate(() => checks.length), checkCount)
    await page.evaluate((id) => qa.remove(id), session)
    assert.equal((await pending('workspace')).length, 2)
    await page.reload()
    await page.evaluate(open, endpoint)
    const resolved = await page.evaluate(async (id) => {
      const notFound = await qa.reconcileOperation(id).catch((e) => e.code)
      window.checkMode = 'committed'
      const row = await qa.reconcileOperation(id, { scope: 'workspace' })
      const tidied = await qa.pruneOperations()
      return [notFound, row.state, checks, tidied, await qa.operation(id, { scope: 'workspace' })]
    }, foreign)
    assert.deepEqual(resolved.slice(0, 3), ['OPERATION_NOT_FOUND', 'committed', [[foreign, session]]])
    assert(resolved[3] > 0)
    assert.equal(resolved[4], null)
    assert.equal((await pending('workspace')).length, 1)
    const afterDelete = await send('again')
    assert.equal(afterDelete.results[0].code, 'ALREADY_COMMITTED')
    assert(!JSON.stringify(afterDelete).includes('PRIVATE_RECEIPT'))
    const legacy = await send('legacy')
    assert.equal(legacy.summary.status, 'pending')
    const beforeBlocked = calls
    assert.equal((await send('migration')).results[0].code, 'PENDING_WRITE')
    assert.equal(calls, beforeBlocked)
    console.log(
      'PASS workspace inspection, session deletion, orphan cleanup, key tombstone and session privacy',
    )
    // Fail each phase separately. Losing the final key-index update must also roll back the receipt.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put,
        add = IDBObjectStore.prototype.add
      window.fault = ''
      IDBObjectStore.prototype.put = function (v, key) {
        if (
          (fault === 'reserve' && v?.state === 'unknown' && v?.operationId) ||
          (fault === 'confirm' && v?.state === 'committed' && v?.result?.receipt)
        )
          throw new DOMException('PRIVATE_RECEIPT', 'QuotaExceededError')
        return put.apply(this, arguments)
      }
      IDBObjectStore.prototype.add = function (v, key) {
        if (fault === 'index' && v?.operationId && v.digest)
          throw new DOMException('PRIVATE_RECEIPT', 'QuotaExceededError')
        return add.apply(this, arguments)
      }
    })
    const savedCount = (await pending()).length
    const failedKeys = []
    for (const fault of ['reserve', 'confirm', 'index']) {
      await page.evaluate((f) => (window.fault = f), fault)
      const reply = await send('fault-' + fault)
      const { state, code, operationId } = reply.results[0]
      if (fault === 'reserve') {
        assert.equal(code, 'SAVE_FAILED')
        assert.equal(calls, beforeBlocked)
        assert.equal((await pending()).length, savedCount)
      } else {
        assert.equal(state, 'unknown')
        assert.equal(code, 'RECEIPT_SAVE_FAILED')
        failedKeys.push([fault, operationId])
      }
    }
    await page.reload()
    await page.evaluate(open, endpoint)
    assert.equal((await pending()).length, savedCount + 2)
    for (const [fault, key] of failedKeys) {
      assert.equal((await send('fault-' + fault)).results[0].code, 'PENDING_WRITE')
      await page.evaluate(async (key) => {
        window.checkMode = 'committed'
        await qa.reconcileOperation(key)
      }, key)
      assert.equal((await send('fault-' + fault)).results[0].replayed, true)
    }
    assert.equal(calls, beforeBlocked + 2)
    assert.equal((await pending()).length, savedCount)
    console.log('PASS atomic dispatch, receipt and key-index failure, recovery after reload')
    await page.evaluate(() => qa.dispose())
  })
} finally {
  model.closeAllConnections()
  model.close()
}
