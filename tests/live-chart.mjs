import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
await harness(async ({ page, start, configure, send, settled, shot }) => {
  await start()
  await configure(process.env.MODEL_BASE || 'http://127.0.0.1:18776/v1', process.env.MODEL_ID || 'qwen')
  await send(
    '有三天的示例数据，Mon 12，Tue 19，Wed 15。请调用图表工具，在对话里画一张简洁的折线图，标明是示例数据。不要写额外文件。',
  )
  let seen = 0
  const timer = setInterval(async () => {
    try {
      const steps = page.locator('.steps details pre')
      const n = await steps.count()
      if (n > seen) {
        console.log('tool receipt', (await steps.last().textContent({ timeout: 2500 })).slice(-950))
        seen = n
      }
      console.log('progress', (await page.locator('.answer').last().innerText({ timeout: 3000 })).slice(-110))
    } catch {}
  }, 30000)
  try {
    await settled(660000)
    await shot('live-chart')
    await page.locator('.report .plot img').first().waitFor()
    const steps = page
      .locator('.steps details')
      .filter({ has: page.locator('.success') })
      .filter({ hasText: '绘制图表与报告' })
    assert((await steps.count()) > 0)
    const arg = await steps.last().locator('pre').textContent()
    const input = JSON.parse(arg.split('\n\n')[0])
    const chart = input.blocks.find((b) => b.type === 'chart').spec
    const rows = chart.data.values
    assert.deepEqual(
      rows.map((r) => Object.values(r).find((v) => typeof v === 'number')),
      [12, 19, 15],
    )
    assert([chart, ...(chart.layer || [])].some((c) => c.mark === 'line' || c.mark?.type === 'line'))
    const dl = page.waitForEvent('download')
    await page.getByTitle('下载图表').first().click()
    const file = await dl
    const pieces = []
    for await (const b of await file.createReadStream()) pieces.push(b)
    const png = Buffer.concat(pieces)
    assert.equal(png.readUInt32BE(0), 0x89504e47)
    assert(png.length > 1024)
    console.log('PASS real Qwen chart with three original values and PNG download', png.length)
  } finally {
    clearInterval(timer)
    console.log('trace', (await page.locator('.answer').last().textContent()).slice(-1700))
  }
})
