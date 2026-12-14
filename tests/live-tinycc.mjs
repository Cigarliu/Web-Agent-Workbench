// Real model optional. The math, C program and compiler invocation come from the model.
import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
const model = {
  endpoint: process.env.MODEL_BASE || 'http://127.0.0.1:18776/v1',
  model: process.env.MODEL_ID || 'qwen',
  window: 8192,
  output: 1024,
}
await harness(async ({ page, site }) => {
  await page.goto(site + 'minimal.html')
  const answer = await page.evaluate(async (config) => {
    const { agent } = await import('./minimal.js')
    await agent.configure(config)
    const r = await agent.send(
      '请在工作目录写一个很短的 C 命令行程序 square.c，计算第一个整数参数的平方。用 bash 运行 tcc 编译成 ./square，再执行 ./square 23。保留源码与程序，只回复执行输出。',
    )
    return {
      text: r.text,
      steps: r.steps.map((s) => ({ name: s.name, ok: s.ok })),
      source: agent.file('square.c').bytes.length,
      elf: Array.from(agent.file('square').bytes.slice(0, 20)),
    }
  }, model)
  console.log(answer)
  assert(answer.source > 0 && answer.steps.some((s) => s.ok && s.name === 'bash'))
  assert.deepEqual(answer.elf.slice(0, 4), [127, 69, 76, 70])
  assert.equal(answer.elf[18], 183)
  assert.match(answer.text, /529/)
  await page.reload()
  const other = await page.evaluate(async () => {
    const { agent } = await import('./minimal.js')
    const r = await agent.exec('/workspace/square', ['31'])
    if (r.exitCode !== 0) throw Error(r.stderr)
    return r.stdout.trim()
  })
  assert.equal(other, '961')
  console.log('PASS live model authored a reusable AArch64 command, new input after refresh', other)
})
