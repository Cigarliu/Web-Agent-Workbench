// Genuine local inference. Each response must include a value available only via a host call.
import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'
const totals = [randomInt(1300, 4000), randomInt(4600, 9800)]
await harness(async ({ page, site }) => {
  await page.goto(site + 'minimal.html')
  const result = await page.evaluate(
    async ({ totals, model }) => {
      const { agent: a } = await import('./minimal.js')
      await a.configure({ ...model, window: 8192, output: 768 })
      const run = async (index) => {
        const amount = totals[index]
        const version = String(index + 1)
        await a.mount(
          {
            id: 'ledger',
            version,
            skills: [
              {
                name: 'daily-order',
                description: '查询订单时使用 order_total 来获取当前订单的金额',
                body: '金额以系统记录为准，按元显示。',
              },
            ],
            tools: [
              {
                name: 'order_total',
                description: 'Query the current confirmed order amount in CNY by order ID.',
                inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
                structured: true,
                run: ({ id }) => ({
                  ok: true,
                  modelContent: { id, amount },
                  uiData: { internal: 'PRIVATE RECEIPT' },
                }),
              },
            ],
          },
          { replace: index === 1 },
        )
        const r = await a.send(
          '请用 order_total 工具查订单 ' + (index ? 'B28' : 'A17') + ' 的实付人民币金额。仅返回金额数字。',
        )
        return {
          text: r.text.trim().slice(-240),
          ok: r.results.some((x) => x.name === 'order_total' && x.ok && x.modelContent.amount === amount),
          process: a.getState().processId,
        }
      }
      try {
        return [await run(0), await run(1)]
      } finally {
        await a.dispose()
      }
    },
    { totals, model: { endpoint: process.env.MODEL_BASE, model: process.env.MODEL_ID } },
  )
  console.log(result)
  assert(result[0].process && result[0].process === result[1].process)
  for (const [i, r] of result.entries())
    assert(r.ok && r.text.replaceAll(',', '').includes(String(totals[i])) && !r.text.includes('PRIVATE'))
  console.log('PASS live model found a dynamically mounted tool twice, same process, different outputs')
})
