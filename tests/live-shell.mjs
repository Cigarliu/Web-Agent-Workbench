// Optional local or explicitly configured OpenAI-compatible model.
import assert from 'node:assert/strict'
import { harness } from './harness.mjs'
await harness(async ({ page, site }) => {
  await page.goto(site + 'minimal.html')
  const run = await page.evaluate(
    async (model) => {
      const { agent } = await import('./minimal.js')
      await agent.configure(model)
      const r = await agent.send(
        '请实际调用一次 bash 工具执行以下命令，保留原有重定向。只回答最后打印的内容。\nmkdir -p "$HOME/.cache" && printf wb-726 > "$HOME/.cache/guest.txt" && ls /workspace >/dev/null 2>&1 && cat "$HOME/.cache/guest.txt"',
      )
      const check = await agent.exec('sh', ['-ec', 'cat "$HOME/.cache/guest.txt"'])
      await agent.dispose()
      return {
        text: r.text,
        output: check.stdout,
        steps: r.steps.map(({ name, ok, args, result }) => ({ name, ok, args, result })),
      }
    },
    {
      endpoint: process.env.MODEL_BASE || 'http://127.0.0.1:18776/v1',
      model: process.env.MODEL_ID || 'qwen',
      window: 8192,
      output: 1024,
    },
  )
  console.log(run)
  assert.equal(run.output, 'wb-726')
  assert(
    run.steps.some(
      (s) =>
        s.name === 'bash' &&
        s.ok &&
        JSON.stringify(s.args).includes('/dev/null') &&
        s.result.includes('wb-726'),
    ),
  )
  assert.match(run.text, /wb-726/)
  console.log('PASS live model, redirected shell command and verified home directory file')
})
