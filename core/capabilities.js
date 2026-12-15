import { pinUI, prepareUI } from './surfaces.js'
import { extensionTools } from './extensions.js'
import { validateModules, composePrompt } from './prompts.js'

const valid = /^[a-z][a-z0-9_-]{0,63}$/
const utf8 = new TextEncoder()
export function failure(code, message, extra = {}) {
  return Object.assign(Error(message), { code, ...extra })
}
function check(condition, message) {
  if (!condition) throw failure('INVALID_EXTENSION', message)
}
export function pinTool(t, owner = 'host', version = '1') {
  check(t && typeof t.run === 'function' && typeof t.description === 'string', '需要工具描述和实现。')
  check(t.authorize === undefined || typeof t.authorize === 'function', '无效的工具授权函数。')
  check(t.reconcile === undefined || typeof t.reconcile === 'function', '无效的回执查询函数。')
  check(t.effect === undefined || ['read', 'write'].includes(t.effect), '工具需声明 read 或 write。')
  for (const key of ['resourceKey', 'idempotencyKey'])
    check(
      t[key] === undefined || (t.effect === 'write' && typeof t[key] === 'function'),
      key + ' 需要写工具的键函数。',
    )
  return Object.freeze({
    name: t.name,
    owner,
    version: String(t.version ?? version),
    description: t.description,
    run: t.run,
    reconcile: t.reconcile,
    authorize: t.authorize,
    resourceKey: t.resourceKey,
    idempotencyKey: t.idempotencyKey,
    structured: !!t.structured,
    network: !!t.network,
    effect: t.effect || 'read',
    inputSchema: structuredClone(t.inputSchema),
  })
}
export function pinPackage(p) {
  check(valid.test(p?.id || '') && typeof p.id === 'string', '扩展 ID 格式不正确。')
  check(typeof p.version === 'string' && !!p.version.trim() && p.version.length <= 80, '请提供扩展版本。')
  const requires = structuredClone(p.requires ?? {})
  check(requires && typeof requires === 'object' && !Array.isArray(requires), '扩展依赖必须是版本映射。')
  const tools = (p.tools ?? []).map((t) => pinTool(t, p.id, p.version))
  const skills = structuredClone(p.skills ?? []).map((s) => {
    check(
      typeof s.name === 'string' &&
        s.name.length <= 48 &&
        valid.test(s.name) &&
        typeof s.description === 'string' &&
        s.description.trim() &&
        s.description.length <= 350 &&
        !/[\r\n\0]/.test(s.description) &&
        typeof s.body === 'string' &&
        s.body.trim() &&
        !s.body.includes('\0'),
      '请提供有效的 Skill 名称、描述和正文。',
    )
    const files = Object.entries(s.files || {})
    for (const [path, content] of files)
      check(
        path.length < 300 &&
          path !== 'SKILL.md' &&
          path.split('/').every((seg) => /^[\p{L}\p{N}_.-]+$/u.test(seg) && seg !== '.' && seg !== '..') &&
          (typeof content === 'string' || content instanceof Uint8Array),
        '无效的技能资源。',
      )
    const skill = { owner: p.id, name: s.name, description: s.description.trim(), body: s.body, files }
    if (s.tools !== undefined) {
      check(
        Array.isArray(s.tools) &&
          s.tools.length <= tools.length &&
          new Set(s.tools).size === s.tools.length &&
          Array.from(s.tools).every((name) => typeof name === 'string' && tools.some((t) => t.name === name)),
        '技能 ' + s.name + ' 只能关联本扩展内的工具名，且不可重复。',
      )
      if (s.tools.length) skill.tools = s.tools
    }
    return skill
  })
  return {
    id: p.id,
    version: p.version,
    requires,
    tools,
    skills,
    ui: pinUI(p.ui),
    prompts: validateModules(p.prompts ?? []),
    mcp: structuredClone(p.mcp ?? []),
    servers: [],
    keys: [],
    token: crypto.randomUUID(),
  }
}
function dependencies(packages) {
  const visited = new Set(),
    stack = new Set()
  function visit(p) {
    if (visited.has(p.id)) return
    check(!stack.has(p.id), '扩展之间存在循环依赖。')
    stack.add(p.id)
    for (const [id, version] of Object.entries(p.requires)) {
      const dep = packages.get(id)
      check(
        dep && (version === '*' || dep.version === version),
        '缺少扩展依赖或版本不一致。' + id + '@' + version,
      )
      visit(dep)
    }
    stack.delete(p.id)
    visited.add(p.id)
  }
  for (const p of packages.values()) visit(p)
  return [...visited].map((id) => packages.get(id))
}
export function assemble(
  w,
  { packages = w.packages, modules = w.modules, servers = w.servers, keys = w.keys } = {},
) {
  const items = dependencies(packages)
  const ui = prepareUI(items, w.ui, w.caps?.ui)
  const tools = [
    ...w.options.tools,
    ...items.flatMap((p) => p.tools),
    ...(ui?.tools || []).map((t) => pinTool(t, ui.owner, ui.version)),
  ]
  const skills = items.flatMap((p) => p.skills)
  const skillTools = new Map()
  for (const s of skills)
    for (const tool of s.tools ?? []) {
      if (!skillTools.has(tool)) skillTools.set(tool, [])
      skillTools.get(tool).push(s.name)
    }
  const all = servers.concat(items.flatMap((p) => p.servers))
  const activeKeys = new Map([...keys, ...items.flatMap((p) => p.keys)])
  const prompts = validateModules([...modules, ...items.flatMap((p) => p.prompts)])
  check(new Set(all.map((s) => s.id)).size === all.length, '重复的 MCP 服务 ID。')
  check(
    skills.length <= 256 && new Set(skills.map((s) => s.name)).size === skills.length,
    '技能名称重复或超出容量。',
  )
  let bytes = 0,
    files = 0
  for (const s of skills) {
    bytes += utf8.encode(s.body).length
    for (const [, v] of s.files) {
      bytes += typeof v === 'string' ? utf8.encode(v).length : v.byteLength
      files++
    }
  }
  check(files <= 4000 && bytes <= 16 * 1024 * 1024, '技能资源超出容量。')
  composePrompt(prompts, w.network, w.profile.instructions, Object.keys(w.routes), skillTools)
  extensionTools(all, null, tools)
  return {
    ui,
    packages: new Map(items.map((p) => [p.id, p])),
    tools,
    skills,
    skillTools,
    all,
    keys: activeKeys,
    prompts,
    servers: all.filter((s) => !s.needsKey || activeKeys.has(s.id)),
  }
}
export function describe(c) {
  return {
    ...(c.ui ? { ui: c.ui.manifest } : {}),
    packages: [...c.packages.values()].map((p) => ({ id: p.id, version: p.version, requires: p.requires })),
    tools: c.tools.map(({ name, owner, version, effect }) => ({ name, owner, version, effect })),
    skills: c.skills.map(({ name, description, owner, tools }) => ({
      name,
      description,
      owner,
      ...(tools ? { tools: [...tools] } : {}),
    })),
    servers: c.all.map((s) => ({
      id: s.id,
      enabled: s.enabled,
      locked: (s.needsKey && !c.keys.has(s.id)) || false,
      tools: s.tools.map((t) => t.name),
    })),
    prompts: c.prompts.filter((p) => p.enabled).map((p) => p.id),
  }
}
export async function fingerprint(c) {
  const manifest = {
    ...describe(c),
    toolSchemas: c.tools.map((t) => [t.description, t.inputSchema, t.structured]),
    source: await Promise.all(
      c.skills.map(async (s) => ({
        ...s,
        files: await Promise.all(s.files.map(async ([k, v]) => [k, typeof v, await hash(v)])),
      })),
    ),
    modules: c.prompts,
    services: c.all,
  }
  return hash(JSON.stringify(manifest))
}
export async function hash(value) {
  const h = await crypto.subtle.digest('SHA-256', typeof value === 'string' ? utf8.encode(value) : value)
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('')
}
