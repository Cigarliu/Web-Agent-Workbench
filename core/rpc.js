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
export function record(m, e) {
  const last = () => m.parts.at(-1)
  if (e.type === 'message_start') m.offset = m.parts.length
  if (['message_start', 'message_reset', 'message_end'].includes(e.type)) delete m.streamKind
  if (e.type === 'message_reset') {
    m.parts.splice(m.offset ?? 0)
    m.thinking = ''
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
