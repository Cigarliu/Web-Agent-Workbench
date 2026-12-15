import { frameCheckpoint } from './prompts.js'
export const defaults = {
  endpoint: 'http://127.0.0.1:8000/v1',
  model: '',
  key: '',
  window: 65536,
  output: 4096,
  thinking: 'auto',
  vision: false,
  auto: true,
  reserve: 0,
  keep: 0,
  transport: 'auto',
  extra: '',
  instructions: '',
}
const openCodeGo = 'https://opencode.ai/inference/go/openai/v1'
export function endpoint(value) {
  const u = new URL(value.trim())
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.hash || u.search)
    throw Error('请填写不含密码、参数和锚点的 HTTP 或 HTTPS 地址。')
  u.pathname = u.pathname.replace(/\/+$/, '').replace(/\/(models|chat\/completions)$/, '') || '/v1'
  if (
    u.origin === 'https://opencode.ai' &&
    ['/zen/go', '/zen/go/v1', '/inference/go', '/inference/go/v1'].includes(u.pathname)
  )
    return openCodeGo
  return u.href.replace(/\/+$/, '')
}
export function safeSettings(p) {
  const { key, ...safe } = p
  // Arbitrary provider options can contain credentials. Keep them in this tab only.
  delete safe.extra
  return { ...safe, needsKey: !!key }
}
export function limits(p) {
  const window = Number(p.window),
    output = Number(p.output)
  if (
    !Number.isInteger(window) ||
    window < 4096 ||
    window > 16777216 ||
    !Number.isInteger(output) ||
    output < 1 ||
    output > window - 2048
  )
    throw Error('窗口至少 4096，最大输出需给输入留出 2048 个词元。')
  const reserve =
    Number(p.reserve) || Math.min(window - 1536, Math.max(output + 1024, Math.ceil(window * 0.2)))
  const keep = Number(p.keep) || Math.min(20000, Math.floor((window - reserve) * 0.42))
  if (
    !Number.isInteger(reserve) ||
    reserve < output ||
    reserve > window - 1024 ||
    !Number.isInteger(keep) ||
    keep < 1 ||
    keep >= window - reserve
  )
    throw Error('预留量至少等于最大输出。近期保留量须小于压缩触发点。')
  return { window, output, reserve, keep, threshold: window - reserve }
}
export function normalize(raw) {
  const p = { ...defaults, ...raw }
  let address
  try {
    address = endpoint(p.endpoint)
  } catch {
    throw Error('请填写有效的 API 地址，例如 http://127.0.0.1:8000/v1')
  }
  if (!p.model.trim() || p.model.length > 256 || /[\x00-\x1f]/.test(p.model))
    throw Error('请选择或填写模型 ID。')
  const l = limits(p)
  extraParams(p.extra)
  if (!['auto', 'off', 'low', 'medium', 'high'].includes(p.thinking)) throw Error('请选择思考强度。')
  return {
    ...p,
    needsKey: false,
    endpoint: address,
    model: p.model.trim(),
    key: p.key.trim(),
    window: l.window,
    output: l.output,
    reserve: Number(p.reserve) || 0,
    keep: Number(p.keep) || 0,
  }
}
function extraParams(str) {
  if (!str?.trim()) return {}
  let params
  try {
    params = JSON.parse(str)
  } catch {
    throw Error('附加参数须为合法的 JSON 对象。')
  }
  if (!params || Array.isArray(params) || typeof params !== 'object') throw Error('附加参数须为 JSON 对象。')
  for (const k of Object.keys(params)) {
    if (
      ![
        'temperature',
        'top_p',
        'top_k',
        'min_p',
        'frequency_penalty',
        'presence_penalty',
        'repetition_penalty',
        'seed',
        'chat_template_kwargs',
        'parallel_tool_calls',
        'reasoning_effort',
      ].includes(k)
    )
      throw Error('附加参数不支持 ' + k)
  }
  return params
}
// A native transport failure can occur after the model has already invoked tools.
// Do not retry on the user's behalf or claim that a failed turn rolled back writes.
export function modelError(message) {
  if (message === 'transport error -104')
    return '模型回复中途断开（-104）。请检查模型服务和连接，重试前先核对工作区里已生成的文件。'
  if (message === 'transport error -110')
    return '本次模型请求超时（-110）。请检查服务负载，重试前先核对工作区里已生成的文件。'
  return message
}
export async function relay(signal) {
  try {
    const r = await fetch('/_wb/health', {
      cache: 'no-store',
      headers: { 'X-Workbench': 'client' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
    })
    const token = await r.text()
    return r.ok && /^[\w-]{43}$/.test(token) ? token : null
  } catch {
    return null
  }
}
export async function request(p, path, body, signal, sessionId) {
  const address = endpoint(p.endpoint)
  const token = p.transport !== 'direct' && (await relay(signal))
  const headers = { Accept: path === 'models' ? 'application/json' : 'text/event-stream' }
  if (address === openCodeGo && path === 'chat') {
    if (!token)
      throw Error(
        'OpenCode Go 需要由客户端发送会话标识。请用配套启动器并选择自动连接，或配置自己的转发服务。',
      )
    if (!sessionId) throw Error('模型请求缺少对话标识。')
    // Derive a provider-specific public identifier. Never expose the local relay nonce or raw session ID.
    const digest = await crypto.subtle.digest('SHA-256', enc.encode('opencode-go/' + sessionId))
    headers['X-OpenCode-Session'] = Array.from(new Uint8Array(digest, 0, 16), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
  }
  if (p.key.trim()) headers.Authorization = 'Bearer ' + p.key.trim()
  if (body) headers['Content-Type'] = 'application/json'
  if (token) Object.assign(headers, { 'X-Workbench': 'client', 'X-Session': token, 'X-Endpoint': address })
  const url = token ? '/_wb/' + path : address + (path === 'chat' ? '/chat/completions' : '/models')
  let result
  try {
    result = await fetch(url, {
      method: token || body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal,
    })
  } catch (e) {
    if (signal.aborted) throw e
    throw Error(
      token
        ? '本机转发连接中断，请检查启动窗口。'
        : '浏览器无法直连。请检查服务地址、HTTPS 和跨域许可，或用便携版的自动连接。',
    )
  }
  if (!result.ok) {
    const msg =
      {
        400: '模型拒绝了请求，请检查模型参数、工具支持和上下文长度。',
        401: '密钥无效或未填写，请在模型设置中重新输入。',
        403: '请求被拒绝，请检查模型访问权限。',
        404:
          path === 'models'
            ? '此端点没有模型列表，可手动填写模型 ID。'
            : '未找到对话接口，请检查 API 地址和模型 ID。',
        413: '模型请求太大，请缩小附件或压缩上下文。',
        422: '模型不接受当前参数，请检查思考强度或附加选项。',
        429: '模型服务繁忙或已限流，请稍后再试。',
        502: '连接模型失败，请检查服务地址、网络和证书。',
      }[result.status] || '模型服务返回错误。'
    await result.body?.cancel().catch(() => {})
    throw Error(msg + ' (HTTP ' + result.status + ')')
  }
  return result
}
export async function discover(p, signal = new AbortController().signal) {
  p = { ...defaults, ...p }
  const res = await request(p, 'models', null, signal)
  const data = await res.json()
  const go = endpoint(p.endpoint) === openCodeGo
  const rows = (data.data || [])
    .filter((m) => typeof m.id === 'string' && m.id && (!go || !m.type || m.type === 'chat'))
    .map((m) => ({
      id: m.id,
      window: [
        m.context_window,
        m.context_length,
        m.top_provider?.context_length,
        m.max_model_len,
        go && m.limit?.context,
      ].find((v) => Number.isInteger(v) && v > 0 && v <= 16777216),
      output:
        m.max_output_tokens ||
        m.top_provider?.max_completion_tokens ||
        (go && Number.isInteger(m.limit?.output) && m.limit.output > 0 ? m.limit.output : undefined),
      vision:
        m.vision ??
        m.architecture?.input_modalities?.includes('image') ??
        (go && Array.isArray(m.modalities?.input)
          ? m.modalities.input.some(
              (value) => typeof value === 'string' && (value === 'image' || value.startsWith('image/')),
            )
          : undefined),
    }))
  if (!rows.length) throw Error('未发现可用模型，可直接填写模型 ID。')
  return rows
}
const attachmentMarker = '\n\n本轮附件路径（JSON 数据） '
export function withAttachments(text, paths) {
  return paths.length ? text + attachmentMarker + JSON.stringify(paths) : text
}
function references(content, images) {
  if (typeof content !== 'string') return false
  const i = content.lastIndexOf(attachmentMarker)
  if (i === -1) return images.length === 1 && content === images[0].path
  try {
    const paths = JSON.parse(content.slice(i + attachmentMarker.length))
    return Array.isArray(paths) && images.every((image) => paths.includes(image.path))
  } catch {
    return false
  }
}
export function wireBody(p, request, images, disclosure) {
  const data = { model: p.model, messages: request.messages?.map((m) => ({ ...m })), stream: true }
  if (!Array.isArray(data.messages)) throw Error('模型消息格式不正确。')
  if (request.tools?.length) {
    data.tools = disclosure ? disclosure.project(request.tools) : request.tools
  } else frameCheckpoint(data.messages)
  if (request.tool_choice != null) data.tool_choice = request.tool_choice
  data.max_completion_tokens = Math.min(
    Number(request.max_completion_tokens || request.max_tokens) || p.output,
    p.output,
  )
  if (p.thinking !== 'auto' && p.thinking !== 'off') data.reasoning_effort = p.thinking
  if (p.thinking === 'off' && /qwen/i.test(p.model)) data.chat_template_kwargs = { enable_thinking: false }
  if (p.vision && images?.length) {
    const last = data.messages.findLast((m) => m.role === 'user')
    if (references(last?.content, images)) {
      last.content = [
        { type: 'text', text: last.content },
        ...images.map((i) => ({ type: 'image_url', image_url: { url: i.url } })),
      ]
    }
  }
  return { ...data, ...extraParams(p.extra) }
}
// Guest nc forwards exactly one AgentC request per private loopback connection.
// Credential and destination are chosen by the page. Never relay guest headers or URLs.
export async function readRequest(input) {
  const reader = input.getReader(),
    decoder = new TextDecoder()
  let size = null,
    header = '',
    length = 0,
    body
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) throw Error('模型请求中断。')
      let pos = 0
      if (size == null) {
        for (; pos < value.length; pos++) {
          header += String.fromCharCode(value[pos])
          if (header.length > 16384) throw Error('请求头过大。')
          if (header.endsWith('\r\n\r\n')) {
            if (!/^POST \/v1\/chat\/completions HTTP\/1\.[01]\r\n/.test(header)) throw Error('不支持该请求。')
            size = Number(header.match(/\r\ncontent-length:\s*(\d+)\r\n/i)?.[1])
            if (!Number.isSafeInteger(size) || size < 2 || size > 32 * 1024 * 1024)
              throw Error('模型请求须小于 32 MiB。')
            body = new Uint8Array(size)
            pos++
            break
          }
        }
      }
      if (size != null) {
        if (length + value.length - pos > size) throw Error('模型请求长度异常。')
        body.set(value.subarray(pos), length)
        length += value.length - pos
        if (length === size) return JSON.parse(decoder.decode(body))
      }
    }
  } finally {
    reader.releaseLock()
  }
}
const enc = new TextEncoder()
export async function modelCommand(ctx, active) {
  const writer = ctx.stdout.getWriter()
  const write = (t) => writer.write(enc.encode(t))
  let started = false
  try {
    if (!active || active.controller.signal.aborted || active.sending) throw Error('无活动请求。')
    const req = await readRequest(ctx.stdin)
    if (active.sending || active.controller.signal.aborted) throw Error('会话已中断。')
    active.sending = ctx
    const { profile, images, controller } = active
    const response = await request(
      profile,
      'chat',
      wireBody(profile, req, images, active.disclosure),
      AbortSignal.any([ctx.signal, controller.signal]),
      active.sessionId,
    )
    if (!response.headers.get('content-type')?.includes('text/event-stream'))
      throw Error('服务未返回流式对话，请启用 OpenAI 兼容 SSE。')
    started = true
    await write('HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: text/event-stream\r\n\r\n')
    let received = 0
    for await (const chunk of response.body) {
      received += chunk.length
      await writer.write(chunk)
    }
    if (!received) throw Error('模型没有返回内容。')
    if (active) active.transportError = ''
  } catch (e) {
    if (active && active.sending === ctx && !active.controller.signal.aborted)
      active.transportError = e.message
    if (!started)
      await write(
        'HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Type: application/json\r\n\r\n{"error":{"message":"Model request failed"}}',
      ).catch(() => {})
  } finally {
    if (active?.sending === ctx) active.sending = null
    writer.releaseLock()
  }
}
