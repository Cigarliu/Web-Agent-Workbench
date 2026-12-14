// End-user language only. Verify the deliverables in a browser independent of the model text.
import { verifyBars } from './bar-evidence.mjs'
import { harness } from './harness.mjs'
import { connectLive, refreshLive } from './live-profile.mjs'
import { randomInt } from 'node:crypto'
import assert from 'node:assert/strict'
await harness(async ({ page, start, configure, btn, send, settled }) => {
  await start()
  await connectLive({ configure })
  const x = randomInt(110, 210),
    y = randomInt(310, 410)
  const a = x + 16,
    b = y + 22
  const data = ['门店|件数', '东店|' + x, '西店|' + y, '东店|16', '西店|22'].join('\r\n')
  await page.locator('input[type=file]').setInputFiles({
    name: '周末收货清单.abc',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(data),
  })
  await page.locator('.chips').waitFor()
  await send(
    '帮我按门店合计收货件数，直接在对话里画个柱状图。也给我一个汇总.csv 供下载，只要门店和件数两列。',
  )
  const field = page.getByLabel('消息', { exact: true })
  await field.fill('我还想看看差额')
  await settled(250000)
  assert.equal(await field.inputValue(), '我还想看看差额')
  const plot = page.locator('.report .plot img').last()
  console.log('completed steps', await page.locator('.steps details').count())
  await plot.waitFor()
  assert(await plot.evaluate((i) => i.complete && i.naturalWidth > 20))
  const steps = page
    .locator('.steps details')
    .filter({ has: page.locator('.success') })
    .filter({ hasText: '绘制图表与报告' })
  const spec = JSON.parse((await steps.last().locator('pre').textContent()).split('\n\n')[0]).blocks.find(
    (c) => c.type === 'chart',
  ).spec
  assert([spec, ...(spec.layer || [])].some((c) => c.mark === 'bar' || c.mark?.type === 'bar'))
  const download = page.waitForEvent('download')
  await page.locator('.filePart').filter({ hasText: '汇总.csv' }).last().getByTitle('下载文件').click()
  const chunks = []
  for await (const c of await (await download).createReadStream()) chunks.push(c)
  const rows = Buffer.concat(chunks).toString().trim().replaceAll('"', '').split(/\r?\n/)
  console.log('expected totals, chart encoding and downloaded rows', JSON.stringify({ a, b, spec, rows }))
  await verifyBars(spec, { 东店: a, 西店: b })
  assert.equal(rows[0].split(',').length, 2)
  assert.deepEqual(rows.slice(1).sort(), ['东店,' + a, '西店,' + b].sort())
  const draft = '另一条草稿 ' + randomInt(100, 999)
  await page.locator('.newChat').click()
  await page.locator('.welcome').waitFor()
  await field.fill(draft)
  await page.locator('.thread button[title]').filter({ hasText: '帮我按门店' }).click()
  await plot.waitFor()
  assert.equal(await field.inputValue(), '我还想看看差额')
  await refreshLive({ page, btn })
  await plot.waitFor()
  assert.equal(await field.inputValue(), '我还想看看差额')
  await send('这两家店相差多少件？请只说件数。')
  await settled(180000)
  assert((await page.locator('.answer').last().innerText()).includes(String(b - a)))
  await page.locator('.thread button[title]').filter({ hasText: draft }).click()
  await page.locator('.welcome').waitFor()
  assert.equal(await field.inputValue(), draft)
  assert.equal(await page.locator('.chips').count(), 0)
  console.log('PASS live user journey. Matched download, chart, follow-up and both drafts', a, b, b - a)
})
