import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
export async function harness(fn, staticOnly = false) {
  const root = process.env.WB_HOME || path.resolve(import.meta.dirname, '..')
  let app, host, browser, site
  try {
    if (staticOnly) {
      const { preview } = await import('vite')
      host = await preview({
        root,
        configFile: false,
        base: '/demo/',
        build: { outDir: 'site' },
        preview: {
          host: '127.0.0.1',
          port: 0,
          headers: {
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
          },
        },
      })
      site = 'http://127.0.0.1:' + host.httpServer.address().port + '/demo/'
    } else {
      app = spawn(
        path.join(root, process.platform === 'win32' ? 'workbench.exe' : 'workbench-linux'),
        ['-port', '0'],
        { cwd: root },
      )
      site = (await once(app.stdout, 'data'))[0].toString().match(/http:\S+/)[0]
    }
    browser = await chromium.launch({
      executablePath: process.env.CHROME || undefined,
      args: ['--disable-gpu', '--disable-dev-shm-usage'],
    })
    const ctx = await browser.newContext({ viewport: { width: 1420, height: 900 }, acceptDownloads: true })
    const page = await ctx.newPage()
    const issues = []
    page.setDefaultTimeout(16000)
    page.on('pageerror', (e) => {
      console.log('PAGE ERROR', e.stack)
      issues.push(e.message)
    })
    page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text().slice(0, 200))
    })
    const shot = async (name) => {
      if (!process.env.WB_SHOTS) return
      await mkdir(process.env.WB_SHOTS, { recursive: true })
      await page.screenshot({ path: path.join(process.env.WB_SHOTS, name + '.png') })
    }
    const btn = (name, root = page) => root.getByRole('button', { name, exact: true })
    const start = async () => {
      await page.goto(site)
      await page.getByRole('heading', { name: '想一起做点什么？' }).waitFor()
    }
    const configure = async (url, id, key = '') => {
      await btn('连接模型').click()
      const d = page.getByRole('dialog')
      await d.getByLabel('API 地址').fill(url)
      await d.getByLabel('模型 ID').fill(id)
      if (key) await d.getByLabel('API 密钥', { exact: true }).fill(key)
      await btn('获取模型').click()
      await d.getByText(/已(?:连接|获取模型) ·/).waitFor()
      assert.equal(await d.getByLabel('模型 ID').inputValue(), id)
      await d.getByLabel('上下文窗口').fill('12288')
      await d.getByLabel('最大输出').fill('2048')
      await btn('保存设置').click()
      await d.waitFor({ state: 'hidden' })
    }
    const send = async (text) => {
      await page.getByLabel('消息', { exact: true }).fill(text)
      await btn('发送').click()
    }
    const settled = async (ms = 20000) => {
      await btn('发送').waitFor({ timeout: ms })
      const error = await page.locator('.problem').allInnerTexts()
      if (error.length) throw Error(error.at(-1))
    }
    await fn({ page, site, start, configure, send, settled, btn, shot, browser })
    assert.deepEqual(issues, [])
  } finally {
    await browser?.close()
    app?.kill()
    await host?.close()
  }
}
