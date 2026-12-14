// Save settings, select the terminal before the next frame, and type a shell command.
import assert from 'node:assert/strict'
import { harness } from './harness.mjs'
await harness(async ({ start, page, btn }) => {
  await start()
  await page.locator('.workspaceBtn[aria-label="终端"]').click()
  const output = page.locator('.xterm-rows')
  await output
    .getByText(/workspace.*\$/)
    .first()
    .waitFor({ timeout: 30000 })
  const shell = page.locator('.xterm-helper-textarea')
  await btn('连接模型').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('模型 ID').fill('local-test')
  await page.evaluate(() => {
    const next = window.requestAnimationFrame.bind(window)
    const queued = []
    window.requestAnimationFrame = (fn) => {
      if (!String(fn).includes('.composer textarea')) return next(fn)
      queued.push(fn)
      return 0
    }
    window.finishFrame = () => {
      window.requestAnimationFrame = next
      for (const fn of queued) fn(performance.now())
      return queued.length
    }
  })
  await btn('保存设置', dialog).click()
  await dialog.waitFor({ state: 'hidden' })
  await shell.focus()
  const info = await shell.evaluate((el) => {
    const before = document.activeElement === el
    const queued = window.finishFrame()
    return { before, queued, after: document.activeElement === el }
  })
  console.log(info)
  assert.equal(info.queued, 1, 'Expected to exercise the deferred focus handler')
  assert(info.before && info.after, 'Deferred dialog focus moved typing away from the terminal')
  await page.keyboard.type('echo $((345 + 567))')
  await page.keyboard.press('Enter')
  await output.getByText('912', { exact: true }).first().waitFor()
  assert.equal(await page.getByLabel('消息', { exact: true }).inputValue(), '')
  console.log('PASS terminal owns input after settings even on a delayed frame')
})
