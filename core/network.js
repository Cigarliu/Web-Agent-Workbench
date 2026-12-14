import { relay } from './provider.js'

export function networkOptions(input) {
  if (!input || input.mode === 'off') return { mode: 'off' }
  if (input.mode === 'wisp') {
    const u = new URL(input.url)
    if (
      !(u.protocol === 'wss:' || (u.protocol === 'ws:' && ['localhost', '127.0.0.1'].includes(u.hostname))) ||
      u.password ||
      u.username ||
      u.hash ||
      !u.pathname.endsWith('/')
    )
      throw Error('请填写以 / 结尾的 wss:// 地址。本机也可用 ws://127.0.0.1。')
    if (location.protocol === 'https:' && u.protocol !== 'wss:') throw Error('HTTPS 页面需要 WSS。')
    return { mode: 'wisp', url: u.href }
  }
  if (input.mode !== 'local') throw Error('未知网络方式。')
  const targets = Array.from(new Set((input.targets || []).map((x) => x.trim().toLowerCase())))
  if (
    targets.length > 128 ||
    targets.some((s) => !/^([a-z0-9-]+\.)*[a-z0-9-]+:[1-9][0-9]{0,4}$/.test(s) || +s.split(':')[1] > 65535)
  )
    throw Error('请逐行填写主机和端口，例如 example.org:443。')
  return { mode: 'local', targets }
}
export async function networkDevice(config, signal) {
  const mode = networkOptions(config)
  if (mode.mode === 'off') return undefined
  let servers = mode.url
  if (mode.mode === 'local') {
    const token = await relay(signal)
    if (!token) throw Error('当前站点没有本机网关，请使用便携启动器或指定 Wisp。')
    const headers = { 'X-Workbench': 'client', 'X-Session': token, 'Content-Type': 'application/json' }
    const r = await fetch('/_wb/network', {
      method: 'POST',
      headers,
      body: JSON.stringify({ targets: mode.targets }),
      signal,
      redirect: 'error',
      credentials: 'omit',
    })
    const id = await r.text()
    if (!r.ok || !/^[-\w]{43}$/.test(id)) throw Error('本机网关未授权本次连接。')
    const revoke = () =>
      fetch('/_wb/network', {
        method: 'POST',
        headers,
        body: JSON.stringify({ revoke: id }),
        redirect: 'error',
        credentials: 'omit',
        keepalive: true,
      }).catch(() => {})
    if (signal.aborted) {
      revoke()
      signal.throwIfAborted()
    }
    signal.addEventListener('abort', revoke, { once: true })
    servers = 'ws://' + location.host + '/_wb/net/' + id + '/'
  }
  return { kind: 'net', backend: { kind: 'wisp', servers } }
}
