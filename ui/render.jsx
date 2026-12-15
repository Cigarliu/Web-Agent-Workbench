import React, { useMemo, useRef, useEffect, useState, useContext } from 'react'
import { createRoot } from 'react-dom/client'
import { MessageProcessor, Catalog } from '@a2ui/web_core'
import { CommonSchemas as S } from '@a2ui/web_core/v1_0'
import { A2uiSurface, createComponentImplementation as make } from '@a2ui/react'
import { z } from 'zod'
import { readReport, blocks } from '../core/visual.js'
import { check } from './policy.js'
import styles from './style.css?inline'
export { React, S as CommonSchemas, z }

import { Download } from 'lucide-react'
function Plot({ props }) {
  const [url, set] = useState(''),
    [error, warn] = useState(''),
    root = useRef()
  useEffect(() => {
    let seq = 0,
      timer
    const obs = new ResizeObserver(([{ contentRect }]) => {
      const width = Math.floor(contentRect.width)
      if (!width) return
      clearTimeout(timer)
      const id = ++seq
      timer = setTimeout(
        () =>
          import('./plot.js')
            .then((m) => m.plot(props.spec, width))
            .then((v) => {
              if (seq === id) set(v)
            })
            .catch((e) => warn(e.message)),
        80,
      )
    })
    obs.observe(root.current)
    return () => {
      seq++
      clearTimeout(timer)
      obs.disconnect()
    }
  }, [props.spec])
  return (
    <div ref={root} className="plot">
      {error ? (
        <p>{error}</p>
      ) : url ? (
        <>
          <img src={url} alt={typeof props.spec.title === 'string' ? props.spec.title : '数据图表'} />
          <a href={url} download="chart.png" title="下载图表" aria-label="下载图表">
            <Download />
          </a>
        </>
      ) : (
        <small>正在绘图…</small>
      )}
    </div>
  )
}

const Markdown = React.createContext(({ text }) => <p>{text}</p>)
function Text({ props }) {
  const Body = useContext(Markdown)
  return <Body text={props.text} />
}
function Table({ props: p }) {
  return (
    <div className="fs-scroll-table">
      <table>
        <thead>
          <tr>
            {p.columns.map((c, i) => (
              <th key={i}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {p.rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j}>{String(v ?? '—')}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
export function defineComponent({ name, usage, schema, render }) {
  check(
    typeof name === 'string' &&
      /^[A-Z][A-Za-z0-9]{0,47}$/.test(name) &&
      typeof usage === 'string' &&
      usage.length > 0 &&
      usage.length <= 600 &&
      typeof schema?.strict === 'function' &&
      typeof render === 'function',
    '组件需要名称、使用说明、Zod 对象和渲染函数。',
    'INVALID_EXTENSION',
  )
  check(!schema._zod, '请使用本适配器导出的 z 定义组件属性。', 'INVALID_EXTENSION')
  return Object.freeze({ name, usage, schema: schema.strict(), render })
}
function built(name, usage, props, render) {
  return defineComponent({ name, usage, schema: z.object(props), render })
}
const layout = ({ props: p, buildChild }, className) => (
  <div className={className}>
    {p.children.map((c) => (
      <React.Fragment key={c}>{buildChild(c)}</React.Fragment>
    ))}
  </div>
)
const label = z.string().min(1).max(120)
export const builtins = Object.freeze([
  built('Column', 'children: ordered array of component ids', { children: S.ChildList }, (p) =>
    layout(p, 'wb-column'),
  ),
  built('Row', 'children: ids of adjacent controls or metrics', { children: S.ChildList }, (p) =>
    layout(p, 'wb-row'),
  ),
  built('Card', 'children: ids for a visually grouped section', { children: S.ChildList }, (p) =>
    layout(p, 'wb-column wb-card'),
  ),
  built('Text', 'text: string or {"@path":"/message"}', { text: S.DynamicString }, Text),
  built(
    'Metric',
    'label, value (string or number), optional note',
    blocks.metric.omit({ type: true }).shape,
    ({ props: p }) => (
      <div className="metric">
        <small>{p.label}</small>
        <strong>{p.value}</strong>
        {p.note && <small>{p.note}</small>}
      </div>
    ),
  ),
  built(
    'Table',
    'columns: string[], rows: equal width arrays of cells',
    blocks.table.omit({ type: true }).shape,
    Table,
  ),
  built(
    'Chart',
    'spec: static Vega-Lite with data.values, mark or layer, encoding. No URLs or expressions.',
    { spec: blocks.chart.shape.spec },
    Plot,
  ),
  built(
    'Button',
    'label, action: {"event":{"name":"choose","context":{"answer":"A"}}}, optional variant: primary or secondary',
    { label, action: S.Action, variant: z.enum(['primary', 'secondary']).optional() },
    ({ props: p }) => (
      <button type="button" className={'wb-button ' + (p.variant ?? 'primary')} onClick={() => p.action()}>
        {p.label}
      </button>
    ),
  ),
  built(
    'TextField',
    'label, value: {"@path":"/note"} with data.note a string',
    { label, value: S.DynamicString },
    ({ props: p }) => (
      <label className="wb-input">
        {p.label}
        <input
          type="text"
          maxLength={2048}
          value={p.value ?? ''}
          onChange={(e) => p.setValue(e.target.value)}
        />
      </label>
    ),
  ),
  built(
    'Slider',
    'label, value: {"@path":"/n"}, min and max numbers, optional step. Initialize data.n.',
    {
      label,
      value: S.DynamicNumber,
      min: z.number(),
      max: z.number(),
      step: z.number().positive().optional(),
    },
    ({ props: p }) => (
      <label className="wb-input">
        <span>
          {p.label}
          <output>{p.value}</output>
        </span>
        <input
          type="range"
          min={p.min}
          max={p.max}
          step={p.step ?? 1}
          value={p.value}
          onChange={(e) => p.setValue(e.target.valueAsNumber)}
        />
      </label>
    ),
  ),
  built(
    'CheckBox',
    'label, value: {"@path":"/flag"} with data.flag a boolean',
    { label, value: S.DynamicBoolean },
    ({ props: p }) => (
      <label className="wb-check">
        <input type="checkbox" checked={p.value} onChange={(e) => p.setValue(e.target.checked)} />
        {p.label}
      </label>
    ),
  ),
])
export function createCatalog(defs) {
  return new Catalog(
    'https://workbench.local/ui/catalog/v1.json',
    '1.0',
    Array.from(defs, ({ name, schema, render }) => make({ name, schema }, render)),
    [],
  )
}
const reportCatalog = createCatalog(builtins)
class Boundary extends React.Component {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <p className="warn" role="alert">
        无法展示这项内容，请重新生成。
      </p>
    ) : (
      this.props.children
    )
  }
}
function messages({ surfaceId, components, data }, catalog) {
  return [
    { version: '1.0', createSurface: { surfaceId, catalogId: catalog.id } },
    { version: '1.0', updateDataModel: { surfaceId, path: '/', value: data } },
    { version: '1.0', updateComponents: { surfaceId, components } },
  ]
}
export function preflight(spec, catalog) {
  const processor = new MessageProcessor([catalog])
  try {
    processor.processMessages(messages(spec, catalog))
    check(processor.model.surfacesMap.has(spec.surfaceId), 'A2UI 未接受该界面。')
  } finally {
    processor.dispose()
  }
}
function Surface({ catalog, spec, onAction }) {
  const fire = useRef(onAction)
  fire.current = onAction
  const { surfaceId, token } = spec
  const [view, setView] = useState()
  useEffect(() => {
    let live = true
    const processor = new MessageProcessor([catalog], undefined, {
      unifiedOutbound: true,
      outboundListener: ({ action }) => {
        if (live && action?.surfaceId === surfaceId) fire.current?.(action)
      },
    })
    try {
      processor.processMessages(messages(spec, catalog))
      const surface = processor.model.surfacesMap.get(surfaceId)
      if (!surface) throw Error('未找到界面')
      setView({ surface, token })
    } catch (error) {
      processor.dispose?.()
      throw error
    }
    return () => {
      live = false
      processor.dispose?.()
    }
  }, [catalog, surfaceId, token])
  return view?.token === token && view?.surface ? <A2uiSurface surface={view.surface} /> : null
}
function Panel({ row, catalog }) {
  const { spec: s, disabled, readonly } = row
  const [error, warn] = useState('')
  const [sending, setSending] = useState(false)
  const clicked = useRef(false)
  async function choose(action) {
    if (disabled || clicked.current) return
    clicked.current = true
    setSending(true)
    warn('')
    try {
      await row.emit(action)
    } catch (e) {
      warn(e.message || '本次操作未完成。')
    } finally {
      clicked.current = false
      setSending(false)
    }
  }
  return (
    <section className="wb-surface" data-surface-id={s.surfaceId} data-revision={s.revision}>
      <header>
        <strong>{s.title}</strong>
        {s.submitted ? <small>已提交</small> : readonly ? <small>历史内容</small> : null}
      </header>
      <fieldset disabled={disabled || sending} inert={disabled || sending || undefined} aria-label={s.title}>
        <Boundary>
          <Surface catalog={catalog} spec={s} onAction={choose} />
        </Boundary>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
export function mountRenderer(target, catalog) {
  const container = document.createElement('div')
  target.append(container)
  const root = createRoot(container)
  return {
    draw(rows, part) {
      root.render(
        <>
          <style>{styles}</style>
          {!rows.length && part ? (
            <small className="wb-prior">
              {part.title} · {part.removed ? '已移除' : '此版本已结束'}
            </small>
          ) : null}
          {rows.map((row) => (
            <Panel key={row.spec.token} row={row} catalog={catalog} />
          ))}
        </>,
      )
    },
    dispose() {
      container.remove()
      queueMicrotask(() => root.unmount())
    },
  }
}
function reportContent(spec) {
  const report = readReport(spec)
  const nodes = report.blocks.map(({ type, ...props }, i) => ({
    id: 'part' + i,
    component: type[0].toUpperCase() + type.slice(1),
    ...(type === 'text' ? { text: props.body } : props),
  }))
  return {
    title: report.title,
    source: report.source,
    view: {
      surfaceId: 'report',
      token: crypto.randomUUID(),
      data: {},
      components: [{ id: 'root', component: 'Column', children: nodes.map((n) => n.id) }, ...nodes],
    },
  }
}
export const Report = React.memo(function Report({ spec, id, markdown }) {
  const content = useMemo(() => {
    try {
      return reportContent(spec)
    } catch {
      return null
    }
  }, [spec])
  if (!content) return <p className="warn">无法打开此报告，请重新生成。</p>
  const body = <Surface catalog={reportCatalog} spec={content.view} />
  return (
    <div data-report-id={id}>
      <div className="report">
        <h3>{content.title}</h3>
        <Boundary>
          {markdown ? <Markdown.Provider value={markdown}>{body}</Markdown.Provider> : body}
        </Boundary>
        {content.source && <small>{content.source}</small>}
      </div>
    </div>
  )
})

// Vanilla HTML hosts do not need to supply a React root or synchronize component lifetimes.
export function mountReport(target, spec) {
  const node = typeof target === 'string' ? document.querySelector(target) : target
  check(node?.nodeType === 1, '请指定有效的报告容器。')
  const data = readReport(spec)
  const container = document.createElement('div')
  container.className = 'wb-surface'
  node.append(container)
  const root = createRoot(container)
  root.render(
    <>
      <style>{styles}</style>
      <Report spec={data} />
    </>,
  )
  return {
    dispose() {
      container.remove()
      queueMicrotask(() => root.unmount())
    },
  }
}
