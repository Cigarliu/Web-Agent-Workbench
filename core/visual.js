import { z } from 'zod'
const scalar = z.union([z.string().max(2048), z.number().finite(), z.boolean(), z.null()])
export const specSchema = z.record(z.string(), z.unknown())
export const blocks = {
  text: z.object({ type: z.literal('text'), body: z.string().max(8192) }),
  metric: z.object({
    type: z.literal('metric'),
    label: z.string().max(100),
    value: z.union([z.string().max(120), z.number().finite()]),
    note: z.string().max(300).optional(),
  }),
  table: z.object({
    type: z.literal('table'),
    columns: z.array(z.string()).min(1).max(30),
    rows: z.array(z.array(scalar).max(30)).max(500),
  }),
  chart: z.object({
    type: z.literal('chart'),
    spec: specSchema.describe(
      'Vega-Lite spec with inline data.values, mark or layer, and encoding. No links, expressions, transforms or external sources.',
    ),
  }),
}
export const reportSchema = z.object({
  title: z.string().min(1).max(140),
  source: z.string().max(160).optional(),
  blocks: z
    .array(z.discriminatedUnion('type', Object.values(blocks)))
    .min(1)
    .max(32),
})
const forbidden = new Set([
  'url',
  'href',
  'expr',
  'signal',
  'calculate',
  'transform',
  'filter',
  'test',
  'params',
  'events',
  'on',
  'usermeta',
  '__proto__',
  'constructor',
  'prototype',
  'datasets',
  'lookup',
  'image',
  'labelExpr',
  'condition',
  'init',
  'formatType',
  'domainRaw',
  'bind',
  'repeat',
  'facet',
  'config',
  'scaleExpr',
])
const marks = new Set([
  'bar',
  'line',
  'point',
  'circle',
  'square',
  'rect',
  'text',
  'rule',
  'tick',
  'arc',
  'area',
  'trail',
  'boxplot',
  'errorbar',
  'errorband',
])
function inspect(obj, depth = 0) {
  if (depth > 13) throw Error('图表嵌套过深。')
  if (!obj || typeof obj !== 'object') return
  for (const [k, v] of Object.entries(obj)) {
    if (forbidden.has(k) || k.includes(':') || k.startsWith('$'))
      throw Error('请改用内联数据和静态编码，不支持 ' + k)
    if (k === 'mark' && !marks.has(typeof v === 'string' ? v : v?.type)) throw Error('不支持该图元。')
    if (
      ['step', 'tickCount', 'maxbins', 'width', 'height', 'columns'].includes(k) &&
      typeof v === 'number' &&
      (!Number.isFinite(v) || v < 1 || v > 1024)
    )
      throw Error('图表尺寸异常。')
    if (
      ['field', 'as'].includes(k) &&
      typeof v === 'string' &&
      /(?:__proto__|constructor|prototype)/i.test(v)
    )
      throw Error('无效的字段。')
    inspect(v, depth + 1)
  }
}
export function checkedChart(spec) {
  const s = structuredClone(spec)
  delete s.$schema
  if (JSON.stringify(s).length > 200000) throw Error('图表过大，请先聚合或抽样。')
  const rows = s.data?.values
  if (!Array.isArray(rows) || !rows.length || rows.length > 2000)
    throw Error('图表需要 1 至 2000 行 data.values 内联数据。')
  // Inline JSON is already parsed. An explicit plain JSON encoding is redundant.
  const format = s.data.format
  if (format === 'json' || (format?.type === 'json' && Object.keys(format).length === 1)) delete s.data.format
  if (Object.keys(s.data).length !== 1)
    throw Error('data 中只接受内联 data.values。请移除额外的数据源与格式参数。')
  if (!s.mark && (!Array.isArray(s.layer) || !s.layer.length || s.layer.length > 12))
    throw Error('请指定 mark 或 layer。')
  for (const name of Object.keys(s))
    if (
      ![
        'data',
        'mark',
        'title',
        'description',
        'encoding',
        'layer',
        'width',
        'height',
        'padding',
        'background',
        'resolve',
        'projection',
      ].includes(name)
    )
      throw Error('不支持属性 ' + name)
  if (s.layer?.some((l) => !l.mark || l.layer || l.data || l.spec))
    throw Error('各图层共享顶层 data，并须提供 mark。')
  inspect(s)
  for (const row of rows)
    if (
      !row ||
      Array.isArray(row) ||
      typeof row !== 'object' ||
      Object.values(row).some((v) => v !== null && typeof v === 'object')
    )
      throw Error('请使用扁平的数据行。')
  return s
}
// Public report DTO. Restore old persisted reports at this single compatibility boundary.
export function readReport(input) {
  const root = input?.elements?.root
  if (root?.type === 'Report' && Array.isArray(root.children) && root.children.length <= 32) {
    input = {
      title: root.props.title,
      source: root.props.source,
      blocks: root.children.map((id) => {
        if (!Object.hasOwn(input.elements, id)) throw Error('缺少报告内容。')
        const part = input.elements[id]
        return { ...part.props, type: part.type }
      }),
    }
  }
  const report = reportSchema.parse(input)
  for (const part of report.blocks) {
    if (part.type === 'chart') part.spec = checkedChart(part.spec)
    if (part.type === 'table' && part.rows.some((row) => row.length !== part.columns.length))
      throw Error('每行数据需与列数一致。')
  }
  return report
}
