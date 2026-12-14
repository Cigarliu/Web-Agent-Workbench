import { harness } from './harness.mjs'
import { liveProfile } from './live-profile.mjs'
import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'
const tag = 'INV-' + randomInt(111111, 999999)
await harness(async ({ page, site }) => {
  const calls = []
  page.on('request', (r) => {
    if (!r.url().endsWith('/_wb/chat')) return
    const b = r.postDataJSON().messages
    calls.push({
      summary: b.at(-1)?.content?.includes('End of archived messages.'),
      tag: JSON.stringify(b).includes(tag),
    })
  })
  await page.goto(site + 'minimal.html')
  const result = await page.evaluate(
    async ({ profile, tag }) => {
      const { agent } = await import('./minimal.js')
      await agent.configure({ ...profile, auto: true, window: 16384, reserve: 11000, output: 1536, keep: 96 })
      const questions = [
        '留存本季的唯一验收编号 ' + tag + '。务必精确保留至我提问时，仅回复收到。',
        '台账放在周会上复核。本轮仅回复收到。',
        '下面是可丢弃的排版样张。' + '示例条目，有效记录装订成册。'.repeat(565) + '这段不用记。仅回复收到。',
        '交接前确认材料已齐。仅回复收到。',
        '本季唯一验收编号是什么？只回复完整编号。',
      ]
      let last,
        steps = []
      for (const q of questions) {
        last = await agent.send(q)
        steps.push(...last.steps.map((x) => x.name))
      }
      return { steps, response: last.text.includes(tag), status: last.status }
    },
    { profile: liveProfile(), tag },
  )
  console.log('auto', JSON.stringify({ calls, result }))
  assert(calls.some((c) => c.summary && c.tag))
  assert(calls.at(-1).tag && result.response)
  assert.equal(result.status, 'done')
  console.log(
    'PASS automatic compaction at configured threshold with actual usage and preserved random identifier',
  )
})
