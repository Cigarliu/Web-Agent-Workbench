import { connectLive, refreshLive } from './live-profile.mjs'
import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
await harness(async ({ page, start, configure, send, settled, btn, shot }) => {
  await start()
  await shot('start')
  await connectLive({ configure })
  await page.locator('input[type=file]').setInputFiles({
    name: '测试记录.datx',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('批次;数量;单价\n甲;16;11\n乙;19;13\n丙;7;12\n'),
  })
  await page.locator('.chips').waitFor()
  await send(
    process.argv.includes('--direct-quickjs')
      ? '请直接调用 mcp__wb__quickjs 工具，用 std.loadFile 读附件。跳过表头和空行，把分号分隔的每行第 2 列乘第 3 列再求和。用 std.open、puts、close 将纯数字写入 /workspace/result.txt。最后 print(std.loadFile("/workspace/result.txt"))。代码精简，只回复打印的数字。'
      : process.argv.includes('--explicit-format')
        ? '附件是分号分隔的三列数据，跳过第一行表头。请在 QuickJS 中直接读原文件，对每行的第二列乘第三列再求总和。把计算结果以纯数字保存到 /workspace/result.txt，实际读取并回复文件中的数字。'
        : '请打开附件，写一个 QuickJS 程序在当前目录实际执行，按行计算 数量×单价 的总和。将总和以纯数字写入 /workspace/result.txt。读取结果并用中文告诉我。',
  )
  console.log('real turn started')
  let seen = 0
  const timer = setInterval(async () => {
    try {
      const steps = page.locator('.steps details pre')
      const n = await steps.count()
      if (n > seen) {
        console.log('tool receipt', (await steps.last().textContent({ timeout: 2500 })).slice(-950))
        seen = n
      }
      console.log(
        'progress',
        await page.locator('.steps details').count(),
        (await page.locator('.answer').last().innerText({ timeout: 3000 })).slice(-170),
      )
    } catch {}
  }, 30000)
  try {
    await settled(700000)
    await shot('live-file')
    console.log((await page.locator('.answer').last().innerText()).slice(-320))
    const link = page.locator('.filePart').filter({ hasText: 'result.txt' }).last().getByTitle('下载文件')
    await link.waitFor()
    const download = page.waitForEvent('download')
    await link.click()
    const result = await download
    const bytes = []
    for await (const chunk of await result.createReadStream()) bytes.push(chunk)
    const text = Buffer.concat(bytes).toString('utf8')
    // The task requests a numeric result. QuickJS may serialize the same value as 507 or 507.0.
    const numeric = text.trim()
    console.log('downloaded numeric result', numeric)
    assert.match(numeric, /^\d+(?:\.\d+)?$/)
    assert.equal(Number(numeric), 16 * 11 + 19 * 13 + 7 * 12)
    const quickjsSteps = page
      .locator('.steps details')
      .filter({ hasText: /qjs|运行 QuickJS/i })
      .filter({ has: page.locator('.success') })
    assert((await quickjsSteps.count()) > 0)
    console.log('successful quickjs steps', await quickjsSteps.count())
    assert.match(await page.locator('.answer .fs-chat-prose').last().innerText(), /507/)
    console.log('PASS Alpine QuickJS + attachment + file download')
    await refreshLive({ page, btn })
    await send('只回复刚才的结果数字，不要调用工具。')
    await settled(200000)
    console.log('followup', (await page.locator('.answer').last().innerText()).slice(-230))
    assert.match(await page.locator('.answer').last().innerText(), /507/)
    console.log('PASS restored followup')
  } finally {
    clearInterval(timer)
    await shot('live-finish')
    console.log((await page.locator('.answer').last().textContent()).slice(-2600))
  }
})
