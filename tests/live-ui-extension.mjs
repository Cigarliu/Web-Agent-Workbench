// Use a random host-only value and a runtime-registered renderer. No test fixture in the agent loop.
import { harness } from './harness.mjs'
import { liveProfile } from './live-profile.mjs'
import { randomInt } from 'node:crypto'
import assert from 'node:assert/strict'

const count = randomInt(1100, 9700)
await harness(async ({ page, site }) => {
  await page.goto(site + 'minimal.html')
  const result = await page.evaluate(
    async ({ model, count }) => {
      const { agent: a } = await import('./minimal.js')
      const { a2ui, z, React, defineComponent } = await import('./sdk/ui/index.js')
      await a.configure({ ...model, window: 32768, output: 2048 })
      await a.mount(a2ui({ slots: ['workspace'] }))
      const box = document.createElement('aside')
      document.body.prepend(box)
      a.ui.mount({ workspace: box })
      const gauge = defineComponent({
        name: 'RackGauge',
        usage: 'count: current numeric number of units, from rack_total. Shows an inventory gauge.',
        schema: z.object({ count: z.number().min(0).max(10000) }),
        render: ({ props }) =>
          React.createElement(
            'meter',
            { min: 0, max: 10000, value: props.count, 'aria-label': '库存' },
            String(props.count),
          ),
      })
      const extension = await a.mount({
        id: 'rack',
        version: '1',
        requires: { a2ui: '*' },
        ui: { components: [gauge] },
        tools: [
          {
            name: 'rack_total',
            description: 'Get current warehouse inventory.',
            structured: true,
            inputSchema: { type: 'object', properties: {}, additionalProperties: false },
            run: () => ({ ok: true, modelContent: { count }, uiData: { note: 'HOST_LOCAL_ONLY' } }),
          },
        ],
      })
      const r = await a.send(
        '查询当前实际仓库存量。查看界面组件目录，使用专用的库存仪表 RackGauge 在工作区显示查到的准确数量。不要生成文件、不要使用替代图表。',
      )
      window.rack = extension
      window.host = a
      return { tools: r.results.filter((x) => x.ok).map((x) => x.name), surfaces: a.ui.list().length }
    },
    { model: liveProfile(), count },
  )
  console.log('rack', result)
  assert(result.tools.includes('rack_total') && result.tools.includes('ui_create'))
  const gauge = page.locator('aside meter')
  await gauge.first().waitFor()
  assert.equal(await gauge.first().evaluate((e) => e.value), count)
  const remaining = await page.evaluate(async () => {
    await window.rack.dispose()
    const { ui, tools } = window.host.capabilities()
    return [ui.components.some((c) => c.name === 'RackGauge'), tools.some((t) => t.name === 'rack_total')]
  })
  assert.deepEqual(remaining, [false, false])
  await gauge.first().waitFor({ state: 'detached' })
  console.log('PASS live injected business tool + component matched true inventory and were removed together')
})
