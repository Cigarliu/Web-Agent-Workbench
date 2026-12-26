import { checkSupport, createKernel, MemoryFs, encodeSnapshot, decodeSnapshot } from 'unkernel/web'
import { withRoutes } from './routes.js'
import { imageHash, agentHash } from './build.js'
import kernel from 'unkernel/unkernel.wasm?url&no-inline'
import { networkDevice } from './network.js'
import { Connections, extensionTools } from './extensions.js'
import { skillDisclosure, skillDocument } from './disclosure.js'
import { Channel } from './rpc.js'
import { limits, modelCommand, modelError, withAttachments } from './provider.js'
import { loadFs, validateMount, snapshot, paths, fileAt, inspectFile, asImage, imageType } from './files.js'
import { serveTools, toolsFor } from './harness.js'

const nativeNames = ['read', 'write', 'edit', 'bash', 'ls', 'find', 'grep']
const base = 'http://127.0.0.1:7827/v1',
  alias = 'wb-active'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function quoteTimeout(p, ms, text) {
  let timer
  return Promise.race([
    p,
    new Promise((_, reject) => (timer = setTimeout(() => reject(Error(text)), ms))),
  ]).finally(() => clearTimeout(timer))
}
const configDir = '/home/user/.config/abird/agentc'
// Unkernel uses the supplied SHA as a disk identifier. Check the bytes
// for snapshots, keeping ordinary cold boots on lazy HTTP ranges.
async function verifyImage(url, signal) {
  const response = await fetch(url, { signal, cache: 'no-cache' })
  if (!response.ok) throw Error('无法读取 Alpine 镜像，请检查安装包。')
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer()))
  if (Array.from(hash, (x) => x.toString(16).padStart(2, '0')).join('') !== imageHash)
    throw Error('Alpine 镜像校验失败。请重新解压配套的安装包。')
}
export class Runtime {
  constructor(t, callbacks, options, trees, pendingWorkspace) {
    this.options = options
    this.t = t
    this.cb = callbacks
    this.life = new AbortController()
    this.terminals = new Map()
    this.fs = Object.fromEntries(
      ['workspace', 'input', 'history'].map((k) => {
        const fs = trees ? MemoryFs.fromTree(trees[k]) : loadFs(new MemoryFs(), t[k])
        if (trees) {
          t[k] = snapshot(fs)
          if (k === 'history') {
            const expected = t.nativeHistoryFile
            const candidates = t[k].filter((f) => f.name.endsWith('.jsonl') && f.bytes.length)
            // 0.9.0 had no explicit pointer. Never choose between ambiguous histories.
            t[k] = expected === undefined ? candidates : candidates.filter((f) => f.name === expected)
            if (t[k].length > 1 || (expected && !t[k].length)) throw Error('无法确定快照中的会话记录。')
            delete t.nativeHistoryFile
          }
        }
        return [k, fs]
      }),
    )
    if (pendingWorkspace) this.fs.workspace = pendingWorkspace
    this.unsubscribe = this.fs.workspace.onChange(() => {
      // Files are visible to file()/info() now. Only debounce UI and autosave,
      // never the dirty bit consulted by an immediate commit or disposal.
      this.cb.dirty()
      clearTimeout(this.dirty)
      this.dirty = setTimeout(() => {
        if (!this.disposed) this.cb.change()
      }, 130)
    })
  }
  files() {
    return paths(this.fs.workspace)
  }
  checkpoint() {
    this.t.workspace = snapshot(this.fs.workspace)
    clearTimeout(this.dirty)
  }
  // The guest shares a UID. Only commit the session reported by AgentC,
  // and never replace the host's last good history with a truncated file.
  history(path, appending = false) {
    const previous = this.t.history[0]
    if (!previous && !path) return []
    const target = path || '/history/' + previous.name
    const entries = snapshot(this.fs.history).filter(
      (f) => f.name.endsWith('.jsonl') && f.bytes.length && '/history/' + f.name === target,
    )
    const current = entries[0]
    if (
      entries.length !== 1 ||
      (previous &&
        (previous.name !== current.name ||
          (appending
            ? current.bytes.length < previous.bytes.length
            : current.bytes.length !== previous.bytes.length) ||
          !previous.bytes.every((v, i) => current.bytes[i] === v)))
    ) {
      throw Error('当前 Linux 中的会话记录缺失或已改动。已保留上次完成的上下文，请重启环境后重试。')
    }
    return entries
  }
  add(item) {
    this.fs.input.writeFile('/' + item.name, item.bytes, { mode: 0o444 })
  }
  async ensure(bytes) {
    if (this.disposed) throw Error('运行环境已关闭。')
    if (!this.boot) this.boot = this.start(bytes)
    return this.boot
  }
  async start(bytes) {
    this.cb.status('正在启动 Alpine')
    const support = await checkSupport()
    if (!support.ok)
      throw Error(
        '浏览器无法启动 Linux，请使用本机启动地址或支持跨源隔离的 HTTPS 站点。' + support.problems.join('；'),
      )
    const signal = this.life.signal
    const src = this.options.assets
    const binaryUrl = new URL('agentc', src)
    binaryUrl.searchParams.set('sha256', agentHash)
    const response = await fetch(binaryUrl, { signal })
    if (!response.ok) throw Error('缺少 AgentC 程序，请解压完整安装包。')
    const bin = new Uint8Array(await response.arrayBuffer())
    if (bin[0] !== 127 || bin[1] !== 69) throw Error('AgentC 文件无效。')
    const digest = await crypto.subtle.digest('SHA-256', bin)
    if (Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('') !== agentHash)
      throw Error('AgentC 与 SDK 版本不匹配。请使用完整安装包。')
    const readonly = (this.readonly = new MemoryFs())
    readonly.writeFile('/agentc', bin, { mode: 0o555 })
    this.connections = new Connections(() => this.ensure(), this.life.signal, this.options.keys)
    const tools = toolsFor({
      validateReport: this.options.validateReport,
      online: this.options.network.mode !== 'off' || !!Object.keys(this.options.routes).length,
      publish: async (part) => {
        if (!this.active) throw Error('当前没有进行中的请求。')
        const active = this.active
        if (this.cb.part(part) === 'staged') return 'staged'
        if (part.reportId && this.options.confirmReport) {
          try {
            return await Promise.race([
              this.options.confirmReport(part.reportId, active.controller.signal),
              sleep(3000).then(() => false),
            ])
          } catch {
            return false
          }
        }
      },
      quickjs: async (lines, stdinFile) => {
        const turn = this.active
        if (!turn || turn.controller.signal.aborted) throw Error('当前没有进行中的请求。')
        const code = lines.join('\n')
        if (new TextEncoder().encode(code).length > 65536)
          throw Error('脚本超过 64 KiB，请写入工作区文件后分步执行。')
        const signal = AbortSignal.any([turn.controller.signal, this.life.signal, AbortSignal.timeout(90000)])
        const result = await this.vm.exec('qjs', ['--std', '-e', code], {
          cwd: '/workspace',
          signal,
          input: stdinFile ? fileAt(this.fs, stdinFile, 8 * 1024 * 1024).bytes : undefined,
          maxBuffer: 2 * 1024 * 1024,
        })
        if (this.active !== turn) throw Error('任务已中止。')
        const clip = (t) => (t?.length > 8000 ? t.slice(0, 4000) + '\n[… truncated …]\n' + t.slice(-4000) : t)
        if (result.exitCode !== 0)
          throw Error('qjs exited ' + result.exitCode + '\n' + clip(result.stderr || result.stdout))
        return { exitCode: result.exitCode, stdout: clip(result.stdout), stderr: clip(result.stderr) }
      },
      preview: async (path) => {
        const turn = this.active
        if (!turn) throw Error('当前没有进行中的请求。')
        const f = fileAt(this.fs, path),
          v = await inspectFile(f)
        if (this.active !== turn) throw Error('任务已中止。')
        const status = this.cb.part({ kind: 'artifact', path: f.path, stamp: f.stamp, size: f.bytes.length })
        return {
          [status === 'staged' ? 'staged' : 'displayed']: f.path,
          format: v.kind,
          width: v.width,
          height: v.height,
          characters: v.characters,
          mode: 'Static preview only; no script execution',
        }
      },
    })
    this.native = tools
    const restore = bytes ? decodeSnapshot(bytes) : undefined
    const image = new URL('alpine.erofs', src)
    if (restore) await verifyImage(image, signal)
    // Match the original Unkernel stamp for 0.9.0. A copied old disk must
    // still pass the original URL/validator checks. Never rewrite its stamp.
    const legacyDisk = restore?.disks?.[0]?.stamp?.startsWith('base ')
    if (
      restore &&
      !restore.devices?.network &&
      (this.options.network.mode !== 'off' || Object.keys(this.options.routes).length)
    )
      throw Error('这个快照创建时没有网卡，请先离线恢复。')
    const net = withRoutes(
      await networkDevice(this.options.network, signal),
      this.options.routes,
      signal,
      !!restore?.devices?.network,
    )
    const vm = await createKernel({
      kernel: new URL(kernel, import.meta.url),
      net,
      restore,
      transferRestore: true,
      distro: legacyDisk ? image : { kind: 'http', url: image.href, sha256: imageHash },
      worker: true,
      log: (message) => {
        if (message.startsWith('[net]') && !message.startsWith('[net] fetch '))
          this.options.event({
            type: 'network-log',
            message: message.replace(/(?:wss?|https?):\/\/[^\s]+/g, '[gateway]'),
          })
      },
      cpus: 1,
      memoryMiB: 288,
      signal,
      mounts: {
        '/wb': { fs: readonly, readOnly: true },
        '/workspace': this.fs.workspace,
        '/input': { fs: this.fs.input, readOnly: true },
        '/history': this.fs.history,
      },
      commands: {
        wb_model: (c) => modelCommand(c, this.active),
        wb_tools: (c) => serveTools(c, () => this.tools),
      },
    })
    if (this.disposed) {
      await vm.stop()
      signal.throwIfAborted()
    }
    try {
      for (const tty of restore?.ttys ?? []) {
        const term = await vm.attach(tty)
        this.terminals.set(tty.id, term)
        term.ended.then(
          () => this.terminals.delete(tty.id),
          () => this.terminals.delete(tty.id),
        )
      }
      const check = await vm.exec(
        'sh',
        [
          '-c',
          'test "$(id -u)" = 1000 && test -x /usr/bin/qjs && test -x /usr/bin/tcc && test -r /usr/share/misc/magic.mgc',
        ],
        { signal },
      )
      if (check.exitCode !== 0) throw Error('Alpine 挂载不完整。请使用同一版本的 SDK 和运行镜像。')
      signal.throwIfAborted()
    } catch (e) {
      await vm.stop().catch(() => {})
      throw e
    }
    this.vm = vm
    vm.exited
      .then(() => {
        if (!this.disposed) this.cb.lost(Error('Linux 进程已停止。'))
      })
      .catch(() => {})
    this.cb.status('环境就绪')
    return vm
  }
  async stopAgent() {
    if (this.active) throw Error('当前任务正在执行。')
    const proc = this.proc
    this.proc = null
    this.channel = null
    this.control = null
    this.processId = undefined
    await proc?.close().catch(() => {})
    await this.connections?.clear()
  }
  collect(caps) {
    return [
      ...this.native,
      ...extensionTools(
        caps.servers,
        (server, name, args) => {
          if (!this.active) throw Error('当前没有有效的工具请求。')
          return this.connections.call(server, name, args, this.active.controller.signal)
        },
        caps.tools,
        () => this.active?.controller.signal,
        this.options.dispatch,
      ),
    ]
  }
  async apply(caps, profile, refresh = true) {
    if (!this.channel || this.channel.closed) return
    if (this.active) throw Error('请等当前操作完成。')
    const tools = this.collect(caps)
    const previous = this.tools
    const root = '/skills-' + crypto.randomUUID()
    try {
      for (const s of caps.skills) {
        const dir = root + '/' + s.name + '/'
        this.readonly.writeFile(dir + 'SKILL.md', skillDocument(s), { mode: 0o444 })
        for (const [f, data] of s.files) this.readonly.writeFile(dir + f, data, { mode: 0o444 })
      }
      this.tools = tools
      const { output, reserve, keep } = limits(profile)
      const names = [...nativeNames, ...tools.map((t) => 'mcp__wb__' + t.name)]
      const state = await quoteTimeout(
        this.channel.request('apply_capabilities', {
          expected_revision: this.control?.revision ?? 0,
          tools: names,
          refresh: refresh ? 'wb' : undefined,
          system: this.options.prompt(caps, profile),
          mode: 'compose',
          skill_count: caps.skills.length,
          skill_roots: caps.skills.length ? ['/wb' + root] : [],
          max_tokens: output,
          auto_compact: profile.auto,
          reserve,
          keep,
        }),
        20000,
        '能力更新超时。',
      )
      if (
        JSON.stringify(state.tools) !== JSON.stringify(names) ||
        !caps.skills.every((s) => state.skills.includes(s.name))
      )
        throw Error('引擎返回的能力清单不一致。')
      if (this.skillRoot) this.readonly.rm(this.skillRoot, { recursive: true, force: true })
      this.skillRoot = root
      this.control = state
      this.connections.keys = caps.keys
      if (refresh) await this.connections.clear()
    } catch (e) {
      this.tools = previous
      this.readonly.rm(root, { recursive: true, force: true })
      // The server could already have published part of a failed update.
      // Never execute against an indeterminate mapping. Reopen from JSONL.
      await this.stopAgent()
      throw e
    }
  }
  async usage() {
    if (!this.channel || this.channel.closed) return null
    return this.channel.request('get_context_usage')
  }
  async startAgent(profile) {
    const vm = await this.ensure()
    if (this.channel && !this.channel.closed) return
    this.cb.status('连接 AgentC')
    const { window, output, reserve, keep } = limits(profile)
    const caps = this.options.current()
    this.tools = this.collect(caps)
    this.connections.keys = caps.keys
    const cache = {
      openai: {
        fetched: Date.now(),
        base,
        models: [{ id: alias, ctx: window, max: output, reasoning: true, image: profile.vision }],
      },
    }
    const mcp = { servers: { wb: { command: '/run/kw/bin/wb_tools', args: [], timeout_ms: 120000 } } }
    const init = await vm.exec(
      'sh',
      [
        '-c',
        'set -e; mkdir -p "$1"; printf "%s" "$2" > "$1/models-cache.jsonc"; printf "%s" "$3" > "$1/mcp.jsonc"',
        'setup',
        configDir,
        JSON.stringify(cache),
        JSON.stringify(mcp),
      ],
      { signal: this.life.signal },
    )
    if (init.exitCode !== 0) throw Error('无法初始化 AgentC。')
    if (!this.server) {
      this.server = await vm.spawn(
        'busybox',
        ['nc', '-lk', '-s', '127.0.0.1', '-p', '7827', '-e', '/run/kw/bin/wb_model'],
        { pty: false },
      )
      this.server.stdout.cancel().catch(() => {})
      this.server.stderr.cancel().catch(() => {})
    }
    const args = [
      '--managed-mcp',
      'wb',
      '--mode',
      'rpc',
      '--offline',
      '--no-approve',
      // Run as the same Alpine user as the SDK terminal. Unkernel owns the
      // mounts and guest network. Host tools are explicitly registered below.
      '--sandbox',
      'none',
      '--access',
      'read-write',
      '--approval',
      'auto',
      '--network',
      'allow',
      '--provider',
      'openai',
      '--model',
      alias,
      '--api-key',
      'internal',
      '--base-url',
      base,
      '--session-dir',
      '/history',
      '--system',
      this.options.prompt(caps, profile),
      '--max-tokens',
      String(output),
      '--thinking',
      profile.thinking === 'auto' ? 'medium' : profile.thinking,
      '--compact-reserve',
      String(reserve),
      '--compact-keep',
      String(keep),
      '--tools',
      [...nativeNames, ...this.tools.map((t) => 'mcp__wb__' + t.name)].join(','),
    ]
    if (!profile.auto) args.push('--no-auto-compact')
    if (this.t.history.length) args.push('--session', '/history/' + this.t.history[0].name)
    const proc = (this.proc = await vm.spawn('/wb/agentc', args, { cwd: '/workspace', pty: false }))
    this.err = ''
    proc.stderr
      .pipeThrough(new TextDecoderStream())
      .pipeTo(
        new WritableStream({
          write: (chunk) => {
            this.err = (this.err + chunk).slice(-2500)
          },
        }),
      )
      .catch(() => {})
    const channel = (this.channel = new Channel(
      proc,
      (e) => {
        if (this.disposed || this.proc !== proc || !this.active) return
        this.active.disclosure?.observe(e)
        this.cb.event(e)
        if (e.type === 'agent_settled') this.active.resolve(e)
      },
      (err) => {
        if (!this.disposed && this.proc === proc) {
          this.active?.reject(err)
        }
      },
    ))
    const hello = await quoteTimeout(channel.request('hello'), 20000, 'AgentC 启动超时。')
    if (hello.protocol !== 'agentc-rpc' || hello.version !== 1) throw Error('AgentC 协议版本不匹配。')
    if (!hello.capabilities?.includes('managed_capabilities_v1')) throw Error('引擎缺少能力管理接口。')
    this.control = null
    this.processId = crypto.randomUUID()
    await this.apply(caps, profile, false)
    const state = await channel.request('get_state')
    if (
      this.t.history.length &&
      !state.messages &&
      this.t.messages.some((m) => m.status === 'done' && m.role === 'assistant')
    )
      throw Error('无法恢复原有模型上下文，请新建对话。')
    this.cb.status('环境就绪')
  }
  async turn(profile, text, attached = [], compact = false) {
    this.history()
    await this.startAgent(profile)
    const images = []
    for (const path of attached)
      if (profile.vision && imageType(path) && !/\.svg$/i.test(path))
        images.push(await asImage(fileAt(this.fs, path)))
    const c = this.channel
    const deferred = Promise.withResolvers()
    deferred.promise.catch(() => {})
    const active = (this.active = {
      ...deferred,
      disclosure: skillDisclosure(this.options.current(), '/wb' + this.skillRoot, this.options.event),
      images,
      profile,
      sessionId: this.t.id,
      controller: new AbortController(),
    })
    try {
      if (compact) await c.request('compact')
      else {
        await c.request('prompt', { text: withAttachments(text, attached) })
        const event = await deferred.promise
        if (event.disposition !== 'completed' || ['error', 'aborted', 'length'].includes(event.stop_reason))
          throw Error(
            active.transportError ||
              event.error ||
              (event.stop_reason === 'length' ? '达到最大输出长度，请在设置中调高。' : '本轮未能完成。'),
          )
      }
      const state = await quoteTimeout(c.request('get_state'), 15000, '未能保存本轮状态。')
      this.life.signal.throwIfAborted()
      const history = this.history(state.session_file, true)
      if (!history.length) throw Error('AgentC 未写入会话，无法确认已保存。')
      return { history, tokens: state.context_tokens }
    } catch (e) {
      throw Error(modelError(active.transportError || e.message))
    } finally {
      this.active = null
      active.controller.abort()
    }
  }
  async capture(label, signal) {
    const vm = await this.ensure()
    await verifyImage(
      new URL('alpine.erofs', this.options.assets),
      AbortSignal.any([signal, this.life.signal]),
    )
    // A live source continues after a durable commit. External RPC connections
    // are never replayed. The restored branch reopens AgentC from its JSONL.
    let result, failure
    const started = performance.now()
    for (;;) {
      signal.throwIfAborted()
      try {
        await vm.snapshot({
          forkDisks: true,
          dropCaches: true,
          commitTimeoutMs: 120000,
          commit: async (snap, abort) => {
            try {
              const live = AbortSignal.any([signal, abort, this.life.signal])
              live.throwIfAborted()
              this.history()
              const trees = Object.fromEntries(
                Object.entries(this.fs).map(([k, fs]) => {
                  validateMount(fs)
                  return [k, fs.exportTree()]
                }),
              )
              result = await this.options.snapshots.saveSnapshot(
                this.t,
                label,
                trees,
                encodeSnapshot(snap),
                snap.ttys?.length || 0,
                !!snap.devices?.network,
                live,
              )
            } catch (e) {
              failure = e
              throw e
            }
          },
          hold: () => 'continue',
        })
        if (!result) throw Error('未能保存快照。')
        return result
      } catch (e) {
        if (failure) throw failure
        if (result) return result
        // Only retry a transient busy *before* commit. Never replay a tool.
        if (!/did not park|host file systems:|in flight|packets? .*way|busy/i.test(e.message)) throw e
        if (performance.now() - started > 6500) throw Error('后台仍在读写。请稍后再保存快照。')
        await sleep(150)
      }
    }
  }
  async terminal(id) {
    const vm = await this.ensure()
    if (id || this.terminals.size) {
      const key = id ?? this.terminals.keys().next().value
      const term = this.terminals.get(key)
      if (!term) throw Error('找不到待接管的终端。')
      this.terminals.delete(key)
      return term
    }
    return vm.spawn('sh', ['-i'], {
      detachable: true,
      user: 1000,
      cwd: '/workspace',
      cols: 80,
      rows: 15,
      env: { TERM: 'xterm-256color', PS1: '\\w $ ' },
    })
  }
  async stop() {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribe()
    clearTimeout(this.dirty)
    const active = this.active
    if (active) {
      this.channel?.request('abort').catch(() => {})
      active.controller.abort()
      active.reject(Error('已停止'))
    }
    this.channel?.fail(Error('运行环境已停止。'))
    this.life.abort()
    if (this.vm) await Promise.race([this.vm.stop().catch(() => {}), sleep(1400)])
  }
}
