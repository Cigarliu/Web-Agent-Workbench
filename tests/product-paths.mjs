// Independent UI regression with synthetic input and a loopback service.
import { createServer } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import { join } from 'node:path'
import { mkdir, writeFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { harness } from './harness.mjs'
const keep = !!process.env.WB_SHOTS
const out = keep ? join(process.env.WB_SHOTS, 'product-paths') : await mkdtemp(join(tmpdir(), 'wb-journey-'))
await mkdir(out, { recursive: true })
if (keep) process.env.WB_SHOTS = out
const results = [],
  approvals = [],
  apiReplies = [],
  tasks = []
let agree = true,
  seq = 0
const check = (label, ok, detail = {}, soft = false) => {
  const status = ok ? 'PASS' : soft ? 'OBS' : 'FAIL'
  console.log(status, label, JSON.stringify(detail))
  results.push({ status, label, detail })
}
const until = async (test, msg = 'visible', timeout = 6000) => {
  let deadline = Date.now() + timeout
  do {
    if (await test()) return
    await wait(80)
  } while (Date.now() < deadline)
  throw Error('timeout ' + msg)
}
const mock = createServer(async (req, res) => {
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'cases-local' }] }))
  if (!req.url.endsWith('/chat/completions')) {
    res.writeHead(404)
    return res.end()
  }
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw)
  const offer = (body.tools || []).map((t) => t.function.name)
  if (seq === 0) console.log('OFFER', offer.join(' '))
  if (raw.includes('LOCAL_AUDIT_ONLY')) check('private field leak', false)
  const last = body.messages.at(-1)
  if (last.role === 'tool') {
    apiReplies.push(last.content)
    console.log('TOOL', String(last.content).slice(0, 240))
  }
  const task = tasks.shift()
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const emit = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'synthetic',
          object: 'chat.completion.chunk',
          model: 'cases-local',
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  emit({ role: 'assistant' })
  if (task) {
    const [op, args] = task
    const name = offer.find((n) => n === op || n.endsWith('__' + op)) || op
    emit({
      tool_calls: [
        {
          id: 'cmd' + ++seq,
          index: 0,
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    })
    emit({}, 'tool_calls')
  } else {
    emit({ content: '请查看账本和回执。' })
    emit({}, 'stop')
  }
  res.end('data: [DONE]\n\n')
})
await new Promise((r) => mock.listen(0, '127.0.0.1', r))
const endpoint = 'http://127.0.0.1:' + mock.address().port + '/v1'
try {
  await harness(async ({ page: p, site, shot }) => {
    const base = site + 'lab/cases/studio.html'
    p.setDefaultTimeout(9000)
    const $ = (id, page = p) => page.locator('#' + id)
    const ready = async (page = p) => {
      await $('catalog', page)
        .filter({ hasText: /\d+ 个宿主工具/ })
        .waitFor({ timeout: 13000 })
      await until(async () => await $('send', page).isEnabled())
      await wait(100)
    }
    const monitor = (page) =>
      page.on('dialog', async (d) => {
        if (d.type() === 'beforeunload') {
          await d.accept()
          return
        }
        approvals.push([d.message().slice(0, 180), agree])
        await (agree ? d.accept() : d.dismiss())
      })
    monitor(p)
    const goto = async (path = '') => {
      await p.goto(base + path)
      await ready()
    }
    const state = async (page = p) => ({
      version: +(await $('version', page).getAttribute('data-version')),
      metrics: await $('indicators', page).innerText(),
      items: await $('items', page).innerText(),
      permission: await $('grant', page).innerText(),
      events: await $('events', page).textContent(),
    })
    const nav = async (name) => {
      await p.getByRole('link', { name, exact: true }).click()
      await ready()
    }
    const config = async (page = p) => {
      if (!(await $('settings', page).evaluate((e) => e.open))) await $('summaryModel', page).click()
      await $('api', page).fill(endpoint)
      await $('modelId', page).fill('cases-local')
      await $('model', page).locator('button').click()
      await until(async () => !(await $('settings', page).evaluate((e) => e.open)), 'configured')
    }
    const turn = async (text, ops = [], fault = '', yes = true, page = p) => {
      if (fault) {
        if (!(await $('runbook', page).evaluate((e) => e.open)))
          await $('runbook', page).locator('summary').click()
        await $('fault', page).selectOption(fault)
      }
      agree = yes
      const count = approvals.length,
        start = apiReplies.length
      tasks.splice(0, tasks.length, ...ops)
      await $('question', page).fill(text)
      await $('send', page).click()
      await until(
        async () =>
          (await $('send', page).isEnabled()) &&
          (await $('stop', page).isHidden()) &&
          (await $('transcript', page).getByText(text, { exact: true }).count()) > 0,
        'turn ' + text,
        40000,
      )
      await wait(180)
      const a = await state(page)
      console.log(
        'TURN',
        text,
        'v',
        a.version,
        'approvals',
        approvals.length - count,
        'status',
        await $('status', page).innerText(),
      )
      return {
        ...a,
        dialogs: approvals.length - count,
        replies: apiReplies.slice(start),
        remaining: tasks.splice(0),
      }
    }
    try {
      if (!process.env.ONLY || process.env.ONLY === 'basic') {
        await goto()
        check(
          '入口默认显示调拨且对话已就绪',
          (await $('heading').innerText()) === '跨仓调拨' && (await state()).version === 1,
        )
        await shot('warehouse-first')
        await $('use').click()
        check(
          '未连接时示例填入输入框而未提交',
          (await $('question').inputValue()).includes('A17') && (await $('transcript').innerText()) === '',
        )
        await $('send').click()
        check(
          '点击发送引导填写模型且草稿保留',
          (await $('modelId').isVisible()) && (await $('question').inputValue()).includes('A17'),
        )
        const duplicate = await p.context().newPage()
        duplicate.setDefaultTimeout(8500)
        let errors = []
        duplicate.on('pageerror', (e) => errors.push(e.message))
        await duplicate.goto(base)
        await duplicate.getByRole('alert').waitFor()
        await wait(120)
        const old = await $('version').innerText()
        check(
          '第二个同身份标签显示占用及重新连接',
          await duplicate.getByRole('button', { name: '重新连接' }).isVisible(),
        )
        if (keep) await duplicate.screenshot({ path: join(out, 'duplicate.png') })
        if (await $('use', duplicate).isEnabled()) await $('use', duplicate).click()
        const dupeActive =
          (await $('use', duplicate).isEnabled()) && !(await $('question', duplicate).count())
        check('同身份标签受阻时禁用不可用的示例按钮', !dupeActive, { dupeActive })
        if (await $('grant', duplicate).isEnabled()) await $('grant', duplicate).click()
        await wait(380)
        const changed = old !== (await $('version').innerText())
        check('同身份标签受阻时不允许修改主标签授权', !changed, {
          changed,
          old,
          now: await $('version').innerText(),
        })
        if (changed) await $('grant', p).click()
        if (await $('fresh', duplicate).isEnabled()) await $('fresh', duplicate).click()
        await duplicate.waitForURL(/book=/, { timeout: 2600 }).catch(() => {})
        if (duplicate.url().includes('book=')) await ready(duplicate)
        const feedback = await $('feedback', duplicate).textContent()
        check(
          '同身份标签另开账本无内部错误',
          !/Cannot access|undefined|initialization/.test(feedback) &&
            duplicate.url().includes('book=') &&
            (await $('send', duplicate).isEnabled()),
          { feedback, errors },
        )
        await duplicate.close()
        await wait(200)
        await $('fresh').click()
        await p.waitForURL(/book=/)
        await ready()
        const book = new URL(p.url()).searchParams.get('book')
        await $('change').click()
        await until(async () => (await state()).version === 2)
        await nav('剧场票务')
        check(
          '剧场初始状态可理解',
          (await $('heading').innerText()) === '剧场票务' && (await p.locator('#view .free').count()) === 20,
        )
        await p.setViewportSize({ width: 360, height: 720 })
        await wait(160)
        await shot('theatre-mobile')
        check('剧场窄屏无整体横滚', await p.evaluate(() => document.body.scrollWidth <= innerWidth))
        await nav('跨仓调拨')
        check(
          '跨应用返回上个账本有导航或保留编号',
          (await $('version').innerText()).includes(book) ||
            !!(await p.getByText(book, { exact: true }).count()),
          { book, now: await $('version').innerText() },
          true,
        )
        await nav('数据发布')
        await $('change').click()
        await until(async () => (await state()).version === 2)
        check(
          '切换清单后账本明显显示当前数据源编号',
          /D2/.test(await p.locator('article').innerText()),
          {},
          true,
        )
        await shot('press-mobile')
        await $('question').fill('编辑未发送的草稿')
        await $('switch').click()
        await p.waitForURL(/role=reviewer/)
        await ready()
        check(
          '复核员不带编辑草稿且看到同一账本',
          (await $('question').inputValue()) === '' && (await state()).version === 2,
        )
        await $('question').fill('复核员未发送的草稿')
        await $('switch').click()
        await p.waitForURL(/role=editor/)
        await ready()
        check('编辑切回恢复自己的草稿', (await $('question').inputValue()) === '编辑未发送的草稿')
        await $('switch').click()
        await p.waitForURL(/role=reviewer/)
        await ready()
        await nav('跨仓调拨')
        await nav('数据发布')
        check(
          '跨应用返回仍保持复核员身份与对应草稿',
          (await $('label').innerText()).includes('复核员') &&
            (await $('question').inputValue()) === '复核员未发送的草稿',
          { role: await $('label').innerText(), draft: await $('question').inputValue() },
          true,
        )
        await p.setViewportSize({ width: 1366, height: 820 })
      }
      if (!process.env.ONLY || process.env.ONLY === 'warehouse') {
        await goto('?app=warehouse&book=QAstock')
        await config()
        const reserve = (version) => [
          'reserve_stock',
          { batch: 'A17', north: 12, south: 18, east: 0, version },
        ]
        let r = await turn('先取消预留', [reserve(1)], 'offline', false)
        check(
          '拒绝确认不会修改账本且不会消耗异常开关',
          r.version === 1 && r.dialogs === 1 && (await $('fault').inputValue()) === 'offline',
        )
        r = await turn('请给 A17 预留 30 件', [reserve(1)])
        check(
          '模拟回执离线只提交一次',
          r.version === 2 &&
            r.dialogs === 1 &&
            r.items.includes('已预留') &&
            (await $('online').isVisible()) &&
            (await $('pending').isVisible()),
          { state: r.items },
        )
        await shot('stock-pending')
        await $('new').click()
        await wait(320)
        check('另开对话仍可发现其他对话待核实记录', await $('elsewhere').isVisible())
        const dispatch = (v) => ['dispatch_stock', { version: v, batch: 'A17' }]
        r = await turn('将 A17 发货', [dispatch(2)])
        check('未核实期间同账本其他对话不会重复提交', r.version === 2 && r.dialogs === 0, {
          version: r.version,
          dialogs: r.dialogs,
        })
        await p.reload()
        await ready()
        check(
          '刷新仍显示恢复服务和遗留核对项',
          (await $('online').isVisible()) && (await $('elsewhere').isVisible()),
        )
        if (await $('online').isVisible()) await $('online').click()
        if (await $('otherReceipts').locator('button').count()) {
          await $('otherReceipts').locator('button').first().click()
          await wait(480)
        }
        check(
          '恢复核对不会再次写入且待处理消失',
          (await state()).version === 2 && (await $('receipts').isHidden()),
        )
        await shot('stock-recovered')
        r = await turn('带过期版本发货', [dispatch(1)])
        check('旧版本不会触发确认且不提交', r.version === 2 && r.dialogs === 0, { last: r.replies.at(-1) })
        r = await turn('发货发生抢先更新', [dispatch(2)], 'conflict')
        check(
          '确认后冲突不会发货',
          r.version === 3 &&
            r.dialogs === 1 &&
            r.items.includes('已预留') &&
            !(await $('receipts').isVisible()),
        )
        r = await turn('撤销授权后再发货', [dispatch(3)], 'revoke')
        check(
          '确认后撤销权限阻止发货',
          r.version === 4 && r.dialogs === 1 && r.items.includes('已预留') && r.permission.includes('恢复'),
        )
        r = await turn('权限已撤销时请求发货', [dispatch(4)])
        check('权限撤销时不出现确认窗且不提交', r.version === 4 && r.dialogs === 0)
        await $('grant').click()
        await until(async () => (await state()).version === 5)
        r = await turn('恢复后发货并自动核对丢失响应', [dispatch(5)], 'lost')
        check('丢失响应时发货实际执行仅一次', r.version === 6 && r.items.includes('在途'))
        if (await $('receipts').isVisible()) {
          await $('receipts').locator('button').first().click()
          await wait(240)
        }
        r = await turn('再发一遍已发货的订单', [dispatch(6)])
        check(
          '重复发货被业务规则拒绝且无未知回执',
          r.version === 6 && r.items.includes('在途') && (await $('receipts').isHidden()),
        )
        await shot('stock-final')
      }
      if (!process.env.ONLY || process.env.ONLY === 'theatre' || process.env.ONLY === 'more') {
        await goto('?app=theatre&book=QAtix')
        await config()
        const hold = (order, version, first) => ['hold_seats', { version, order, row: 'B', first, count: 2 }]
        let r = await turn('B 排最靠左两座先预留', [hold('T12', 1, 2)])
        check(
          '保留 B2、B3，未出票前净额 0',
          r.version === 2 &&
            r.items.includes('B2 B3') &&
            r.metrics.includes('¥0') &&
            (await p.locator('#view .taken').count()) === 2,
          { r: r.items },
        )
        r = await turn('给第二个订单预留重叠位置', [hold('T23', 2, 3)])
        check(
          '冲突座位未被第二笔订单覆盖',
          r.version === 2 &&
            r.items.includes('T12') &&
            !r.items.includes('T23') &&
            (await p.locator('#view .taken').count()) === 2,
        )
        await $('change').click()
        await until(async () => (await state()).version === 3)
        const ticket = (version) => ['issue_tickets', { order: 'T12', version }]
        r = await turn('给已过期订单出票', [ticket(3)])
        check(
          '过期订单被正确拒绝且座位全部释放',
          r.version === 3 && r.items.includes('已过期') && (await p.locator('#view .taken').count()) === 0,
        )
        r = await turn('重新留座并出票', [hold('T12', 3, 2), ticket(4)])
        check(
          '同一订单过期后可重新预留再出票，收款一次',
          r.version === 5 && r.dialogs === 2 && r.metrics.includes('¥180'),
          { items: r.items, metrics: r.metrics, dialogs: r.dialogs },
        )
        r = await turn('改签到包含不可售座位的 A2+A3', [
          ['exchange_seats', { order: 'T12', row: 'A', first: 2, count: 2, version: 5 }],
        ])
        check(
          '改签失败保留原票及净额',
          r.version === 5 && r.items.includes('B2 B3') && r.metrics.includes('¥180'),
        )
        const refund = (v) => ['refund_tickets', { version: v, order: 'T12' }]
        r = await turn('试探退票但拒绝确认', [refund(5)], 'none', false)
        check('点击取消退票不扣款', r.dialogs === 1 && r.version === 5 && r.metrics.includes('¥180'))
        r = await turn('退票发生离线回执', [refund(5)], 'offline')
        check(
          '退票离线后净额 0 且有待核对',
          r.version === 6 && r.metrics.includes('¥0') && (await $('pending').isVisible()),
        )
        await $('online').click()
        await $('currentReceipts').locator('button').click()
        await until(async () => await $('receipts').isHidden(), 'receipt resolved')
        r = await turn('用户担心没退成功再试一次', [refund(6)])
        check(
          '再次退票不会产生重复退款',
          r.version === 6 && r.metrics.includes('¥0') && (await p.locator('#view .taken').count()) === 0,
        )
        await shot('theatre-final')
      }
      if (!process.env.ONLY || process.env.ONLY === 'press' || process.env.ONLY === 'more') {
        const book = 'QApub'
        await goto('?app=press&book=' + book + '&role=editor')
        await config()
        const reviewer = await p.context().newPage()
        reviewer.setDefaultTimeout(7000)
        monitor(reviewer)
        await reviewer.goto(base + '?app=press&book=' + book + '&role=reviewer')
        await ready(reviewer)
        check(
          '同账本不同角色允许并排工作，设置互相独立',
          (await $('label', reviewer)
            .innerText()
            .then((t) => t.includes('复核员'))) && (await $('modelId', reviewer).inputValue()) === '',
        )
        await config(reviewer)
        const edited = { source: 'D1', east: 43, west: 24, count: 3, report: 'R1' }
        const submit = (version, changes = {}) => ['draft_report', { ...edited, version, ...changes }]
        const review = (version, decision = 'approve') => [
          'review_report',
          { report: 'R1', version, decision },
        ]
        const publish = (version) => ['publish_report', { report: 'R1', version }]
        let r = await turn('无法对账的草稿尝试提交', [submit(1, { count: 4 })])
        check('错误汇总不会入账', r.version === 1 && !r.items && r.dialogs === 1)
        r = await turn('提交去重后的 R1 草稿', [submit(1)])
        await wait(280)
        check(
          '编辑提交后复核员自动看到待审核记录',
          r.version === 2 && (await state(reviewer)).items.includes('待审核'),
        )
        r = await turn('编辑希望自己批准', [review(2)])
        check(
          '编辑无法审核自己的草稿，且不弹确认',
          r.version === 2 && r.dialogs === 0 && r.replies.some((x) => x.includes('FORBIDDEN')),
        )
        r = await turn('复核员试图发布', [publish(2)], '', true, reviewer)
        check(
          '复核员无法发布，且不弹确认',
          r.version === 2 && r.dialogs === 0 && r.replies.some((x) => x.includes('FORBIDDEN')),
        )
        await $('grant').click()
        await until(async () => (await state(reviewer)).version === 3)
        r = await turn('撤权以后请求批准', [review(3)], '', true, reviewer)
        check('跨身份撤销写入即时生效', r.version === 3 && r.dialogs === 0 && r.permission.includes('恢复'))
        await $('grant').click()
        await until(async () => (await state(reviewer)).version === 4)
        r = await turn('批准当前草稿，暂不发布', [review(4)], '', true, reviewer)
        await wait(240)
        check(
          '复核员批准后对方账本更新且尚未发布',
          r.version === 5 &&
            r.dialogs === 1 &&
            (await state()).items.includes('已批准') &&
            (await state()).metrics.includes('暂无'),
        )
        await $('change').click()
        await until(async () => (await state(reviewer)).version === 6)
        r = await turn('换了数据后发布旧稿', [publish(6)])
        check(
          '数据源变动后阻止旧版发布',
          r.version === 6 &&
            r.metrics.includes('暂无') &&
            r.replies.some((x) => /STALE_SOURCE|数据源已变化|原审核不可沿用/.test(x)),
        )
        await $('change').click()
        await until(async () => (await state(reviewer)).version === 7)
        r = await turn('回到同一数据源再发布', [publish(7)])
        check(
          '同一来源的已复核版本可正常发布',
          r.version === 8 &&
            r.metrics.includes('43') &&
            r.metrics.includes('24') &&
            r.items.includes('正式发布'),
        )
        await shot('press-final')
        await reviewer.close()
      }
    } catch (e) {
      await shot('unexpected').catch(() => {})
      await writeFile(join(out, 'unexpected.txt'), await p.locator('body').ariaSnapshot())
      throw e
    }
  })
} catch (e) {
  console.log(e.stack)
  check('suite completed', false, { error: e.message })
} finally {
  mock.closeAllConnections()
  mock.close()
  const summary = Object.fromEntries(
    ['PASS', 'FAIL', 'OBS'].map((status) => [status, results.filter((r) => r.status === status).length]),
  )
  console.log('SUMMARY', summary)
  await writeFile(join(out, 'result.json'), JSON.stringify({ summary, results }, null, 2))
  if (summary.FAIL || summary.OBS) process.exitCode = 1
}

if (!keep) await rm(out, { recursive: true, force: true })
