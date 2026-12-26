// Public browser SDK. Neither this module nor the engine imports a UI framework.
import { createSurfaceHost } from './surfaces.js'
import { checkOperation } from './effects.js'
import { workspaceScope } from './operations.js'
import { Workbench } from './workbench.js'
import { answerText, verificationOptions } from './verification.js'
import { partition } from './storage.js'
import { limits, normalize, discover, endpoint } from './provider.js'
import { composePrompt, defaultModules, validateModules } from './prompts.js'
import { definition, connectMCP, extensionTools, validateToolName } from './extensions.js'
import { networkOptions } from './network.js'
import { inspectFile } from './files.js'
import { makeRoutes } from './routes.js'
import { assemble, describe, failure, pinPackage, pinTool } from './capabilities.js'
export { limits, normalize, discover, endpoint, defaultModules, composePrompt, networkOptions, inspectFile }
export { size } from './files.js'
export { blocks, checkedChart, readReport } from './visual.js'
export { version, unkernelCommit } from './build.js'
export { fetchRoutes } from './vendor/fetch-routes.js'
const clone = structuredClone
export function environmentIssues() {
  const issues = []
  if (!globalThis.isSecureContext) issues.push('secureContext')
  if (!globalThis.crossOriginIsolated) issues.push('crossOriginIsolated')
  if (!globalThis.crypto?.randomUUID) issues.push('crypto.randomUUID')
  if (!globalThis.navigator?.locks?.request) issues.push('navigator.locks')
  if (!Promise.withResolvers) issues.push('Promise.withResolvers')
  if (!globalThis.indexedDB) issues.push('indexedDB')
  if (!globalThis.WebAssembly?.instantiate) issues.push('WebAssembly')
  if (!globalThis.Worker) issues.push('Worker')
  if (!globalThis.AbortSignal?.any || !globalThis.AbortSignal?.timeout) issues.push('AbortSignal')
  return issues
}
export function checkEnvironment() {
  return environmentIssues().length === 0
}
export function isAgentError(e) {
  return e instanceof Error && typeof e.code === 'string'
}
export function isTurnError(e) {
  return (
    e instanceof Error &&
    !!e.messageRecord &&
    Array.isArray(e.messageRecord.results) &&
    (e.name === 'TurnError' || e.name === 'AbortError')
  )
}
export class AgentHost {
  #engine
  #life = new AbortController()
  #release
  #promise
  #closing
  #snapshot
  #changing
  #callbacks = new Set()
  #sequence = 0
  #options
  constructor(options = {}) {
    const assets = new URL(options.assets || '../runtime/', import.meta.url)
    if (!assets.pathname.endsWith('/')) throw Error('assets 请使用以 / 结尾的资源目录 URL。')
    this.#options = { ...options, extensions: (options.extensions ?? []).map(pinPackage) }
    if (options.onEvent) this.onEvent(options.onEvent)
    const tools = (options.tools || []).map((t) => pinTool(t))
    extensionTools([], null, tools)
    this.#engine = new Workbench({
      ...partition(options),
      assets,
      tools,
      verification: verificationOptions(options),
      validateReport: options.validateReport,
      confirmReport: options.confirmReport,
      hidden: () => document.hidden,
      event: (e) => this.#event(e),
    })
    const w = this.#engine
    w.ui = createSurfaceHost(
      w,
      (event, mark) => {
        this.#guard()
        if (w.profile.needsKey && !w.profile.key) throw Error('请重新输入模型密钥。')
        normalize(w.profile)
        return this.#turn(w, false, undefined, { event, mark })
      },
      () => this.#guard(),
    )
    this.ui = w.ui.api
  }
  #event(e) {
    const w = this.#engine
    if (this.#life.signal.aborted) return
    e = { ...w.scope, sequence: ++this.#sequence, sessionId: w.t.id, runId: w.run?.msg?.runId, ...e }
    for (const cb of this.#callbacks) {
      try {
        cb(clone(e))
      } catch (err) {
        console.error('Workbench event handler', err)
      }
    }
  }
  onEvent = (fn) => {
    this.#callbacks.add(fn)
    return () => this.#callbacks.delete(fn)
  }
  subscribe = (fn) => this.#engine.subscribe(fn)
  revision = () => this.#engine.revision
  getState() {
    const w = this.#engine,
      t = w.t
    const { key, extra, ...model } = w.profile
    const { url, ...network } = w.network
    return clone({
      session: {
        id: t.id,
        title: t.title,
        messages: t.messages,
        attached: t.attached,
        tokens: t.tokens,
        input: t.input.map((f) => ({ name: f.name, size: f.bytes.length })),
        draft: t.draft,
        hasContext: !!t.history.length,
      },
      sessions: w.list,
      files: w.files,
      ...w.scope,
      phase:
        w.phase === 'ready' ? (w.busy ? 'running' : w.moving || w.uploading ? 'changing' : 'ready') : w.phase,
      saveState: w.saveState,
      durableRevision: w.durableRevision,
      sequence: this.#sequence,
      capabilityRevision: w.capabilityRevision,
      processId: w.vm?.processId,
      ready: w.ready && !w.locked && !this.#life.signal.aborted,
      locked: w.locked,
      started: !!w.vm,
      warning: w.warning,
      status: w.status,
      generation: w.generation || 0,
      busy: !!w.busy,
      moving: !!w.moving,
      uploading: !!w.uploading,
      network,
      fetchRoutes: Object.keys(w.routes),
      snapshotAction: w.snapshotAction ?? null,
      pendingTerminals: Array.from(w.vm?.terminals.keys() ?? []),
      model,
    })
  }
  // Explicit opt-in for a trusted settings form. Never included in state or event payloads.
  modelConfig() {
    return { ...this.#engine.profile }
  }
  getModules() {
    return clone(this.#engine.modules)
  }
  getNetwork() {
    return clone(this.#engine.network)
  }
  getServers() {
    const w = this.#engine
    return w.servers.map(({ tools, ...s }) => ({
      ...s,
      tools: tools.map((t) => t.name),
      locked: !!s.needsKey && !w.keys.has(s.id),
    }))
  }
  previewPrompt(modules = this.#engine.caps?.prompts ?? this.getModules()) {
    const w = this.#engine
    return composePrompt(
      modules,
      w.network,
      w.profile.instructions,
      Object.keys(w.routes),
      w.caps?.skillTools,
    )
  }
  open() {
    if (this.#closing) return Promise.reject(failure('DISPOSED', '实例已释放。'))
    if (this.#promise) return this.#promise
    const w = this.#engine
    this.#promise = Promise.resolve()
      .then(() => this.#open())
      .catch((e) => {
        if (w.phase === 'opening') {
          w.phase = 'failed'
          w.emit()
        }
        throw e
      })
    w.phase = 'opening'
    w.emit()
    return this.#promise
  }
  async #open() {
    const issues = environmentIssues()
    if (issues.length)
      throw failure(
        'UNSUPPORTED_ENVIRONMENT',
        '当前运行环境缺少 ' + issues.join('、') + '。请使用支持隔离的本机启动器或 HTTPS 站点。',
        { issues },
      )
    const w = this.#engine
    this.#life.signal.throwIfAborted()
    {
      const hold = Promise.withResolvers(),
        acquired = Promise.withResolvers()
      this.#release = hold.resolve
      navigator.locks
        .request('agent-workbench-v7' + w.options.suffix, { ifAvailable: true }, (lock) => {
          acquired.resolve(!!lock)
          if (lock) return hold.promise
        })
        .catch(acquired.reject)
      if (!(await acquired.promise)) {
        w.phase = 'blocked'
        w.emit()
        throw failure('WORKSPACE_BUSY', '请先关闭另一页。')
      }
    }
    try {
      await w.init()
      if (this.#options.modules) w.modules = validateModules(this.#options.modules)
      if (this.#options.model) w.profile = normalize(this.#options.model)
      if (this.#options.network) w.network = networkOptions(this.#options.network)
      if (this.#options.fetchRoutes) w.routes = makeRoutes(this.#options.fetchRoutes)
      w.caps = assemble(w)
      if (this.#options.extensions.length) await this.#stage(w, this.#options.extensions, false)
      this.#options = {}
      this.previewPrompt()
      extensionTools(w.servers, null, w.options.tools)
      const signal = this.#life.signal
      signal.throwIfAborted()
      window.addEventListener(
        'pagehide',
        (e) => {
          if (e.persisted) window.addEventListener('pageshow', () => location.reload(), { once: true })
          void this.dispose()
        },
        { signal },
      )
      document.addEventListener(
        'visibilitychange',
        () => {
          if (document.hidden) void w.flush()
        },
        { signal },
      )
      window.addEventListener(
        'beforeunload',
        (e) => {
          const unsaved = w.saveState === 'pending'
          if (unsaved) void w.flush()
          if (unsaved || w.busy || w.warning || w.snapshotAction || w.uploading) {
            e.preventDefault()
            e.returnValue = true
          }
        },
        { signal },
      )
      w.ready = true
      w.phase = 'ready'
      w.locked = false
      w.emit()
      this.#event({ type: 'ready', sessionId: w.t.id })
      return this
    } catch (e) {
      w.phase = 'failed'
      w.locked = true
      await w.reset(true).catch(() => {})
      w.packages.clear()
      w.caps = null
      w.keys.clear()
      w.profile = { ...w.profile, key: '', extra: '' }
      w.emit()
      this.#options = {}
      w.store.close()
      w.snapshots.close()
      this.#release?.()
      throw e
    }
  }
  #guard() {
    const w = this.#engine
    if (!w.ready || w.locked || this.#life.signal.aborted) throw Error('工作台尚未打开或已经释放。')
    if (w.busy || w.uploading || w.moving || this.#snapshot) throw failure('BUSY', '请等当前操作完成。')
    return w
  }
  async #change(fn) {
    const w = this.#guard()
    const pending = Promise.withResolvers()
    this.#changing = pending.promise
    w.moving = true
    w.emit()
    try {
      return await fn(w)
    } finally {
      w.moving = false
      this.#changing = null
      pending.resolve()
      w.emit()
    }
  }
  historyTransfer(profile = this.#engine.profile) {
    const w = this.#engine,
      t = w.t
    const endpoint = normalize(profile).endpoint
    const hasHistory = !!(t.history.length || t.messages.length)
    const previous = t.historyEndpoint ?? (hasHistory ? w.legacyOrigin : w.profile.endpoint)
    return {
      sessionId: t.id,
      from: previous,
      to: endpoint,
      messages: t.messages.length,
      attachments: t.input.length,
      requiresApproval: hasHistory && previous !== endpoint,
    }
  }
  async configure(p, { allowHistoryTransfer = false } = {}) {
    return this.#change(async (w) => {
      const profile = normalize(p)
      const transfer = this.historyTransfer(profile)
      if (transfer.requiresApproval && !allowHistoryTransfer)
        throw failure('HISTORY_TRANSFER', '模型服务已改变，请先新建会话或明确同意携带历史。', transfer)
      composePrompt(w.caps.prompts, w.network, profile.instructions, Object.keys(w.routes), w.caps.skillTools)
      composePrompt(w.savedModules, { mode: 'off' }, profile.instructions)
      await w.configure(profile)
      if (transfer.requiresApproval) {
        w.t.historyEndpoint = profile.endpoint
        await w.commit()
      }
    })
  }
  async #save(w, modules, servers, saveModules = false, keys = new Map(w.keys)) {
    composePrompt(modules, w.network, w.profile.instructions, Object.keys(w.routes))
    extensionTools(servers, null, w.options.tools)
    const persistent = saveModules ? modules : w.savedModules
    composePrompt(persistent, { mode: 'off' }, w.savedInstructions)
    const next = assemble(w, { modules, servers, keys })
    await w.activate(next, () => w.store.saveExtensions(persistent, servers))
    w.keys = keys
    w.savedModules = persistent
    w.modules = modules
    w.servers = servers
    this.#published(w)
  }
  #published(w) {
    this.#event({
      type: 'capabilities',
      revision: w.capabilityRevision,
      servers: w.caps.all.map((s) => s.id),
      status: w.vm?.control ? 'applied' : 'staged',
      engineRevision: w.vm?.control?.revision,
    })
  }
  capabilities() {
    const w = this.#engine
    if (!w.caps) throw failure('NOT_OPEN', '工作台尚未打开。')
    return clone({ ...describe(w.caps), revision: w.capabilityRevision, engine: w.vm?.control ?? null })
  }
  async contextUsage() {
    const w = this.#guard()
    const c = await w.vm?.usage()
    return {
      ...c,
      context_tokens: c?.context_tokens ?? w.t.tokens,
      window: w.profile.window,
      max_tokens: c?.max_tokens ?? w.profile.output,
      active: !!c,
    }
  }
  async #stage(w, extensions, replace) {
    const proposed = new Map(w.packages)
    for (const p of extensions) {
      if (proposed.has(p.id) && !replace) throw failure('DUPLICATE_EXTENSION', '扩展已经存在。')
      proposed.set(p.id, p)
    }
    // Validate the entire dependency graph before probing any external service.
    const { packages } = assemble(w, { packages: proposed })
    for (const p of packages.values()) {
      if (w.packages.get(p.id) === p) continue
      for (const m of p.mcp) {
        this.#life.signal.throwIfAborted()
        const service = await this.#probe(w, definition(m), m.key)
        p.servers.push(service)
        if (m.key) p.keys.push([service.id, m.key])
      }
    }
    this.#life.signal.throwIfAborted()
    await w.activate(assemble(w, { packages }))
  }
  async mount(extension, { replace = false } = {}) {
    const p = pinPackage(extension)
    return this.#change(async (w) => {
      await this.#stage(w, [p], replace)
      this.#published(w)
      return Object.freeze({
        id: p.id,
        version: p.version,
        revision: w.capabilityRevision,
        dispose: () => this.#remove(p.id, p.token),
      })
    })
  }
  #remove(id, token) {
    return this.#change(async (w) => {
      const p = w.packages.get(id)
      if (!p || (token && p.token !== token)) return false
      const packages = new Map(w.packages)
      packages.delete(id)
      await w.activate(assemble(w, { packages }))
      this.#published(w)
      return true
    })
  }
  unmount(id) {
    return this.#remove(id)
  }
  async revoke(id) {
    const w = this.#engine
    const p = w.packages.get(id)
    if (!p) return false
    if (w.moving || w.uploading) throw failure('BUSY', '请等当前变更完成。')
    const packages = new Map(w.packages)
    packages.delete(id)
    assemble(w, { packages })
    for (const tool of p.tools) w.revoked.add(tool)
    if (w.run) await this.stop()
    return this.#remove(id, p.token)
  }
  async registerTool(tool) {
    validateToolName(tool?.name)
    return this.mount({ id: 'tool_' + tool.name, version: String(tool.version ?? '1'), tools: [tool] })
  }
  installSkill(skill) {
    return this.mount({ id: 'skill_' + skill.name, version: '1', skills: [skill] })
  }
  listSkills() {
    return this.capabilities().skills
  }
  async commit() {
    return this.#guard().commit()
  }
  async operation(id, options) {
    const w = this.#guard(),
      session = w.t.id
    const row = await w.store.operation(id)
    return workspaceScope(options) || row?.sessionId === session ? (row ?? null) : null
  }
  async pendingOperations(options) {
    const w = this.#guard()
    return w.store.pendingOperations(workspaceScope(options) ? undefined : w.t.id)
  }
  async reconcileOperation(id, options) {
    return this.#change((w) => checkOperation(w, id, this.#life.signal, workspaceScope(options)))
  }
  async pruneOperations() {
    return this.#change((w) => w.store.pruneOperations())
  }
  async refreshMCP(id) {
    return this.#change(async (w) => {
      const current = w.servers.find((s) => s.id === id)
      if (!current) throw Error('找不到服务。')
      const server = await this.#probe(w, current, w.keys.get(id))
      await this.#save(
        w,
        w.modules,
        w.servers.map((s) => (s.id === id ? server : s)),
      )
      return this.getServers().find((s) => s.id === id)
    })
  }
  setModules(modules) {
    return this.#change((w) => this.#save(w, validateModules(modules), w.servers, true))
  }
  async #probe(w, server, key) {
    const connection = await connectMCP(
      server,
      key,
      async () => (await w.runtime()).ensure(),
      this.#life.signal,
    )
    try {
      return { ...server, tools: connection.tools }
    } finally {
      await connection.close()
    }
  }
  inspectMCP(input) {
    return this.#change(async (w) => {
      const server = await this.#probe(w, definition(input), input.key)
      extensionTools([...w.servers.filter((s) => s.id !== server.id), server], null, w.options.tools)
      return clone(server.tools)
    })
  }
  installMCP(input, expected) {
    return this.#change(async (w) => {
      const m = definition(input)
      const before = w.servers.find((s) => s.id === m.id)
      if (before && !input.replace) throw Error('服务 ID 已存在，请换名或选择更新。')
      const server = await this.#probe(w, m, input.key)
      if (expected && JSON.stringify(expected) !== JSON.stringify(server.tools))
        throw Error('服务清单刚发生变化，请重新检查。')
      const servers = [...w.servers.filter((s) => s.id !== m.id), server]
      const keys = new Map(w.keys)
      keys.delete(m.id)
      if (input.key && m.kind === 'http') keys.set(m.id, input.key)
      await this.#save(w, w.modules, servers, false, keys)
      return this.getServers().find((s) => s.id === m.id)
    })
  }
  setMCPEnabled(id, enabled, key) {
    return this.#change(async (w) => {
      const prev = w.servers.find((s) => s.id === id)
      if (!prev) throw Error('找不到服务。')
      const secret = key || w.keys.get(id)
      if (enabled) {
        const next = await this.#probe(w, prev, secret)
        if (JSON.stringify(next.tools) !== JSON.stringify(prev.tools)) throw Error('清单已改变，请更新服务。')
      }
      const keys = new Map(w.keys)
      if (enabled && prev.needsKey) keys.set(id, secret)
      if (!enabled) keys.delete(id)
      await this.#save(
        w,
        w.modules,
        w.servers.map((s) => (s.id === id ? { ...s, enabled: !!enabled } : s)),
        false,
        keys,
      )
    })
  }
  removeMCP(id) {
    return this.#change(async (w) => {
      await this.#save(
        w,
        w.modules,
        w.servers.filter((s) => s.id !== id),
      )
      w.keys.delete(id)
    })
  }
  setNetwork(input, routes) {
    return this.#change(async (w) => {
      const next = networkOptions(input)
      const table = routes === undefined ? w.routes : makeRoutes(routes)
      composePrompt(w.caps.prompts, next, w.profile.instructions, Object.keys(table), w.caps.skillTools)
      if (next.mode === 'local') {
        const { relay } = await import('./provider.js')
        if (!(await relay(this.#life.signal))) throw Error('此部署没有便携启动器，请指定 Wisp 服务。')
      }
      await w.flush()
      if (w.warning) throw Error(w.warning)
      await w.reset()
      w.network = next
      w.routes = table
      this.#event({ type: 'network', mode: next.mode })
      if (routes !== undefined) this.#event({ type: 'fetch-routes', names: Object.keys(table) })
    })
  }
  getFetchRoutes() {
    return Object.keys(this.#engine.routes)
  }
  getRouteTargets() {
    return Object.fromEntries(Object.entries(this.#engine.routes).filter(([, v]) => typeof v === 'string'))
  }
  setFetchRoutes(routes) {
    return this.#change(async (w) => {
      const next = makeRoutes(routes)
      const names = Object.keys(next)
      composePrompt(w.caps.prompts, w.network, w.profile.instructions, names, w.caps.skillTools)
      await w.flush()
      if (w.warning) throw Error(w.warning)
      await w.reset()
      w.routes = next
      this.#event({ type: 'fetch-routes', names })
    })
  }
  async listSnapshots(sessionId) {
    if (!this.#engine.ready || this.#engine.locked || this.#life.signal.aborted)
      throw Error('请先打开工作台。')
    return this.#engine.snapshots.listSnapshots(sessionId)
  }
  async #snapshotOp(action, fn) {
    const w = this.#guard()
    const guard = Promise.withResolvers()
    this.#snapshot = guard.promise
    w.snapshotAction = action
    w.moving = true
    w.emit()
    try {
      const result = await fn(w, this.#life.signal)
      this.#event({
        type: 'snapshot',
        action,
        id: action === 'create' ? result.id : result.snapshotId,
        sessionId: w.t.id,
      })
      return result
    } finally {
      w.moving = false
      w.snapshotAction = null
      this.#snapshot = null
      guard.resolve()
      w.emit()
    }
  }
  async createSnapshot(name = '') {
    if (typeof name !== 'string' || name.trim().length > 64)
      throw TypeError('快照名称请使用 64 字以内的文本。')
    return this.#snapshotOp('create', (w, signal) => w.capture(name.trim(), signal))
  }
  async restoreSnapshot(id, options = {}) {
    const { sessionId } = await this.#snapshotOp('restore', async (w, signal) => {
      const network = networkOptions(options.network)
      const routes = makeRoutes(options.fetchRoutes)
      composePrompt(w.caps.prompts, network, w.profile.instructions, Object.keys(routes), w.caps.skillTools)
      return {
        snapshotId: id,
        sessionId: await w.restore(
          id,
          network,
          routes,
          signal,
          options.sessionOnly === true,
          options.allowCapabilityChanges === true,
        ),
      }
    })
    return sessionId
  }
  async deleteSnapshot(id) {
    await this.#snapshotOp('delete', async () => {
      await this.#engine.snapshots.deleteSnapshot(id)
      return { snapshotId: id }
    })
  }
  async send(text, options = {}) {
    const w = this.#guard()
    if (w.profile.needsKey && !w.profile.key) throw Error('请重新输入模型密钥。')
    normalize(w.profile)
    const needed = this.historyTransfer()
    if (needed.requiresApproval) throw failure('HISTORY_TRANSFER', '请新建会话或明确同意携带历史。', needed)
    if (text !== undefined && typeof text !== 'string') throw TypeError('消息应为文本。')
    if (options.files?.length) {
      await w.attach(options.files, this.#life.signal)
      this.#guard()
    }
    if (text !== undefined) w.draft(text)
    if (!w.t.draft.trim() && !w.t.attached.length) throw Error('请输入消息或添加附件。')
    return this.#turn(w, false)
  }
  async retry() {
    const w = this.#guard()
    if (w.profile.needsKey && !w.profile.key) throw Error('请重新输入模型密钥。')
    const last = w.t.messages.at(-1),
      user = w.t.messages.at(-2)
    if (!['stopped', 'error', 'interrupted'].includes(last?.status) || user?.role !== 'user' || last.compact)
      throw Error('当前没有可重试的消息。')
    if (last.sessionId && last.sessionId !== w.t.id)
      throw failure('REPLAY_MISMATCH', '此请求来自另一条对话的快照，请先核对原对话的执行结果。')
    return this.#turn(w, false, user)
  }
  async #turn(w, compact, retry, interaction) {
    const transfer = this.historyTransfer()
    if (transfer.requiresApproval)
      throw failure('HISTORY_TRANSFER', '当前会话来自其他模型服务，请新建会话或明确同意携带历史。', transfer)
    const msg = await w.send(compact, retry, interaction)
    if (!msg) throw Error('未能启动本轮。')
    const data = clone({
      ...msg,
      files: msg.parts.filter((p) => ['file', 'artifact'].includes(p.kind)).map((p) => p.path),
      text: answerText(msg.parts),
    })
    this.#event({ type: 'settled', message: data, runId: data.runId, sessionId: data.sessionId })
    if (msg.status !== 'done')
      throw Object.assign(Error(msg.error || '已中止'), {
        name: msg.status === 'stopped' ? 'AbortError' : 'TurnError',
        messageRecord: data,
      })
    return data
  }
  async compact() {
    const w = this.#guard()
    if (w.profile.needsKey && !w.profile.key) throw Error('请重新输入模型密钥。')
    return this.#turn(w, true)
  }
  stop() {
    return this.#engine.stop()
  }
  draft(s) {
    if (!this.#life.signal.aborted && !this.#engine.moving && !this.#engine.locked) this.#engine.draft(s)
  }
  async attach(files) {
    return this.#guard().attach(files, this.#life.signal)
  }
  toggle(path) {
    const w = this.#guard()
    const absolute = path.startsWith('/') ? path : '/workspace/' + path
    if (!w.t.attached.includes(absolute)) w.file(absolute)
    w.toggle(absolute)
  }
  attachmentAvailable(message, path) {
    return message.attached.includes(path) && this.#engine.available(message, path)
  }
  restoreDraft(m) {
    const w = this.#guard()
    w.validateReferences(m)
    w.t.attached = [...m.attached]
    w.draft(m.text)
  }
  async switchTo(id) {
    return this.#change((w) => w.switchTo(id))
  }
  async remove(id) {
    return this.#change((w) => w.remove(id))
  }
  async rename(title) {
    return this.#guard().rename(title)
  }
  async deleteFile(path) {
    return this.#guard().deleteFile(path.startsWith('/') ? path : '/workspace/' + path)
  }
  file(path) {
    return clone(this.#engine.file(path.startsWith('/') ? path : '/workspace/' + path))
  }
  fileBlob(path) {
    return new Blob([this.#engine.file(path.startsWith('/') ? path : '/workspace/' + path, Infinity).bytes])
  }
  info(path) {
    return clone(this.#engine.info(path.startsWith('/') ? path : '/workspace/' + path))
  }
  preview(path) {
    return inspectFile(this.file(path))
  }
  zip() {
    return this.#engine.zip()
  }
  async exec(command, args = [], opts) {
    return this.#guard().exec(command, args, opts)
  }
  async openTerminal(id) {
    const w = this.#engine
    if (this.#life.signal.aborted || !w.ready || w.locked || w.moving) throw Error('当前无法打开终端。')
    const term = await (await w.runtime()).terminal(id)
    w.emit()
    term.ended
      .then(() => {
        if (!this.#life.signal.aborted) w.schedule()
      })
      .catch(() => {})
    return term
  }
  async restart() {
    return this.#change(async (w) => {
      await w.flush()
      if (w.warning) throw Error(w.warning)
      await w.reset()
    })
  }
  flush() {
    return this.#engine.flush()
  }
  dispose() {
    return (this.#closing ??= this.#dispose())
  }
  async #dispose() {
    this.#life.abort()
    const w = this.#engine
    w.ui.close()
    w.phase = 'disposing'
    w.emit()
    try {
      await this.#promise?.catch(() => {})
      if (w.ready && !w.locked) {
        await this.#snapshot
        await this.#changing
        if (w.run) await w.stop()
        await w.reset()
        await w.flush()
        await w.tail.catch(() => {})
      }
    } finally {
      this.#options = {}
      w.network = { mode: 'off' }
      w.routes = makeRoutes()
      w.locked = true
      w.ready = false
      w.phase = 'disposed'
      w.emit()
      w.store.close()
      w.snapshots.close()
      w.packages.clear()
      w.caps = null
      w.keys.clear()
      w.profile = { ...w.profile, key: '', extra: '' }
      this.#callbacks.clear()
      w.listeners.clear()
      this.#release?.()
    }
  }
}
export async function createAgent(options) {
  const agent = new AgentHost(options)
  await agent.open()
  return agent
}
