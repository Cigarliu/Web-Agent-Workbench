import { checkedChart } from '../core/visual.js'
const id = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
const safe = (k) => typeof k === 'string' && !['constructor', '__proto__', 'prototype'].includes(k)
const isId = (k) => safe(k) && id.test(k)
const object = (x) => !!x && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype
const scalar = (x) =>
  x === null || typeof x === 'boolean' || (typeof x === 'string' && x.length <= 8192) || Number.isFinite(x)
export function check(ok, message, code = 'INVALID_SURFACE') {
  if (!ok) throw Object.assign(new Error(message), { code })
}
const keys = (obj, allowed) =>
  check(object(obj) && Object.keys(obj).every((k) => allowed.includes(k)), '字段不完整或包含未声明的属性。')
const pathKey = (value) =>
  object(value) &&
  Object.keys(value).length === 1 &&
  typeof value['@path'] === 'string' &&
  value['@path'].startsWith('/')
    ? value['@path'].slice(1)
    : null
function scan(value, data, depth = 0) {
  check(depth < 23, '界面数据嵌套过深。')
  if (scalar(value)) return
  check(Array.isArray(value) || object(value), '界面仅支持 JSON 数据和不超过 8192 字的文本。')
  const key = pathKey(value)
  if (key !== null) {
    check(isId(key) && Object.hasOwn(data, key), '绑定应引用 data 中已声明的顶层字段。')
    return
  }
  for (const [k, v] of Object.entries(value)) {
    check(safe(k) && !k.startsWith('@') && !k.startsWith('$'), '不支持的指令或属性 ' + k)
    scan(v, data, depth + 1)
  }
}
export function checkSlots(slots) {
  check(
    Array.isArray(slots) &&
      slots.length &&
      slots.every((k) => isId(k) && /^[a-z][a-z0-9_-]{0,39}$/.test(k)) &&
      new Set(slots).size === slots.length,
    '请使用不同的挂载位置名称。',
  )
}
const inputTypes = { TextField: 'string', Slider: 'number', CheckBox: 'boolean' }
export function validateSurface(s, slots, defs) {
  check(
    isId(s.surfaceId) &&
      slots.includes(s.slot) &&
      typeof s.title === 'string' &&
      s.title.trim() &&
      s.title.length <= 140,
    '请检查 surfaceId、slot 和标题。',
  )
  check(
    Array.isArray(s.components) && s.components.length >= 1 && s.components.length <= 100,
    '一个界面需要 1 至 100 个组件。',
  )
  check(
    object(s.data) && Object.entries(s.data).every(([k, v]) => isId(k) && scalar(v)),
    'data 为平铺的键值对象。',
  )
  const map = new Map(),
    owners = {}
  for (const node of s.components) {
    check(
      object(node) && isId(node.id) && !node.id.includes('-') && !map.has(node.id),
      '组件 id 需唯一，以字母开头，只能包含英文字母、数字、下划线。请同步修改 children 引用。',
    )
    const { id, component, ...props } = node
    const def = defs.get(component)
    check(def, '请通过 ui_catalog 查看已安装的组件。')
    owners[def.owner] = def.version
    if (component === 'Chart') props.spec = checkedChart(props.spec)
    scan(props, s.data)
    const parsed = def.schema.safeParse(props)
    check(parsed.success, component + ' 属性不正确。' + def.usage)
    if (props.children !== undefined)
      check(Array.isArray(props.children) && props.children.every(isId), 'children 必须是组件 id 数组。')
    if (component === 'Table')
      check(
        props.rows.every((r) => r.length === props.columns.length),
        '表格列数不匹配。',
      )
    if (Object.hasOwn(inputTypes, component)) {
      const key = pathKey(props.value)
      check(
        key && typeof s.data[key] === inputTypes[component],
        '输入控件的 value 必须绑定同类型的 data 字段。',
      )
      if (component === 'Slider')
        check(
          props.max > props.min && props.min <= s.data[key] && s.data[key] <= props.max,
          '滑块范围或初始值无效。',
        )
    }
    if (component === 'Text' && pathKey(props.text))
      check(typeof s.data[pathKey(props.text)] === 'string', 'Text 需要字符串。')
    if (props.action !== undefined) {
      keys(props.action, ['event'])
      const a = props.action.event
      keys(a, ['name', 'context'])
      check(
        isId(a.name) &&
          object(a.context ?? {}) &&
          Object.entries(a.context ?? {}).every(([k, v]) => isId(k) && (scalar(v) || pathKey(v))),
        'action.event 需要 name，可附加平铺 context。',
      )
    }
    map.set(id, node)
  }
  const seen = new Set()
  function visit(id, depth) {
    check(depth <= 12, '组件嵌套不能超过 12 层。')
    check(!seen.has(id), '组件 ' + id + ' 被多次引用，请检查重复引用或循环。')
    check(map.has(id), '缺少组件 ' + id + '，请检查 children 引用。入口 id 必须为 root。')
    seen.add(id)
    for (const child of map.get(id).children || []) visit(child, depth + 1)
  }
  visit('root', 1)
  if (seen.size !== map.size) {
    const ids = [...map.keys()].filter((id) => !seen.has(id)).slice(0, 6)
    check(
      false,
      '未接入 root 的组件 ' +
        ids.join(', ') +
        '。保留时在父组件的 children 中引用。需要移除旧组件时，请用 replace:true 只提交新的完整树。',
    )
  }
  return owners
}
export function validateAction(s, a) {
  const c = s.components.find((n) => n.id === a.sourceComponentId)
  const event = c?.action?.event
  check(a.surfaceId === s.surfaceId && event && event.name === a.name, '按钮与当前界面不匹配。', 'UI_STALE')
  const context = a.context ?? {},
    expected = event.context ?? {}
  keys(context, Object.keys(expected))
  for (const [k, v] of Object.entries(expected)) {
    const value = context[k],
      key = pathKey(v)
    check(scalar(value) && (key ? typeof value === typeof s.data[key] : v === value), '交互数据已失效。')
    if (key)
      for (const node of s.components)
        if (node.component === 'Slider' && pathKey(node.value) === key)
          check(value >= node.min && value <= node.max, '数值超出范围。')
  }
  check(JSON.stringify(context).length <= 16384, '交互数据过长。')
  return {
    sessionId: s.sessionId,
    surfaceId: s.surfaceId,
    revision: s.revision,
    sourceComponentId: c.id,
    name: a.name,
    context,
    label: typeof c.label === 'string' ? c.label : a.name,
  }
}
export function makeCommands(bridge, slots, defs, delivery = 'agent', preflight = () => {}) {
  const accepted = new WeakSet()
  const validate = (s) => validateSurface(s, slots, defs)
  function accepts(s) {
    try {
      if (accepted.has(s)) return true
      if (s.delivery !== delivery) return false
      const owners = validate(s)
      preflight(s)
      const ok =
        typeof s.token === 'string' &&
        Number.isSafeInteger(s.revision) &&
        s.revision > 0 &&
        object(s.owners) &&
        Object.entries(owners).every(([k, v]) => s.owners[k] === v)
      if (ok) accepted.add(s)
      return ok
    } catch {
      return false
    }
  }
  function publish(input, ctx) {
    keys(input, ['surfaceId', 'slot', 'title', 'revision', 'components', 'data', 'replace'])
    const { surfaceId, revision, components = [], data = {}, replace = false } = input
    const prev = revision === undefined ? undefined : bridge.get(surfaceId)
    if (revision !== undefined)
      check(prev && prev.revision === revision, '界面版本已变，请调用 ui_inspect 读取最新版本。', 'UI_STALE')
    check(
      Array.isArray(components) &&
        components.length <= 100 &&
        object(data) &&
        typeof replace === 'boolean' &&
        new Set(components.map((n) => n?.id)).size === components.length,
      '组件 id 重复或数据类型不正确。',
    )
    const map = new Map(((!replace && prev?.components) || []).map((n) => [n.id, n]))
    for (const n of components) map.set(n.id, n)
    const s = {
      surfaceId,
      revision,
      delivery,
      slot: input.slot ?? prev?.slot ?? slots[0],
      title: input.title ?? prev?.title,
      components: [...map.values()],
      data: { ...(!replace && prev?.data), ...data },
    }
    s.owners = validate(s)
    preflight(s)
    return bridge.change(s, ctx)
  }
  function remove({ surfaceId, revision }, ctx) {
    const prev = bridge.get(surfaceId)
    check(prev && prev.revision === revision, '请先读取当前版本。', 'UI_STALE')
    return bridge.change({ surfaceId, revision, title: prev.title, slot: prev.slot, removed: true }, ctx)
  }
  function inspect({ surfaceId }) {
    if (!surfaceId) return bridge.list()
    const s = bridge.get(surfaceId)
    check(s, '界面不存在。', 'UI_MISSING')
    const { title, slot, revision, components, data, submitted } = s
    return { surfaceId, title, slot, revision, components, data, submitted }
  }
  return {
    publish,
    remove,
    inspect,
    accepts,
    validate: (s) => {
      check(accepts(s), 'A2UI 未能验证界面结构。')
    },
  }
}
