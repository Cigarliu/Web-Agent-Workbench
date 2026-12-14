import { harness } from './harness.mjs'
import http from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const calls = []
const model = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization')
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    return res.end()
  }
  if (req.url === '/v1/models') {
    res.setHeader('Content-Type', 'application/json')
    return res.end(JSON.stringify({ data: [{ id: 'direct-test' }] }))
  }
  if (req.url !== '/v1/chat/completions') {
    res.writeHead(404)
    return res.end()
  }
  let text = ''
  req.setEncoding('utf8')
  for await (const chunk of req) text += chunk
  const r = JSON.parse(text)
  calls.push({ payload: r, key: req.headers.authorization })
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const emit = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'event',
          object: 'chat.completion.chunk',
          model: 'direct-test',
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  emit({ role: 'assistant' })
  if (calls.length === 1) {
    const lines = [
      "const path='/input/样本.tsv'",
      'const data=std.loadFile(path)',
      'print(data)',
      "print(std.loadFile('/etc/alpine-release'))",
      "if(std.in.readAsString()!==data)throw Error('stdin mismatch')",
      "os.mkdir('目录')",
      "const f=std.open('目录/result.txt','w')",
      'f.puts(String(data.trim().split(/\\s+/).map(Number).reduce((a,b)=>a+b)))',
      'f.close()',
      "if(!std.open(path,'w')) print('read-only')",
    ]
    emit({
      tool_calls: [
        {
          index: 0,
          id: 'cmd-1',
          type: 'function',
          function: {
            name: 'mcp__wb__quickjs',
            arguments: JSON.stringify({ lines, stdin_file: '/input/样本.tsv' }),
          },
        },
      ],
    })
    emit({}, 'tool_calls')
  } else {
    emit({ content: '工作区文件就绪。' })
    emit({}, 'stop')
  }
  res.end('data: [DONE]\n\n')
})
model.listen(0, '127.0.0.1')
await once(model, 'listening')
try {
  await harness(async ({ page, btn, site, start, send, settled }) => {
    const control = []
    page.on('request', (req) => {
      if (req.url().includes('/_wb/')) control.push(req.url())
    })
    await start()
    assert.equal(await page.evaluate(() => crossOriginIsolated), true)
    await btn('连接模型').click()
    const d = page.getByRole('dialog')
    await d.getByLabel('API 地址').fill('http://127.0.0.1:' + model.address().port + '/v1')
    await d.getByLabel('API 密钥').fill('temporary-test-only')
    await d.getByLabel('连接方式').selectOption('direct')
    await btn('获取模型').click()
    await d.getByText(/已(?:连接|获取模型) ·/).waitFor()
    await btn('保存设置').click()
    await d.waitFor({ state: 'hidden' })
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: '样本.tsv', mimeType: 'text/plain', buffer: Buffer.from('80\t60\t72') })
    await page.locator('.chips').waitFor()
    await send('读取文件并运行计算')
    await settled(85000)
    assert.equal(calls.length, 2)
    assert.equal(calls[1].key, 'Bearer temporary-test-only')
    const result = calls[1].payload.messages.at(-1)
    console.log('MCP QuickJS result', result.content.slice(-380))
    assert.equal(result.role, 'tool')
    assert.match(result.content, /read-only/)
    assert.match(await page.locator('.quickjsReceipt code').innerText(), /read-only/)
    assert(!JSON.stringify(calls[1].payload).includes('temporary-test-only'))
    await page.getByText('当前文件内容').first().waitFor()
    assert.equal(await page.locator('.inlinePreview .source').last().innerText(), '212')
    await page.reload()
    await page.locator('.answer').waitFor()
    assert.equal(await page.locator('.inlinePreview .source').last().innerText(), '212')
    await send('继续')
    await d.waitFor()
    assert.equal(calls.length, 2)
    assert.equal(await d.getByLabel('API 密钥').inputValue(), '')
    await btn('取消').click()
    assert.equal(await page.getByLabel('消息', { exact: true }).inputValue(), '继续')
    await page.getByTitle('对话选项').click()
    await d.getByLabel('新标题').fill('文件核对样例')
    await btn('保存').click()
    await page.locator('.thread.selected').getByText('文件核对样例').waitFor()
    await page.getByLabel('搜索对话').fill('寻找另一个标题')
    await page.getByText('未找到匹配的标题').waitFor()
    await btn('清空搜索').click()
    const dl = page.waitForEvent('download')
    await btn('导出对话').click()
    const doc = await dl
    let md = ''
    const decoder = new TextDecoder()
    for await (const b of await doc.createReadStream()) md += decoder.decode(b, { stream: true })
    md += decoder.decode()
    assert.match(md, /文件核对样例/)
    assert.match(md, /目录\/result\.txt/)
    assert(!md.includes('temporary-test-only'))
    await btn('删除对话 文件核对样例').click()
    await btn('取消').click()
    await page.locator('.answer').waitFor()
    await btn('删除对话 文件核对样例').click()
    await btn('确认删除').click()
    await page.locator('.thread').waitFor({ state: 'detached' })
    await page.reload()
    await page.locator('.welcome').waitFor()
    assert.equal(await page.locator('.thread').count(), 0)
    console.log('PASS draft, rename, search, export Markdown, cancel deletion, confirm deletion and reload')
    assert.deepEqual(control, [])
    console.log(
      'PASS nested static site, no launcher or relay, CORS stream, guest QuickJS, read-only input, nested output, no key on reload',
    )
  }, true)
} finally {
  model.closeAllConnections()
  model.close()
}
