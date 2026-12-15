import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
await harness(async ({ page, site, shot }) => {
  await page.goto(site + 'interactive.html')
  await page.locator('.cover').waitFor({ timeout: 8000 })
  const sameZod = await page.evaluate(async () => {
    const sdk = await import('./sdk/index.js')
    const ui = await import('./sdk/ui/index.js')
    const shared = await import('./sdk/schema.js')
    return (
      ui.z === shared.z &&
      sdk.blocks.chart instanceof ui.z.ZodObject &&
      ui.CommonSchemas.Action instanceof shared.z.ZodType
    )
  })
  assert(sameZod, 'SDK, A2UI schema and renderer must share the same runtime')
  const title = page.getByLabel('封面标题')
  await shot('interactive')
  await title.fill('印象 2026')
  await page.evaluate(async () => {
    const { agent } = await import('./interactive.js')
    const binding = await agent.registerTool({
      name: 'unrelated',
      description: 'Demo tool',
      inputSchema: { type: 'object', properties: {} },
      run: () => 1,
    })
    await binding.dispose()
  })
  assert.equal(
    await title.inputValue(),
    '印象 2026',
    'Installing unrelated tools must not erase an in-progress form',
  )
  const range = page.locator('input[type=range]')
  await range.press('ArrowRight')
  await page.locator('input[type=checkbox]').uncheck()
  await page.getByText('松绿', { exact: true }).evaluate((b) => {
    b.click()
    b.click()
  })
  await page.locator('#status').filter({ hasText: '第 2 版' }).waitFor()
  assert.equal(await page.locator('.cover b').innerText(), '印象 2026')
  assert.match(await page.locator('#preview').innerText(), /¥520/)
  await shot('customized')
  await page.reload()
  await page.locator('.cover').waitFor()
  assert.equal(await title.inputValue(), '印象 2026')
  assert.equal(await page.locator('input[type=checkbox]').isChecked(), false)
  await page.setViewportSize({ width: 380, height: 760 })
  await shot('narrow')
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.getByText('恢复示例').click()
  await page.locator('.cover b').filter({ hasText: '沿岸手记' }).waitFor()
  const history = await page.evaluate(async () => {
    const { agent: a } = await import('./interactive.js')
    const p = a.ui.inspect('sample')
    const id = a.getState().session.id
    await a.commit()
    const errors = []
    try {
      a.ui.publish({ surfaceId: 'sample', revision: 1, title: 'overwritten' })
    } catch (e) {
      errors.push(e.code)
    }
    try {
      a.ui.remove(p.surfaceId, p.revision - 1)
    } catch (e) {
      errors.push(e.code)
    }
    await a.switchTo()
    const empty = a.ui.list()
    await a.switchTo(id)
    const prev = a.ui.inspect('sample')
    await a.unmount('press')
    const removed = a.ui.list().map((s) => s.surfaceId)
    const inventory = a.capabilities().ui.components.map((c) => c.name)
    a.ui.remove('editor', a.ui.inspect('editor').revision)
    await a.commit()
    return {
      errors,
      empty,
      restored: prev.token === p.token,
      removed,
      hasCover: inventory.includes('Cover'),
      final: a.ui.list(),
    }
  })
  assert.deepEqual(history, {
    errors: ['UI_STALE', 'UI_STALE'],
    empty: [],
    restored: true,
    removed: ['editor'],
    hasCover: false,
    final: [],
  })
  await page.locator('.wb-surface').first().waitFor({ state: 'detached' })
  console.log(
    'PASS native HTML, custom catalog, inputs, duplicate click, reload, revision, two slots, session switch and unmount',
  )
})
await harness(async ({ page, site }) => {
  const req = []
  page.on('request', (r) => req.push(r.url()))
  await page.goto(site + 'minimal.html')
  await page.evaluate(async () => {
    window.a = (await import('./minimal.js')).agent
    window.results = []
  })
  assert(!req.some((s) => s.includes('/sdk/ui/')))
  await page.evaluate(async () => {
    const { a2ui, mountReport } = await import('./sdk/ui/index.js')
    const box = document.createElement('section')
    box.id = 'plainReport'
    document.body.prepend(box)
    window.plainView = mountReport(box, {
      title: '当前值',
      blocks: [{ type: 'metric', label: '记录数', value: 256 }],
    })
    window.plugin = await a.mount(
      a2ui({
        authorize: (event, signal) =>
          new Promise((resolve) => {
            window.release = resolve
            window.signal = signal
          }),
        onAction: (e) => results.push(e),
      }),
    )
    const host = document.body.prepend(document.createElement('aside'))
    window.view = a.ui.mount({ conversation: document.querySelector('aside') })
    window.make = (revision) =>
      a.ui.publish({
        surfaceId: 'option',
        revision,
        title: '确认',
        components: [
          {
            id: 'root',
            component: 'Button',
            label: '选择',
            action: { event: { name: 'pick', context: { id: 3 } } },
          },
        ],
      })
    make()
  })
  await page.locator('#plainReport').getByText('256').waitFor()
  await page.evaluate(() => plainView.dispose())
  assert.equal(await page.locator('#plainReport .report').count(), 0)
  const button = page.locator('aside button')
  await button.click()
  await page.waitForFunction(() => window.release)
  await page.evaluate(() => release(false))
  await page.getByText('本次交互未获得宿主授权。').waitFor()
  await button.click()
  await page.evaluate(() => {
    make(1)
    release(true)
  })
  await page.locator('[data-revision="2"]').waitFor()
  assert.equal(await page.evaluate(() => results.length), 0)
  await button.evaluate((b) => {
    b.click()
    b.click()
  })
  await page.evaluate(() => release(true))
  await page.waitForFunction(() => results.length)
  assert.equal(await page.evaluate(() => results.length), 1)
  assert(await button.isDisabled())
  await page.evaluate(async () => {
    make(2)
    await a.commit()
  })
  await button.click()
  await page.evaluate(async () => {
    await plugin.dispose()
    release(true)
  })
  assert.deepEqual(
    await page.evaluate(() => [
      results.length,
      signal.aborted,
      a.ui.list().length,
      a.capabilities().tools.some((t) => t.name.startsWith('ui_')),
    ]),
    [1, true, 0, false],
  )
  assert.equal(await button.count(), 0)
  console.log(
    'PASS optional UI download, denied action, stale authorization, one delivery, unload while awaiting authorization',
  )
})

await harness(async ({ page, site }) => {
  await page.goto(site + 'minimal.html')
  const restored = await page.evaluate(async () => {
    const { agent: a } = await import('./minimal.js')
    const { a2ui } = await import('./sdk/ui/index.js')
    await a.mount(
      a2ui({
        onAction: () => {
          throw Error('stale click')
        },
      }),
    )
    document.body.prepend(document.createElement('aside'))
    a.ui.mount({ conversation: 'aside' })
    a.ui.publish({
      surfaceId: 'note',
      title: '选择',
      components: [{ id: 'root', component: 'Button', label: '继续', action: { event: { name: 'next' } } }],
    })
    const session = a.getState().session.id
    const invalid = []
    for (const payload of [
      [
        {
          id: 'root',
          component: 'Button',
          label: '未注册参数',
          action: { event: { name: 'ok' } },
          html: '<b>bad</b>',
        },
      ],
      [{ id: 'root', component: 'Text', text: { '@call': 'exec' } }],
      [
        { id: 'root', component: 'Column', children: ['sat-am'] },
        { id: 'sat-am', component: 'Text', text: '非法 id' },
      ],
      [{ id: 'root', component: 'Chart', spec: { data: { url: 'https://example.org' }, mark: 'bar' } }],
    ]) {
      try {
        a.ui.publish({ surfaceId: 'note', revision: 1, components: payload, replace: true })
      } catch {
        invalid.push(true)
      }
    }
    await a.exec('sh', ['-ec', 'echo ready > snapshotTest'])
    const snap = await a.createSnapshot('交互副本')
    const id = await a.restoreSnapshot(snap.id)
    return {
      invalid,
      copy: session !== id,
      oldId: a.ui.inspect('note')?.sessionId === session,
      revision: a.ui.inspect('note')?.revision,
    }
  })
  assert.deepEqual(restored, { invalid: [true, true, true, true], copy: true, oldId: true, revision: 1 })
  await page.locator('aside').getByText('历史内容').waitFor()
  assert(await page.locator('aside button').isDisabled())
  console.log('PASS invalid forms never replace a valid panel; restored snapshot shows a read-only copy')
})
