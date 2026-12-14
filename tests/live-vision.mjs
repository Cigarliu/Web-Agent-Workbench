import { harness } from './harness.mjs'
import { liveProfile } from './live-profile.mjs'
import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'
const tag = String(randomInt(41000, 99000))
await harness(async ({ page, site }) => {
  await page.goto(site + 'minimal.html')
  const value = await page.evaluate(
    async ({ model, tag }) => {
      const { agent: a } = await import('./minimal.js')
      await a.configure({ ...model, window: 16384, output: 1536, vision: true })
      const c = document.createElement('canvas')
      c.width = 500
      c.height = 240
      const g = c.getContext('2d')
      g.fillStyle = '#ffeeee'
      g.fillRect(0, 0, 500, 240)
      g.fillStyle = '#101010'
      g.font = 'bold 100px sans-serif'
      g.fillText(tag, 60, 150)
      const blob = await new Promise((r) => c.toBlob(r))
      const f = new File([blob], 'sample.png', { type: 'image/png' })
      try {
        const r = await a.send('请看这张图片，回复图片中显示的数字。不要执行代码。', { files: [f] })
        return { text: r.text, steps: r.steps.map((s) => s.name) }
      } catch (e) {
        const fail = e.message
        await a.configure({ ...model, window: 16384, output: 1536, vision: false })
        const r = await a.send('仅回答八十一的平方根的正值。')
        return { fail, recovered: r.text }
      }
    },
    { model: liveProfile(), tag },
  )
  console.log(value)
  if (value.fail) {
    assert.match(value.fail, /image|图片|视觉|多模态|非文本/i)
    assert.match(value.recovered, /9|九/)
    console.log('PASS provider declined images clearly and resumed text')
  } else {
    assert(value.text.includes(tag))
    console.log('PASS randomized PNG number recognized')
  }
})
