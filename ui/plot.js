import { compile } from 'vega-lite'
import { View, parse, Warn } from 'vega'
import { expressionInterpreter } from 'vega-interpreter'
import { checkedChart } from '../core/visual.js'
// Render in a detached canvas with interpreted expressions and no external resources.
export async function plot(spec, width = 600) {
  const s = checkedChart(spec)
  const vl = {
    ...s,
    width: Math.max(215, Math.min(width, 1152)),
    height: typeof s.height === 'number' ? Math.min(460, Math.max(s.height, 140)) : 238,
    autosize: { type: 'fit', contains: 'padding', resize: false },
    background: 'white',
    config: {
      font: '"Segoe UI","Microsoft YaHei",sans-serif',
      view: { stroke: null },
      axis: {
        gridColor: '#edf0f4',
        labelColor: '#526579',
        titleColor: '#425368',
        labelFontSize: 11,
        titleFontSize: 12,
        domainColor: '#cbd6e3',
        tickColor: '#cbd6e3',
        labelLimit: 110,
      },
      range: { category: ['#386ad9', '#00a08e', '#efad4a', '#855cc2', '#df6a75'] },
      mark: { color: '#346adc' },
      title: { anchor: 'start', offset: 14, fontSize: 14, color: '#192f4d' },
    },
  }
  const { spec: compiled } = compile(vl)
  const runtime = parse(compiled, null, { ast: true })
  const deny = () => Promise.reject(new Error('禁止图表访问外部资源。'))
  const view = new View(runtime, {
    expr: expressionInterpreter,
    loader: { load: deny, sanitize: deny },
    renderer: 'none',
    logLevel: Warn,
  })
  try {
    await view.runAsync()
    if (view.width() > 1600 || view.height() > 1000) throw Error('图表过大。')
    const canvas = await view.toCanvas(1.75)
    return canvas.toDataURL('image/png')
  } finally {
    view.finalize()
  }
}
