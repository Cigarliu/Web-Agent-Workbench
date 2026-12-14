import { $, assistant, report } from '../assistant.js'
import { connect, extension } from './bridge.js'
const url = new URL(location.href)
const modules = {
  warehouse: () => import('./warehouse.js'),
  press: () => import('./press.js'),
  theatre: () => import('./theatre.js'),
}
const id = url.searchParams.get('app') || 'warehouse'
if (!Object.hasOwn(modules, id)) {
  $('heading').textContent = '找不到这个应用'
  $('intro').textContent = '请从顶部选择需要的应用。'
  throw Error('未知的演示应用。')
}
const { product } = await modules[id]()
const workspace = url.searchParams.get('book') || 'demo'
if (!/^[\w-]{1,64}$/.test(workspace)) throw Error('账本编号无效。')
const role = product.roles?.includes(url.searchParams.get('role'))
  ? url.searchParams.get('role')
  : product.roles?.[0] || 'operator'
const roleTitle = { editor: '编辑', reviewer: '复核员', operator: '操作员' }[role]
const host = connect(id, workspace, role)
const channel = new BroadcastChannel('demo/' + id + '/' + workspace)
const connection = 'demo.offline/' + id + '/' + workspace
const node = (tag, text) => {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
const errors = (e) => report(e.message, true)
sessionStorage.setItem('lab.active.' + id, workspace)
sessionStorage.setItem('lab.identity.' + id, role)
for (const name of Object.keys(modules)) {
  const link = document.querySelector('a[href="?app=' + name + '"]')
  if (name === id) link.setAttribute('aria-current', 'page')
  const previous = sessionStorage.getItem('lab.active.' + name)
  const actor = sessionStorage.getItem('lab.identity.' + name)
  if (previous)
    link.href =
      '?app=' +
      name +
      '&book=' +
      encodeURIComponent(previous) +
      (name === 'press' && actor === 'reviewer' ? '&role=reviewer' : '')
}
document.documentElement.style.setProperty('--accent', product.color)
document.title = product.title + ' · 应用实验室'
$('heading').textContent = product.title
$('intro').textContent = product.hint
$('label').textContent = product.label + '  /  ' + roleTitle
$('change').textContent = { warehouse: '更新北仓运费', theatre: '快进 11 分钟', press: '切换数据源' }[id]
$('online').hidden = !sessionStorage.getItem(connection)
$('online').onclick = () => {
  sessionStorage.removeItem(connection)
  $('online').hidden = true
  report('服务已恢复，可以核对待确认的操作。')
}
const go = async (k, v) => {
  if (agent) await agent.commit()
  url.searchParams.set(k, v)
  location.href = url.href
}
$('fresh').onclick = () => go('book', crypto.randomUUID().slice(0, 10)).catch(errors)
if (product.roles) {
  $('switch').hidden = false
  $('switch').textContent = role === 'editor' ? '切换为复核员' : '切换为编辑'
  $('switch').onclick = () => go('role', role === 'editor' ? 'reviewer' : 'editor').catch(errors)
}
let rendered = 0
async function refresh() {
  const { data, events, version, allow } = await host.call({ type: 'read' })
  if (version < rendered) return
  rendered = version
  $('version').textContent =
    workspace + (data.current ? ' · 清单 ' + data.current : '') + ' · 版本 ' + version
  $('version').dataset.version = String(version)
  $('grant').textContent = allow ? '撤销写入权限' : '恢复写入权限'
  const { metrics, head, rows, seats, cards } = product.summary(data)
  $('indicators').replaceChildren(
    ...metrics.map(([k, v]) => {
      const e = node('section', k)
      e.append(node('b', v))
      return e
    }),
  )
  $('view').replaceChildren()
  if (rows) {
    const table = document.createElement('table')
    for (const [i, row] of [head, ...rows].entries()) {
      const tr = table.insertRow()
      for (const col of row) tr.append(node(i ? 'td' : 'th', col))
    }
    $('view').append(table)
  }
  if (seats) {
    $('view').append(node('small', '舞台方向 ↑　深色已占用　划线不可售'))
    for (const row of seats) {
      const line = node('div', '')
      line.className = 'row'
      for (const { no, state } of row) {
        const seat = node('span', no)
        seat.className = state
        seat.title = no + ' · ' + { blocked: '不可售', free: '可用', taken: '已占用' }[state]
        line.append(seat)
      }
      $('view').append(line)
    }
  }
  $('items').replaceChildren(
    ...cards.map(([a, b]) => {
      const row = node('div', '')
      row.append(node('strong', a), node('span', b))
      return row
    }),
  )
  $('events').replaceChildren(
    ...events
      .toReversed()
      .map((e) => node('li', 'v' + e.at + ' · ' + e.role + ' · ' + e.name + ' ' + e.detail)),
  )
  $('audit').querySelector('summary').textContent = '操作记录 · ' + events.length
}
channel.onmessage = () => refresh().catch(errors)
async function update() {
  channel.postMessage('updated')
  await refresh()
}
for (const op of ['change', 'grant'])
  $(op).onclick = () => host.call({ type: 'control', op }).then(update).catch(errors)
$('refresh').onclick = () => refresh().catch(errors)
const captions = {
  batch: '调拨单',
  north: '北仓',
  south: '南仓',
  east: id === 'press' ? '东区' : '东仓',
  west: '西区',
  order: '订单',
  first: '起始座号',
  count: id === 'press' ? '有效笔数' : '人数',
  row: '排',
  report: '报告',
  source: '清单',
  decision: '决定',
  version: '数据版本',
}
const describe = (args) =>
  Object.entries(args)
    .map(([k, v]) => (captions[k] || k) + ' ' + ({ approve: '通过', reject: '驳回' }[v] || v))
    .join('，')
const ui = {
  confirm: (description, args) => confirm('确认本次更改？\n' + description + '\n' + describe(args)),
  takeFault() {
    const mode = $('fault').value
    $('fault').value = 'none'
    return mode
  },
  disconnect() {
    sessionStorage.setItem(connection, '1')
    $('online').hidden = false
  },
  online: () => !sessionStorage.getItem(connection),
  refresh: update,
}
await refresh()
const messages = {
  INVALID_STAGE: '调拨单已进入其他阶段，未重复操作。',
  DUPLICATE: '编号已使用，请查看已有记录。',
  ROW_END: '选择的座位跨排，请重新选座。',
  SEATS_TAKEN: '座位有冲突，原订单保持不变。',
  STALE_TICKET: '保留已过期或票务状态已变化，请重新查看订单。',
  QUANTITY: '数量与原订单不符，请核对后再操作。',
  UNCHANGED: '选择的座位和原座位相同。',
  RECALCULATE: '数据与原清单不符，请核对重复行、作废行和笔数。',
  STALE_SOURCE: '清单已换版，需要重新计算和审核。',
  STAGE: '当前报告的审核或发布状态不允许这一操作。',
  LIMIT: '可用库存不足，无法动用保底库存。',
}
export let agent
try {
  agent = await assistant(
    { applicationId: 'lab-' + id, workspaceId: workspace, userId: role },
    extension(product, host, ui),
    '当前身份为' + roleTitle + '。写入前会请你确认，账本显示实际结果。',
    undefined,
    messages,
  )
} catch (e) {
  report(
    e.code === 'WORKSPACE_BUSY'
      ? '账本在另一页打开。此页只读，可另开空白账本。'
      : '加载助手失败，请检查存储权限后重试。',
    true,
  )
}
$('fresh').disabled = false
if (agent) {
  for (const name of ['use', 'switch', 'change', 'grant', 'fault', 'online', 'refresh'])
    $(name).disabled = false
  $('use').onclick = () => {
    const input = $('question')
    const next =
      product.id === 'press' && role === 'reviewer'
        ? '检查 R1，核对正确后批准这份草稿，先不发布。'
        : product.demo
    input.setRangeText(next, input.selectionStart, input.selectionEnd, 'end')
    agent.draft(input.value)
    input.focus()
    input.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
  agent.subscribe(() => {
    const busy = agent.getState().phase !== 'ready'
    for (const name of ['switch', 'fresh', 'use']) $(name).disabled = busy
  })
}
window.addEventListener(
  'pagehide',
  () => {
    host.close()
    channel.close()
  },
  { once: true },
)
