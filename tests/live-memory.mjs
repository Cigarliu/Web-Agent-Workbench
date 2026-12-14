import { harness } from './harness.mjs'
import { liveProfile } from './live-profile.mjs'
import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'
const tag = 'QK' + randomInt(111111, 999999)
await harness(async ({ page, site }) => {
  const records = []
  page.on('request', (r) => {
    if (r.url().endsWith('/_wb/chat')) {
      const m = r.postDataJSON().messages
      records.push({
        sum: m.at(-1)?.content?.includes('End of archived messages.'),
        hasTag: m.some((t) => t.content?.includes(tag)),
      })
    }
  })
  await page.goto(site + 'minimal.html')
  const value = await page.evaluate(
    async ({ model, tag }) => {
      const { agent: a } = await import('./minimal.js')
      await a.configure({ ...model, window: 16384, output: 1536, keep: 80 })
      await a.send('这个项目的唯一交接编号是 ' + tag + '，请准确记住，后面我会用。回复收到。')
      await a.send(
        '另有一些临时备注，这些可以丢弃。' + '年度任务完成后要整理清单。'.repeat(50) + '仅回复收到。',
      )
      const res = await a.compact()
      const ask = await a.send('之前的交接编号是什么？只回复该编号。')
      return { compressed: res.steps.map((s) => s.name), answer: ask.text, contains: ask.text.includes(tag) }
    },
    { model: liveProfile(), tag },
  )
  console.log(value)
  assert(value.compressed.includes('compact'))
  assert(records.some((r) => r.sum && r.hasTag))
  assert(records.at(-1).hasTag)
  assert(value.answer.includes(tag))
  const started = page.waitForRequest((r) => r.url().endsWith('/_wb/chat'), { timeout: 30000 })
  const pending = page.evaluate(async () => {
    const { agent: a } = await import('./minimal.js')
    try {
      await a.send('请计算 2857 乘 53 的结果，直接回答数字。')
      return 'unexpected'
    } catch (e) {
      return e.messageRecord?.status
    }
  })
  await started
  await page.evaluate(async () => {
    const { agent: a } = await import('./minimal.js')
    a.draft('单独保留的草稿')
    await a.stop()
  })
  assert.equal(await pending, 'stopped')
  const retry = await page.evaluate(async () => {
    const { agent: a } = await import('./minimal.js')
    const r = await a.retry()
    return { text: r.text, draft: a.getState().session.draft, phase: a.getState().phase }
  })
  console.log(retry)
  assert.equal(retry.draft, '单独保留的草稿')
  assert.equal(retry.phase, 'ready')
  assert(retry.text.replaceAll(',', '').includes(String(2857 * 53)))
  console.log('PASS real compaction, recall, in-flight cancellation, retry and preserved draft')
})
