// Optional real inference. A short task runs directly against the browser SDK.
import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
const model = {
  endpoint: process.env.MODEL_BASE || 'http://127.0.0.1:18776/v1',
  model: process.env.MODEL_ID || 'qwen',
  window: 8192,
  output: 1024,
}
await harness(async ({ page, site }) => {
  const reqs = []
  page.on('request', (r) => reqs.push(r.url()))
  page.on('console', (m) => {
    if (m.text().startsWith('live-sdk')) console.log(m.text())
  })
  await page.goto(site + 'minimal.html')
  const response = await page.evaluate(async (model) => {
    const { agent } = await import('./minimal.js')
    await agent.configure(model)
    agent.onEvent((msg) => {
      if (msg.type === 'agent' && msg.event.type === 'tool_execution_end')
        console.log('live-sdk tool', msg.event.tool_name, msg.event.is_error)
    })
    const values = [813, 451, 72, 36, 98]
    const file = new File([values.join('\n')], 'numbers.dat')
    const r = await agent.send(
      '请直接用 QuickJS 工具读取附件，每行一个整数。用 std.loadFile 读取并用 print 输出它们的和。只回复执行结果。',
      { files: [file] },
    )
    return {
      text: r.text,
      steps: r.steps.map((s) => ({ ok: s.ok, name: s.name, result: s.result?.slice(0, 180) })),
    }
  }, model)
  const sum = String(813 + 451 + 72 + 36 + 98)
  console.log(response)
  assert.equal(
    reqs.some((s) => s.startsWith(site + 'assets/')),
    false,
  )
  assert(response.steps.some((s) => s.ok && s.name === 'mcp__wb__quickjs' && s.result.includes(sum)))
  assert(response.text.includes(sum))
  console.log('PASS independent SDK live model, unknown extension, verified QuickJS sum')
  if (process.argv.includes('--restore')) {
    const answer = await page.evaluate(async () => {
      const { agent } = await import('./minimal.js')
      const saved = await agent.createSnapshot('第一次推理')
      await agent.exec('sh', ['-c', 'echo later > /tmp/after'])
      await agent.restoreSnapshot(saved.id)
      const r = await agent.send('刚才你算出的总和是多少？不用重新计算，只返回上次结果的数值。')
      const clean = await agent.exec('sh', ['-c', 'test ! -f /tmp/after'])
      await agent.deleteSnapshot(saved.id)
      return { text: r.text, clean: clean.exitCode }
    })
    assert(answer.text.includes(sum))
    assert.equal(answer.clean, 0)
    console.log('PASS live inference resumed from kernel snapshot', answer)
  }
})
