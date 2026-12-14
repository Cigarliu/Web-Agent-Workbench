import React, { useState, useRef, useEffect } from 'react'
import { Eye, EyeOff, RefreshCw, Check, ChevronDown } from 'lucide-react'
import { discover, limits, endpoint, normalize } from '../sdk/index.js'
import { Button, Dialog, count } from './common.jsx'
export function Settings({ wb, close }) {
  const [p, set] = useState(() => wb.api.modelConfig()),
    [models, list] = useState([]),
    [visible, see] = useState(false)
  const [pending, busy] = useState(false),
    [error, warn] = useState(''),
    [ok, note] = useState('')
  const inflight = useRef()
  const opener = useRef(document.activeElement)
  useEffect(() => () => inflight.current?.abort(), [])
  function invalidate() {
    inflight.current?.abort()
    inflight.current = undefined
    busy(false)
    note('')
  }
  function edit(update) {
    invalidate()
    if ('endpoint' in update || 'key' in update || 'transport' in update) list([])
    set((v) => ({ ...v, ...update }))
    warn('')
  }
  function choose(m) {
    if (!m) return
    const w = m.window || Number(p.window)
    edit({
      model: m.id,
      window: w,
      output: Math.min(m.output || Number(p.output), Math.floor(w / 2)),
      vision: m.vision ?? p.vision,
    })
    note(
      m.window
        ? '已读取上下文窗口 ' + count(m.window) + ' tokens'
        : '服务未声明上下文长度，请按实际模型填写。',
    )
  }
  async function test() {
    invalidate()
    const controller = (inflight.current = new AbortController())
    warn('')
    note('')
    busy(true)
    try {
      const rows = await discover(
        { ...p, endpoint: endpoint(p.endpoint) },
        AbortSignal.any([controller.signal, AbortSignal.timeout(18000)]),
      )
      if (controller !== inflight.current) return
      list(rows)
      const match = rows.find((m) => m.id === p.model)
      if (match || !p.model.trim()) choose(match || rows[0])
      else note('列表中没有当前 ID，已保留你的输入。请核对后保存。')
    } catch (e) {
      if (controller === inflight.current && !controller.signal.aborted)
        warn(e.name === 'TimeoutError' ? '连接超时，请检查模型地址。' : e.message)
    } finally {
      if (controller === inflight.current) {
        inflight.current = undefined
        busy(false)
      }
    }
  }
  let changedAddress = true
  try {
    changedAddress = wb.api.historyTransfer({
      ...wb.api.modelConfig(),
      endpoint: p.endpoint,
      model: p.model || 'pending',
    }).requiresApproval
  } catch {}
  let l
  try {
    l = limits(p)
  } catch {}
  const number = (name, label, hint) => (
    <label>
      {label}
      <input
        type="number"
        inputMode="numeric"
        min="0"
        step="1"
        placeholder={hint}
        value={p[name] || ''}
        onChange={(e) => edit({ [name]: e.target.value })}
      />
    </label>
  )
  return (
    <Dialog title="模型设置" close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          invalidate()
          try {
            const next = normalize(p)
            const transfer = wb.api.historyTransfer(next)
            if (
              transfer.requiresApproval &&
              !confirm(
                '更换模型服务后，后续请求可能把本次对话的内容和附件信息发送到新地址。\n' +
                  (transfer.from || '旧版会话，来源未记录') +
                  ' → ' +
                  transfer.to +
                  '\n确认继续？',
              )
            )
              return
            await wb.configure(next, { allowHistoryTransfer: transfer.requiresApproval })
            close()
            wb.toast('模型设置已保存。')
            requestAnimationFrame(() => {
              // A user may already have moved on to the terminal or another control.
              const active = document.activeElement
              if (active === document.body || active === opener.current)
                document.querySelector('.composer textarea')?.focus()
            })
          } catch (e) {
            warn(e.message)
          }
        }}
      >
        <div className="fields">
          <p className="muted">
            支持 OpenAI 兼容的流式接口，包含 vLLM 与 llama.cpp。文件处理和图表需要模型支持工具调用。
          </p>
          <label>
            API 地址
            <input
              required
              type="url"
              value={p.endpoint}
              onChange={(e) => {
                const next = e.target.value
                let clear = false
                try {
                  clear = endpoint(next) !== endpoint(p.endpoint)
                } catch {
                  clear = true
                }
                edit({ endpoint: next, ...(clear ? { key: '', extra: '' } : {}) })
              }}
              autoComplete="off"
              placeholder="http://127.0.0.1:8000/v1"
            />
          </label>
          {/^http:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/i.test(p.endpoint) && (
            <p className="warn">远程 HTTP 会明文传输密钥和对话，请优先使用 HTTPS。</p>
          )}
          {wb.profile.needsKey && !p.key && (
            <p className="warn">刷新后已清除密钥。请重新填写，或在服务允许匿名访问时直接保存。</p>
          )}
          {wb.profile.model && changedAddress && (wb.t.hasContext || wb.t.messages.length > 0) && (
            <p className="warn">继续当前对话时，之前的上下文会发给新地址。如需隔离，请先新建对话。</p>
          )}
          <label>
            API 密钥 <small>可选，仅保留在本页内存</small>
            <span className="eye">
              <input
                autoComplete="off"
                type={visible ? 'text' : 'password'}
                aria-label="API 密钥"
                value={p.key}
                placeholder="无需密钥可留空"
                onChange={(e) => edit({ key: e.target.value })}
              />
              <Button label={visible ? '隐藏密钥' : '查看密钥'} onClick={() => see(!visible)}>
                {visible ? <EyeOff /> : <Eye />}
              </Button>
            </span>
          </label>
          <label>模型 ID</label>
          <div className="inline">
            <input
              aria-label="模型 ID"
              placeholder="例如 local-chat"
              value={p.model}
              list="models"
              onChange={(e) => {
                const m = models.find((m) => m.id === e.target.value)
                if (m) choose(m)
                else edit({ model: e.target.value })
              }}
            />
            <datalist id="models">
              {models.map((m) => (
                <option key={m.id} value={m.id} />
              ))}
            </datalist>
            <button className="secondary" type="button" disabled={pending} onClick={test}>
              <RefreshCw className={pending ? 'spin' : ''} />
              {pending ? '读取中' : '获取模型'}
            </button>
          </div>
          {models.length > 0 && (
            <div className="choices">
              {models.map((m) => (
                <button
                  type="button"
                  className={m.id === p.model ? 'chosen' : ''}
                  key={m.id}
                  onClick={() => choose(m)}
                >
                  {m.id === p.model && <Check />}
                  {m.id}
                </button>
              ))}
            </div>
          )}
          {ok && <small className="success">已获取模型 · {ok}</small>}
          <div className="pair">
            {number('window', '上下文窗口')}
            {number('output', '最大输出')}
          </div>
          <div className="pair">
            <label>
              思考强度
              <select value={p.thinking} onChange={(e) => edit({ thinking: e.target.value })}>
                {Object.entries({ auto: '跟随服务', off: '关闭', low: '低', medium: '中', high: '高' }).map(
                  ([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label>
              连接方式
              <select value={p.transport} onChange={(e) => edit({ transport: e.target.value })}>
                <option value="auto">自动 · 优先本机转发</option>
                <option value="direct">浏览器直连</option>
              </select>
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={p.vision} onChange={(e) => edit({ vision: e.target.checked })} />
            发送本轮引用的图片给视觉模型
          </label>
          <label className="check">
            <input type="checkbox" checked={p.auto} onChange={(e) => edit({ auto: e.target.checked })} />
            自动压缩上下文 {p.auto && l && <small>约 {count(l.threshold)} tokens 时触发</small>}
          </label>
          <details>
            <summary>
              <ChevronDown />
              更多选项
            </summary>
            <div className="pair">
              {number('reserve', '压缩预留量', l ? '自动 ' + l.reserve : '自动')}
              {number('keep', '近期保留量', l ? '自动 ' + l.keep : '自动')}
            </div>
            <label>
              自定义指令
              <textarea
                rows="3"
                maxLength="8000"
                value={p.instructions}
                placeholder="例如：使用中文，先给结论"
                onChange={(e) => edit({ instructions: e.target.value })}
              />
            </label>
            <label>
              附加 JSON 参数 <small>仅本页有效</small>
              <textarea
                spellCheck="false"
                rows="3"
                value={p.extra}
                onChange={(e) => edit({ extra: e.target.value })}
                placeholder={'{"temperature": 0.6, "top_p": 0.95}'}
              />
            </label>
            <small>
              思考强度取决于服务支持。关闭思考时，名称含 Qwen 的模型将收到 enable_thinking=false。
            </small>
          </details>
          {wb.started && (
            <p className="muted">保存后新设置从下次请求生效。当前终端、对话和工作区文件会保留。</p>
          )}
        </div>
        <footer>
          {error && (
            <p role="alert" className="warn">
              {error}
            </p>
          )}
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="primary" disabled={pending}>
            保存设置
          </button>
        </footer>
      </form>
    </Dialog>
  )
}
