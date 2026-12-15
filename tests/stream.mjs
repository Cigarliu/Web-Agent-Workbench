// Native ARM64 AgentC + static SDK. Only provider responses are synthetic.
// Compare raw deltas separately: a correct message_end must not hide a broken stream.
import { harness } from './harness.mjs'
import assert from 'node:assert/strict'

const cases = []
for (const [head, tail] of [
  ['好', '，我自己动手试！'],
  ['有', '戏！'],
  ['是的', '，而且刚才探测过了，给你总结一下：'],
]) {
  for (const style of ['apart', 'together', 'empty']) {
    cases.push([
      style + '-' + head,
      [
        { reasoning_content: 'r1' },
        ...(style === 'apart'
          ? [{ reasoning_content: 'r2' }, { content: head }]
          : [{ reasoning_content: style === 'empty' ? '' : 'r2', content: head }]),
        { content: tail },
      ],
    ])
  }
}
cases.push(
  ['previous-tail', [{ content: '第一' }, { content: '段', reasoning: 'r' }, { content: '。' }]],
  ['only-mixed', [{ role: 'assistant', content: '全部在同一包。', reasoning: 'r' }]],
  ['repeated', Array.from('哈哈哈哈！', (content) => ({ reasoning_content: 'r', content }))],
  ['no-guess', [{ content: '，开头就是逗号。', reasoning_content: 'r' }]],
  ['no-thought', [{ role: 'assistant', content: null }, { content: '0' }, { content: '0' }]],
  ['spaces', [{ content: '  \n', reasoning: 'r' }, { content: '  原样保留 \n\n' }]],
  ['multi-byte', Array.from('世界 👨‍👩‍👧‍👧 🚁 e\u0301', (content) => ({ content, reasoning: 'x' }))],
  ['format', [{ content: '**粗', reasoning: 'x' }, { content: '体**\n\n~~~js\nlet x = 0\n~~~' }]],
  ['table', [{ content: '|项|', reasoning: 'r' }, { content: '值|\n|---|---|\n|a|1|' }]],
  ['long', [{ content: '首段🚁'.repeat(1300), reasoning: 'r' }, { content: '尾段。' }]],
  ['fragmented', Array.from({ length: 64 }, (_, i) => ({ content: String(i), reasoning: 't' }))],
)

function stream(chunks, finish = 'stop') {
  return (
    [...chunks, {}]
      .map(
        (delta, i) =>
          'data: ' +
          JSON.stringify({
            id: 'case',
            model: 'replay',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta, finish_reason: i === chunks.length ? finish : null }],
          }) +
          '\r\n\r\n',
      )
      .join('') + 'data: [DONE]\r\n\r\n'
  )
}
await harness(async ({ page, site }) => {
  const receipts = [],
    expected = []
  let replies = []
  await page.route('**/v1/chat/completions', async (route) => {
    const body = route.request().postDataJSON()
    receipts.push(body.messages)
    const next = replies.shift()
    if (!next) return route.fulfill({ status: 400, body: 'unexpected call' })
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: next })
  })
  await page.goto(site + 'minimal.html')
  const init = async () =>
    page.evaluate(async () => {
      const { agent } = await import('./minimal.js')
      await agent.configure({
        endpoint: location.origin + '/v1',
        model: 'replay',
        transport: 'direct',
        window: 131072,
        output: 16384,
      })
      window.probe = async (input) => {
        const messages = []
        const off = agent.onEvent(({ type, event: e }) => {
          if (type !== 'agent') return
          if (e.type === 'message_start') messages.push({ text: '', thinking: '', tool_args: '' })
          const current = messages.at(-1)
          if (e.type === 'message_reset') {
            current.discarded = [current.text, current.thinking]
            current.text = current.thinking = current.tool_args = ''
          }
          if (e.type === 'message_update') current[e.delta.type] += e.delta.text
          if (e.type === 'message_end') {
            current.final = e.message.content
              .filter((b) => b.type === 'text')
              .map((b) => b.text)
              .join('')
          }
        })
        try {
          const r = await agent.send(input)
          const stored = agent.getState().session.messages.at(-1)
          return {
            messages,
            text: r.text,
            thinking: r.thinking ?? '',
            parts: stored.parts,
            ok: r.steps.map((s) => s.ok),
            status: r.status,
          }
        } finally {
          off()
        }
      }
      return agent
        .getState()
        .session.messages.filter((m) => m.role === 'assistant')
        .map((m) => m.parts)
    })
  await init()
  for (const [label, chunks] of cases) {
    const text = chunks.map((c) => c.content ?? '').join('')
    const thinking = chunks.map((c) => c.reasoning_content ?? c.reasoning ?? '').join('')
    replies = [stream(chunks)]
    const result = await page.evaluate((s) => window.probe(s), label)
    assert.deepEqual(result.messages, [{ text, thinking, tool_args: '', final: text }], label)
    assert.deepEqual([result.status, result.text, result.thinking], ['done', text, thinking], label)
    assert.deepEqual(result.parts, [{ kind: 'text', text }], label)
    assert.equal(await page.locator('#feed pre').last().textContent(), text, label)
    assert.deepEqual(
      receipts
        .at(-1)
        .filter((m) => m.role === 'assistant')
        .map((m) => m.content),
      expected,
      label,
    )
    expected.push(text)
  }
  await page.reload()
  assert.deepEqual(
    await init(),
    expected.map((text) => [{ kind: 'text', text }]),
  )
  console.log('PASS exact deltas, final text, SDK state, HTML, history and reload:', cases.length)

  const head = ['{"lines":["print(', '{"lines":["print(']
  const tail = ['17)"]}', '23)"]}']
  const calls = head.map((args, index) => ({
    index,
    id: 'id' + index,
    type: 'function',
    function: { name: 'mcp__wb__quickjs', arguments: args },
  }))
  replies = [
    stream(
      [
        { content: '先', reasoning_content: 't1', tool_calls: calls },
        {
          content: '计算。',
          tool_calls: tail.map((args, index) => ({ index, function: { arguments: args } })),
        },
      ],
      'tool_calls',
    ),
    stream([{ content: '有', reasoning: 't2' }, { content: '结果了。' }]),
  ]
  const answer = await page.evaluate(() => window.probe('two tools'))
  assert.deepEqual(answer.messages, [
    { text: '先计算。', thinking: 't1', final: '先计算。', tool_args: head.join('') + tail.join('') },
    { text: '有结果了。', thinking: 't2', final: '有结果了。', tool_args: '' },
  ])
  assert.deepEqual(answer.ok, [true, true])
  assert.equal(answer.text, '先计算。\n有结果了。')
  const next = receipts.at(-1)
  assert.deepEqual(
    next.filter((m) => m.role === 'assistant').map((m) => m.content),
    [...expected, '先计算。'],
  )
  assert.deepEqual(
    next.filter((m) => m.role === 'tool').map((m) => m.tool_call_id),
    ['id0', 'id1'],
  )
  assert.equal(replies.length, 0)
  console.log('PASS two split tool calls, concurrent content + reasoning and post-tool text')

  // Close the first stream after a complete delta but before finish_reason or [DONE].
  const partial = stream([{ content: '被丢弃的片段', reasoning: 'old' }])
  replies = [
    partial.slice(0, partial.indexOf('\r\n\r\n') + 4),
    stream([{ content: '重试', reasoning: 'new' }, { content: '成功。' }]),
  ]
  const retry = await page.evaluate(() => window.probe('dropped connection'))
  assert.deepEqual(retry.messages, [
    {
      text: '重试成功。',
      thinking: 'new',
      tool_args: '',
      final: '重试成功。',
      discarded: ['被丢弃的片段', 'old'],
    },
  ])
  assert.equal(retry.text, '重试成功。')
  assert.equal(retry.thinking, 'new')
  assert.equal(replies.length, 0)
  console.log('PASS partial SSE, native automatic retry, discard only the failed attempt')

  replies = [stream([{ content: '已有', reasoning: 'r' }, { content: '的片段' }], 'length')]
  const cut = await page.evaluate(async () => {
    try {
      await window.probe('truncated')
    } catch (e) {
      return [e.name, e.messageRecord?.text, e.messageRecord?.status]
    }
  })
  assert.deepEqual(cut, ['TurnError', '已有的片段', 'error'])
  console.log('PASS output limit retains exact partial text, no false completion')
}, true)
