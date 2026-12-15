// Independent UI regression with synthetic input and a loopback service.
import { createServer } from 'node:http'
import { setTimeout as pause } from 'node:timers/promises'
import { join } from 'node:path'
import { mkdir, writeFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { harness } from './harness.mjs'
import { unzipSync } from 'fflate'
const keep = !!process.env.WB_SHOTS
const out = keep ? join(process.env.WB_SHOTS, 'desktop-paths') : await mkdtemp(join(tmpdir(), 'wb-journey-'))
await mkdir(out, { recursive: true })
if (keep) process.env.WB_SHOTS = out
const cases = [],
  requests = []
const validModel = '中文示例模型'
const put = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}
let responseMode = 'ok'
const event = (text, finish = null) =>
  'data: ' +
  JSON.stringify({ choices: [{ index: 0, delta: { content: text }, finish_reason: finish }] }) +
  '\n\n'
const slowSeen = Promise.withResolvers(),
  release = Promise.withResolvers()
const service = createServer(async (req, res) => {
  try {
    const path = req.url
    if (path === '/slow/models') {
      slowSeen.resolve()
      await release.promise
      return put(res, 200, {
        data: [{ id: '已过期的模型A', context_window: 16384, max_output_tokens: 1200 }],
      })
    }
    if (path === '/missing/models') return put(res, 404, { error: { message: 'unknown endpoint' } })
    if (path.endsWith('/models'))
      return put(res, 200, { data: [{ id: validModel, context_window: 32768, max_output_tokens: 4096 }] })
    if (!path.endsWith('/chat/completions')) return put(res, 404, {})
    let raw = ''
    req.setEncoding('utf8')
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    requests.push({
      path,
      text: body.messages.filter((m) => m.role === 'user').map((m) => m.content),
      model: body.model,
    })
    if (responseMode === 'error') return put(res, 429, { error: { message: 'please slow down' } })
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    if (responseMode === 'pending') {
      res.write(event('准备中的部分答复'))
      return
    }
    res.end(event('本机模拟回复，') + event('完成。', 'stop') + 'data: [DONE]\n\n')
  } catch (e) {
    if (!res.destroyed) res.destroy(e)
  }
})
await new Promise((r) => service.listen(0, '127.0.0.1', r))
const url = 'http://127.0.0.1:' + service.address().port
function check(name, ok, detail = {}, optional = false) {
  const status = ok ? 'PASS' : optional ? 'OBS' : 'FAIL'
  cases.push({ name, status, detail })
  console.log(status, name, JSON.stringify(detail))
}
async function waitFor(condition, limit = 10000, label = 'condition') {
  const end = Date.now() + limit
  do {
    if (await condition()) return
    await pause(55)
  } while (Date.now() < end)
  throw Error('timeout waiting for ' + label)
}
try {
  await harness(async ({ page: p, start, btn, shot }) => {
    p.setDefaultTimeout(12000)
    const field = p.getByLabel('消息', { exact: true })
    const loc = (s) => p.locator(s)
    const dialog = p.getByRole('dialog')
    const b = (name, root = p) => btn(name, root)
    const api = dialog.getByLabel('API 地址')
    const id = dialog.getByLabel('模型 ID')
    const chips = loc('.chips button')
    const confirmSave = async () => {
      await b('保存设置').click()
      await dialog.waitFor({ state: 'hidden' })
    }
    const input = loc('input[type=file]')
    const file = (name, text = '姓名,人数\n李,2\n王,4\n') => ({
      name,
      mimeType: 'text/csv',
      buffer: Buffer.from(text),
    })
    const attach = async (files) => {
      await input.setInputFiles(files)
      await waitFor(async () => await b('添加附件').isEnabled(), 10000, 'finish attachment')
    }
    const newChat = async () => {
      await loc('.newChat').click()
      await loc('.welcome').waitFor()
      await waitFor(
        async () => (await field.inputValue()) === '' && (await chips.count()) === 0,
        5000,
        'new session',
      )
    }
    const download = async (button) => {
      const [dl] = await Promise.all([p.waitForEvent('download'), button.click()])
      return { name: dl.suggestedFilename(), bytes: await readFile(await dl.path()) }
    }
    const resize = async (width, height) => {
      await p.setViewportSize({ width, height })
      await pause(180)
    }
    const modals = []
    p.on('dialog', async (d) => {
      modals.push(d.type())
      await d.accept()
    })
    const reload = async () => {
      await p.reload()
      await field.waitFor()
      await pause(120)
    }
    const drop = async (selector, filename) =>
      p.evaluate(
        ({ selector, filename }) => {
          const dt = new DataTransfer()
          dt.items.add(new File(['dummy'], filename, { type: 'text/plain' }))
          for (const type of ['dragenter', 'dragover', 'drop'])
            document
              .querySelector(selector)
              .dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }))
        },
        { selector, filename },
      )
    const settled = async () => {
      await b('发送').waitFor({ timeout: 28000 })
      await waitFor(async () => await b('添加附件').isEnabled())
      await pause(75)
    }
    const rename = async (title) => {
      await loc('.chatName').click()
      await dialog.getByLabel('新标题').fill(title)
      await b('保存', dialog).click()
      await b(title, loc('.threads')).waitFor()
    }

    try {
      await start()
      check('blank: first launch', (await b('发送').isDisabled()) && (await b('连接模型').isVisible()))
      const wish = '想带父母去云南三天，请推荐轻松的行程。'
      await field.fill(wish)
      await field.press('Enter')
      await dialog.waitFor()
      check(
        'blank: missing model opens settings and retains wish',
        (await field.inputValue()) === wish && requests.length === 0,
      )
      await b('保存设置').click()
      check('settings: missing model is explained', await dialog.getByRole('alert').isVisible())
      await api.fill(url + '/missing')
      await b('获取模型').click()
      await dialog.getByRole('alert').waitFor()
      check(
        'settings: no model list explains manual entry',
        /手动|模型 ID|模型列表/.test(await dialog.getByRole('alert').innerText()),
      )
      await api.fill(url + '/slow')
      await b('获取模型').click()
      await Promise.race([
        slowSeen.promise,
        pause(3000).then(() => {
          throw Error('no request to slow provider')
        }),
      ])
      const canEdit = await api.isEditable()
      const manualB = '用户手填的模型B'
      let typed = false
      if (canEdit) {
        await api.fill(url + '/v1')
        if (await id.isEditable()) {
          await id.fill(manualB)
          typed = true
        }
      }
      release.resolve()
      await pause(370)
      const gotId = await id.inputValue()
      const showsSuccess = (await dialog.getByText(/已连接|已获取模型/).count()) > 0
      const wrongModels = (await dialog.getByText('已过期的模型A', { exact: true }).count()) > 0
      check(
        'settings: stale discovery cannot overwrite a changed address or manual ID',
        !canEdit ||
          (!showsSuccess && !wrongModels && (typed ? gotId === manualB : gotId !== '已过期的模型A')),
        { canEdit, typed, gotId, showsSuccess, wrongModels },
      )
      await shot('settings-race')
      await api.fill(url + '/v1')
      await id.fill('')
      await b('获取模型').click()
      await waitFor(async () => (await id.inputValue()) === validModel, 9000, 'new provider discovery')
      check(
        'settings: declared context and output applied',
        (await dialog.getByLabel('上下文窗口').inputValue()) === '32768' &&
          (await dialog.getByLabel('最大输出').inputValue()) === '4096',
      )
      await id.fill('换成手动 ID')
      check(
        'settings: manual change clears connection success',
        !(await dialog.getByText(/已连接|已获取模型/).count()),
        {},
        true,
      )
      await id.fill(validModel)
      await confirmSave()
      check(
        'blank: save leaves original wish intact for deliberate send',
        (await field.inputValue()) === wish && requests.length === 0,
      )
      check(
        'keyboard: returns to composer after save',
        await field.evaluate((e) => e === document.activeElement),
        {},
        true,
      )
      const cdp = await p.context().newCDPSession(p)
      await field.fill('')
      await field.focus()
      await cdp.send('Input.imeSetComposition', { text: 'shang', selectionStart: 5, selectionEnd: 5 })
      await field.dispatchEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        isComposing: true,
        cancelable: true,
      })
      await cdp.send('Input.insertText', { text: '上班' })
      await field.dispatchEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 229,
        isComposing: false,
        cancelable: true,
      })
      await field.press('Shift+Enter')
      check(
        'IME: composition Enter/229 never submits, Shift+Enter inserts newline',
        (await field.inputValue()) === '上班\n' && requests.length === 0 && !(await b('停止').isVisible()),
      )
      await cdp.detach()
      await field.fill(wish)
      const original = file('春季 统计（甲）.csv')
      await attach([original, file(original.name, '不同数据')])
      const names = await chips.allTextContents()
      check(
        'attachments: duplicate Chinese names retain both originals',
        names.length === 2 && names[0] !== names[1],
        { names },
      )
      responseMode = 'pending'
      await field.press('Enter')
      await b('停止').waitFor()
      await field.fill('这是我的下一个问题，请勿丢弃。')
      await field.press('Enter')
      await waitFor(() => requests.length > 0, 26000, 'first chat request')
      await pause(300)
      check(
        'during turn: Enter cannot submit a duplicate',
        requests.length === 1 && (await b('停止').isVisible()),
      )
      check(
        'during turn: history and deletion are locked',
        (await loc('.newChat').isDisabled()) && (await loc('.thread.selected button').last().isDisabled()),
      )
      await b('停止').click()
      await settled()
      check(
        'stop: follow-up draft and retry available',
        (await field.inputValue()) === '这是我的下一个问题，请勿丢弃。' && (await b('重新发送').isVisible()),
      )
      const future = file('下一个问题的材料.csv')
      await attach([future])
      responseMode = 'ok'
      await b('重新发送').click()
      await settled()
      check(
        'retry: original message and original attachments only',
        requests.length === 2 &&
          requests[1].text.at(-1) === requests[0].text.at(-1) &&
          !requests[1].text.at(-1).includes(future.name) &&
          !(await loc('.problem').count()),
        { count: requests.length },
      )
      check(
        'retry: future draft and future reference retained',
        (await field.inputValue()) === '这是我的下一个问题，请勿丢弃。' &&
          (await chips.allTextContents()).includes(future.name),
      )
      const md = await download(b('导出对话'))
      check(
        'export: conversation text and completed reply',
        md.name.endsWith('.md') &&
          md.bytes.toString().includes(wish) &&
          md.bytes.toString().includes('本机模拟回复'),
      )
      check(
        'export: keeps attached filenames for provenance',
        names.every((name) => md.bytes.toString().includes(name)),
        {},
        true,
      )
      await loc('.topbar button[title="打开文件"]').click()
      const originalDownload = await download(b('下载 ' + original.name))
      check(
        'downloads: exact original filename and bytes',
        originalDownload.name === original.name && originalDownload.bytes.equals(original.buffer),
      )
      await b('删除 ' + original.name).click()
      await b('取消', dialog).click()
      check('files: cancel retains original', await b('下载 ' + original.name).isVisible())
      await b('删除 ' + original.name).click()
      await b('确认删除', dialog).click()
      await b('下载 ' + original.name).waitFor({ state: 'hidden' })
      await attach([original])
      check(
        'files: replacing a deleted name does not revive stale message links',
        (await loc('.userMsg')
          .first()
          .getByText(/原件不可用/)
          .count()) > 0 && (await chips.allTextContents()).every((n) => !names.includes(n)),
      )
      await b('关闭工作区').click()
      const chatTitle = '云南行程初稿'
      await rename(chatTitle)
      await newChat()
      const second = '第二段会话的草稿。'
      await field.fill(second)
      await b(chatTitle, loc('.threads')).click()
      await loc('.talk').waitFor()
      check(
        'sessions: original references and draft restored',
        (await field.inputValue()) === '这是我的下一个问题，请勿丢弃。' && (await chips.count()) === 2,
      )
      const deleteLabel = '删除对话 ' + chatTitle
      await b(deleteLabel).click()
      await b('取消', dialog).click()
      check('sessions: cancel keeps chat', await b(chatTitle, loc('.threads')).isVisible())
      await b(deleteLabel).click()
      await b('确认删除', dialog).click()
      await b(deleteLabel).waitFor({ state: 'hidden' })
      await loc('.welcome').waitFor()
      check(
        'sessions: delete clears active transcript and selected files',
        (await chips.count()) === 0 && (await field.inputValue()) === '',
      )
      await loc('.threads .thread button').first().click()
      await waitFor(async () => (await field.inputValue()) === second, 6000, 'second draft')
      await reload()
      check(
        'sessions: after reload retained other draft and no deleted chat',
        (await field.inputValue()) === second && !(await b(deleteLabel).count()),
      )

      await field.click()
      const recent = '最后刚粘贴的一段很长的草稿，不能丢。'
      await field.fill(recent)
      await pause(205)
      let before = modals.length
      await reload()
      let prompt = modals.slice(before).includes('beforeunload')
      const survived = (await field.inputValue()) === recent
      check('reload: fresh draft was durable or guarded by a prompt', prompt || survived, {
        prompt,
        survived,
      })
      await attach([file('已经取消引用的文件.csv')])
      await chips.first().click()
      await waitFor(async () => !(await chips.count()), 4000, 'remove reference')
      before = modals.length
      await pause(200)
      await reload()
      prompt = modals.slice(before).includes('beforeunload')
      check(
        'reload: removed attachment was durable or guarded by a prompt',
        prompt || !(await chips.count()),
        { prompt, remaining: await chips.allTextContents() },
      )
      await newChat()
      await loc('.modelButton').click()
      await drop('dialog', '误拖到弹窗的文件.txt')
      await pause(220)
      await b('取消', dialog).click()
      check(
        'drop: files dropped on settings do not silently attach to the chat behind it',
        !(await chips.count()),
        {},
        true,
      )
      await newChat()
      await b('试跑 QuickJS 示例 无需模型').click()
      await b('下载当前文件').waitFor({ timeout: 24000 })
      const generated = await download(b('下载当前文件'))
      check(
        'onboarding: demo produces a downloadable CSV',
        generated.name === 'squares.csv' && generated.bytes.toString().includes('20,400'),
      )
      await b('返回文件').click()
      const archive = await download(b('打包下载'))
      const content = unzipSync(new Uint8Array(archive.bytes))
      check(
        'downloads: workspace ZIP contains the same generated CSV',
        archive.name.endsWith('.zip') &&
          Buffer.from(content['workspace/squares.csv'] || []).equals(generated.bytes),
      )
      await b('终端', loc('.sidePanel')).click()
      const terminal = loc('.xterm-helper-textarea'),
        screen = loc('.xterm-rows')
      await screen
        .getByText(/workspace.*\$/)
        .first()
        .waitFor()
      const command = async (text) => {
        await terminal.focus()
        await p.keyboard.type(text)
        await p.keyboard.press('Enter')
      }
      const outputIncludes = async (value) => (await screen.allInnerTexts()).join('\n').includes(value)
      await command('export SAMPLE_MARKER=AYZ426 && echo BEFORE=$SAMPLE_MARKER')
      await waitFor(() => outputIncludes('BEFORE=AYZ426'), 20000, 'original shell environment')
      await loc('.modelButton').click()
      const restartClaim = (await dialog.getByText(/保存将重启 Linux 并结束终端进程/).count()) > 0
      await id.fill('第二个本机模型')
      await confirmSave()
      await command('echo VALUE=$SAMPLE_MARKER')
      await waitFor(() => outputIncludes('VALUE=AYZ426'), 20000, 'same terminal after settings')
      const alive = await outputIncludes('VALUE=AYZ426')
      check('settings: Linux/terminal lifecycle stated accurately', !restartClaim && alive, {
        restartClaim,
        alive,
      })
      await shot('terminal-after-settings')
      await command('mv squares.csv results.csv && echo RENAMED-$SAMPLE_MARKER')
      await waitFor(() => outputIncludes('RENAMED-AYZ426'), 20000, 'terminal rename')
      await b('文件', loc('.sidePanel')).click()
      await b('下载 results.csv').waitFor()
      const selectedBefore = (await chips.allTextContents()).join(' ')
      const beforeMissing = requests.length
      const query = '请展示刚才那份表格'
      await field.fill(query)
      await field.press('Enter')
      await pause(280)
      if (await b('停止').isVisible()) await settled()
      const after = requests.slice(beforeMissing)
      check(
        'attachments: renamed workspace file is not forwarded under its obsolete path',
        !after.some((r) => String(r.text.at(-1)).includes('/workspace/squares.csv')) &&
          (!selectedBefore.includes('squares.csv') ||
            (after.length === 0 && (await field.inputValue()) === query)),
        { selectedBefore, requestCount: after.length, retained: (await field.inputValue()) === query },
      )
      await shot('renamed-reference')
      await b('关闭工作区').click()
      await newChat()
      responseMode = 'error'
      const only = file('出游预算-试算.csv')
      await attach([only])
      await b('发送').click()
      await settled()
      check(
        'network: HTTP 429 explains rate limit and offers retry',
        (await b('重新发送').isVisible()) && /繁忙|限流|429/.test(await loc('.problem').innerText()),
      )
      check(
        'sessions: attachment-only title contains its filename',
        (await loc('.chatName').innerText()).includes('出游预算'),
        { title: await loc('.chatName').innerText() },
        true,
      )
      responseMode = 'ok'
      await b('重新发送').click()
      await settled()
      check(
        'network: ordinary retry succeeds after provider recovers',
        await loc('.answer')
          .last()
          .getByText(/本机模拟回复/)
          .isVisible(),
      )
      await resize(320, 568)
      const fileButton = loc('.topbar button[title="打开文件"]')
      check(
        'accessibility: narrow file button has meaningful name',
        /文件/.test((await fileButton.ariaSnapshot()).split('\n')[0]),
        { name: await fileButton.ariaSnapshot() },
        true,
      )
      await attach(Array.from({ length: 16 }, (_, i) => file('初中联考各校各年级分数统计表 ' + i + '.csv')))
      await field.fill('需要比较不同月份的平均分和最高分。'.repeat(16))
      for (const [width, height] of [
        [320, 568],
        [667, 320],
        [390, 360],
        [1366, 720],
      ]) {
        await resize(width, height)
        await p.mouse.move(5, Math.floor(height / 2))
        await p.mouse.wheel(0, 950)
        await pause(80)
        const rect = await b('发送').boundingBox()
        const stream = await loc('.stream').boundingBox()
        const hit = await b('发送').evaluate((button) => {
          const r = button.getBoundingClientRect()
          const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          return !!el && button.contains(el)
        })
        const ok = hit && stream.height >= 24 && rect.y + rect.height <= height + 1
        check('layout: composer and conversation stay operable at ' + width + 'x' + height, ok, {
          buttonY: Math.round(rect.y),
          feedHeight: Math.round(stream.height),
          hit,
        })
        await shot('narrow-' + width + 'x' + height)
      }
    } catch (e) {
      await shot('unexpected-state')
      await writeFile(join(out, 'unexpected-state.txt'), await loc('body').ariaSnapshot())
      throw e
    }
  })
} catch (e) {
  console.error(e.stack)
  check('suite completed', false, { error: e.message })
} finally {
  release.resolve()
  service.closeAllConnections()
  service.close()
  const summary = Object.fromEntries(
    ['PASS', 'FAIL', 'OBS'].map((k) => [k, cases.filter((c) => c.status === k).length]),
  )
  console.log('RESULT', JSON.stringify(summary), 'cases saved to', out)
  await writeFile(
    join(out, 'result.json'),
    JSON.stringify({ WB_HOME: process.env.WB_HOME, summary, cases }, null, 2),
  )
  if (summary.FAIL || summary.OBS) process.exitCode = 1
}

if (!keep) await rm(out, { recursive: true, force: true })
