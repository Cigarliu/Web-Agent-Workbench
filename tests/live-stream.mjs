// Optional model check. Compare actual OpenAI SSE text, native deltas, message_end,
// SDK and persisted text, without writing provider responses or credentials to disk.
import { harness } from './harness.mjs'
import { liveProfile } from './live-profile.mjs'
import assert from 'node:assert/strict'

const profile = liveProfile()
await harness(async ({ page, site }) => {
  await page.goto(site + 'minimal.html')
  await page.evaluate(async (config) => {
    // Read a fetch clone with standard UTF-8 decoding. CDP may report Latin-1 for an SSE response.
    function wireText(body) {
      let mixed = 0,
        text = ''
      for (const line of body.split(/\r?\n/)) {
        if (!line.startsWith('data:') || line.slice(5).trim() === '[DONE]') continue
        const d = JSON.parse(line.slice(5)).choices?.[0]?.delta
        if (typeof d?.content !== 'string') continue
        text += d.content
        if (d.content && (d.reasoning_content || d.reasoning || d.tool_calls?.length)) mixed++
      }
      return { text, mixed }
    }
    const original = window.fetch.bind(window)
    window.wire = []
    window.fetch = async (...args) => {
      const response = await original(...args)
      if (response.ok && (response.url.endsWith('/_wb/chat') || response.url.endsWith('/chat/completions'))) {
        window.wire.push(response.clone().text().then(wireText))
      }
      return response
    }
    const { agent } = await import('./minimal.js')
    await agent.configure({ ...config, window: 65536, output: 4096 })
  }, profile)
  const expected = []
  for (const input of [
    '请用一句简短的中文向用户问好，开头用“好，”。',
    '用 QuickJS 工具计算 317 加 42，算完只回复“有戏！”和结果。',
    '请用 Markdown 用两行总结刚才的计算，开头写“是的，”。',
  ]) {
    const result = await page.evaluate(async (input) => {
      const { agent } = await import('./minimal.js')
      const messages = []
      const off = agent.onEvent(({ type, event: e }) => {
        if (type !== 'agent') return
        if (e.type === 'message_start') messages.push({ stream: '' })
        if (e.type === 'message_reset') messages.at(-1).stream = ''
        if (e.type === 'message_update' && e.delta.type === 'text') messages.at(-1).stream += e.delta.text
        if (e.type === 'message_end')
          messages.at(-1).final = e.message.content
            .filter((b) => b.type === 'text')
            .map((b) => b.text)
            .join('')
      })
      try {
        const r = await agent.send(input)
        return {
          raw: await Promise.all(window.wire.splice(0)),
          messages,
          text: r.text,
          tools: r.steps.filter((s) => s.ok).length,
        }
      } finally {
        off()
      }
    }, input)
    const wire = result.raw
    assert.equal(wire.length, result.messages.length)
    assert(wire.length && result.text, 'Expected a visible answer')
    for (const [i, { text }] of wire.entries()) {
      assert(result.messages[i].stream === text, 'Provider and raw event text differ')
      assert(result.messages[i].final === text, 'Provider and final text differ')
    }
    const joined = wire
      .map((m) => m.text)
      .filter(Boolean)
      .join('\n')
    assert(result.text === joined, 'SDK text differs')
    expected.push(joined)
    console.log('PASS live stream', profile.model, {
      responses: wire.length,
      chars: joined.length,
      mixed: wire.reduce((n, m) => n + m.mixed, 0),
      tools: result.tools,
    })
  }
  await page.reload()
  const restored = await page.evaluate(async () => {
    const { agent } = await import('./minimal.js')
    return agent
      .getState()
      .session.messages.filter((m) => m.role === 'assistant')
      .map((m) =>
        m.parts
          .filter((p) => p.kind === 'text')
          .map((p) => p.text)
          .join('\n'),
      )
  })
  assert(
    restored.length === expected.length && expected.every((s, i) => restored[i] === s),
    'Reload text differs',
  )
  console.log('PASS live stream reload', expected.length)
})
