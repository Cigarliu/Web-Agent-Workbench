import { version } from './build.js'
import { relay } from './provider.js'
import { Validator } from '@cfworker/json-schema'
import { z } from 'zod'
export function validateToolName(name) {
  if (typeof name !== 'string' || !/^[a-z0-9_]{1,55}$/.test(name))
    throw Object.assign(Error('工具名称只允许 1 到 55 个小写字母、数字或下划线。'), {
      code: 'INVALID_TOOL_NAME',
    })
}
const id = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,19}$/, '服务 ID 请用小写字母开头，限 20 位小写字母、数字和下划线。')
const bytes = (s) => new TextEncoder().encode(s).length
export function definition(input) {
  const server = { id: id.parse(input.id), kind: input.kind, enabled: true }
  if (server.kind === 'quickjs') {
    if (!input.code?.trim() || bytes(input.code) > 65536 || input.code.includes('\0'))
      throw Error('请输入 64 KiB 以内的 QuickJS MCP 程序。')
    return { ...server, code: input.code }
  }
  if (server.kind !== 'http') throw Error('请选择 Streamable HTTP 或 Alpine QuickJS。')
  const url = new URL(input.url)
  if (
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error('使用 HTTPS 或本机 HTTP，地址中不要包含认证信息、查询参数或锚点。')
  return { ...server, url: url.href, direct: !!input.direct, needsKey: !!input.key }
}
function schemaGuard(schema) {
  if (!schema || schema.type !== 'object' || bytes(JSON.stringify(schema)) > 65536)
    throw Error('工具参数必须是 64 KiB 以内的 JSON Schema 对象。')
  const validate = new Validator(schema, '2020-12')
  return (data) => {
    const result = validate.validate(data)
    if (!result.valid) throw Error('工具参数未通过校验。' + result.errors[0]?.error)
    return data
  }
}
export function extensionTools(servers, resolve, custom = [], active, dispatch) {
  const tools = []
  // This is a runtime capability, not an extra member of the application's extension.
  if (custom.some((t) => t.effect === 'write')) {
    const schema = {
      type: 'object',
      additionalProperties: false,
      properties: { operationId: { type: 'string', minLength: 1, maxLength: 160 } },
    }
    const parse = schemaGuard(schema)
    tools.push({
      name: 'write_status',
      description:
        'Read-only. Omit operationId to list pending writes in this conversation. Supply the original operationId to verify one receipt without submitting the write. An unknown result is not a rejection. Waiting or resending cannot resolve it. If still unknown, report it for host verification. Do not repeat a committed change.',
      inputSchema: schema,
      call: (args, requestId) => dispatch(null, args, active(), parse, requestId),
    })
  }
  for (const m of servers.filter((s) => s.enabled))
    for (const spec of m.tools) {
      const slot = m.id + '__' + spec.name.toLowerCase().replace(/[^A-Za-z0-9_]/g, '_')
      const parse = schemaGuard(spec.inputSchema)
      tools.push({
        name: slot,
        network: m.kind === 'http',
        description: spec.description || spec.name,
        inputSchema: spec.inputSchema,
        call: (args) => resolve(m, spec.name, parse(args)),
      })
    }
  for (const t of custom) {
    const parse = schemaGuard(t.inputSchema)
    if (typeof t.run !== 'function') throw Error('缺少工具实现。')
    tools.push({
      name: t.name,
      network: !!t.network,
      description: t.description,
      inputSchema: t.inputSchema,
      call: async (args, requestId) => {
        const signal = active?.()
        if (!signal) throw Error('当前没有有效的请求。')
        signal.throwIfAborted()
        if (dispatch) return dispatch(t, args, signal, parse, requestId)
        const result = await t.run(parse(args), { signal })
        signal.throwIfAborted()
        return { content: [{ type: 'text', text: JSON.stringify(result ?? null) }] }
      },
    })
  }
  const names = new Set(['quickjs', 'present', 'preview_file'])
  for (const t of tools) {
    validateToolName(t.name)
    if (names.has(t.name)) throw Object.assign(Error('工具重名。' + t.name), { code: 'DUPLICATE_TOOL' })
    names.add(t.name)
  }
  if (names.size > 256 || bytes(JSON.stringify(tools)) > 800000)
    throw Error('工具清单超出 AgentC 容量。请先停用部分服务。')
  return tools
}
class Pipes {
  constructor(proc) {
    this.proc = proc
    this.w = proc.stdin.getWriter()
  }
  async start() {
    void this.proc.stderr.cancel().catch(() => {})
    this.pump().catch((e) => {
      this.onerror?.(e)
      this.close()
    })
  }
  async pump() {
    let line = ''
    for await (const chunk of this.proc.stdout.pipeThrough(new TextDecoderStream())) {
      line += chunk
      if (line.length > 2097152) throw Error('MCP 响应过长。')
      let i
      while ((i = line.indexOf('\n')) !== -1) {
        const message = line.slice(0, i).trim()
        line = line.slice(i + 1)
        if (message) this.onmessage?.(JSON.parse(message))
      }
    }
    await this.close()
  }
  async send(msg) {
    await this.w.write(JSON.stringify(msg) + '\n')
  }
  async close() {
    if (this.closed) return
    this.closed = true
    await this.proc.close().catch(() => {})
    this.onclose?.()
  }
}
async function remoteTransport(m, key, signal) {
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
  if (m.needsKey && !key) throw Error('请为 ' + m.id + ' 重新填写密钥。')
  const token = m.direct ? null : await relay(signal)
  return new StreamableHTTPClientTransport(new URL(m.url), {
    fetch: async (url, init = {}) => {
      if (new URL(url).href !== m.url) throw Error('MCP 地址已改变。')
      const headers = new Headers(init.headers)
      if (key) headers.set('Authorization', 'Bearer ' + key)
      if (token) {
        headers.set('X-Workbench', 'client')
        headers.set('X-Session', token)
        headers.set('X-Endpoint', m.url)
        headers.set('X-Mcp-Method', init.method || 'GET')
      }
      const signals = [signal, init.signal].filter(Boolean)
      return fetch(token ? '/_wb/mcp' : url, {
        ...init,
        headers,
        method: token ? 'POST' : init.method,
        signal: AbortSignal.any(signals),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        cache: 'no-store',
      })
    },
  })
}
export async function connectMCP(server, key, kernel, lifetime) {
  const [{ Client }, { CfWorkerJsonSchemaValidator }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/validation/cfworker'),
  ])
  const client = new Client(
    { name: 'workbench', version },
    { jsonSchemaValidator: new CfWorkerJsonSchemaValidator() },
  )
  const life = new AbortController()
  const signal = AbortSignal.any([life.signal, lifetime])
  signal.throwIfAborted()
  const transport =
    server.kind === 'http'
      ? await remoteTransport(server, key, signal)
      : new Pipes(
          await (
            await kernel()
          ).spawn('qjs', ['--std', '-e', server.code], { pty: false, cwd: '/workspace' }),
        )
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    lifetime.removeEventListener('abort', close)
    if (!signal.aborted && transport.sessionId)
      await Promise.race([
        transport.terminateSession().catch(() => {}),
        new Promise((r) => setTimeout(r, 800)),
      ])
    life.abort()
    await client.close().catch(() => {})
    await transport.close().catch(() => {})
  }
  lifetime.addEventListener('abort', close, { once: true })
  try {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(20000)])
    await client.connect(transport, { signal: deadline, timeout: 18000 })
    const tools = []
    let cursor
    const seen = new Set()
    do {
      if (seen.has(cursor)) throw Error('服务返回了重复的分页游标。')
      seen.add(cursor)
      const list = await client.listTools({ cursor }, { signal: deadline, timeout: 16000 })
      for (const t of list.tools)
        tools.push({
          name: t.name,
          description: (t.description || t.name).slice(0, 4000),
          inputSchema: t.inputSchema,
        })
      if (tools.length > 253) throw Error('服务工具数量超出容量。')
      cursor = list.nextCursor
    } while (cursor)
    if (!tools.length) throw Error('MCP 服务没有提供可用工具。')
    tools.sort((a, b) => a.name.localeCompare(b.name))
    return {
      tools,
      close,
      async run(name, args, stop) {
        const r = await client.callTool({ name, arguments: args }, undefined, {
          signal: AbortSignal.any([signal, stop]),
          timeout: 90000,
        })
        const content = r.content.filter((x) => x.type === 'text')
        if (!content.length && r.structuredContent)
          content.push({ type: 'text', text: JSON.stringify(r.structuredContent) })
        if (!content.length) throw Error('服务没有返回可交给模型的文本或结构化结果。')
        if (bytes(JSON.stringify(content)) > 524288) throw Error('MCP 回执超过 512 KiB。')
        return { content, isError: !!r.isError }
      },
    }
  } catch (e) {
    await close()
    throw e
  }
}
export class Connections {
  constructor(kernel, life, keys) {
    this.kernel = kernel
    this.life = life
    this.keys = keys
    this.clients = new Map()
  }
  async call(server, name, args, signal) {
    if (!this.clients.has(server.id)) {
      const pending = connectMCP(server, this.keys.get(server.id), this.kernel, this.life)
      this.clients.set(server.id, pending)
    }
    const current = this.clients.get(server.id)
    try {
      const client = await current
      if (JSON.stringify(client.tools) !== JSON.stringify(server.tools))
        throw Error('MCP 工具清单已变化，请在能力管理中重新发现并确认。')
      return await client.run(name, args, signal)
    } catch (e) {
      if (this.clients.get(server.id) === current) this.clients.delete(server.id)
      await current.then((c) => c.close()).catch(() => {})
      throw e
    }
  }
  async clear() {
    const existing = Array.from(this.clients.values())
    this.clients.clear()
    await Promise.allSettled(existing.map((p) => p.then((c) => c.close())))
  }
}
