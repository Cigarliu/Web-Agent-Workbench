import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { harness } from './harness.mjs'

await harness(async ({ page: p, site }) => {
  const $ = (s) => p.locator(s)
  const hub = site + 'lab/play/hub.html'
  const open = async (id) => {
    await p.goto(hub + '?app=' + id)
    await $('#suggest').waitFor()
    assert.equal(await $('#revision').getAttribute('data-version'), '1')
  }
  const version = () => $('#root').getAttribute('data-ready').then(Number)
  const wait = async (v) => p.waitForFunction((n) => +document.querySelector('#root').dataset.ready === n, v)
  const change = async (f) => {
    const before = await version()
    await (typeof f === 'string' ? $(f).click() : f())
    await wait(before + 1)
  }
  const point = async (s, x = 0.5, y = 0.5) => {
    const box = await $(s).boundingBox()
    return [box.x + x * box.width, box.y + y * box.height]
  }
  const drag = async (from, to) => {
    await p.mouse.move(...from)
    await p.mouse.down()
    await p.mouse.move(...to, { steps: 7 })
    await p.mouse.up()
  }
  const file = async (selector) => {
    const pending = p.waitForEvent('download')
    await $(selector).click()
    const d = await pending
    return readFile(await d.path())
  }
  const ledger = (id) =>
    p.evaluate(async (key) => {
      const { transaction } = await import('../cases/host.js')
      const { product } = await import('./' + key + '.js')
      return (await transaction(product, 'demo', { type: 'read' })).data
    }, id)
  await p.goto(hub)
  assert.equal(await $('.cards .card').count(), 5)
  assert.equal(await $('.existing a').count(), 3)
  await open('room')
  await change(dragRoom)
  async function dragRoom() {
    await drag(await point('[data-item=plant]'), await point('#plan', 11.5 / 12, 7.5 / 8))
  }
  assert.equal((await ledger('room')).items.plant.x, 11)
  await change('#lock')
  assert(await $('#rotate').isDisabled())
  await change('#undo')
  await change('#redo')
  await change('#lock')
  await drag(await point('[data-item=plant]'), await point('#plan', 1.5 / 12, 7.5 / 8))
  await $('#feedback').filter({ hasText: '入口' }).waitFor()
  assert.equal((await ledger('room')).items.plant.x, 11)
  await change(() => $('#plan').press('ArrowUp'))
  assert.equal((await ledger('room')).items.plant.y, 6)
  // Keep the mouse down while another writer updates this resource.
  const old = await version()
  await p.mouse.move(...(await point('[data-item=plant]')))
  await p.mouse.down()
  await p.mouse.move(...(await point('#plan', 0.95, 0.42)), { steps: 4 })
  await p.evaluate(async (version) => {
    const { connect } = await import('../cases/bridge.js')
    const h = connect('room', 'demo', 'operator')
    const r = await h.call({
      type: 'write',
      op: 'set_palette',
      args: { version, palette: 'blue' },
      operationId: 'change-room-1',
    })
    if (!r.ok) throw Error('interleaved write failed')
    h.close()
  }, old)
  await p.mouse.up()
  await $('#feedback').filter({ hasText: '画面已变化' }).waitFor()
  await wait(old + 1)
  assert.equal((await ledger('room')).items.plant.y, 6)
  assert.equal((await ledger('room')).palette, 'blue')
  await p.reload()
  await $('#suggest').waitFor()
  assert.equal(await $('[data-color=blue]').getAttribute('aria-pressed'), 'true')
  await $('#question').fill('保留我的想法')
  await $('#suggest').click()
  assert.equal(await $('#question').inputValue(), '保留我的想法')
  await $('#toggle').click()
  await $('#catalog').filter({ hasText: '扩展已卸载' }).waitFor()
  await change('[data-color=rust]')
  await $('#toggle').click()
  await $('#catalog').filter({ hasText: '6 个宿主工具' }).waitFor()
  console.log('PASS room: drag, pin, undo, redo, invalid drop, keyboard, CAS, reload, draft, remount')

  await open('beat')
  await change('[data-preset=empty]')
  await change(async () =>
    drag(await point('[data-lane=kick] [data-step="0"]'), await point('[data-lane=kick] [data-step="5"]')),
  )
  assert.equal((await ledger('beat')).lines.kick, '1111110000000000')
  await change('#undo')
  assert.equal((await ledger('beat')).lines.kick, '0000000000000000')
  await change('#redo')
  await change(() => $('#tempo').press('ArrowRight'))
  assert.equal((await ledger('beat')).bpm, 97)
  await $('#listen').click()
  await $('#listen').filter({ hasText: '停止' }).waitFor()
  await $('.pulse').first().waitFor()
  await change('[data-track=kick]')
  const mute = await file('#wave')
  assert.equal(mute.subarray(0, 4).toString(), 'RIFF')
  assert(!mute.subarray(44).some(Boolean))
  await change('[data-track=kick]')
  const wav = await file('#wave')
  assert.equal(wav.length, 44 + 2 * Math.round((22050 * 240) / 97))
  assert(wav.subarray(44).some(Boolean))
  await $('#listen').click()
  await $('#listen').filter({ hasText: '播放' }).waitFor()
  console.log('PASS beat: paint stroke, playhead, BPM, mute and actual WAV bytes')

  await open('photo')
  const initial = await $('#after').evaluate((el) => el.toDataURL())
  await drag(await point('#compare', 0.43), await point('#compare', 0.8))
  assert(+(await $('#compare').inputValue()) > 70)
  assert.equal(await version(), 1)
  await change('[data-look=mono]')
  assert.notEqual(await $('#after').evaluate((el) => el.toDataURL()), initial)
  await change('#undo')
  assert.equal(await $('#after').evaluate((el) => el.toDataURL()), initial)
  const data = await p.evaluate(() => {
    const el = document.createElement('canvas')
    el.width = 80
    el.height = 60
    const ctx = el.getContext('2d')
    ctx.fillStyle = 'red'
    ctx.fillRect(0, 0, 40, 60)
    ctx.fillStyle = 'blue'
    ctx.fillRect(40, 0, 40, 60)
    return el.toDataURL().split(',')[1]
  })
  await change(() =>
    $('#file').setInputFiles({
      name: '本机图片.png',
      mimeType: 'image/png',
      buffer: Buffer.from(data, 'base64'),
    }),
  )
  await change('#flip')
  const png = await file('#png')
  assert.equal(png.readUInt32BE(16), 80)
  assert.equal(png.readUInt32BE(20), 60)
  assert.deepEqual(
    await p.evaluate(async (base64) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + base64
      await img.decode()
      const el = document.createElement('canvas'),
        ctx = el.getContext('2d')
      ctx.drawImage(img, 0, 0)
      return [...ctx.getImageData(0, 0, 1, 1).data]
    }, png.toString('base64')),
    [0, 0, 255, 255],
  )
  await p.reload()
  await $('#suggest').waitFor()
  assert.match(await $('#size').textContent(), /80 × 60/)
  await change(() => $('#warm').press('ArrowLeft'))
  assert.equal((await ledger('photo')).tone.warm, -1)
  await $('#file').setInputFiles({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('bad') })
  await $('#feedback').filter({ hasText: '不能读取' }).waitFor()
  assert.match(await $('#size').textContent(), /80 × 60/)
  p.once('dialog', (d) => d.accept())
  await change('#erase')
  assert.equal(await $('#erase').isVisible(), false)
  assert.equal(await $('#undo').isDisabled(), true)
  assert.equal((await ledger('photo')).blob, null)
  console.log('PASS photo: comparison, bad input, PNG dimensions, flipped pixels, recovery')

  await open('prism')
  await change('[data-tile=B]')
  assert(await $('[data-level="1"]').isDisabled())
  assert.equal(await $('#progress').innerText(), '0 / 3')
  await change('#undo')
  for (const level of [1, 2, 3]) {
    if (level > 1) await change('#tip')
    for (let i = 0; i < 8 && !(await $('#scene').evaluate((el) => el.classList.contains('lit'))); i++) {
      const v = await version()
      await $('#tip').click()
      assert.equal(await version(), v)
      await change('[data-tile].hint')
    }
    assert(await $('#scene').evaluate((el) => el.classList.contains('lit')))
  }
  console.log('PASS prism: hint-only, play all levels to actual solved states')

  await open('cafe')
  await change('[data-ingredient=coffee]')
  await $('#pour').click()
  await $('#feedback').filter({ hasText: '配方' }).waitFor()
  await change('[data-ingredient=milk]')
  await change('[data-ingredient=foam]')
  await change(async () => drag(await point('#cup'), await point('[data-order="1"]')))
  assert.deepEqual((await ledger('cafe')).served, [1])
  await change('#undo')
  assert.equal((await ledger('cafe')).cup.length, 3)
  await change('#redo')
  await $('#runbook').evaluate((el) => (el.open = true))
  await change('#grant')
  await $('[data-ingredient=milk]').click()
  await $('#feedback').filter({ hasText: '已锁定' }).waitFor()
  assert.equal((await ledger('cafe')).cup.length, 0)
  await change('#grant')
  p.on('dialog', (d) => d.accept())
  await change('#shift')
  assert.equal(await $('[data-order="1"]').getAttribute('aria-pressed'), 'true')
  assert(await $('#undo').isDisabled())
  const deadline = (await ledger('cafe')).deadline
  await p.reload()
  await $('#suggest').waitFor()
  assert.equal((await ledger('cafe')).deadline, deadline)
  await change('[data-ingredient=coffee]')
  await p.clock.install()
  await p.clock.fastForward(91000)
  await $('#clock').filter({ hasText: '时间到' }).waitFor()
  assert(await $('#undo').isDisabled())
  assert(await $('[data-ingredient=milk]').isDisabled())
  await change('#reset')
  assert.equal((await ledger('cafe')).deadline, 0)
  console.log('PASS cafe: reject, drag to ticket, restore, revoke, reset, deadline reload')

  const formatting = await p.evaluate(async () => {
    const { renderAnswer } = await import('./rich.js')
    const el = document.createElement('div')
    renderAnswer(
      el,
      '**演示**\n\n|A|B|\n|---|---|\n|1|2|\n\n![img](https://invalid.invalid/track) <b>标签</b>',
    )
    return [
      el.querySelectorAll('strong').length,
      el.querySelectorAll('tr').length,
      el.querySelectorAll('img,a,b,script').length,
    ]
  })
  assert.deepEqual(formatting, [1, 2, 0])
  for (const width of [320, 390, 740, 1024, 1440]) {
    await p.setViewportSize({ width, height: 780 })
    for (const id of ['room', 'beat', 'photo', 'prism', 'cafe']) {
      await p.goto(hub + '?app=' + id)
      await $('#suggest').waitFor()
      assert(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        id + ' overflow ' + width,
      )
    }
  }
  if (process.env.WB_PLAY_HTML) {
    const f = pathToFileURL(process.env.WB_PLAY_HTML).href
    await p.setViewportSize({ width: 375, height: 740 })
    await p.goto(f)
    for (const id of ['cafe', 'photo', 'prism', 'beat', 'room']) {
      await $('.card.' + id).click()
      await $('#root[data-ready]').waitFor()
      assert(await $('h1').evaluate((el) => el.getBoundingClientRect().top >= 0))
      assert.equal(await $('#assistant').count(), 0)
      if (id === 'room') {
        await change('[data-color=rust]')
        await p.reload()
        await wait(2)
        assert.equal(await $('[data-color=rust]').getAttribute('aria-pressed'), 'true')
      }
      await $('.back').click()
      await $('.cards').waitFor()
    }
    await p.addInitScript(() =>
      Object.defineProperty(window, 'indexedDB', {
        get() {
          throw new Error('blocked')
        },
      }),
    )
    await p.goto('about:blank')
    await p.goto(f + '#beat')
    await $('.fallback').waitFor()
    await change('[data-track=hat]')
    assert.equal(await $('[data-track=hat]').getAttribute('aria-pressed'), 'true')
  }
  console.log('PASS formatting, five screen widths and navigation')
})
