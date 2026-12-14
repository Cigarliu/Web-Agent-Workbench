// Replay a valid function call to distinguish model output issues from browser,
// guest, file download and history failures. No model inference in this test.
import http from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const model = 'file-replay'
const requests = []
const server = http.createServer(async (req, res) => {
  if (req.url === '/v1/models') {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ data: [{ id: model }] }))
    return
  }
  let raw = ''
  req.setEncoding('utf8')
  for await (const chunk of req) raw += chunk
  const { messages } = JSON.parse(raw)
  requests.push(messages)
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const emit = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'file',
          object: 'chat.completion.chunk',
          model,
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  emit({ role: 'assistant' })
  if (requests.length === 1) {
    const lines = [
      "const data=std.loadFile('/input/测试记录.datx')",
      "const rows=data.trim().split(/\\r?\\n/).slice(1).map(r=>r.split(';'))",
      'const result=rows.reduce((sum,[,qty,price])=>sum+Number(qty)*Number(price),0)',
      "const out=std.open('/workspace/result.txt','w')",
      'out.puts(String(result))',
      'out.close()',
      "print(std.loadFile('/workspace/result.txt'))",
    ]
    emit({
      tool_calls: [
        {
          index: 0,
          id: 'read-calculate',
          type: 'function',
          function: { name: 'mcp__wb__quickjs', arguments: JSON.stringify({ lines }) },
        },
      ],
    })
    emit({}, 'tool_calls')
  } else {
    const result = messages.findLast((m) => m.role === 'tool')?.content?.match(/\b507\b/)
    emit({ content: result?.[0] || 'missing result' })
    emit({}, 'stop')
  }
  res.end('data: [DONE]\n\n')
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  process.env.MODEL_BASE = 'http://127.0.0.1:' + server.address().port + '/v1'
  process.env.MODEL_ID = model
  await import('./live.mjs')
  assert.equal(requests.length, 3)
  assert(requests[0].at(-1).content.includes('/input/测试记录.datx'))
  console.log('PASS controlled tool replay: attachment through download and restored followup')
} finally {
  server.close()
}
