// Only this page owns the route table. The worker receives names and a private
// port, never host callback source, browser credentials or destination URLs.
export function makeRoutes(routes = {}) {
  if (
    !routes ||
    typeof routes !== 'object' ||
    Array.isArray(routes) ||
    ![null, Object.prototype].includes(Object.getPrototypeOf(routes))
  )
    throw TypeError('需要域名及处理方式。')
  const table = Object.create(null)
  for (const [key, handler] of Object.entries(routes)) {
    const name = key.trim().toLowerCase()
    if (
      name.length > 253 ||
      !/[a-z]/.test(name) ||
      name.split('.').some((x) => !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(x)) ||
      name in table ||
      name === 'localhost' ||
      name.endsWith('.localhost') ||
      /^0x[\da-f]+$/i.test(name)
    )
      throw Error('请使用唯一的虚拟域名，例如 data.internal。')
    if (typeof handler === 'function') {
      table[name] = handler
      continue
    }
    if (typeof handler !== 'string') throw TypeError('路由目标需要网址或处理函数。')
    const url = new URL(handler)
    if (
      !(
        url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      ) ||
      url.username ||
      url.password ||
      url.hash ||
      url.search ||
      handler.includes('?') ||
      handler.includes('#')
    )
      throw Error('路由请使用无凭据、查询参数或片段的 HTTPS 基址。本机可用 HTTP。')
    table[name] = url.href.replace(/\/+$/, '')
  }
  if (Object.keys(table).length > 254) throw Error('最多支持 254 个映射域名。')
  return Object.freeze(table)
}

const forward = new Set(['range', 'if-range', 'if-modified-since', 'if-none-match'])
const copy = new Set([
  'content-range',
  'etag',
  'last-modified',
  'accept-ranges',
  'content-type',
  'content-length',
])
async function answer(handler, data, signal) {
  const u = new URL(data.url)
  if (u.protocol !== 'http:' || u.host !== data.name || !['GET', 'HEAD'].includes(data.method))
    return new Response(null, { status: 400 })
  const { method, headers } = data
  if (typeof handler === 'function') return handler(new Request(u, { method, headers, signal }))
  // Appending a path can never replace the mapped origin, even for //host.
  // Block encoded separators and traversal before a server can decode them.
  if (/%(?:2e|2f|5c|25)/i.test(u.pathname)) return new Response(null, { status: 400 })
  const dest = new URL(handler + u.pathname + u.search)
  if (!dest.href.startsWith(handler + '/')) return new Response(null, { status: 400 })
  return fetch(dest, {
    method,
    signal,
    headers: headers.filter(([k]) => forward.has(k)),
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  })
}
export function withRoutes(net, table, signal, needsDevice = false) {
  const names = Object.keys(table)
  if (!names.length && !needsDevice) return net
  const spec = net ?? { kind: 'net', backend: { kind: 'fetch' } }
  if (!names.length) return spec
  const { port1, port2 } = new MessageChannel()
  const runs = new Map()
  signal.throwIfAborted()
  signal.addEventListener(
    'abort',
    () => {
      for (const c of runs.values()) c.abort()
      runs.clear()
      port1.close()
    },
    { once: true },
  )
  port1.onmessage = async ({ data }) => {
    const { id, name } = data
    if (data.abort) {
      runs.get(id)?.abort()
      return
    }
    const controller = new AbortController()
    runs.set(id, controller)
    const stop = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(60000)])
    try {
      if (!Object.hasOwn(table, name)) throw Error()
      const result = await Promise.race([
        answer(table[name], data, stop),
        new Promise((_, reject) => stop.addEventListener('abort', () => reject(stop.reason), { once: true })),
      ])
      if (!(result instanceof Response) || result.status < 200 || result.bodyUsed) throw Error()
      // Fetch exposes decoded bytes. Content-Length may still describe the
      // compressed stream, even when CORS hides Content-Encoding.
      const headers = Array.from(result.headers).filter(
        ([k]) => copy.has(k) && (k !== 'content-length' || data.method === 'HEAD'),
      )
      const body = data.method === 'HEAD' ? null : result.body
      if (data.method === 'HEAD') await result.body?.cancel()
      port1.postMessage({ id, status: result.status, headers, body }, body ? [body] : [])
    } catch {
      if (!signal.aborted && !controller.signal.aborted)
        port1.postMessage({ id, status: 502, headers: [], body: null })
    } finally {
      runs.delete(id)
    }
  }
  return { ...spec, webFetch: { port: port2, names } }
}
