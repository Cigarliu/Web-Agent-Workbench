import { createAgent } from './sdk/index.js'
import { a2ui, defineComponent, React, z } from './sdk/ui/index.js'
const h = React.createElement
const colors = { 海蓝: '#1d53a6', 松绿: '#12665a', 朱红: '#ac3e30' }
const defaults = { title: '沿岸手记', count: 120, thick: true, color: '海蓝' }
const cover = defineComponent({
  name: 'Cover',
  usage: 'title: booklet title, color: 海蓝, 松绿 or 朱红',
  schema: z.object({ title: z.string().max(32), color: z.enum(Object.keys(colors)) }),
  render: ({ props: p }) =>
    h(
      'div',
      { className: 'desk' },
      h(
        'div',
        { className: 'cover', style: { backgroundColor: colors[p.color] } },
        h('span', null, 'FIELD NOTES   /   VOL. 01'),
        h('div', null, h('b', null, p.title)),
        h('span', null, 'A5    |    STUDIO PRESS'),
      ),
    ),
})
const status = document.querySelector('#status')
const agent = await createAgent({
  applicationId: 'press-demo',
  extensions: [
    a2ui({
      slots: ['conversation', 'workspace'],
      onAction: async ({ context }) => {
        await show({ ...context, title: context.title.trim().slice(0, 32) || '未命名小册子' })
      },
    }),
    { id: 'press', version: '1', requires: { a2ui: '*' }, ui: { components: [cover] } },
  ],
}).catch((e) => {
  status.textContent = e.message
  return null
})
export { agent }
const bind = (key) => ({ '@path': '/' + key })
function put(surfaceId, slot, title, components, data = {}) {
  const revision = agent.ui.inspect(surfaceId)?.revision
  agent.ui.publish({ surfaceId, revision, replace: true, title, slot, components, data })
}
async function show({ title, count, thick, color }) {
  const cost = count * (thick ? 5 : 4)
  put('sample', 'workspace', '封面预览', [
    { id: 'root', component: 'Column', children: ['sheet', 'stats'] },
    { id: 'sheet', component: 'Cover', title, color },
    { id: 'stats', component: 'Row', children: ['num', 'paper', 'price'] },
    { id: 'num', component: 'Metric', label: '数量', value: count + ' 本' },
    { id: 'paper', component: 'Metric', label: '封面用纸', value: thick ? '250 g' : '180 g' },
    { id: 'price', component: 'Metric', label: '预估总价', value: '¥' + cost.toLocaleString('zh-CN') },
  ])
  const names = Object.keys(colors)
  const ids = names.map((_, i) => 'ink' + i)
  put(
    'editor',
    'conversation',
    '调整样稿',
    [
      { id: 'root', component: 'Column', children: ['name', 'number', 'paper', 'note', 'inks'] },
      { id: 'name', component: 'TextField', label: '封面标题', value: bind('title') },
      {
        id: 'number',
        component: 'Slider',
        label: '印刷数量（本）',
        min: 20,
        max: 500,
        step: 10,
        value: bind('count'),
      },
      { id: 'paper', component: 'CheckBox', label: '使用加厚封面，每本增加 1 元', value: bind('thick') },
      { id: 'note', component: 'Text', text: '选择颜色并应用本次调整' },
      { id: 'inks', component: 'Row', children: ids },
      ...names.map((ink, i) => ({
        id: ids[i],
        component: 'Button',
        label: ink,
        variant: color === ink ? 'primary' : 'secondary',
        action: {
          event: {
            name: 'apply',
            context: { color: ink, title: bind('title'), count: bind('count'), thick: bind('thick') },
          },
        },
      })),
    ],
    { title, count, thick },
  )
  await agent.commit()
  describe()
}
function describe() {
  const spec = agent.ui.inspect('sample')
  status.textContent =
    '已应用第 ' + spec.revision + ' 版 · ' + spec.components.find((c) => c.id === 'sheet').color + '封面'
}
if (agent) {
  agent.ui.mount({ conversation: '#editor', workspace: '#preview' })
  document.querySelector('#reset').onclick = () => show(defaults)
  if (!agent.ui.inspect('editor') || !agent.ui.inspect('sample') || agent.ui.inspect('editor').submitted)
    await show(defaults)
  else describe()
}
