// Fault injection uses deterministic OpenAI-format events; Alpine, AgentC, SDK, browser and ledger are real.
import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
const reserve = { version: 1, batch: 'A17', north: 12, south: 18, east: 0 }
const op = (name, args) => [name, args]
const plans = {
  conflict: [op('reserve_stock', reserve)],
  revoke: [op('reserve_stock', { ...reserve, version: 2 })],
  denied: [op('reserve_stock', { ...reserve, version: 3 })],
  bad: [op('reserve_stock', { ...reserve, version: 4, north: 30, south: 0 })],
  lost: [op('reserve_stock', { ...reserve, version: 4 }), op('dispatch_stock', { batch: 'A17', version: 5 })],
  again: [op('reserve_stock', { ...reserve, version: 4 })],
  out: [op('dispatch_stock', { batch: 'A17', version: 5 })],
  duplicate: [op('dispatch_stock', { batch: 'A17', version: 5 })],
  wrong: [op('dispatch_stock', { batch: 'B28', version: 5 })],
  delivery: [op('receive_stock', { batch: 'A17', version: 6 })],
}
let serial = 0,
  privateLeak = false
const server = createServer(async (req, res) => {
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) raw += chunk
  const { messages, tools } = JSON.parse(raw)
  privateLeak ||= raw.includes('LOCAL_AUDIT_ONLY')
  const start = messages.findLastIndex((m) => m.role === 'user')
  const plan = plans[messages[start].content] || []
  const next = plan[messages.slice(start).filter((x) => x.role === 'tool').length]
  const event = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({ id: 'ops', model: 'fixture', choices: [{ index: 0, delta, finish_reason }] }) +
        '\n\n',
    )
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  event({ role: 'assistant' })
  if (next && tools.some((t) => t.function.name === 'mcp__wb__' + next[0])) {
    event({
      tool_calls: [
        {
          id: 'local-' + ++serial,
          index: 0,
          type: 'function',
          function: { name: 'mcp__wb__' + next[0], arguments: JSON.stringify(next[1]) },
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
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  await harness(async ({ page, site }) => {
    const url = site + 'lab/cases/studio.html?app=warehouse&book=goods'
    const id = (name) => page.locator('#' + name)
    const ready = () =>
      id('catalog')
        .filter({ hasText: /7 个宿主工具/ })
        .waitFor()
    let approvals = 0
    page.on('dialog', async (d) => {
      if (d.type() === 'confirm') approvals++
      await d.accept()
    })
    await page.goto(url)
    await ready()
    const duplicate = await page.context().newPage()
    await duplicate.goto(url)
    await duplicate.getByRole('alert').waitFor()
    for (const id of ['use', 'grant', 'change', 'fault'])
      assert(await duplicate.locator('#' + id).isDisabled())
    await duplicate.locator('#fresh').click()
    await duplicate
      .locator('#catalog')
      .filter({ hasText: /7 个宿主工具/ })
      .waitFor()
    assert.notEqual(duplicate.url(), url)
    await duplicate.close()
    await page.evaluate(
      async (endpoint) => {
        const { agent } = await import('./console.js')
        await agent.configure({ endpoint, model: 'fixture' })
      },
      'http://127.0.0.1:' + server.address().port + '/v1',
    )
    const call = async (q, fault = 'none') =>
      page.evaluate(
        async ({ q, fault }) => {
          document.querySelector('#fault').value = fault
          const { agent: a } = await import('./console.js')
          const result = await a.send(q)
          await a.commit()
          return result.results.map((x) => [x.name, x.state, x.code ?? null, x.replayed])
        },
        { q, fault },
      )
    assert.equal((await call('conflict', 'conflict'))[0][2], 'STALE_VERSION')
    assert.equal((await call('revoke', 'revoke'))[0][2], 'FORBIDDEN')
    assert.equal((await call('denied'))[0][2], 'FORBIDDEN')
    assert.equal(approvals, 2)
    await id('grant').click()
    await id('version')
      .filter({ hasText: /版本 4$/ })
      .waitFor()
    assert.equal((await call('bad'))[0][2], 'LIMIT')
    const lost = await call('lost', 'offline')
    assert.equal(lost[0][1], 'unknown')
    assert.equal(lost[1][2], 'PENDING_WRITE')
    assert.equal(approvals, 4)
    await page.reload()
    await ready()
    await id('pending').waitFor()
    assert.equal((await call('again'))[0][2], 'PENDING_WRITE')
    assert.equal(approvals, 4)
    await id('toggle').click()
    await id('catalog').filter({ hasText: '扩展已卸载' }).waitFor()
    assert(await id('pending').getByRole('button').isDisabled())
    assert.deepEqual(await call('again'), [])
    await id('toggle').click()
    await ready()
    await id('new').click()
    await id('elsewhere').waitFor()
    await id('online').click()
    await id('elsewhere').getByRole('button').click()
    await id('receipts').waitFor({ state: 'hidden' })
    assert.equal((await call('again'))[0][2], 'ALREADY_COMMITTED')
    assert.equal((await call('out'))[0][1], 'committed')
    assert.equal((await call('duplicate'))[0][3], true)
    assert.equal((await call('wrong'))[0][2], 'IDEMPOTENCY_CONFLICT')
    assert.equal((await call('delivery'))[0][1], 'committed')
    assert.equal(approvals, 6)
    assert.equal(privateLeak, false)
    const final = await page.evaluate(async () => {
      const { connect } = await import('./bridge.js')
      const db = connect('warehouse', 'goods', 'operator')
      const record = await db.call({ type: 'read' })
      db.close()
      const { agent } = await import('./console.js')
      return { ...record, pending: (await agent.pendingOperations({ scope: 'workspace' })).length }
    })
    assert.equal(final.pending, 0)
    assert.equal(final.version, 7)
    assert.equal(final.data.destination, 36)
    assert.deepEqual(final.data.stock, { north: 25, south: 14, east: 20 })
    assert.equal(final.events.filter((e) => e.name === 'reserve_stock').length, 1)
    console.log(
      'PASS recovery across reload, unmount, new session, stale revision, denial, replay and redaction',
      serial,
    )
    const results = await page.evaluate(async () => {
      const { connect } = await import('./bridge.js')
      const instances = []
      const db = (kind, role, book = 'load') => {
        const c = connect(kind, book, role)
        instances.push(c)
        return c.call
      }
      try {
        const clients = Array.from({ length: 5 }, () => db('theatre', 'operator'))
        const call = clients[0],
          read = () => call({ type: 'read' })
        const args = { order: 'T12', first: 4, row: 'A', count: 2, version: 1 }
        const write = (op, args, operationId = crypto.randomUUID()) => ({
          type: 'write',
          op,
          args,
          operationId,
        })
        const race = await Promise.all(
          Array.from({ length: 100 }, (_, i) => clients[i % 5](write('hold_seats', args))),
        )
        const winning = race.find((x) => x.ok)
        const receipt = winning.receipt.operationId
        const more = await Promise.all(
          Array.from({ length: 80 }, (_, i) => clients[i % 5](write('hold_seats', args, receipt))),
        )
        const colliding = await call(write('hold_seats', { ...args, first: 5 }, receipt))
        const second = await call(write('hold_seats', { ...args, version: 2, first: 5, order: 'T23' }))
        const now = await read()
        await call({ type: 'control', op: 'change' })
        const expired = await call(write('issue_tickets', { order: 'T12', version: 3 }))
        const hold = await call(write('hold_seats', { ...args, version: 3 }))
        const issued = await call(write('issue_tickets', { order: 'T12', version: 4 }))
        const bad = await call(write('exchange_seats', { ...args, version: 5, first: 3 }))
        const unchanged = await read()
        const repaid = await call(write('refund_tickets', { order: 'T12', version: 5 }))
        const twice = await call(write('refund_tickets', { order: 'T12', version: 6 }))
        const after = await read()
        const isolated = await db('theatre', 'operator', 'other')({ type: 'read' })
        const old = await call({ type: 'check', operationId: receipt })
        const editor = db('press', 'editor'),
          reviewer = db('press', 'reviewer')
        const draft = { version: 1, report: 'R1', source: 'D1', east: 43, west: 24, count: 3 }
        const fake = await editor(write('draft_report', { ...draft, east: 61 }))
        const created = await editor(write('draft_report', draft))
        const review = write('review_report', { version: 2, decision: 'approve', report: 'R1' })
        const self = await editor(review)
        const verdict = await reviewer(review)
        await editor({ type: 'control', op: 'change' })
        const obsolete = await editor(write('publish_report', { report: 'R1', version: 4 }))
        const draft2 = await editor(
          write('draft_report', { version: 4, report: 'R2', source: 'D2', east: 55, west: 56, count: 5 }),
        )
        const no = await reviewer(write('review_report', { report: 'R2', version: 5, decision: 'reject' }))
        const refused = await editor(write('publish_report', { version: 6, report: 'R2' }))
        const press = await reviewer({ type: 'read' })
        return {
          race: race.filter((x) => x.ok).length,
          stale: race.filter((x) => x.code === 'STALE_VERSION').length,
          replays: more.filter((x) => x.ok && x.receipt.operationId === receipt).length,
          errors: [colliding, second, expired, bad, twice, fake, self, obsolete, refused].map((x) => x.code),
          accepted: [hold, issued, repaid, created, verdict, draft2, no].every((x) => x.ok),
          now: now.version,
          old: old.result.modelContent.state || old.result.modelContent.status,
          unchanged: unchanged.data.tickets.T12.seats,
          net: after.data.journal.map((j) => j.change),
          other: isolated.version,
          live: press.data.live,
          review: press.data.reports.R2.state,
        }
      } finally {
        for (const c of instances) c.close()
      }
    })
    assert.deepEqual(results, {
      race: 1,
      stale: 99,
      replays: 80,
      errors: [
        'REPLAY_MISMATCH',
        'SEATS_TAKEN',
        'STALE_TICKET',
        'SEATS_TAKEN',
        'STALE_TICKET',
        'RECALCULATE',
        'FORBIDDEN',
        'STALE_SOURCE',
        'STAGE',
      ],
      accepted: true,
      now: 2,
      old: 'held',
      unchanged: ['A4', 'A5'],
      net: [240, -240],
      other: 1,
      live: null,
      review: 'rejected',
    })
    console.log('PASS competing hosts, expirations, no double refunds, isolation and dual control', results)
  })
} finally {
  server.closeAllConnections()
  server.close()
}
