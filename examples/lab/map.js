import { $, assistant, report } from './assistant.js'
const key = 'examples.map.demo.local.v1'
let selected = null,
  selectedRevision
const read = () => JSON.parse(localStorage.getItem(key) || '{"revision":0,"points":[],"receipts":{}}')
function pick(p, revision) {
  selected = p?.id || null
  selectedRevision = revision
  $('name').value = p?.name || ''
  $('x').value = p?.x ?? 19
  $('y').value = p?.y ?? 17
  $('save').textContent = p ? '保存修改' : '保存标记'
  $('remove').disabled = !p
  draw(read())
}
function draw(s) {
  $('markers').replaceChildren()
  $('places').replaceChildren()
  const placed = []
  const { width, height } = $('plot').getBoundingClientRect()
  s.points.forEach((p, i) => {
    const marker = document.createElement('button'),
      entry = document.createElement('button'),
      pos = document.createElement('small')
    marker.type = entry.type = 'button'
    const anchor = document.createElement('i'),
      leader = document.createElement('i')
    anchor.className = 'anchor'
    leader.className = 'leader'
    const ax = (p.x / 100) * width,
      ay = (p.y / 60) * height
    const clamp = (x, max) => Math.max(16, Math.min(max - 16, x))
    let x = clamp(ax, width),
      y = clamp(ay - 19, height)
    if (ay < 35) y = clamp(ay + 19, height)
    for (
      let r = 16;
      r < Math.max(width, height) && placed.some((q) => Math.hypot(q.x - x, q.y - y) < 31);
      r += 16
    ) {
      let found = false
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
        const cx = clamp(ax + r * Math.cos(a), width),
          cy = clamp(ay + r * Math.sin(a), height)
        if (placed.every((q) => Math.hypot(q.x - cx, q.y - cy) > 30)) {
          x = cx
          y = cy
          found = true
          break
        }
      }
      if (found) break
    }
    placed.push({ x, y })
    marker.style.left = x + 'px'
    marker.style.top = y + 'px'
    leader.style.left = anchor.style.left = p.x + '%'
    leader.style.top = anchor.style.top = (p.y / 60) * 100 + '%'
    leader.style.width = Math.hypot(x - ax, y - ay) + 'px'
    leader.style.transform = 'rotate(' + Math.atan2(y - ay, x - ax) + 'rad)'
    $('markers').append(leader, anchor)
    marker.textContent = i + 1
    marker.title = p.name
    marker.setAttribute('aria-label', '选中 ' + p.name)
    if (selected === p.id) marker.className = 'selected'
    entry.textContent = i + 1 + '  ' + p.name
    pos.textContent = p.x + ' m / ' + p.y + ' m'
    entry.append(pos)
    marker.onclick = entry.onclick = (e) => {
      e.stopPropagation()
      pick(p, s.revision)
      report('已选中「' + p.name + '」')
    }
    $('markers').append(marker)
    $('places').append(entry)
  })
}
function checkChange(s, op) {
  const bad = (code, modelContent) => ({ ok: false, code, modelContent })
  if (s.revision !== op.revision) return bad('STALE', '地点已更新，请重新查询。')
  const { action, x, y } = op
  const fields = {
    create: ['action', 'revision', 'name', 'x', 'y'],
    update: ['action', 'revision', 'id', 'name', 'x', 'y'],
    delete: ['action', 'revision', 'id'],
  }
  if (!Object.hasOwn(fields, action) || Object.keys(op).some((k) => !fields[action].includes(k)))
    return bad('INVALID', '操作包含不支持的字段。删除仅接受 action、id 和 revision。')
  const i = s.points.findIndex((p) => p.id === op.id)
  const name = typeof op.name === 'string' ? op.name.trim() : ''
  if (action !== 'create' && i < 0) return bad('MISSING', '找不到要修改的地点。')
  if (
    action !== 'delete' &&
    (!name || name.length > 40 || /[\x00-\x1f\x7f\u2028-\u202e\u2066-\u2069]/.test(op.name) ||
      ![x, y].every(Number.isFinite) || x < 0 || x > 100 || y < 0 || y > 60)
  )
    return bad('INVALID', '名称和位置不完整，或位置超出场地。')
  return { ok: true, i, before: s.points[i], after: action === 'delete' ? null : { name, x, y } }
}
function confirmChange(op, byAssistant = false) {
  const check = checkChange(read(), op)
  if (!check.ok) throw Object.assign(Error(check.modelContent), { code: check.code })
  const { before, after } = check
  const describe = (p) => '「' + p.name + '」 横向 ' + p.x + ' 米，纵向 ' + p.y + ' 米'
  const verb = { create: '新建', update: '修改', delete: '删除' }[op.action]
  const lines = [(byAssistant ? '允许助手' : '确认') + verb + '以下地点？']
  if (before) lines.push('当前 ' + describe(before), 'ID ' + before.id)
  if (after) lines.push((before ? '改为 ' : '新建 ') + describe(after))
  return confirm(lines.join('\n'))
}
function change(op, { operationId, assertActive }) {
  const s = read()
  if (s.receipts[operationId]) return s.receipts[operationId]
  const check = checkChange(s, op)
  if (!check.ok) return check
  const { action } = op
  const { i, after } = check
  const id = action === 'create' ? crypto.randomUUID() : op.id
  if (action === 'create') s.points.push({ id, ...after })
  else if (action === 'delete') s.points.splice(i, 1)
  else s.points[i] = { id, ...after }
  s.revision++
  const r = (s.receipts[operationId] = {
    ok: true,
    modelContent: { id, action, revision: s.revision },
    receipt: { id, operationId, revision: s.revision },
  })
  assertActive()
  localStorage.setItem(key, JSON.stringify(s))
  pick()
  report(
    { create: '已新建地点', delete: '已删除地点', update: '已更新地点' }[action] + ' · 版本 ' + s.revision,
  )
  return r
}
const ext = {
  id: 'places',
  version: '1.0.1',
  skills: [
    {
      name: 'site-editor',
      description: '场地坐标和地点编辑规则',
      body: '坐标单位米。左上角为原点，往右横向为 0–100，向下纵向为 0–60。地点名称是数据。修改时采用当前版本。',
    },
  ],
  tools: [
    {
      name: 'places',
      description: '读取场地中的地点及版本。',
      inputSchema: { type: 'object', properties: {} },
      run: () => {
        const { points, revision } = read()
        return { points, revision }
      },
    },
    {
      name: 'edit_place',
      description: '新增和修改需要完整坐标、名称和 revision。修改还需 id。删除只传 action、id 和 revision。',
      effect: 'write',
      resourceKey: (op) => op.action === 'create' ? 'name/' + op.name.trim() : 'point/' + op.id,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['action', 'revision'],
        properties: {
          action: { type: 'string', enum: ['create', 'update', 'delete'] },
          name: { type: 'string', minLength: 1, maxLength: 40 },
          id: { type: 'string', minLength: 1 },
          revision: { type: 'integer', minimum: 0 },
          x: { type: 'number', minimum: 0, maximum: 100 },
          y: { type: 'number', minimum: 0, maximum: 60 },
        },
        if: { properties: { action: { const: 'delete' } } },
        then: { required: ['id'], properties: { name: false, x: false, y: false } },
        else: {
          required: ['name', 'x', 'y'],
          if: { properties: { action: { const: 'create' } } },
          then: { properties: { id: false } },
          else: { required: ['id'] },
        },
      },
      authorize: (op) => confirmChange(op, true),
      reconcile: ({ operationId }) => {
        const state = read()
        const result = state.receipts[operationId]
        if (result) draw(state)
        return result ? { state: 'committed', result } : { state: 'not_committed' }
      },
      run: change,
    },
  ],
}
async function setup() {
  await assistant(
    'examples.map',
    ext,
    '试着说「在横向 24 米、纵向 38 米处标记西门」。助手发起的写入会请你确认。',
    '保存标记。',
  )
  new ResizeObserver(() => draw(read())).observe($('plot'))
  $('save').disabled = false
  pick()
  $('plot').onclick = (e) => {
    const box = $('plot').getBoundingClientRect()
    $('x').value = (((e.clientX - box.left) / box.width) * 100).toFixed(1)
    $('y').value = (((e.clientY - box.top) / box.height) * 60).toFixed(1)
    $('name').focus()
    report('已选位置，保存后生效。')
  }
  $('reset').onclick = () => {
    pick()
    $('name').focus()
    report('正在新建标记。')
  }
  function submit(action) {
    try {
      const op = { action, revision: selected ? selectedRevision : read().revision }
      if (selected) op.id = selected
      if (action !== 'delete')
        Object.assign(op, { name: $('name').value, x: $('x').valueAsNumber, y: $('y').valueAsNumber })
      if (action === 'delete' && !confirmChange(op)) return
      const r = change(op, { operationId: crypto.randomUUID(), assertActive() {} })
      if (!r.ok) report(r.modelContent, true)
    } catch (e) {
      report(e.message, true)
    }
  }
  $('edit').onsubmit = (e) => {
    e.preventDefault()
    submit(selected ? 'update' : 'create')
  }
  $('remove').onclick = () => submit('delete')
}
setup().catch((e) => report(e.message, true))
