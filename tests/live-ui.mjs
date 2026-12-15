import { harness } from './harness.mjs'
import { liveProfile } from './live-profile.mjs'
import { randomInt } from 'node:crypto'
import assert from 'node:assert/strict'
const testId = 'Q' + randomInt(10000, 99999)
await harness(async ({ page, site, shot }) => {
  await page.goto(site + 'minimal.html')
  const first = await page.evaluate(async (model) => {
    const { agent: a } = await import('./minimal.js')
    const { a2ui } = await import('./sdk/ui/index.js')
    await a.configure({ ...model, window: 32768, output: 3072 })
    const el = document.createElement('div')
    document.body.prepend(el)
    await a.mount(a2ui({ slots: ['workspace', 'conversation'] }))
    a.ui.mount({ workspace: el })
    const r = await a.send(
      '请在 workspace 用 ui_create 创建一个可编辑的报名表，surfaceId 为 booking。包含 TextField 标签“代号”，绑定 data.code 初始空字符串，和一个“确定”按钮，点击通过 action.event.name 为 confirm 的事件返回 context.code 绑定到 /code。先展示并等待我点击。收到点击后用 ui_update 原地替换这张表单为一个 Text，展示刚收到的代号，不再使用输入框。请不要提前更新，也不要写文件。',
    )
    return {
      tools: r.results.map((t) => [t.name, t.ok, t.ok ? '' : t.modelContent]),
      title: a.ui.list()[0]?.title,
    }
  }, liveProfile())
  console.log('created', first)
  assert(first.tools.some(([t, ok]) => t === 'ui_create' && ok))
  const panel = page.locator('[data-surface-id="booking"]')
  await panel.locator('input[type=text]').fill(testId)
  await shot('live-form')
  await page.evaluate(async () => {
    const { agent: a } = await import('./minimal.js')
    a.draft('保留这条草稿')
    await a.attach([new File(['private draft'], '未发送.txt')])
    window.events = []
    a.onEvent((e) => {
      if (e.type === 'ui-action') window.events.push(e.action)
    })
    window.testAgent = a
  })
  await panel.locator('button').evaluate((b) => {
    b.click()
    b.click()
  })
  await page.waitForFunction(
    () => window.events.length || document.querySelector('.wb-surface [role=alert]'),
    null,
    { timeout: 12000 },
  )
  const error = await panel.locator('[role=alert]').allTextContents()
  assert.deepEqual(error, [])
  await page.waitForFunction(() => !window.testAgent.getState().busy, null, { timeout: 300000 })
  const result = await page.evaluate(() => {
    const { session } = window.testAgent.getState()
    return {
      events: window.events,
      revision: window.testAgent.ui.inspect('booking')?.revision,
      turns: session.messages.length,
      draft: session.draft,
      attached: session.attached.length,
      hidden: session.messages.at(-2).attached.length,
      tools: session.messages.at(-1).results.map((t) => [t.name, t.ok, t.ok ? '' : t.modelContent]),
    }
  })
  console.log('submitted', result)
  assert.equal(result.events.length, 1)
  assert.equal(result.events[0].context.code, testId)
  assert.equal(result.draft, '保留这条草稿')
  assert.equal(result.attached, 1)
  assert.equal(result.hidden, 0)
  assert.equal(result.turns, 4)
  assert(result.tools.some(([name, ok]) => name === 'ui_update' && ok))
  assert.equal(result.revision, 2)
  await panel.getByText(testId, { exact: false }).first().waitFor()
  assert.equal(await panel.locator('input').count(), 0)
  await shot('live-edited')
  console.log(
    'PASS OpenCode API generated a form, received a one-off typed value, and replaced it; draft and upload preserved.',
  )
})
