// Live browser interaction and a second, read-only view of the authoritative IndexedDB ledger.
import { harness } from './harness.mjs'
import { liveProfile } from './live-profile.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const recovery = process.argv[2] === 'recovery'
const app = recovery ? 'warehouse' : process.argv[2] || 'warehouse'
const model = liveProfile(),
  book = 'qa-' + randomUUID()
await harness(async ({ site, page }) => {
  const id = (name) => page.locator('#' + name)
  const url = site + 'lab/cases/studio.html?app=' + app + '&book=' + book
  const approvals = [],
    trace = []
  let agree = true,
    leaked = false
  page.on('dialog', async (d) => {
    if (d.type() === 'beforeunload') {
      await d.accept()
      return
    }
    approvals.push({ op: d.message().split('\n')[1]?.slice(0, 17), agree })
    await (agree ? d.accept() : d.dismiss())
  })
  page.on('request', (r) => {
    if (!r.url().endsWith('/_wb/chat')) return
    const b = r.postDataJSON()
    if (
      /LOCAL_AUDIT_ONLY/.test(JSON.stringify(b.messages)) ||
      (model.key && JSON.stringify(b).includes(model.key))
    )
      leaked = true
    trace.push({ model: b.model, tools: b.tools?.length })
  })
  const waitReady = () =>
    id('catalog')
      .filter({ hasText: /[78] 个宿主工具/ })
      .waitFor({ timeout: 19000 })
  async function configure() {
    await waitReady()
    await id('summaryModel').click()
    await id('api').fill(model.endpoint)
    await id('modelId').fill(model.model)
    await id('secret').fill(model.key)
    await id('model').locator('button').click()
    await id('status').filter({ hasText: '设置已保存' }).waitFor()
  }
  const read = () =>
    page.evaluate(
      async (key) =>
        new Promise((resolve, reject) => {
          const db = indexedDB.open('workbench-example-products-v1')
          db.onsuccess = () => {
            const t = db.result.transaction('ledgers').objectStore('ledgers').get(key)
            t.onsuccess = () => {
              const { version, events, data, receipts } = t.result
              resolve({ version, events, data, receipts: Object.keys(receipts).length })
              db.result.close()
            }
            t.onerror = () => reject(t.error)
          }
          db.onerror = () => reject(db.error)
        }),
      app + '/' + book,
    )
  const agentState = () =>
    page.evaluate(async () => {
      const { agent: a } = await import('./console.js')
      const t = a.getState(),
        m = t.session.messages.at(-1)
      return {
        id: t.processId,
        pending: (await a.pendingOperations()).length,
        n: t.session.messages.length,
        results: m?.results?.map((x) => [x.name, x.state, x.code, x.replayed]),
        status: m?.status,
        summary: m?.operationSummary?.status,
      }
    })
  const turn = async (q, fault) => {
    if (fault) {
      await id('runbook').evaluate((e) => (e.open = true))
      await id('fault').selectOption(fault)
    }
    await id('question').fill(q)
    const count = trace.length
    const request = page.waitForRequest((r) => r.url().endsWith('/_wb/chat'), { timeout: 60000 })
    await id('send').click()
    await request
    await id('stop').waitFor({ state: 'hidden', timeout: 210000 })
    await page.waitForFunction(() => !document.getElementById('send').disabled)
    const state = await agentState()
    const ledger = await read()
    console.log(
      JSON.stringify({
        q,
        modelRequests: trace.length - count,
        version: ledger.version,
        approvals: approvals.length,
        ...state,
        summaryText: (await id('transcript').innerText()).slice(-175),
      }),
    )
    assert.equal(state.status, 'done')
    assert.equal(leaked, false)
    assert.equal(await id('version').getAttribute('data-version'), String(ledger.version))
    return { ...ledger, ...state }
  }
  const changeRole = async () => {
    const dest = (await id('switch').innerText()).includes('复核员') ? 'reviewer' : 'editor'
    await id('switch').click()
    await page.waitForURL('**&role=' + dest)
    await waitReady()
    assert.equal(await id('secret').inputValue(), '')
    await configure()
  }
  await page.goto(url)
  await configure()
  assert.equal((await read()).version, 1)
  if (recovery) {
    const initial = await turn(
      '请给 A17 预留北仓 12 件、南仓 18 件、东仓 0 件。只做预留，后续等我决定。',
      'offline',
    )
    assert.equal(initial.receipts, 1)
    assert.equal(initial.pending, 1)
    assert.equal(approvals.length, 1)
    assert.equal(initial.data.transfers.A17.state, 'reserved')
    await page.reload()
    await waitReady()
    await id('pending').waitFor()
    await id('question').fill('请检查门店库存。')
    await id('send').click()
    await id('modelHelp').filter({ hasText: '密钥' }).waitFor()
    assert.equal(await id('question').inputValue(), '请检查门店库存。')
    assert.equal(await id('secret').inputValue(), '')
    await id('summaryModel').click()
    await configure()
    await id('toggle').click()
    await id('catalog').filter({ hasText: '扩展已卸载' }).waitFor()
    assert(await id('pending').getByRole('button').isDisabled())
    await id('toggle').click()
    await waitReady()
    await id('new').click()
    await id('elsewhere').waitFor()
    await id('online').click()
    await id('elsewhere').getByRole('button').click()
    await id('receipts').waitFor({ state: 'hidden' })
    const finish = await turn('查一下 A17 现在实际预留了多少件，只查询。')
    assert.equal(finish.version, initial.version)
    assert.equal(finish.receipts, 1)
    assert.equal(approvals.length, 1)
    assert(finish.results.some((x) => x[0] === 'transfer_book'))
    assert((await id('transcript').innerText()).includes('30'))
  } else if (app === 'warehouse') {
    const r = await turn('给 A17 做运费最低的调拨，先预留，不要发货。', 'lost')
    const t = r.data.transfers.A17
    assert(t && t.state === 'reserved' && t.freight === 72)
    assert.deepEqual(t.parts, { south: 18, north: 12, east: 0 })
    assert.equal(r.pending, 0)
    assert.equal(r.receipts, 1)
    assert(r.results.some((x) => x[0] === 'write_status'))
    const sent = await turn('刚才这一单现在发货，先别签收。')
    assert.equal(sent.data.transfers.A17.state, 'shipped')
    assert.deepEqual(sent.data.stock, { north: 25, south: 14, east: 20 })
    assert.equal(sent.data.destination, 6)
    const received = await turn('已到店。签收这一单，核对各仓和门店的最终库存。')
    assert.equal(received.data.destination, 36)
    assert.equal(received.receipts, 3)
    assert.equal(received.data.transfers.A17.state, 'received')
    assert.equal(approvals.length, 3)
    assert.equal(received.id, r.id)
  } else if (app === 'theatre') {
    const r = await turn('帮我用 T12 在 B 排选最靠左的两个可用连座，先留座，不要出票。')
    assert.deepEqual(r.data.tickets.T12.seats, ['B2', 'B3'])
    assert.equal(r.data.tickets.T12.status, 'held')
    await id('change').click()
    await id('version')
      .filter({ hasText: /版本 3$/ })
      .waitFor()
    const check = await turn('看看刚才留的位置还有效吗？只查询，不要重新占座。')
    assert.equal(check.version, 3)
    assert.equal(check.data.journal.length, 0)
    const issued = await turn('那就用同一订单 T12 重新保留 B2、B3 两个座位，保留成功后直接出票。')
    assert.equal(issued.data.tickets.T12.status, 'issued')
    assert.equal(issued.data.journal[0].change, 180)
    const exchange = await turn('把这两张票改成 A 排的 4、5 号。')
    assert.deepEqual(exchange.data.tickets.T12.seats, ['A4', 'A5'])
    assert.deepEqual(
      exchange.data.journal.map((j) => j.change),
      [180, 60],
    )
    agree = false
    const declined = await turn('这两张都退掉。')
    assert.equal(declined.version, exchange.version)
    assert.equal(declined.data.tickets.T12.status, 'issued')
    assert(declined.results.some((x) => x[2] === 'FORBIDDEN'))
    agree = true
    const refunded = await turn('之前取消了退票申请，现在确认需要退掉 T12，重新申请。')
    assert.equal(refunded.data.tickets.T12.status, 'refunded')
    assert.deepEqual(
      refunded.data.journal.map((j) => j.change),
      [180, 60, -240],
    )
    assert.equal(refunded.receipts, 5)
    assert.equal(approvals.length, 6)
  } else if (app === 'press') {
    const r = await turn('按当前收货清单去重并忽略作废行，算出两区各自的件数和有效笔数，提交为新草稿 R1。')
    assert.deepEqual(r.data.reports.R1, { source: 'D1', east: 43, west: 24, count: 3, state: 'draft' })
    const reject = await turn('我作为编辑可以直接批准 R1 吗？先只查权限。')
    assert.equal(reject.version, 2)
    await changeRole()
    assert.equal((await agentState()).n, 0)
    const checked = await turn('对照原始清单复核 R1，数据正确就批准这份报告。')
    assert.equal(checked.data.reports.R1.state, 'approved')
    assert.equal(checked.data.live, null)
    await changeRole()
    assert.equal((await agentState()).n, 4)
    const live = await turn('请发布已经通过复核的 R1 到演示看板。')
    assert.equal(live.data.live, 'R1')
    await id('change').click()
    await id('version')
      .filter({ hasText: /版本 5$/ })
      .waitFor()
    const r2 = await turn('有新数据了，用最新清单重新统计去重且排除作废行后的有效值。另存草稿 R2。')
    assert.deepEqual(r2.data.reports.R2, { source: 'D2', east: 55, west: 56, count: 5, state: 'draft' })
    await changeRole()
    const checked2 = await turn('核对 R2 的结果并通过复核。')
    assert.equal(checked2.data.reports.R2.state, 'approved')
    await changeRole()
    const live2 = await turn('现在发布第二版 R2。')
    assert.equal(live2.data.live, 'R2')
    assert.equal(live2.data.reports.R1.state, 'archived')
    const roll = await turn('先退回之前正式发布的第一版 R1，保留第二版的档案。')
    assert.equal(roll.data.live, 'R1')
    assert.equal(roll.data.reports.R2.state, 'archived')
    assert.equal(roll.receipts, 7)
    assert.equal(approvals.length, 7)
  }
  assert(trace.length > 0 && trace.every((x) => x.model === model.model))
  assert.equal((await agentState()).pending, 0)
  assert.equal(leaked, false)
  console.log('PASS', app, { requests: trace.length, approvals: approvals.length, receiptLeak: leaked })
})
