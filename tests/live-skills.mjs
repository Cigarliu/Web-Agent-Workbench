// No tool names or activation instructions in the requests. Fresh values are only in the host.
import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'
import { harness } from './harness.mjs'
import { liveProfile } from './live-profile.mjs'

const model = liveProfile()
const numbers = Array.from({ length: 4 }, (_, i) => randomInt(1000 + i * 2000, 2900 + i * 2000))
const scenarios = [
  ['把“春天到了”译成英文，只给译文。', [], []],
  ['想查一下西区仓库青梅可售库存，告诉我件数。', ['stock'], [0]],
  ['再刷新一次，刚刚有人入库了。告诉我最新件数。', ['stock'], [1]],
  [
    '帮我一起核对西区仓库青梅的最新可售件数和线下门店今天的青梅预约件数，分别报两个数字，不要改任何数据。',
    ['stock', 'booking'],
    [2, 3],
  ],
  ['用一句话解释什么是彩虹。', [], []],
]
await harness(async ({ page, site }) => {
  await page.goto(site + 'minimal.html')
  const results = await page.evaluate(
    async ({ model, numbers, inputs }) => {
      const { agent: a } = await import('./minimal.js')
      await a.configure({ ...model, window: 65536, output: 2048 })
      let i,
        activated = [],
        observed = []
      const entries = [
        [
          'stock',
          '仓库现货、实时可售库存和入库后的库存复查。',
          'west_stock',
          '西区仓库青梅实时可售件数。',
          () => numbers[i - 1],
        ],
        [
          'booking',
          '核查门店的线下商品预约、预订件数。',
          'store_bookings',
          '今天线下门店青梅的预约件数。',
          () => numbers[3],
        ],
        ['dispatch', '配送在途货物和物流运单查询。', 'waybills', '货物物流运单数量。', () => 0],
      ]
      for (const [name, description, tool, label, value] of entries)
        await a.mount({
          id: name,
          version: '1',
          skills: [
            { name, description, body: '按本次查询回执回答件数。不同渠道的数据不可混用。', tools: [tool] },
          ],
          tools: [
            {
              name: tool,
              description: label,
              inputSchema: { type: 'object', properties: {}, additionalProperties: false },
              structured: true,
              run: () => ({
                ok: true,
                modelContent: { label, items: value() },
                uiData: { key: 'HOST_LOCAL_ONLY' },
              }),
            },
          ],
        })
      a.onEvent((e) => {
        if (e.type === 'skill-loaded') activated.push(e.skill)
        if (e.type === 'tool-visibility') observed.push(e.visible)
      })
      const rows = []
      try {
        for (i = 0; i < inputs.length; i++) {
          activated = []
          observed = []
          const r = await a.send(inputs[i])
          rows.push({
            status: r.status,
            used: r.results.filter((s) => s.ok).map((s) => s.name),
            failures: r.results.filter((s) => !s.ok).map((s) => s.code),
            activated,
            observed,
            steps: r.steps.map((s) => s.name),
            text: r.text.slice(-300),
          })
        }
        return rows
      } finally {
        await a.dispose()
      }
    },
    { model, numbers, inputs: scenarios.map((s) => s[0]) },
  )
  console.log(model.model, JSON.stringify(results))
  for (const [i, r] of results.entries()) {
    const [, skills, expected] = scenarios[i]
    assert.equal(r.status, 'done')
    assert(r.text.trim() && !r.text.includes('HOST_LOCAL_ONLY'))
    assert.deepEqual([...r.activated].sort(), [...skills].sort())
    assert.deepEqual(r.failures, [])
    assert.equal(r.used.length, expected.length)
    assert.equal(r.observed[0], results[0].observed[0])
    assert.equal(r.observed.at(-1), r.observed[0] + skills.length)
    for (const idx of expected) assert(r.text.replaceAll(',', '').includes(String(numbers[idx])))
  }
  console.log(
    'PASS live progressive skills with unrelated tasks, updated values and multi-package composition',
  )
})
