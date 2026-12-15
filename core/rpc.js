export class Channel {
  constructor(proc, notify, close) {
    this.w = proc.stdin.getWriter()
    this.notify = notify
    this.onClose = close
    this.seq = 0
    this.pending = new Map()
    this.read(proc.stdout).then(
      () => this.fail(Error('AgentC 进程已结束。')),
      (e) => this.fail(e),
    )
  }
  async read(stream) {
    let buffer = ''
    for await (const text of stream.pipeThrough(new TextDecoderStream())) {
      buffer += text
      let pos
      while ((pos = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, pos).trim()
        buffer = buffer.slice(pos + 1)
        if (!line) continue
        const evt = JSON.parse(line)
        if (evt.type === 'response') {
          const pair = this.pending.get(evt.id)
          this.pending.delete(evt.id)
          if (pair)
            evt.success ? pair.resolve(evt.data) : pair.reject(Error(evt.error || 'AgentC 命令未完成'))
        } else this.notify(evt)
      }
      if (buffer.length > 16 * 1024 * 1024) throw Error('单条事件超过 16 MiB。')
    }
  }
  fail(err) {
    if (this.closed) return
    this.closed = true
    for (const p of this.pending.values()) p.reject(err)
    this.pending.clear()
    this.onClose(err)
  }
  request(type, fields = {}) {
    if (this.closed) return Promise.reject(Error('会话进程已关闭。'))
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.w.write(JSON.stringify({ id, type, ...fields }) + '\n').catch((e) => {
        this.pending.delete(id)
        reject(e)
      })
    })
  }
}
// One run may contain several assistant messages with tool-produced parts in between.
// A successful native message is authoritative for its own text, never for the whole run.
function reconcileText(m, message) {
  if (
    m.offset == null ||
    message?.role !== 'assistant' ||
    message.error ||
    !['stop', 'length', 'tool_use'].includes(message.stop_reason) ||
    !Array.isArray(message.content)
  )
    return
  const blocks = message.content.filter((b) => b?.type === 'text')
  if (!blocks.length || !blocks.every((b) => typeof b.text === 'string')) return
  const text = blocks.map((b) => b.text).join('')
  const parts = m.parts.slice(m.offset).filter((p) => p.kind === 'text')
  if (!text || text === parts.map((p) => p.text).join('')) return
  if (!parts.length) {
    m.parts.splice(m.offset, 0, { kind: 'text', text })
    return
  }
  // Normally one contiguous text part. Retain any interleaved host views in place.
  if (parts.length === blocks.length) {
    parts.forEach((p, i) => (p.text = blocks[i].text))
  } else {
    parts[0].text = text
    for (const p of parts.slice(1)) m.parts.splice(m.parts.indexOf(p), 1)
  }
}

export function record(m, e) {
  const last = () => m.parts.at(-1)
  if (e.type === 'message_start') {
    m.offset = m.parts.length
    m.thinkingOffset = m.thinking?.length || 0
  }
  if (['message_start', 'message_reset', 'message_end'].includes(e.type)) delete m.streamKind
  if (e.type === 'message_reset' && m.offset != null) {
    for (let i = m.parts.length - 1; i >= m.offset; i--) if (m.parts[i].kind === 'text') m.parts.splice(i, 1)
    m.thinking = (m.thinking || '').slice(0, m.thinkingOffset)
    delete m.thinkStart
  }
  if (e.type === 'message_update') {
    const { type, text } = e.delta
    m.streamKind = type
    if (type === 'thinking') {
      m.thinking = (m.thinking || '') + text
      m.thinkStart ??= Date.now()
    }
    if (type === 'text' && text) {
      if (last()?.kind !== 'text' || m.parts.length === m.offset) m.parts.push({ kind: 'text', text: '' })
      last().text += text
    }
  }
  if (e.type === 'message_end') {
    reconcileText(m, e.message)
    delete m.offset
    delete m.thinkingOffset
    if (m.thinkStart) {
      m.thinkTime = (m.thinkTime || 0) + Date.now() - m.thinkStart
      delete m.thinkStart
    }
    if (e.message?.usage) m.usage = e.message.usage
  }
  if (e.type === 'tool_execution_start') {
    m.steps.push({ name: e.tool_name, id: e.tool_call_id, args: e.args, started: Date.now() })
  }
  if (e.type === 'tool_execution_end') {
    const step = m.steps.findLast((s) => s.id === e.tool_call_id && s.ok == null)
    if (step)
      Object.assign(step, {
        ok: !e.is_error,
        time: e.duration_ms,
        result: String(e.result || '').slice(0, 12000),
      })
  }
  if (e.type === 'compaction')
    m.steps.push({
      name: 'compact',
      ok: true,
      args: { before: e.tokens_before, kept: e.kept_messages },
      result: '已生成上下文摘要。',
    })
}
