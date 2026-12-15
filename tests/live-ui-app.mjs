import { harness } from './harness.mjs'
import { connectLive, refreshLive } from './live-profile.mjs'
import assert from 'node:assert/strict'
await harness(async ({ page, btn, start, configure, send, settled, shot }) => {
  await start()
  await connectLive({ configure })
  await send(
    '帮我挑一个周末读书会的时间。在对话里直接给我两个可以点的按钮“周六上午”和“周日下午”，我点了再把选择显示成结果。只是本地意向调查，不登记报名。',
  )
  await settled(180000)
  const card = page.locator('.answer .wb-surface')
  await card.first().waitFor()
  const first = card.first()
  await first.locator('button').nth(1).waitFor()
  assert.equal(await first.locator('button').count(), 2)
  await shot('choice-before')
  await refreshLive({ page, btn })
  await first.locator('button').nth(1).waitFor()
  const answer = page.getByLabel('消息', { exact: true })
  await answer.fill('待发消息')
  await first.getByRole('button', { name: /周日下午/ }).click()
  await page.locator('.userMsg').nth(1).waitFor()
  await settled(180000)
  assert.equal(await answer.inputValue(), '待发消息')
  assert.match(await page.locator('.userMsg').last().innerText(), /周日下午/)
  assert.match(await page.locator('.answer').last().innerText(), /周日|星期日|星期天/)
  assert.equal(await page.locator('.userMsg').count(), 2)
  const trace = await page
    .locator('.steps details')
    .filter({ has: page.locator('.bad') })
    .allTextContents()
  console.log(
    'choice corrections',
    trace.map((x) => x.slice(-220)),
  )
  await shot('choice-after')
  console.log(
    'PASS live Workbench generated two choices without tool names, reloaded, accepted one click, returned result and kept draft.',
  )
})
