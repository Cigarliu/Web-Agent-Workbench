import { readFileSync } from 'node:fs'

// Read only in the test process. The app, browser and guest inherit no secret environment variable.
let supplied
export function liveProfile() {
  const endpoint = process.env.MODEL_BASE || 'http://127.0.0.1:18776/v1'
  const model = process.env.MODEL_ID || 'qwen'
  if (process.env.WB_LIVE_KEY_STDIN === '1') {
    if (!process.env.MODEL_BASE || !process.env.MODEL_ID)
      throw Error('Set MODEL_BASE and MODEL_ID for authenticated tests')
    supplied ??= readFileSync(0, 'utf8').trim()
    if (!supplied) throw Error('Missing model credential on standard input')
  }
  return { model, endpoint, key: supplied || '' }
}
export async function connectLive({ configure }) {
  const { endpoint, model, key } = liveProfile()
  await configure(endpoint, model, key)
}
export async function refreshLive({ page, btn }) {
  await page.reload()
  await page.locator('.answer').first().waitFor()
  const { key } = liveProfile()
  if (!key) return
  await btn('模型设置').first().click()
  const d = page.getByRole('dialog')
  const input = d.getByLabel('API 密钥', { exact: true })
  if (await input.inputValue()) throw Error('Unexpected persisted credential')
  await input.fill(key)
  await btn('保存设置', d).click()
  await d.waitFor({ state: 'hidden' })
}
