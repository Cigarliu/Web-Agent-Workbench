import { test } from 'node:test'
import assert from 'node:assert/strict'
import { record } from '../core/rpc.js'

const start = (m) => record(m, { type: 'message_start' })
const delta = (m, text, type = 'text') => record(m, { type: 'message_update', delta: { type, text } })
const reset = (m) => record(m, { type: 'message_reset' })
const end = (m, content, extra) =>
  record(m, { type: 'message_end', message: { role: 'assistant', stop_reason: 'stop', content, ...extra } })
const block = (text) => ({ type: 'text', text })
const part = (text) => ({ kind: 'text', text })
const report = { kind: 'report', reportId: 'one' }
const file = { kind: 'file', path: '/workspace/note' }

test('Ending a message repairs missing or doubled deltas without guessing the prefix', () => {
  const expected = '好，试试！\n\n**有戏** 👩‍💻\n'
  for (const received of [
    expected,
    expected.slice(1),
    expected.slice(0, 3),
    '',
    '好' + expected,
    expected.repeat(2),
  ]) {
    const m = { parts: [part('前文'), report, file] }
    start(m)
    delta(m, received)
    const blocks = [block('好，'), { type: 'thinking', text: 'synthetic' }, block(expected.slice(2))]
    end(m, blocks)
    end(m, blocks)
    reset(m)
    assert.deepEqual(m.parts, [part('前文'), report, file, part(expected)])
  }
})

test('Successful, repeated and whitespace-only text is lossless at every code point split', () => {
  for (const text of ['，开头', '戏！', '哈哈哈哈', '  \n', '🧭🚁👨‍👩‍👧‍👧', 'e\u0301', '~~~js\n  // 你好\n~~~\n']) {
    const chars = Array.from(text)
    for (let i = 0; i <= chars.length; i++) {
      const m = { parts: [] }
      start(m)
      delta(m, chars.slice(0, i).join(''))
      delta(m, 'synthetic', 'thinking')
      delta(m, chars.slice(i).join(''))
      const saved = m.parts[0]
      end(m, [block(text)], { stop_reason: 'length' })
      assert.equal(m.parts[0], saved)
      assert.deepEqual(m.parts, [part(text)])
    }
  }
})

test('Message retry is scoped to the in-flight message, including its thinking and tool arguments', () => {
  const m = { parts: [], steps: [] }
  start(m)
  delta(m, 'r1', 'thinking')
  delta(m, '，先画图')
  delta(m, '{"data":', 'tool_args')
  end(m, [block('好，先画图'), { type: 'tool_call' }], { stop_reason: 'tool_use' })
  m.parts.push(report)
  start(m)
  delta(m, 'failed', 'thinking')
  delta(m, 'partial')
  reset(m)
  reset(m)
  delta(m, 'r2', 'thinking')
  delta(m, '戏！')
  end(m, [block('有戏！')])
  m.parts.push(file)
  start(m)
  end(m, [{ type: 'tool_call' }], { stop_reason: 'tool_use' })
  assert.equal(m.thinking, 'r1r2')
  assert.deepEqual(m.parts, [part('好，先画图'), report, part('有戏！'), file])
})

test('Unmatched, aborted, incomplete, non-assistant or errored ends never destroy valid partial text', () => {
  for (const extra of [
    { role: 'tool' },
    { stop_reason: 'aborted' },
    { stop_reason: 'pending' },
    { stop_reason: 'error' },
    { error: 'interrupted' },
    { content: null },
    { content: [] },
    { content: [block('')] },
    { content: [block('incomplete'), block(123)] },
    { content: [{ type: 'thinking', text: 'r' }] },
  ]) {
    const m = { parts: [part('prior')] }
    end(m, [block('unmatched')])
    start(m)
    delta(m, 'partial')
    end(m, [block('invalid')], extra)
    assert.deepEqual(m.parts, [part('prior'), part('partial')])
  }
})

test('A host view stays between text parts during reconciliation', () => {
  const m = { parts: [] }
  start(m)
  delta(m, '1')
  m.parts.push(report)
  delta(m, '2')
  m.parts.push(file)
  end(m, [block('a1'), block('b2')])
  assert.deepEqual(m.parts, [part('a1'), report, part('b2'), file])
})

test('Seeded fault injection restores exactly 2,000 messages across independent turns and retries', () => {
  let seed = 0x260c0f
  const pick = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed % n
  }
  const tokens = ['有', '戏', '你', '好', '🚁', 'e\u0301', '**', '\n', '0', '，', ' ', '！', '🤝', 'abc']
  for (let i = 0; i < 250; i++) {
    const m = { parts: [], steps: [] }
    const expected = []
    for (let j = 0; j < 8; j++) {
      start(m)
      if (pick(3) === 0) {
        delta(m, 'abandoned')
        reset(m)
      }
      const chunks = Array.from({ length: 1 + pick(14) }, () => tokens[pick(tokens.length)])
      const content = []
      for (const text of chunks) {
        const repeats = pick(3)
        for (let k = 0; k < repeats; k++) delta(m, text)
        delta(m, 'x', 'thinking')
        content.push(block(text), { type: 'thinking', text: 'x' })
      }
      end(m, content)
      expected.push(part(chunks.join('')))
      const view = pick(2) ? report : file
      m.parts.push(view)
      expected.push(view)
      assert.deepEqual(m.parts, expected)
    }
  }
})
