// Human + agent alternating on a real app, with an independent read of host state.
import { harness } from './harness.mjs'
import { liveProfile } from './live-profile.mjs'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
const model = liveProfile(),
  book = 'qa-' + randomUUID()
const test = process.argv[2] || 'room'
const app = ['conflict', 'denied', 'offline'].includes(test) ? 'cafe' : test
await harness(async ({ site, page: p }) => {
  let count = 0,
    leak = false
  p.on('request', (r) => {
    if (!r.url().endsWith('/_wb/chat')) return
    count++
    const s = r.postData() || ''
    if (/LOCAL_AUDIT_ONLY|data:image\/|PRIVATE_TEST_PHOTO/.test(s) || (model.key && s.includes(model.key)))
      leak = true
  })
  await p.goto(site + 'lab/play/hub.html?app=' + app + '&book=' + book)
  const $ = (s) => p.locator(s)
  const ready = async () => {
    await $('#suggest').waitFor({ timeout: 25000 })
  }
  await ready()
  await $('#summaryModel').click()
  await $('#api').fill(model.endpoint)
  await $('#modelId').fill(model.model)
  await $('#secret').fill(model.key)
  await $('#model button').click()
  await $('#status').filter({ hasText: '设置已保存' }).waitFor()
  const read = () =>
    p.evaluate(
      async (id) =>
        new Promise((res, rej) => {
          const db = indexedDB.open('workbench-example-products-v1')
          db.onsuccess = () => {
            const r = db.result.transaction('ledgers').objectStore('ledgers').get(id)
            r.onsuccess = () => {
              const { data, version, receipts } = r.result
              res({ ...data, version, count: Object.keys(receipts).length })
              db.result.close()
            }
            r.onerror = () => rej(r.error)
          }
          db.onerror = () => rej(db.error)
        }),
      app + '/' + book,
    )
  const wait = async (version) =>
    p.waitForFunction((v) => document.getElementById('root').dataset.ready === String(v), version)
  const manual = async (selector) => {
    const v = (await read()).version
    await $(selector).click()
    await wait(v + 1)
  }
  const turn = async (q, options = {}) => {
    const before = count
    if (options.fault) {
      await $('#runbook').evaluate((el) => (el.open = true))
      await $('#fault').selectOption(options.fault)
    }
    await p.evaluate((deny) => {
      const approval = document.querySelector('#approval')
      window.playApprovals = []
      window.observe = new MutationObserver(() => {
        if (!approval.hidden) {
          window.playApprovals.push(approval.querySelector('h2').textContent)
          document.querySelector(deny ? '#deny' : '#allow').click()
        }
      })
      window.observe.observe(approval, { attributes: true, attributeFilter: ['hidden'] })
    }, options.deny)
    if (q) await $('#question').fill(q)
    else await $('#suggest').click()
    const pending = p.waitForRequest((r) => r.url().endsWith('/_wb/chat'), { timeout: 60000 })
    await $('#send').click()
    await pending
    await $('#stop').waitFor({ state: 'hidden', timeout: 210000 })
    await p.waitForFunction(() => !document.querySelector('#send').disabled)
    const state = await p.evaluate(async () => {
      window.observe.disconnect()
      const { agent } = await import('./live.js')
      const m = agent.getState().session.messages.at(-1)
      return {
        status: m.status,
        summary: m.operationSummary?.status,
        pending: (await agent.pendingOperations({ scope: 'workspace' })).length,
        approvals: window.playApprovals,
        results: m.results?.map((r) => [r.name, r.state, r.code]),
      }
    })
    const s = await read()
    console.log(
      JSON.stringify({
        test,
        model: model.model,
        requests: count - before,
        version: s.version,
        receipts: s.count,
        ...state,
      }),
    )
    assert.equal(leak, false)
    assert(count > before)
    assert.equal(state.status, 'done', await $('#status').textContent())
    assert.equal(state.pending, options.fault === 'offline' ? 1 : 0)
    await wait(s.version)
    return { ...state, ...s }
  }
  switch (test) {
    case 'room': {
      await manual('[data-color=rust]')
      const s = await turn()
      assert.deepEqual([s.items.plant.x, s.items.plant.y, s.palette], [11, 7, 'rust'])
      await manual('#undo')
      assert.equal((await read()).items.plant.x, 0)
      await manual('#redo')
      const next = await turn('现在把我刚恢复的琴叶榕固定起来，其他不变。')
      assert.equal(next.items.plant.locked, true)
      assert.equal(next.count, 2)
      break
    }
    case 'beat': {
      await manual('[data-track=bell]')
      const s = await turn()
      assert.equal(s.bpm, 112)
      assert.equal(s.lines.kick, '1000100010001000')
      assert.deepEqual(s.muted, ['bell'])
      await manual('.lane[data-lane=kick] [data-step="1"]')
      const x = await turn('看看我刚改的底鼓。只告诉我底鼓一小节响几次，别调整任何东西。')
      assert.equal(x.lines.kick, '1100100010001000')
      assert.equal(x.version, s.version + 1)
      assert.equal(x.approvals.length, 0)
      assert.match(await $('#transcript .assistant').last().innerText(), /5|五/)
      break
    }
    case 'photo': {
      const image = await p.evaluate(() => document.getElementById('before').toDataURL().split(',')[1])
      await $('#file').setInputFiles({
        name: 'PRIVATE_TEST_PHOTO.png',
        mimeType: 'image/png',
        buffer: Buffer.from(image, 'base64'),
      })
      await wait(2)
      await manual('#flip')
      const s = await turn()
      assert.deepEqual(s.tone, { light: 8, contrast: 26, color: -15, warm: -38 })
      assert.equal(s.flipped, true)
      await manual('[data-look=mono]')
      const x = await turn('把我刚选的黑白效果曝光改为 12。只改曝光。')
      assert.deepEqual(x.tone, { light: 12, contrast: 38, color: -100, warm: 0 })
      break
    }
    case 'prism': {
      await manual('[data-level="2"]')
      const hint = await turn()
      assert.equal(hint.approvals.length, 0)
      assert.equal(hint.version, 2)
      const tile = (await $('#transcript .assistant').last().innerText()).match(
        /(?<![A-Za-z])[BDE](?![A-Za-z])/,
      )?.[0]
      assert(tile)
      await manual('[data-tile=' + tile + ']')
      const s = await turn('接下来请你操作，按最短解把这一关点亮。不切换关卡。')
      assert.equal(s.moves, 3)
      assert.equal(s.level, 2)
      assert(await $('#scene').evaluate((el) => el.classList.contains('lit')))
      break
    }
    case 'cafe': {
      const s = await turn()
      assert.deepEqual(s.cup, ['coffee', 'milk', 'foam'])
      assert.deepEqual(s.served, [])
      await manual('#pour')
      await manual('[data-ingredient=matcha]')
      const x = await turn('我已经做了一半，帮我把 2 号的抹茶牛乳补齐并交给 2 号。')
      assert.deepEqual(x.served, [1, 2])
      assert.deepEqual(x.cup, [])
      break
    }
    case 'conflict':
    case 'offline':
    case 'denied': {
      const s = await turn('帮我按小票 1 号配好整杯拿铁，不要交付。若写入受阻就停下，不要重试。', {
        fault: test === 'denied' ? 'none' : test,
        deny: test === 'denied',
      })
      assert.equal(s.approvals.length, 1)
      if (test === 'offline') {
        assert.equal(s.count, 1)
        assert.deepEqual(s.cup, ['coffee', 'milk', 'foam'])
        await p.reload()
        await ready()
        await $('#pending').waitFor()
        await $('#pour').click()
        await $('#feedback').filter({ hasText: '核对回执' }).waitFor()
        assert.equal((await read()).version, s.version)
        await $('#online').click()
        await $('#pending button').click()
        await $('#pending').waitFor({ state: 'hidden' })
        await manual('#pour')
        const x = await read()
        assert.deepEqual(x.served, [1])
        assert.equal(x.count, 1)
      } else {
        assert.equal(s.count, 0)
        assert.equal(s.version, test === 'denied' ? 1 : 2)
        assert.deepEqual(s.cup, [])
      }
      break
    }
    default:
      throw Error('Unknown play app')
  }
  console.log('PASS live play', test)
})
