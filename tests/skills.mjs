// Real guest + host + model HTTP boundary. Only the model replies are scripted.
import assert from 'node:assert/strict'
import { harness } from './harness.mjs'

let seq = 0
const call = (name, args = {}) => ({
  id: 'skill' + ++seq,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
})
function response(calls) {
  const delta = calls.length
    ? { tool_calls: calls.map((call, index) => ({ ...call, index })) }
    : { content: '**OK**' }
  return (
    [{ role: 'assistant' }, delta, {}]
      .map(
        (d, i) =>
          'data: ' +
          JSON.stringify({
            id: 'skills',
            model: 'test',
            object: 'chat.completion.chunk',
            choices: [
              {
                delta: d,
                index: 0,
                finish_reason: i === 2 ? (calls.length ? 'tool_calls' : 'stop') : null,
              },
            ],
          }) +
          '\n\n',
      )
      .join('') + 'data: [DONE]\n\n'
  )
}
const path = (body, name) => {
  const system = body.messages[0].content
  const segment = system.split('<name>' + name + '</name>')[1]?.split('</skill>')[0]
  return segment?.match(/<location>([^<]+)<\/location>/)?.[1]
}
const read = (name) => (body) => [call('read', { path: path(body, name) })]
const tool = (name) => () => [call('mcp__wb__' + name)]
const keys = (b) =>
  b.tools
    .map((t) => t.function.name)
    .filter((n) => n.startsWith('mcp__wb__qa_'))
    .map((n) => n.slice(9))
    .sort()
await harness(async ({ page, site }) => {
  let actions = [],
    requests = []
  await page.route('**/v1/chat/completions', async (route) => {
    const body = route.request().postDataJSON()
    requests.push(body)
    const next = actions.shift()
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: response(next ? next(body) : []),
    })
  })
  await page.goto(site + 'minimal.html')
  await page.evaluate(async () => {
    const a = (window.qa = (await import('./minimal.js')).agent)
    await a.configure({
      model: 'test',
      endpoint: location.origin + '/v1',
      transport: 'direct',
      window: 131072,
      output: 4096,
    })
    window.hist = []
    window.counts = { runs: 0, permits: 0 }
    a.onEvent((e) => {
      if (['tool-visibility', 'skill-loaded'].includes(e.type)) window.hist.push(e)
    })
    const make = (n) => ({
      name: 'qa_' + n,
      description: 'DESC_' + n,
      inputSchema: { type: 'object', additionalProperties: false, properties: {} },
      run: () => ({ n }),
    })
    const write = (name, allowed) => ({
      ...make(name),
      effect: 'write',
      authorize() {
        ++window.counts.permits
        return allowed
      },
      run() {
        return { ok: true, modelContent: { done: true }, receipt: { revision: ++window.counts.runs } }
      },
    })
    window.orders = {
      id: 'orders',
      version: '1',
      skills: [
        {
          name: 'billing',
          description: 'Compute balances',
          body: 'BODY_BILL',
          tools: ['qa_balance', 'qa_shared', 'qa_deny', 'qa_save'],
        },
        {
          name: 'returns',
          description: 'Check returns',
          body: 'BODY_RETURN',
          tools: ['qa_return', 'qa_shared'],
        },
        { name: 'plain', description: 'Read tips', body: 'BODY_PLAIN' },
      ],
      tools: [
        make('public'),
        make('balance'),
        make('shared'),
        make('return'),
        write('deny', false),
        write('save', true),
      ],
    }
    await a.mount(window.orders)
    await a.mount({
      id: 'travel',
      version: '1',
      skills: [{ name: 'tickets', description: 'Train schedule', body: 'BODY_TICKET', tools: ['qa_rail'] }],
      tools: [make('rail')],
    })
    window.invoke = async (input) => {
      window.hist.length = 0
      const r = await a.send(input)
      return {
        status: r.status,
        steps: r.steps.map(({ name, ok }) => [name, ok]),
        outcomes: r.results.map(({ name, state, code }) => [name, state, code ?? null]),
        events: window.hist,
        counts: window.counts,
        process: a.getState().processId,
        pending: (await a.pendingOperations()).length,
      }
    }
  })
  async function run(input, ...script) {
    requests = []
    actions = [...script]
    const r = await page.evaluate((input) => window.invoke(input), input)
    if (process.env.WB_DEBUG_SKILLS) console.log(input, JSON.stringify(r), requests.map(keys))
    assert.equal(r.status, 'done')
    assert.equal(actions.length, 0)
    assert.equal(requests.length, script.length + 1)
    const projections = r.events.filter((e) => e.type === 'tool-visibility')
    assert.deepEqual(
      projections.map((e) => [e.visible, e.schemaBytes]),
      requests.map((b) => [b.tools.length, Buffer.byteLength(JSON.stringify(b.tools))]),
    )
    if (input !== 'removed')
      for (const b of requests) assert(b.tools.some((t) => t.function.name === 'mcp__wb__write_status'))
    return r
  }
  const initial = ['qa_public']
  const billing = ['qa_balance', 'qa_deny', 'qa_public', 'qa_save', 'qa_shared']
  const report = await run(
    'combine',
    read('billing'),
    tool('qa_balance'),
    read('returns'),
    read('tickets'),
    tool('qa_rail'),
  )
  assert(path(requests[0], 'billing'))
  assert(!/BODY_|DESC_balance|qa_balance/.test(JSON.stringify(requests[0])))
  assert.deepEqual(requests.map(keys), [
    initial,
    billing,
    billing,
    [...billing, 'qa_return'].sort(),
    ...[1, 2].map(() => [...billing, 'qa_return', 'qa_rail'].sort()),
  ])
  assert.deepEqual(report.outcomes, [
    ['qa_balance', 'succeeded', null],
    ['qa_rail', 'succeeded', null],
  ])
  assert.deepEqual(
    report.events.filter((e) => e.type === 'skill-loaded').map((e) => e.skill),
    ['billing', 'returns', 'tickets'],
  )
  const oldPath = path(requests[0], 'billing')
  const denied = await run(
    'read ' + oldPath,
    tool('qa_save'),
    read('plain'),
    (body) => [...read('billing')(body), ...tool('qa_save')()],
    tool('qa_deny'),
    tool('qa_save'),
  )
  assert.deepEqual(requests.map(keys), [initial, initial, initial, billing, billing, billing])
  assert.deepEqual(denied.outcomes, [
    ['qa_save', 'not_committed', 'SKILL_REQUIRED'],
    ['qa_save', 'not_committed', 'SKILL_REQUIRED'],
    ['qa_deny', 'not_committed', 'FORBIDDEN'],
    ['qa_save', 'committed', null],
  ])
  assert.deepEqual(denied.counts, { permits: 2, runs: 1 })
  assert.equal(denied.pending, 0)
  assert.equal(report.process, denied.process)
  await page.evaluate(() => window.qa.mount({ ...window.orders, version: '2' }, { replace: true }))
  const newMount = await run(
    'refresh',
    () => [call('read', { path: oldPath })],
    read('billing'),
    read('billing'),
  )
  assert.notEqual(oldPath, path(requests[0], 'billing'))
  assert.deepEqual(requests.map(keys), [initial, initial, billing, billing])
  assert.equal(newMount.events.filter((e) => e.type === 'skill-loaded').length, 1)
  assert.equal(report.process, newMount.process)
  const snapshot = await page.evaluate(() => window.qa.createSnapshot('after loading skills'))
  await page.evaluate((id) => window.qa.restoreSnapshot(id), snapshot.id)
  await run('after restore')
  assert.deepEqual(requests.map(keys), [initial])
  await page.evaluate(() => window.qa.switchTo())
  await run('new session', read('tickets'))
  assert.deepEqual(requests.map(keys), [initial, [...initial, 'qa_rail']])
  await page.evaluate(() => window.qa.unmount('orders'))
  await run('removed')
  assert.equal(path(requests[0], 'billing'), undefined)
  assert.deepEqual(keys(requests[0]), [])
  await page.evaluate(() => window.qa.dispose())
  console.log(
    'PASS same-turn disclosure, multi-skill union, multiple packages, writes, refresh and isolation',
  )
}, true)

await harness(async ({ page, site }) => {
  const bodies = []
  let pause = false
  const paused = Promise.withResolvers(),
    release = Promise.withResolvers()
  await page.route('**/_wb/chat', async (route) => {
    const b = route.request().postDataJSON()
    bodies.push(b)
    const last = b.messages.at(-1)
    const loaded = b.tools.some((t) => t.function.name === 'mcp__wb__west_stock')
    if (pause && loaded) {
      paused.resolve()
      await release.promise
      return route.abort().catch(() => {})
    }
    let calls = []
    if (last.role === 'user') calls = read('stock')(b)
    else if (last.role === 'tool' && loaded && b.messages.at(-2).tool_calls?.[0]?.function.name === 'read')
      calls = tool('west_stock')()
    await route.fulfill({ contentType: 'text/event-stream', body: response(calls) })
  })
  await page.goto(site + 'minimal.html')
  await page.getByText('技能与工具', { exact: true }).click()
  await page.waitForURL('**/skills.html')
  await page.locator('#address').fill(site + 'v1')
  await page.locator('#model').fill('demo')
  await page.locator('#config button').click()
  await page.waitForFunction(() => !document.querySelector('#settings').open)
  const send = async () => {
    await page.locator('#examples button').first().click()
    await page.locator('#ask button[type=submit]').click()
  }
  for (const n of [162, 172]) {
    if (n === 172) await page.locator('#change').click()
    await send()
    await page.getByText('本轮完成', { exact: true }).waitFor()
    const [b1, b2, b3] = bodies.slice(-3)
    assert(!b1.tools.some((t) => t.function.name === 'mcp__wb__west_stock'))
    assert(b2.tools.some((t) => t.function.name === 'mcp__wb__west_stock'))
    assert(b3.messages.at(-1).content.includes(String(n)))
    assert.equal(await page.locator('#tiles .loaded').count(), 1)
    assert((await page.locator('#events').innerText()).includes('west_stock · 有回执'))
    assert.equal(await page.locator('#feed strong').last().innerText(), 'OK')
  }
  pause = true
  await send()
  await Promise.race([
    paused.promise,
    page.waitForTimeout(16000).then(() => {
      throw Error('Missing second request')
    }),
  ])
  await page.locator('#stop').click()
  release.resolve()
  await page.getByText('已停止', { exact: true }).waitFor()
  pause = false
  const from = bodies.length
  await page.locator('#ask button[type=submit]').click()
  await page.getByText('本轮完成', { exact: true }).waitFor()
  assert(!bodies[from].tools.some((t) => t.function.name === 'mcp__wb__west_stock'))
  await page.locator('#reset').click()
  await page.getByText('已打开独立对话', { exact: false }).waitFor()
  assert.equal(await page.locator('#tiles .loaded').count(), 0)
  assert.equal(await page.locator('#events li').count(), 0)
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 760 })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  console.log(
    'PASS demo page, two random-access reads, changed data, cancellation, retry, new conversation and mobile width',
  )
})
