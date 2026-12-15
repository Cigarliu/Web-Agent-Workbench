// Independent UI regression with synthetic input and a loopback service.
import { createServer } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import { join } from 'node:path'
import { mkdir, writeFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { harness } from './harness.mjs'
const keep = !!process.env.WB_SHOTS
const out = keep ? join(process.env.WB_SHOTS, 'settings-paths') : await mkdtemp(join(tmpdir(), 'wb-journey-'))
await mkdir(out, { recursive: true })
if (keep) process.env.WB_SHOTS = out
const checks = [],
  calls = [],
  servers = [],
  dialogs = []
const synthetic = 'test-only-placeholder' // not a real credential
const check = (label, ok, info = {}, optional = false) => {
  const state = ok ? 'PASS' : optional ? 'OBS' : 'FAIL'
  console.log(state, label, JSON.stringify(info))
  checks.push({ state, label, info })
}
async function server(tag) {
  const srv = createServer(async (req, res) => {
    const path = req.url
    if (path.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(
        JSON.stringify({
          data: Array.from({ length: 14 }, (_, i) => ({
            id: tag + '-demo-' + (i + 1),
            context_window: 16384,
            max_output_tokens: 2048,
          })),
        }),
      )
    }
    if (!path.endsWith('/chat/completions')) {
      res.writeHead(404)
      return res.end()
    }
    let body = ''
    req.setEncoding('utf8')
    for await (const c of req) body += c
    const parsed = JSON.parse(body)
    const messages = parsed.messages.filter((m) => m.role === 'user').map((m) => m.content)
    calls.push({
      path,
      tag,
      hasPlaceholder: req.headers.authorization === 'Bearer ' + synthetic,
      model: parsed.model,
      messages,
    })
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(
      'data: ' +
        JSON.stringify({
          choices: [{ index: 0, delta: { content: '完成 ' + tag }, finish_reason: 'stop' }],
        }) +
        '\n\ndata: [DONE]\n\n',
    )
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  servers.push(srv)
  return 'http://127.0.0.1:' + srv.address().port
}
const A = await server('A'),
  B = await server('B')
const until = async (fn, timeout = 5500, msg = 'condition') => {
  const end = Date.now() + timeout
  do {
    if (await fn()) return
    await wait(45)
  } while (Date.now() < end)
  throw Error('Timeout ' + msg)
}
try {
  await harness(async ({ page: p, btn: b, start, shot, site }) => {
    p.setDefaultTimeout(7000)
    p.on('dialog', async (dlg) => {
      dialogs.push({ type: dlg.type(), history: /更换模型服务|发送到新地址/.test(dlg.message()) })
      await dlg.accept()
    })
    const $ = (sel) => p.locator(sel),
      d = p.getByRole('dialog'),
      m = p.getByLabel('消息', { exact: true }),
      id = d.getByLabel('模型 ID'),
      api = d.getByLabel('API 地址'),
      key = d.getByLabel('API 密钥', { exact: true })
    const open = async () => {
      await $('.modelButton').click()
      await d.waitFor()
      await wait(230)
    }
    const save = async () => {
      await b('保存设置', d).click()
      await d.waitFor({ state: 'hidden' })
      await wait(120)
    }
    const resize = async (width, height) => {
      await p.setViewportSize({ width, height })
      await wait(120)
    }
    const hit = async (loc) =>
      loc.evaluate((el) => {
        const r = el.getBoundingClientRect(),
          target = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        return !!target && el.contains(target)
      })
    const request = async (text, ui = 'desktop') => {
      const n = calls.length
      await m.fill(text)
      await b('发送').click()
      await until(() => calls.length > n, 32000, ui + ': chat request')
      await until(
        async () =>
          ((await b('发送').isVisible()) && (await b('发送').isEnabled())) ||
          (ui === 'desktop' && (await b('发送').isVisible()) && !(await b('停止').isVisible())),
        30000,
        'settled ' + ui,
      )
      await wait(100)
      return calls.at(-1)
    }
    const attach = async (n) => {
      const files = Array.from({ length: n }, (_, idx) => ({
        name: '会议资料第' + (idx + 1) + '次进度记录.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('日期,人数\n周一,4'),
      }))
      await $('input[type=file]').setInputFiles(files)
      await until(async () => await b('添加附件').isEnabled())
    }
    try {
      if (process.env.SUBSET !== 'examples') {
        await start()
        const draft = '自写草稿：帮我准备一场 30 分钟的新人培训。\n请设计开场。'
        await m.fill(draft)
        await wait(180)
        check('草稿标题取首行内容', (await $('.threads').innerText()).includes('自写草稿'))
        await $('.chatName').click()
        await d.getByLabel('新标题').fill('只保留这份自定义标题')
        await b('保存', d).click()
        await d.waitFor({ state: 'hidden' })
        await wait(130)
        await m.fill(draft + '\n这是补充。')
        await wait(180)
        await open()
        await api.fill(A + '/v1')
        await b('获取模型').click()
        await until(async () => (await id.inputValue()) === 'A-demo-1')
        for (const [w, h] of [
          [1420, 900],
          [1366, 768],
          [1280, 720],
          [390, 844],
          [375, 667],
          [320, 568],
          [667, 320],
          [390, 260],
          [375, 214],
        ]) {
          await resize(w, h)
          const choiceHeight = await $('.choices').evaluate((el) => el.clientHeight)
          const fieldHeight = await d.locator('.fields').evaluate((el) => el.clientHeight)
          const button = await hit(b('保存设置', d))
          check('模型列表 ' + w + 'x' + h, choiceHeight >= 26 && fieldHeight >= 42 && button, {
            choiceHeight,
            fieldHeight,
            button,
          })
          if ([768, 720, 667, 568, 320, 214].includes(h)) {
            await d.locator('.fields').evaluate((el) => {
              const item = el.querySelector('.choices')
              el.scrollTop += item.getBoundingClientRect().y - el.getBoundingClientRect().y - 65
            })
            await shot('model-list-' + w + 'x' + h)
          }
        }
        await resize(1366, 768)
        await key.fill(synthetic)
        await id.fill('A-demo-3')
        await save()
        check(
          '自定义草稿和标题未被连接设置覆盖',
          (await m.inputValue()) === draft + '\n这是补充。' &&
            (await $('.chatName').innerText()) === '只保留这份自定义标题',
        )
        await open()
        await save()
        let sent = await request('桌面同地址保存后发送')
        check(
          '桌面同地址再保存后保留本页设置',
          sent.hasPlaceholder && sent.tag === 'A' && sent.model === 'A-demo-3',
          { hasPlaceholder: sent.hasPlaceholder, model: sent.model },
        )
        check('首条正式消息保留自定义标题', (await $('.chatName').innerText()) === '只保留这份自定义标题')
        await open()
        await api.fill(A + '/v1/')
        const equivalentWarn = !!(await d.getByText(/上下文会发给新地址/).count())
        check('同一地址末尾斜杠不应提示转移上下文', !equivalentWarn, {}, true)
        await api.fill(A + '/second-service/v1')
        const pathRetained = (await key.inputValue()) === synthetic
        check('同域不同服务路径不应自动复用旧凭据', !pathRetained, { pathRetained }, true)
        await api.fill(B + '/v1')
        check(
          '桌面切换不同地址自动清空本页凭据并提示历史变化',
          (await key.inputValue()) === '' && !!(await d.getByText(/上下文会发给新地址/).count()),
        )
        await id.fill('B-demo-1')
        await save()
        sent = await request('桌面改地址')
        check('桌面切换后实际发往 B 且无旧凭据', sent.tag === 'B' && !sent.hasPlaceholder, {
          tag: sent.tag,
          hasPlaceholder: sent.hasPlaceholder,
        })
        await open()
        await m.evaluate((el) => {
          window.previousDraft = el.value
        })
        const modalsBefore = dialogs.length
        await p.keyboard.press('Control+Shift+o')
        await p.keyboard.press('Control+k')
        await wait(80)
        check(
          '设置弹窗屏蔽后台切换和搜索',
          (await d.isVisible()) &&
            (await d.evaluate((el) => el.contains(document.activeElement))) &&
            (await $('.chatName').innerText()) === '只保留这份自定义标题',
        )
        await p.keyboard.press('Escape')
        await d.waitFor({ state: 'hidden' })
        await wait(90)
        check(
          'Escape 关闭弹窗后恢复焦点',
          await p.evaluate(() => document.activeElement.closest('.modelButton') !== null),
          {},
          true,
        )
        await resize(375, 280)
        await open()
        await id.fill('')
        await b('保存设置', d).click()
        await d.getByRole('alert').waitFor()
        for (const [w, h] of [
          [375, 280],
          [375, 245],
          [390, 214],
          [320, 214],
          [568, 220],
        ]) {
          await resize(w, h)
          const panel = await d.locator('.fields').evaluate((el) => el.clientHeight)
          const buttonHit = await hit(b('保存设置', d))
          check('设置报错后仍可修正 ' + w + 'x' + h, panel >= 36 && buttonHit, { panel, buttonHit })
          await shot('invalid-settings-' + w + 'x' + h)
        }
        await p.keyboard.press('Escape')
        await d.waitFor({ state: 'hidden' })
        await resize(390, 450)
        await attach(11)
        await m.fill('这是横屏键盘弹出后输入的特别长的文字。'.repeat(22))
        for (const [w, h] of [
          [375, 280],
          [320, 260],
          [390, 240],
          [390, 214],
          [667, 220],
          [740, 190],
          [375, 185],
        ]) {
          await resize(w, h)
          const feed = await $('.stream').boundingBox(),
            rect = await b('发送').boundingBox()
          const sendHit = await hit(b('发送'))
          check('长草稿多附件超短屏 ' + w + 'x' + h, feed.height >= 20 && sendHit, {
            feed: feed.height,
            sendY: Math.round(rect.y),
            sendHit,
          })
          await shot('short-' + w + 'x' + h)
        }
        await resize(1420, 900)
        await wait(620)
      }
      if (process.env.SUBSET !== 'desktop')
        for (let lab of [false, true]) {
          const ui = lab ? '数据小站' : '原生 HTML'
          await p.goto(site + (lab ? 'lab/data.html' : 'minimal.html'))
          const openForm = $(lab ? '#settings' : '#config'),
            address = $(lab ? '#api' : '#endpoint'),
            myID = $(lab ? '#modelId' : '#model'),
            placeholder = $(lab ? '#secret' : '#key'),
            fresh = $(lab ? '#new' : '#fresh')
          const show = async () => {
            if (!(await openForm.evaluate((el) => el.open))) await openForm.locator('summary').click()
          }
          const store = async () => {
            await $(lab ? '#model button' : '#settings button').click()
            await until(
              async () => !(await openForm.evaluate((el) => el.open)),
              7500,
              ui + ' model form close',
            )
            await wait(80)
          }
          await until(
            async () => (await fresh.isVisible()) && (await fresh.isEnabled()),
            12000,
            ui + ' opened',
          )
          await fresh.click()
          await until(async () => await fresh.isEnabled())
          await show()
          await address.fill(A + '/v1')
          await myID.fill('A-demo-2')
          await placeholder.fill(synthetic)
          check(ui + ' 未存过凭据时不展示清除按钮', !(await $('#reuse').isVisible()), {
            hidden: await $('#reuse').evaluate((el) => el.hidden),
            style: await $('#reuse').evaluate((el) => getComputedStyle(el).display),
          })
          await shot(lab ? 'lab-first' : 'minimal-first')
          await store()
          await show()
          check(
            ui + ' 第二次打开复用提示可见且输入框不回填',
            (await $('#reuse').isVisible()) &&
              (await placeholder.inputValue()) === '' &&
              (await placeholder.getAttribute('placeholder')).includes('沿用'),
          )
          await myID.fill('A-demo-4')
          await address.fill(A + '/v1/')
          await store()
          let sent = await request(ui + ' 同地址再次保存', ui)
          check(
            ui + ' 同一地址再次保存仍沿用本页凭据',
            sent.hasPlaceholder && sent.tag === 'A' && sent.model === 'A-demo-4',
            { tag: sent.tag, hasPlaceholder: sent.hasPlaceholder },
          )
          await show()
          await $('#anonymous').check()
          await store()
          sent = await request(ui + ' 清除本页凭据', ui)
          check(ui + ' 明确清除凭据后以匿名方式继续', !sent.hasPlaceholder, {
            tag: sent.tag,
            hasPlaceholder: sent.hasPlaceholder,
          })
          await show()
          await placeholder.fill(synthetic)
          await store()
          await show()
          await address.fill(A + '/different/v1')
          check(
            ui + ' 修改服务路径后不显示复用',
            !(await $('#reuse').isVisible()) && (await placeholder.inputValue()) === '',
            { hidden: await $('#reuse').evaluate((el) => el.hidden) },
          )
          await address.fill(B + '/v1')
          await myID.fill('B-demo-5')
          const dialogsAt = dialogs.length
          await shot(lab ? 'lab-change' : 'minimal-change')
          await store()
          const confirmation = dialogs.slice(dialogsAt).some((x) => x.history)
          check(ui + ' 历史变更可确认', confirmation, { confirmation }, !lab)
          sent = await request(ui + ' 改地址发送', ui)
          check(
            ui + ' 改地址后仅发至新服务，未带旧凭据',
            !sent.hasPlaceholder && sent.tag === 'B' && sent.model === 'B-demo-5',
            { tag: sent.tag, hasPlaceholder: sent.hasPlaceholder, history: sent.messages.length },
          )
          await wait(350)
        }
    } catch (e) {
      await shot('unexpected')
      await writeFile(join(out, 'unexpected.txt'), await $('body').ariaSnapshot())
      throw e
    }
  })
} catch (e) {
  check('suite completed', false, { message: e.message })
  console.error(e.stack)
} finally {
  for (const s of servers) {
    s.closeAllConnections()
    s.close()
  }
  const summary = Object.fromEntries(
    ['PASS', 'FAIL', 'OBS'].map((s) => [s, checks.filter((c) => c.state === s).length]),
  )
  console.log('RESULT', JSON.stringify(summary))
  await writeFile(join(out, 'result.json'), JSON.stringify({ summary, checks }, null, 2))
  if (summary.FAIL || summary.OBS) process.exitCode = 1
}

if (!keep) await rm(out, { recursive: true, force: true })
