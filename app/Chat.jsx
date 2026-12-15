import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ChevronDown,
  Check,
  Copy,
  Download,
  RotateCcw,
  FileText,
  Square,
  ArrowUp,
  Paperclip,
  X,
  ChartNoAxesCombined,
  Code2,
  FolderOpen,
  Settings2,
  ChevronRight,
  Box,
  Loader2,
} from 'lucide-react'
import { MarkdownText } from './Markdown'
import { Orb, Button, formatTime, leaf, copy, count } from './common'
import { Report, InlineSurface } from './Report'
import { saveFile, Preview } from './Files'
import { size } from '../sdk/index.js'
import { limits } from '../sdk/index.js'
const names = {
  read: '读取文件',
  write: '写入文件',
  ls: '查看目录',
  edit: '编辑文件',
  bash: '运行命令',
  grep: '搜索内容',
  find: '查找文件',
  mcp__wb__quickjs: '运行 QuickJS',
  mcp__wb__ui_catalog: '查看交互组件',
  mcp__wb__ui_inspect: '读取界面状态',
  mcp__wb__ui_create: '创建交互界面',
  mcp__wb__ui_update: '更新交互界面',
  mcp__wb__ui_remove: '移除交互界面',
  mcp__wb__present: '绘制图表与报告',
  mcp__wb__preview_file: '检查并展示文件',
  compact: '压缩上下文',
}
export function plain(m) {
  return (
    m.interaction?.label ??
    m.text ??
    m.parts
      ?.map(
        (p) =>
          p.text ||
          p.path ||
          p.title ||
          (p.spec?.title ?? p.spec?.elements?.root?.props?.title ?? '报告') +
            '\n\n\`\`\`json\n' +
            JSON.stringify(p.spec, null, 2) +
            '\n\`\`\`',
      )
      .join('\n\n')
  )
}
function ShortOutput({ steps }) {
  const result = steps.findLast((s) => s.name === 'mcp__wb__quickjs')
  if (!result?.ok) return null
  let stdout
  try {
    stdout = JSON.parse(result.result).stdout?.trim()
  } catch {
    return null
  }
  if (!stdout || stdout.length > 180 || stdout.split('\n').length > 5) return null
  return (
    <div className="quickjsReceipt">
      <small>QuickJS 实际输出</small>
      <code>{stdout}</code>
    </div>
  )
}
function Trace({ m }) {
  if (!m.steps.length && !m.thinking) return null
  return (
    <div className="trace">
      {m.thinking && (
        <details>
          <summary>
            <ChevronRight />
            思考{m.thinkTime ? ' · ' + formatTime(m.thinkTime) : ''}
          </summary>
          <div className="thought">{m.thinking}</div>
        </details>
      )}
      {!!m.steps.length && (
        <details>
          <summary>
            <ChevronRight />
            执行记录 · {m.steps.length} 步{' '}
            {m.steps.some((s) => s.ok === false) && <span className="bad">含失败步骤</span>}{' '}
            {m.elapsed && <span>{formatTime(m.elapsed)}</span>}
          </summary>
          <div className="steps">
            {m.steps.map((s, i) => (
              <details key={i}>
                <summary>
                  {s.ok == null ? (
                    m.status === 'running' ? (
                      <Loader2 className="spin" />
                    ) : (
                      <Square />
                    )
                  ) : s.ok ? (
                    <Check className="success" />
                  ) : (
                    <X className="bad" />
                  )}
                  <b>{names[s.name] || s.name}</b>
                  <span className="ellipsis">
                    {s.args?.path || s.args?.command || s.args?.title || s.args?.lines?.[0]}
                  </span>
                  {s.time != null && <small>{formatTime(s.time)}</small>}
                </summary>
                <pre>
                  {JSON.stringify(s.args, null, 2)}
                  {s.result && '\n\n' + s.result}
                </pre>
              </details>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}
function FilePart({ part, wb, open }) {
  const info = wb.info(part.path)
  const available = !!info
  let content
  try {
    if (part.kind === 'file' && info?.size <= 640 && /\.(txt|json|log|tsv|csv|md|py)$/i.test(part.path)) {
      const raw = new TextDecoder().decode(wb.file(part.path).bytes)
      if (!raw.includes('\0')) content = raw
    }
  } catch {}
  return (
    <div className="filePart">
      <div className="fileLine">
        <button className="labelFile" disabled={!available} onClick={() => open(part.path)}>
          <FileText />
          <span>
            {leaf(part.path)}
            <small>{available ? size(info.size) + ' · 打开当前文件' : '文件已移除'}</small>
          </span>
        </button>
        <Button disabled={!available} label="下载文件" onClick={() => saveFile(wb, part.path)}>
          <Download />
        </Button>
      </div>
      {content !== undefined && (
        <div className="inlinePreview">
          <small>当前文件内容</small>
          <pre className="source">{content || '（空文件）'}</pre>
        </div>
      )}
      {available && part.kind === 'artifact' && (
        <div className="inlinePreview">
          <Preview wb={wb} path={part.path} stamp={info.stamp} />
        </div>
      )}
    </div>
  )
}
function Progress({ label, started }) {
  const [now, tick] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  return (
    <div className="working">
      <i />
      {label}…{now - started >= 1000 && <small>{formatTime(now - started)}</small>}
    </div>
  )
}
function Bubble({ wb, m, index, open, settings }) {
  const live = m.status === 'running',
    prev = wb.t.messages[index - 1]
  if (m.role === 'user')
    return (
      <div className="userMsg">
        <div>
          {m.attached.map((f) => {
            const available = wb.api.attachmentAvailable(m, f)
            return (
              <button key={f} disabled={!available} onClick={() => open(f)}>
                <Paperclip />
                {leaf(f)}
                {!available ? ' · 原件不可用' : f.startsWith('/workspace/') ? ' · 当前文件' : ''}
              </button>
            )
          })}
          <p>{m.interaction?.label ?? m.text}</p>
        </div>
        <Button label="复制问题" onClick={() => copy(plain(m), wb)}>
          <Copy />
        </Button>
      </div>
    )
  const step = m.steps.at(-1)
  const running =
    wb.status !== '环境就绪'
      ? wb.status === '未启动'
        ? '正在准备工作区'
        : wb.status
      : step?.ok == null && step
        ? names[step.name] || step.name
        : m.compact
          ? '正在压缩上下文'
          : { thinking: '正在思考', text: '正在回复', tool_args: '正在准备工具调用' }[m.streamKind] ||
            '等待模型响应'
  return (
    <article className="answer">
      <div className="identity">
        <Orb active={live} size={25} />
        <b>Workbench</b>
        <span>{m.model}</span>
      </div>
      <Trace m={m} />
      {!live && <ShortOutput steps={m.steps} />}
      {m.parts.map((p, i) =>
        p.kind === 'text' ? (
          <MarkdownText text={p.text} key={i} />
        ) : p.kind === 'surface' ? (
          <InlineSurface key={p.token} api={wb.api} part={p} />
        ) : p.kind === 'report' ? (
          <Report key={i} spec={p.spec} id={p.reportId} />
        ) : (
          <FilePart key={i} part={p} wb={wb} open={open} />
        ),
      )}
      {m.status === 'done' && step?.ok === false && (
        <div className="receipt" role="status">
          <strong>最后一次工具调用失败</strong>
          <p>「{names[step.name] || step.name}」未成功。请展开执行记录核对结果。</p>
          <button onClick={() => open('files')}>
            <FolderOpen />
            查看工作区文件
          </button>
        </div>
      )}
      {live && <Progress label={running} started={m.started} />}
      {m.error && (
        <div className={m.status === 'error' ? 'problem' : 'notice'}>
          <p>{m.error}</p>
          {index === wb.t.messages.length - 1 && (
            <div>
              {prev?.role === 'user' &&
                (prev.attached.every((p) => wb.api.attachmentAvailable(prev, p)) ? (
                  <button
                    disabled={wb.moving || wb.busy || wb.uploading}
                    onClick={() => {
                      if (
                        !wb.profile.model ||
                        wb.profile.needsKey ||
                        wb.api.historyTransfer().requiresApproval
                      )
                        settings()
                      else
                        wb.api.retry().catch((e) => {
                          if (!e.messageRecord) wb.toast(e.message)
                        })
                    }}
                  >
                    <RotateCcw />
                    重新发送
                  </button>
                ) : (
                  <span>原附件已删除或版本无法确认，请重新选择后发送。</span>
                ))}
              <button onClick={settings}>
                <Settings2 />
                模型设置
              </button>
            </div>
          )}
        </div>
      )}
      {!live && !!m.parts.length && (
        <div className="answerActions">
          <Button label="复制回答" onClick={() => copy(plain(m), wb)}>
            <Copy />
          </Button>
          {!m.steps.length && m.elapsed > 0 && <small>{formatTime(m.elapsed)}</small>}
        </div>
      )}
    </article>
  )
}
export function Chat({ wb, settings, open }) {
  const ref = useRef(),
    sticky = useRef(true),
    [down, show] = useState(false)
  function follow() {
    if (ref.current && sticky.current) ref.current.scrollTop = ref.current.scrollHeight
  }
  useEffect(() => {
    follow()
    const ob = new ResizeObserver(follow)
    ob.observe(ref.current.firstElementChild)
    return () => ob.disconnect()
  }, [])
  useEffect(() => {
    sticky.current = true
    follow()
  }, [wb.t.messages.length])
  return (
    <div
      className="stream"
      ref={ref}
      onScroll={(e) => {
        const t = e.currentTarget
        sticky.current = t.scrollHeight - t.scrollTop - t.clientHeight < 72
        show(!sticky.current)
      }}
    >
      <div className="feed">
        {wb.t.messages.map((m, i) => (
          <Bubble key={i} m={m} index={i} wb={wb} settings={settings} open={open} />
        ))}
      </div>
      {down && (
        <Button
          className="jump"
          label="回到最新"
          onClick={() => {
            sticky.current = true
            follow()
          }}
        >
          <ArrowDown />
        </Button>
      )}
    </div>
  )
}
export function Composer({ wb, pick, settings, open, empty }) {
  const area = useRef(),
    [popover, toggle] = useState(false),
    pop = useRef()
  const p = wb.profile,
    t = wb.t,
    usage = Math.min(100, Math.ceil((100 * t.tokens) / p.window)),
    disabled = wb.moving || wb.uploading
  const canSend = (!!t.draft.trim() || t.attached.length > 0) && !disabled
  function send() {
    if (wb.busy || !canSend) return
    if (!p.model || p.needsKey || wb.api.historyTransfer().requiresApproval) {
      settings()
      return
    }
    wb.send().catch((e) => wb.toast(e.message))
  }
  useEffect(() => {
    area.current.style.height = 'auto'
    area.current.style.height = Math.min(180, Math.max(area.current.scrollHeight, empty ? 64 : 46)) + 'px'
  }, [t.draft, empty])
  useEffect(() => {
    if (!popover) return
    const close = (e) => {
      if (!pop.current?.contains(e.target) || e.key === 'Escape') toggle(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [popover])
  function example(s) {
    const field = area.current
    const at = field.selectionEnd ?? t.draft.length
    const before = t.draft.slice(0, at)
    const after = t.draft.slice(at)
    const inserted = before + (before && !before.endsWith('\n') ? '\n' : '') + s
    wb.draft(inserted + (after && !after.startsWith('\n') ? '\n' : '') + after)
    field.focus()
    requestAnimationFrame(() => field.setSelectionRange(inserted.length, inserted.length))
  }
  return (
    <div className="composerWrap">
      <div className="composer">
        {t.attached.length > 0 && (
          <div className="chips">
            {t.attached.map((f) => (
              <button disabled={wb.busy} key={f} title={f} onClick={() => wb.toggle(f)}>
                <FileText />
                <span>{leaf(f)}</span>
                <X />
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={area}
          aria-label="消息"
          placeholder={
            wb.busy
              ? '可以先写下一个问题…'
              : t.attached.length
                ? '希望怎样处理这些文件？'
                : '说说你想做什么，也可以拖入文件…'
          }
          value={t.draft}
          onChange={(e) => wb.draft(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229 &&
              !matchMedia('(pointer:coarse)').matches
            ) {
              e.preventDefault()
              send()
            }
          }}
        />
        <div className="composerBar">
          <Button label="添加附件" className="paper" onClick={pick} disabled={wb.busy || disabled}>
            <Paperclip />
          </Button>
          <button className="modelButton" disabled={wb.busy} onClick={settings}>
            <Box />
            <span>{p.model || '连接模型'}</span>
            {p.needsKey && <small className="warn">请补填密钥</small>}
            <ChevronDown />
          </button>
          <div className="grow" />
          <div ref={pop} className="usageBox">
            <Button
              label={'上下文用量 ' + usage + '%'}
              onClick={() => toggle(!popover)}
              aria-expanded={popover}
              className="ring"
            >
              <svg viewBox="0 0 24 24">
                <circle
                  cx="12"
                  cy="12"
                  r="8"
                  pathLength="100"
                  stroke="#d5dfea"
                  strokeWidth="2.5"
                  fill="none"
                />
                <circle
                  cx="12"
                  cy="12"
                  r="8"
                  pathLength="100"
                  stroke="#396ae1"
                  strokeWidth="2.5"
                  fill="none"
                  strokeDasharray={usage + ' 100'}
                  transform="rotate(-90 12 12)"
                />
              </svg>
            </Button>
            {popover && (
              <div className="popover">
                <b>上下文用量 · {usage}%</b>
                <p>
                  {count(t.tokens)} / {count(p.window)} tokens
                </p>
                <small>按 AgentC 估算 · 最大输出 {count(p.output)}</small>
                <small>
                  {p.auto ? '约 ' + count(limits(p).threshold) + ' 时自动压缩' : '自动压缩已关闭'}
                </small>
                <button
                  disabled={wb.busy || !t.tokens}
                  onClick={() => {
                    toggle(false)
                    if (!p.model || p.needsKey || wb.api.historyTransfer().requiresApproval) {
                      settings()
                      return
                    }
                    wb.compact().catch((e) => wb.toast(e.message))
                  }}
                >
                  现在压缩
                </button>
              </div>
            )}
          </div>
          {wb.busy ? (
            <Button className="stop" label="停止" onClick={() => wb.stop()}>
              <Square fill="currentColor" />
            </Button>
          ) : (
            <Button label="发送" disabled={!canSend} className="send" onClick={send}>
              <ArrowUp strokeWidth={2.5} />
            </Button>
          )}
        </div>
      </div>
      {t.attached.length > 0 && (
        <div className="privacy">
          本次对话的文件可被助手读取，内容可能发往当前模型。
          <button onClick={() => open('files')}>管理文件</button>
        </div>
      )}
      {empty && (
        <div className="examples">
          <button
            onClick={() =>
              example('用一组明确标注的示例数据，展示最近七天的访问趋势和来源占比。请用图表直观呈现。')
            }
          >
            <span className="icon blue">
              <ChartNoAxesCombined />
            </span>
            画一组图表
          </button>
          <button
            onClick={() => {
              example('帮我识别附件格式，整理出关键内容，生成可下载的结果文件。')
              pick()
            }}
          >
            <span className="icon green">
              <FolderOpen />
            </span>
            分析文件
          </button>
          <button
            onClick={() =>
              example('写一个 QuickJS 程序计算前 20 个正整数的平方和，实际执行并把明细保存为 CSV。')
            }
          >
            <span className="icon purple">
              <Code2 />
            </span>
            编写并运行代码
          </button>
        </div>
      )}
    </div>
  )
}
