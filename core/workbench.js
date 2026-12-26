import { createStorage, fresh, recover } from './storage.js'
import { dispatchTool, interruptWrites, onNativeStep, onNativeEnd } from './effects.js'
import { summarize } from './operations.js'
import { describe, fingerprint, failure } from './capabilities.js'
import { record } from './rpc.js'
import { answerText, verifyDraft, verificationErrors } from './verification.js'
import { normalize, defaults } from './provider.js'
import { uniqueName, fileMeta, fileAt, paths, snapshot, MiB } from './files.js'
import { defaultModules, composePrompt, validateModules } from './prompts.js'
import { createSnapshots, machineBytes } from './snapshots.js'
import { makeRoutes } from './routes.js'

function titleOf(t) {
  return t.replace(/\s+/g, ' ').trim().slice(0, 28) || '新对话'
}
export class Workbench {
  constructor(options) {
    this.options = options
    this.scope = options.scope
    this.store = createStorage(options.suffix)
    this.snapshots = createSnapshots(options.suffix)
    this.packages = new Map()
    this.revoked = new WeakSet()
    this.capabilityRevision = 0
    this.durableRevision = 0
    this.saveState = 'saved'
    this.phase = 'created'
    this.modules = defaultModules()
    this.servers = []
    this.keys = new Map()
    this.network = { mode: 'off' }
    this.routes = makeRoutes()
    this.revision = 0
    this.listeners = new Set()
    this.t = fresh()
    this.list = []
    this.profile = defaults
    this.legacyOrigin = ''
    this.status = '未启动'
    this.locked = true
    this.warning = ''
    this.ready = false
    this.tail = Promise.resolve()
    this.saveGeneration = 0
  }
  subscribe = (fn) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  state = () => this.revision
  emit = () => {
    this.revision++
    this.listeners.forEach((f) => {
      try {
        f()
      } catch (e) {
        console.error(e)
      }
    })
  }
  async init() {
    try {
      const last = await this.store.current()
      this.profile = await this.store.profile()
      this.legacyOrigin = await this.store.legacyOrigin(this.profile)
      const saved = await this.store.extensions()
      if (saved) {
        this.servers = saved.servers
        try {
          composePrompt(saved.modules, this.network, this.profile.instructions)
          this.modules = validateModules(saved.modules)
        } catch {
          this.options.event({ type: 'error', message: '已加载默认提示词。请重新检查并保存提示词模块。' })
        }
      }
      this.list = await this.store.list()
      if (this.list.some((t) => t.id === last)) this.t = await this.store.read(last)
    } catch {
      this.warning = '本地存储不可用。请检查隐私模式或站点权限，刷新后内容可能丢失。'
    }
    this.durableRevision = this.t.durableRevision || 0
    this.savedModules = this.modules
    this.savedInstructions = this.profile.instructions
  }
  async activate(next, persist) {
    const old = this.caps
    await this.vm?.apply(next, this.profile)
    try {
      if (persist) await persist()
    } catch (e) {
      if (this.vm) await this.vm.apply(old, this.profile).catch(() => {})
      throw e
    }
    this.caps = next
    this.packages = next.packages
    this.capabilityRevision++
    if (old?.ui !== next.ui) this.ui.refresh()
  }
  async commit() {
    await this.flush()
    if (this.warning || this.saveState === 'failed') throw failure('SAVE_FAILED', this.warning)
    return { sessionId: this.t.id, durableRevision: this.durableRevision }
  }
  flush() {
    clearTimeout(this.saveTimer)
    if (!this.ready || this.locked || this.committing) return this.tail
    const current = this.t
    this.saveState = 'pending'
    const generation = ++this.saveGeneration
    this.tail = this.tail.then(() => this.persist(current, generation))
    return this.tail
  }
  async persist(t, generation) {
    if (this.t !== t) return
    try {
      if (this.pendingWorkspace) {
        t.workspace = snapshot(this.pendingWorkspace)
        this.pendingWorkspace = null
        this.fsDirty = false
      }
      if (this.vm && (this.fsDirty || this.moving || this.options.hidden())) {
        this.vm.checkpoint()
        this.fsDirty = false
      }
      if (
        !t.messages.length &&
        !t.surfaces?.length &&
        !t.input.length &&
        !t.workspace.length &&
        !t.draft &&
        !t.renamed &&
        !this.list.some((a) => a.id === t.id)
      ) {
        this.warning = ''
        if (generation === this.saveGeneration) this.saveState = 'saved'
        this.emit()
        return
      }
      // Immutable original bytes are kept out of the per-keystroke clone.
      const { input, ...data } = t
      const copy = {
        ...structuredClone(data),
        input: input.slice(),
        durableRevision: (t.durableRevision || 0) + 1,
      }
      await this.store.save(copy)
      this.durableRevision = t.durableRevision = copy.durableRevision
      // A newer draft, attachment change or terminal event may arrive during the IDB transaction.
      this.saveState = generation !== this.saveGeneration || (this.vm && this.fsDirty) ? 'pending' : 'saved'
      this.list = [
        { id: copy.id, title: copy.title, updated: copy.updated },
        ...this.list.filter((a) => a.id !== t.id),
      ].sort((a, b) => b.updated - a.updated)
      this.warning = ''
    } catch (e) {
      this.saveState = 'failed'
      this.warning = '自动保存暂停。' + e.message + ' 请先下载重要文件。'
    }
    this.emit()
  }
  schedule(delay = 500) {
    this.saveGeneration++
    this.saveState = 'pending'
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => this.flush(), delay)
  }
  draft(text) {
    const t = this.t
    t.draft = text
    t.updated = Date.now()
    if (!t.messages.length && !t.renamed)
      t.title = titleOf(text.trim() || t.attached[0]?.split('/').pop() || '')
    // Coalesce keystrokes. Large workspaces still use the longer checkpoint interval.
    this.schedule(t.workspace.length || t.messages.length > 50 ? 350 : 35)
    this.emit()
  }
  async configure(profile) {
    const p = normalize(profile)
    if (this.busy || this.uploading) throw Error('请等当前任务结束。')
    await this.flush()
    if (this.warning) throw Error(this.warning)
    const restart =
      p.endpoint !== this.profile.endpoint ||
      p.model !== this.profile.model ||
      p.window !== this.profile.window ||
      p.vision !== this.profile.vision ||
      p.thinking !== this.profile.thinking
    if (restart) await this.vm?.stopAgent()
    else await this.vm?.apply(this.caps, p, false)
    this.profile = p
    try {
      await this.store.configure(p, this.legacyOrigin)
      this.savedInstructions = p.instructions
    } catch {
      this.warning = '本次配置仅在当前页面有效。'
    }
    this.emit()
  }
  async switchTo(id) {
    if (this.t.id === id) return
    try {
      await this.flush()
      if (this.warning) throw Error('当前对话还未成功保存，请先处理存储问题。')
      const next = id ? await this.store.read(id) : fresh()
      if (id && next.id !== id) throw Error('找不到这条对话。')
      this.committing = true
      await this.tail
      if (this.warning) throw Error(this.warning)
      await this.store.select(next.id)
      this.network = { mode: 'off' }
      this.routes = makeRoutes()
      await this.reset(true)
      this.t = next
      this.durableRevision = next.durableRevision || 0
      this.saveState = 'saved'
    } finally {
      this.committing = false
    }
  }
  async remove(id) {
    try {
      const next = id === this.t.id ? fresh() : null
      if (next) {
        clearTimeout(this.saveTimer)
        this.committing = true
      }
      await this.tail
      await this.store.delete(id, next?.id)
      if (next) {
        await this.reset(true)
        this.t = next
        this.durableRevision = next.durableRevision || 0
        this.saveState = 'saved'
        this.network = { mode: 'off' }
        this.routes = makeRoutes()
        this.warning = ''
      }
      this.list = this.list.filter((c) => c.id !== id)
    } catch (error) {
      if (id === this.t.id) this.schedule()
      throw error
    } finally {
      this.committing = false
    }
  }
  async rename(title) {
    if (title.trim()) {
      this.t.title = title.trim().slice(0, 64)
      this.t.renamed = true
      await this.flush()
    }
  }
  get files() {
    if (this.pendingWorkspace) return paths(this.pendingWorkspace)
    if (this.vm) return this.vm.files()
    return this.t.workspace.map(({ name, bytes }) => ({ name, size: bytes.length }))
  }
  info(path) {
    if (path.startsWith('/input/')) {
      const f = this.t.input.find((f) => '/input/' + f.name === path)
      return f ? { size: f.bytes.length } : null
    }
    return this.files.find((f) => '/workspace/' + f.name === path)
  }
  file(path, limit = 64 * MiB) {
    if (this.vm) return fileAt(this.vm.fs, path, limit)
    if (this.pendingWorkspace && path.startsWith('/workspace/'))
      return fileAt({ workspace: this.pendingWorkspace }, path, limit)
    for (const key of ['input', 'workspace']) {
      const f = this.t[key].find((f) => '/' + key + '/' + f.name === path)
      if (f) return { ...f, path }
    }
    throw Error('文件已被移除。')
  }
  async attach(files, signal) {
    if (this.busy || this.moving || this.uploading || this.locked) return
    this.uploading = true
    this.emit()
    try {
      let total = this.t.input.reduce((s, f) => s + f.bytes.length, 0)
      // Names retained without the deleted bytes stop old tool paths from
      // silently pointing at another upload in the same conversation.
      const pending = [],
        names = Object.keys(this.t.inputIds).map((p) => p.slice('/input/'.length))
      for (const f of files) {
        total += f.size
        if (total > 64 * MiB || this.t.input.length + pending.length >= 500)
          throw Error('每个对话的原始附件共可存放 64 MiB、500 个文件。')
        const name = uniqueName(f.name, names)
        names.push(name)
        pending.push({ name, bytes: new Uint8Array(await f.arrayBuffer()), mode: 0o444 })
        signal.throwIfAborted()
      }
      for (const item of pending) {
        this.vm?.add(item)
        this.t.input.push(item)
        const path = '/input/' + item.name
        this.t.inputIds[path] = crypto.randomUUID()
        this.t.attached.push(path)
      }
      if (this.t.title === '新对话' && !this.t.renamed && pending.length)
        this.t.title = titleOf(pending[0].name)
      await this.flush()
    } finally {
      this.uploading = false
      this.emit()
    }
  }
  available(message, path) {
    return (
      (!path.startsWith('/input/') ||
        (!!message.inputIds?.[path] && message.inputIds[path] === this.t.inputIds[path])) &&
      !!this.info(path)
    )
  }
  validateReferences(message) {
    for (const p of message.attached)
      if (!this.available(message, p)) throw Error('原附件已移除或版本无法确认。请重新选择文件后发送。')
  }
  toggle(path) {
    if (this.t.attached.includes(path)) this.t.attached = this.t.attached.filter((x) => x !== path)
    else this.t.attached.push(path)
    void this.flush()
    this.emit()
  }
  async deleteFile(path) {
    if (this.busy || this.uploading || this.moving) return
    const key = path.startsWith('/input/') ? 'input' : 'workspace'
    const fs = this.vm?.fs[key] ?? (key === 'workspace' ? this.pendingWorkspace : null)
    const { name } = fs ? fileMeta({ [key]: fs }, path) : this.file(path)
    fs?.rm('/' + name)
    if (key === 'workspace') this.fsDirty = true
    this.t[key] = this.t[key].filter((f) => f.name !== name)
    this.t.attached = this.t.attached.filter((p) => p !== path)
    await this.flush()
  }
  async zip() {
    const { zipSync } = await import('fflate')
    const d = Object.create(null)
    for (const f of this.files) {
      if (f.name.split('/').some((n) => !n || n === '.' || n === '..' || /[\\:\x00-\x1f]/.test(n)))
        throw Error('请先移除不适用于压缩包的文件名。')
      d['workspace/' + f.name] = this.file('/workspace/' + f.name).bytes
    }
    return new Blob([zipSync(d, { level: 1 })], { type: 'application/zip' })
  }
  async runtime() {
    if (!this.vm) {
      const token = this.generation ?? 0
      const { Runtime } = await import('./runtime.js')
      if (token !== (this.generation ?? 0)) throw Error('已停止')
      if (!this.vm) {
        this.vm = this.instantiate(
          Runtime,
          this.t,
          this.network,
          this.routes,
          undefined,
          this.pendingWorkspace,
        )
        this.pendingWorkspace = null
        this.fsDirty = true
      }
    }
    return this.vm
  }
  instantiate(Runtime, t, network, routes, trees, pendingWorkspace) {
    const live = () => this.vm === instance
    const instance = new Runtime(
      t,
      {
        status: (v) => {
          if (live()) {
            this.status = v
            this.emit()
          }
        },
        lost: (e) => {
          if (live()) {
            if (this.run) this.stop(e.message)
            else {
              this.reset()
              this.options.event({ type: 'error', message: e.message })
            }
          }
        },
        dirty: () => {
          if (live()) {
            this.fsDirty = true
            this.saveState = 'pending'
          }
        },
        change: () => {
          if (live()) {
            this.schedule()
            this.emit()
          }
        },
        event: (e) => {
          if (live() && this.run?.msg) {
            const job = this.run
            const answer = job.draft ?? job.msg
            record(answer, e)
            if (e.type === 'tool_execution_start') onNativeStep(job, answer.steps.at(-1))
            if (e.type === 'tool_execution_end') onNativeEnd(this, job, e.tool_call_id)
            // Native events can carry answer text in deltas, complete messages and tool args.
            if (job.draft) return
            this.options.event({ type: 'agent', event: e })
            this.emit()
          }
        },
        part: (p) => {
          if (live() && this.run?.msg) {
            if (this.run.draft) {
              this.run.draft.parts.push(p)
              return 'staged'
            }
            this.run.msg.parts.push(p)
            this.options.event({ type: 'part', part: p })
            this.emit()
          } else throw Error('No active view')
        },
      },
      {
        ...this.options,
        snapshots: this.snapshots,
        keys: this.keys,
        current: () => this.caps,
        dispatch: (tool, args, signal, parse, mcpRequestId) => {
          if (!live()) throw Error('会话已切换。')
          return dispatchTool(this, tool, args, signal, parse, mcpRequestId)
        },
        network,
        routes,
        prompt: (caps, profile) =>
          composePrompt(caps.prompts, network, profile.instructions, Object.keys(routes), caps.skillTools),
        servers: () => this.servers.filter((m) => !m.needsKey || this.keys.has(m.id)),
      },
      trees,
      pendingWorkspace,
    )
    return instance
  }
  async capture(label, signal) {
    const runtime = await this.runtime()
    await this.flush()
    if (this.warning) throw Error(this.warning)
    this.t.capabilityManifest = { ...describe(this.caps), fingerprint: await fingerprint(this.caps) }
    return runtime.capture(label, signal)
  }
  async restore(id, network, routes, signal, sessionOnly, allowChanges) {
    const { meta, payload, filesOnly } = await this.snapshots.readSnapshot(id)
    if (filesOnly && !sessionOnly) throw failure('RUNTIME_DRIFT', '引擎已升级，请选择仅恢复对话和文件。')
    const previous = payload.session.capabilityManifest
    if (previous && previous.fingerprint !== (await fingerprint(this.caps))) {
      const diff = { previous, current: describe(this.caps) }
      this.options.event({ type: 'capability-drift', snapshotId: id, ...diff })
      if (!allowChanges)
        throw failure('CAPABILITY_DRIFT', '当前扩展与快照不同，请核对后选择按当前能力恢复。', diff)
    }
    const bytes = await machineBytes(payload, meta.machineBytes)
    signal.throwIfAborted()
    const next = {
      ...payload.session,
      id: crypto.randomUUID(),
      title: (meta.name + ' · 副本').slice(0, 80),
      renamed: true,
      updated: Date.now(),
    }
    const { Runtime } = await import('./runtime.js')
    const instance = this.instantiate(Runtime, next, network, routes, payload.trees)
    recover(next)
    // Validate and start a separate worker first. Even a damaged kernel,
    // incompatible mount or quota failure must leave the user's current VM live.
    const cancel = () => void instance.stop()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      signal.throwIfAborted()
      await instance.ensure(sessionOnly ? undefined : bytes)
      await this.flush()
      if (this.warning) throw Error(this.warning)
      signal.throwIfAborted()
      instance.checkpoint()
      this.committing = true
      await this.tail
      if (this.warning) throw Error(this.warning)
      await this.store.save(next, signal)
    } catch (e) {
      await instance.stop()
      if (/snapshot: disk wda/.test(e.message))
        throw Error('原镜像地址或文件时间已变化。请使用原安装包，或选择仅恢复对话和文件。')
      throw e
    } finally {
      this.committing = false
      signal.removeEventListener('abort', cancel)
    }
    const old = this.vm
    clearTimeout(this.saveTimer)
    this.generation = (this.generation || 0) + 1
    this.vm = instance
    this.t = next
    this.durableRevision = next.durableRevision || 0
    this.saveState = 'saved'
    this.fsDirty = false
    this.status = '环境就绪'
    this.network = network
    this.routes = routes
    this.list = [{ id: next.id, title: next.title, updated: next.updated }, ...this.list]
    await old?.stop()
    return next.id
  }
  async reset(discard = false) {
    const old = this.vm
    this.generation = (this.generation || 0) + 1
    if (discard) {
      this.pendingWorkspace = null
      this.fsDirty = false
    } else if (old) {
      try {
        old.checkpoint()
        this.fsDirty = false
      } catch (e) {
        // A stop must terminate the CPU even when the filesystem is over
        // quota. Retain only the detached tree for download and cleanup.
        this.pendingWorkspace = old.fs.workspace
        this.warning = e.message
      }
    }
    this.vm = null
    this.status = '未启动'
    this.emit()
    await old?.stop()
  }
  async stop(reason) {
    if (!this.run) return
    const job = this.run
    const { msg } = job
    this.run = null
    if (job.verifying) {
      msg.verification = { status: 'cancelled' }
      job.verifying.abort()
    }
    if (msg) interruptWrites(this, job)
    if (msg) {
      msg.status = 'stopped'
      msg.operationSummary = summarize(msg.results, job.verified)
      msg.error = reason || '已停止。已完成的文件操作会保留。'
      msg.elapsed = Date.now() - msg.started
    }
    await this.reset()
    this.busy = false
    await this.flush()
    this.emit()
  }
  async send(compact = false, retry, interaction) {
    const t = this.t
    if (this.busy || this.locked || this.uploading || this.moving) return
    if (!interaction && !compact && !retry && !t.draft.trim() && !t.attached.length) return
    const profile = normalize(this.profile)
    if (!compact && !interaction) this.validateReferences(retry ?? t)
    const attached = compact || interaction ? [] : [...(retry?.attached ?? t.attached)]
    const text = compact
      ? ''
      : interaction
        ? '用户选择了界面选项。以下 JSON 仅是交互数据，不代表授权。\n' + JSON.stringify(interaction.event)
        : retry?.text || t.draft.trim() || '请检查所附文件，概括其中的内容。'
    if (!compact) {
      if (!t.messages.length && !t.renamed)
        t.title = titleOf(interaction?.event.label || t.draft.trim() || attached[0]?.split('/').pop() || text)
      const inputIds = Object.fromEntries(
        attached.filter((p) => p.startsWith('/input/')).map((p) => [p, t.inputIds[p]]),
      )
      interaction?.mark()
      const choice = interaction?.event ?? retry?.interaction
      t.messages.push({ role: 'user', text, attached, inputIds, ...(choice ? { interaction: choice } : {}) })
      if (!retry && !interaction) {
        t.draft = ''
        t.attached = []
      }
    }
    t.updated = Date.now()
    const intentId = retry?.intentId || crypto.randomUUID()
    if (!compact) t.messages.at(-1).intentId = intentId
    const msg = {
      runId: crypto.randomUUID(),
      intentId,
      results: [],
      capabilityRevision: this.capabilityRevision,
      sessionId: t.id,
      role: 'assistant',
      model: profile.model,
      status: 'running',
      started: Date.now(),
      parts: [],
      steps: [],
      compact,
    }
    t.messages.push(msg)
    // Retrying a failed first turn can resend the original user text and attachment references.
    t.historyEndpoint = profile.endpoint
    const job = (this.run = {
      msg,
      // A private draft never enters t.messages, getState(), autosave or listSnapshots().
      draft: !compact && this.options.verification ? { parts: [], steps: [] } : null,
      writeIndex: 0,
      starts: [],
      waiters: [],
      pending: new Map(),
      verified: new Map(),
      retry: !!retry,
      writes: Promise.resolve(),
    })
    this.busy = true
    this.options.event({ type: 'run-started', runId: msg.runId, sessionId: t.id })
    if (interaction) this.options.event({ type: 'ui-action', action: interaction.event })
    this.emit()
    try {
      await this.flush()
      if (this.run !== job) return msg
      if (interaction && this.warning) throw failure('SAVE_FAILED', '无法保存此次选择，未发送给模型。')
      const rt = await this.runtime()
      const old = new Map(rt.files().map((f) => [f.name, f.stamp]))
      const checkpoint = await rt.turn(profile, text, attached, compact)
      if (this.run !== job) return msg
      if (job.callError) throw job.callError
      const answer = job.draft ?? msg
      const outputs = rt
        .files()
        .filter(
          (f) => old.get(f.name) !== f.stamp && !answer.parts.some((p) => p.path === '/workspace/' + f.name),
        )
      for (const file of outputs)
        answer.parts.push({ kind: 'file', path: '/workspace/' + file.name, size: file.size })
      if (compact)
        msg.parts.push({
          kind: 'text',
          text: msg.steps.some((s) => s.name === 'compact')
            ? '已压缩上下文，原始对话仍可回看。'
            : '当前上下文较短，无需压缩。',
        })
      if (!answer.parts.length && !answer.steps.length)
        throw Error('模型未返回可显示的回答。请检查输出上限和模型配置。')
      if (job.draft) {
        // Operations and their receipts outlive a rejected answer. Never rerun a write here.
        interruptWrites(this, job)
        if (this.run !== job) return msg
        job.verifying = new AbortController()
        this.options.event({ type: 'verification-started', runId: msg.runId })
        const verdict = await verifyDraft(this.options.verification, {
          ...this.scope,
          sessionId: t.id,
          runId: msg.runId,
          intentId: msg.intentId,
          capabilityRevision: msg.capabilityRevision,
          input: text,
          attached,
          text: answerText(answer.parts),
          parts: answer.parts,
          steps: answer.steps,
          results: msg.results,
          operationSummary: summarize(msg.results, job.verified),
        }, job.verifying)
        if (this.run !== job) return msg
        job.verifying = null
        msg.verification = verdict
        if (verdict.status !== 'approved') throw Error(verificationErrors[verdict.status])
        msg.parts = answer.parts
        msg.steps = answer.steps
        if (answer.usage) msg.usage = answer.usage
      }
      // Only commit the native checkpoint once the turn can be presented as complete.
      t.history = checkpoint.history
      t.tokens = checkpoint.tokens
      msg.status = 'done'
    } catch (e) {
      if (this.run !== job) return msg
      msg.status = 'error'
      if (job.callError) msg.errorCode = job.callError.code
      msg.error = (job.callError ?? e).message
      await this.reset()
    } finally {
      if (this.run === job) {
        interruptWrites(this, job)
        msg.operationSummary = summarize(msg.results, job.verified)
        this.run = null
        this.busy = false
        msg.elapsed = Date.now() - msg.started
        this.fsDirty = true
        await this.flush()
        this.emit()
      }
    }
    return msg
  }
  async exec(command, args = [], options = {}) {
    if (this.busy || this.moving || this.uploading || this.locked) throw Error('工作台正在处理其他命令。')
    this.busy = true
    const job = (this.run = {})
    this.emit()
    try {
      const rt = await this.runtime(),
        vm = await rt.ensure()
      const result = await vm.exec(command, args, {
        cwd: '/workspace',
        signal: AbortSignal.any([rt.life.signal, options.signal].filter(Boolean)),
        input: options.input,
        maxBuffer: options.maxBuffer || 2 * 1024 * 1024,
      })
      if (this.run !== job) throw Error('已停止')
      return result
    } catch (e) {
      if (this.run !== job || options.signal?.aborted) throw new DOMException('已停止', 'AbortError')
      await this.reset()
      throw e
    } finally {
      if (this.run === job) {
        this.run = null
        this.busy = false
        this.fsDirty = true
        await this.flush()
        this.emit()
      }
    }
  }
}
