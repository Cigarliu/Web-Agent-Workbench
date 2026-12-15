// An open SSE stream proves the first characters appear before message_end.
// The scripted service never receives credentials or user data.
import { harness } from './harness.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
const model = 'mixed-stream'
const line = (delta, finish_reason = null) =>
  'data: ' +
  JSON.stringify({
    id: 'ui',
    model,
    object: 'chat.completion.chunk',
    choices: [{ index: 0, delta, finish_reason }],
  }) +
  '\n\n'
const finish = (res, reason = 'stop') => res.end(line({}, reason) + 'data: [DONE]\n\n')
const start = '好，我自己动手试！'
const answer = start + '\n\n有戏！**现在**可以继续了。'
const requests = []
let resume,
  stopped = false
const server = createServer(async (req, res) => {
  if (req.url === '/v1/models') {
    res.setHeader('Content-Type', 'application/json')
    return res.end(JSON.stringify({ data: [{ id: model }] }))
  }
  let raw = ''
  // A socket chunk may end in the middle of a UTF-8 code point.
  req.setEncoding('utf8')
  for await (const bytes of req) raw += bytes
  const { messages } = JSON.parse(raw)
  requests.push(messages)
  const key = messages.findLast((m) => m.role === 'user').content
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  res.write(line({ role: 'assistant', reasoning_content: 'r0' }))
  if (key === '连续输出') {
    const data = Buffer.from(line({ content: '好', reasoning_content: 'r1' }))
    const i = data.indexOf('好') + 1
    res.write(data.subarray(0, i))
    await pause(20)
    res.write(data.subarray(i))
    res.write(line({ content: start.slice(1) }))
    await new Promise((resolve) => {
      resume = resolve
    })
    res.write(line({ content: '\n\n有', reasoning: 'r2' }) + line({ content: '戏！**现在**可以继续了。' }))
  } else if (key === '图和文件') {
    const count = messages.length - 1 - messages.findLastIndex((m) => m.role === 'user')
    if (count < 4) {
      const [name, args, content] =
        count === 0
          ? [
              'mcp__wb__present',
              { title: '今日统计', blocks: [{ type: 'metric', label: '已读', value: '17' }] },
              '先看统计。',
            ]
          : ['write', { path: '/workspace/note.txt', content: '完整数据' }, '已绘制。']
      res.write(
        line({
          content,
          reasoning_content: 'r3',
          tool_calls: [
            {
              index: 0,
              type: 'function',
              id: 'step' + count,
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        }),
      )
      return finish(res, 'tool_calls')
    }
    res.write(line({ content: '是的', reasoning_content: 'r4' }))
    res.write(line({ content: '，文件已保存。' }))
  } else if (key === '停止再试' && !stopped) {
    stopped = true
    res.write(line({ content: '中断前完整片段。', reasoning_content: 'r5' }))
    return
  } else if (key === '停止再试') {
    res.write(line({ content: '重试', reasoning: 'r6' }) + line({ content: '成功。' }))
  } else {
    res.write(line({ content: 'unexpected request' }))
  }
  finish(res)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  await harness(async ({ page, start: open, configure, send, settled, btn, shot }) => {
    await open()
    await configure('http://127.0.0.1:' + server.address().port + '/v1', model)
    const replies = page.locator('article.answer')
    const text = replies.last().locator(':scope > .fs-chat-prose')
    await send('连续输出')
    await page.getByText(start, { exact: true }).waitFor()
    assert(await btn('停止').isVisible())
    resume()
    await settled()
    assert.deepEqual(await text.locator('p').allTextContents(), [start, '有戏！现在可以继续了。'])
    assert.equal(await text.locator('strong').textContent(), '现在')
    await shot('stream-complete')
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await btn('复制回答', replies.first()).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), answer)
    console.log('PASS first fragment before EOF, byte-split Chinese, Markdown and clipboard')

    await send('图和文件')
    await settled()
    const order = () =>
      replies
        .nth(1)
        .locator(':scope > :is(.fs-chat-prose,[data-report-id],.filePart)')
        .evaluateAll((nodes) =>
          nodes.map((n) =>
            n.classList.contains('fs-chat-prose')
              ? n.textContent
              : n.hasAttribute('data-report-id')
                ? 'report'
                : 'file',
          ),
        )
    const expected = ['先看统计。', 'report', '已绘制。', '是的，文件已保存。', 'file']
    assert.deepEqual(await order(), expected)
    assert.equal(await replies.nth(1).locator('.report').count(), 1)
    assert.equal(requests.at(-1).filter((m) => m.role === 'assistant')[0].content, answer)
    await shot('stream-tools')
    const d = page.waitForEvent('download')
    await btn('导出对话').click()
    const chunks = []
    for await (const b of await (await d).createReadStream()) chunks.push(b)
    const md = Buffer.concat(chunks).toString()
    for (const s of [answer, '先看统计。', '已绘制。', '是的，文件已保存。'])
      assert.equal(md.split(s).length, 2)
    await page.reload()
    await replies.nth(1).waitFor()
    assert.deepEqual(await order(), expected)
    assert.equal(await replies.first().locator('.fs-chat-prose p').first().textContent(), start)
    console.log('PASS report, tool text, generated file, export, reload and model context')

    await send('停止再试')
    await page.getByText('中断前完整片段。', { exact: true }).waitFor()
    await btn('停止').click()
    await page.getByText(/已停止。/).waitFor()
    await btn('重新发送').click()
    await page.getByText('重试成功。', { exact: true }).waitFor()
    assert.deepEqual(await text.allTextContents(), ['重试成功。'])
    assert.deepEqual(
      requests.slice(-2).map((m) => m.at(-1).content),
      ['停止再试', '停止再试'],
    )
    assert(!requests.at(-1).some((m) => m.content === '中断前完整片段。'))
    assert.equal(requests.at(-1).filter((m) => m.content === '停止再试').length, 1)
    console.log('PASS stop and resend, no abandoned fragments in committed history')
  })
} finally {
  resume?.()
  server.close()
  server.closeAllConnections()
}
