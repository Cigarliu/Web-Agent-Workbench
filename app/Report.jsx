import React, { useState, useRef, useEffect } from 'react'
import { defineRegistry, JSONUIProvider, Renderer } from '@json-render/react'
import { defineCatalog } from '@json-render/core'
import { schema } from '@json-render/react/schema'
import { z } from 'zod'
import { blocks } from '../sdk/index.js'
export const catalog = defineCatalog(schema, {
  components: {
    Report: {
      props: z.object({ title: z.string(), source: z.string().optional() }),
      slots: ['default'],
      description: 'Report layout',
    },
    ...Object.fromEntries(Object.entries(blocks).map(([k, v]) => [k, { props: v, description: k }])),
  },
  actions: {},
})

import { MarkdownText } from './Markdown.jsx'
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
const { registry } = defineRegistry(catalog, {
  components: {
    Report: ({ props, children }) => (
      <div className="report">
        <h3>{props.title}</h3>
        {children}
        {props.source && <small>{props.source}</small>}
      </div>
    ),
    text: ({ props }) => <MarkdownText text={props.body} />,
    metric: ({ props }) => (
      <div className="metric">
        <small>{props.label}</small>
        <strong>{props.value}</strong>
        {props.note && <small>{props.note}</small>}
      </div>
    ),
    chart: Plot,
    table: ({ props }) => (
      <div className="fs-scroll-table">
        <table>
          <thead>
            <tr>
              {props.columns.map((c, i) => (
                <th key={i}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {props.rows.map((r, i) => (
              <tr key={i}>
                {r.map((v, j) => (
                  <td key={j}>{String(v ?? '—')}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ),
  },
})
export const Report = React.memo(function Report({ spec, id }) {
  const checked = catalog.validate(spec)
  if (!checked.success) return <p className="warn">无法打开此图表，请重新生成。</p>
  return (
    <div data-report-id={id}>
      <JSONUIProvider registry={registry}>
        <Renderer spec={checked.data} registry={registry} />
      </JSONUIProvider>
    </div>
  )
})
