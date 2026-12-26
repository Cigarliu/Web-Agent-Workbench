// Run the actual snippets from the guide and the shipped example, not a reimplementation.
import { harness } from './harness.mjs'
import { version } from '../core/build.js'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'

const home = process.env.WB_HOME || resolve(import.meta.dirname, '..')
const read = (file) => readFileSync(resolve(home, file), 'utf8')
const guides = ['OVERVIEW', 'ARCHITECTURE', 'EXTENSION-GUIDE', 'AI-INTEGRATION', 'SDK', 'A2UI', 'SKILLS', 'HOST-VERIFICATION']
for (const name of ['README.md', ...guides.map((g) => 'docs/' + g + '.md')]) {
  const md = read(name)
  assert(md.split('\n')[0].includes(version), name + ' should match the SDK')
  const links = [...md.matchAll(/\]\(([^)]+\.md)(?:#[^)]*)?\)/g)].map((m) => m[1])
  for (const link of links) if (!link.includes('://')) read(resolve(home, dirname(name), link))
  if (name === 'README.md') {
    for (const g of guides.slice(0, 4)) assert(links.includes('docs/' + g + '.md'), g)
  }
}
const guide = read('docs/EXTENSION-GUIDE.md')
const uiGuide = read('docs/A2UI.md')
const choiceHTML = uiGuide.match(/```html\n([^]*?)\n```/)[1]
const choiceJS = uiGuide.match(/```js\n([^]*?)\n```/)[1]
const html = guide.match(/```html\n([^]*?)\n```/)[1]
const js = guide.match(/```js\n([^]*?)\n```/)[1]
const expected = 'SDK ' + version + ' · 扩展加载与卸载成功 · QuickJS 5050'
assert(guide.includes(expected))
console.log('PASS guide versions and local Markdown links')

const steps = {
  read: ['bookmark_read', {}],
  denied: ['bookmark_set', { page: 42, revision: 1 }],
  approved: ['bookmark_set', { page: 42, revision: 1 }],
  stale: ['bookmark_set', { page: 48, revision: 1 }],
  lost: ['bookmark_set', { page: 60, revision: 2 }],
}
const answers = new Map()
let calls = 0
const server = createServer(async (req, res) => {
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) raw += chunk
  const { messages, tools } = JSON.parse(raw)
  const last = messages.at(-1)
  const prompt = messages.findLast((m) => m.role === 'user').content
  const step = steps[prompt]
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const event = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({ id: 'reader', model: 'fixture', choices: [{ index: 0, delta, finish_reason }] }) +
        '\n\n',
    )
  event({ role: 'assistant' })
  if (step && last.role === 'user' && tools.some((t) => t.function.name === 'mcp__wb__' + step[0])) {
    event({
      tool_calls: [
        {
          id: 'guide-' + ++calls,
          index: 0,
          type: 'function',
          function: { name: 'mcp__wb__' + step[0], arguments: JSON.stringify(step[1]) },
        },
      ],
    })
    event({}, 'tool_calls')
  } else {
    if (last.role === 'tool') answers.set(prompt, JSON.stringify(last.content))
    event({ content: '收到结果 ' + prompt })
    event({}, 'stop')
  }
  res.end('data: [DONE]\n\n')
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  await harness(async ({ page, site }) => {
    // Preserve the launcher's script policy and cross-origin isolation when serving both snippets.
    for (const [file, body, base] of [
      ['choose.html', choiceHTML, 'minimal.html'],
      ['choose.js', choiceJS, 'minimal.js'],
      ['hello.html', html, 'minimal.html'],
      ['hello.js', js, 'minimal.js'],
    ]) {
      await page.route(site + file, async (route) => {
        const response = await route.fetch({ url: site + base })
        await route.fulfill({ response, body })
      })
    }
    await page.goto(site + 'choose.html')
    await page.getByRole('button', { name: '周日下午' }).click()
    await page.locator('#result').filter({ hasText: '你选择了周日下午' }).waitFor()
    console.log('PASS extracted A2UI guide HTML + JS, one choice delivered')
    await page.goto(site + 'hello.html')
    const id = (name) => page.locator('#' + name)
    await page.waitForFunction(
      () => !document.querySelector('#check').textContent.includes('正在打开'),
      null,
      { timeout: 60000 },
    )
    assert.equal(await id('check').textContent(), expected)
    console.log('PASS extracted hello.html + hello.js, mount, QuickJS 5050, unmount and dispose')
    await page.goto(site + 'minimal.html')
    await page.getByRole('link', { name: '阅读书签' }).click()
    const ready = () => id('catalog').filter({ hasText: '2 个宿主工具 · 1 项技能' }).waitFor()
    await ready()
    const check = async (n, r) => {
      assert.equal(await id('page').textContent(), String(n))
      assert.equal(await id('revision').textContent(), '版本 ' + r)
    }
    await check(1, 0)
    await id('toggle').click()
    await id('catalog').filter({ hasText: '已卸载' }).waitFor()
    await id('nextPage').fill('12')
    await id('save').click()
    await check(12, 1)
    await id('toggle').click()
    await ready()
    await page.reload()
    await ready()
    await check(12, 1)
    await id('summaryModel').click()
    await id('api').fill('http://127.0.0.1:' + server.address().port + '/v1')
    await id('modelId').fill('fixture')
    await page.locator('#model button').click()
    await id('status').filter({ hasText: '设置已保存' }).waitFor()
    let allow = false,
      approvals = 0
    page.on('dialog', async (d) => {
      approvals++
      if (allow) await d.accept()
      else await d.dismiss()
    })
    async function send(prompt) {
      await id('question').fill(prompt)
      await id('send').click()
      await id('transcript')
        .getByText('收到结果 ' + prompt, { exact: false })
        .first()
        .waitFor({ timeout: 60000 })
      await id('stop').waitFor({ state: 'hidden' })
      await page.waitForFunction(() => !document.getElementById('send').disabled)
      assert(answers.has(prompt), 'no tool result for ' + prompt)
      return answers.get(prompt)
    }
    const readResult = await send('read')
    assert.match(readResult, /240/)
    assert.match(readResult, /12/)
    assert.doesNotMatch(readResult, /receipts/)
    assert.equal(approvals, 0)
    assert.match(await send('denied'), /FORBIDDEN/)
    await check(12, 1)
    allow = true
    await id('nextPage').fill('17')
    await send('approved')
    await check(42, 2)
    assert.equal(await id('nextPage').inputValue(), '17')
    await id('save').click()
    await id('feedback').filter({ hasText: '书签已变化' }).waitFor()
    await check(42, 2)
    assert.match(await send('stale'), /STALE_VERSION/)
    await check(42, 2)
    await page.locator('article summary').click()
    await id('lose').check()
    await send('lost')
    await check(60, 3)
    const button = page.locator('#currentReceipts button')
    await button.waitFor()
    assert.equal(approvals, 4)
    assert.equal(calls, 5)
    await page.reload()
    await ready()
    await button.waitFor()
    await check(60, 3)
    // A later manual edit must survive recovery of a previous receipt.
    await id('nextPage').fill('70')
    await id('save').click()
    await check(70, 4)
    await button.click()
    await id('status').filter({ hasText: '已核对，业务已提交' }).waitFor()
    await id('pending').waitFor({ state: 'hidden' })
    await id('feedback').filter({ hasText: '操作当时保存到第 60 页' }).waitFor()
    await check(70, 4)
    assert.equal(approvals, 4)
    assert.equal(calls, 5)
    await page.reload()
    await ready()
    await check(70, 4)
    assert.equal(await button.count(), 0)
    console.log(
      'PASS reading extension manual edit, reload, remount, read, denial, commit, conflict and receipt recovery without duplicate write',
    )
  })
} finally {
  server.close()
  server.closeAllConnections()
}
