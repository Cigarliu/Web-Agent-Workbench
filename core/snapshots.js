import { openDB } from 'idb'
import { buildId, previousBuildId, priorManifestId, priorAgentBuildId, priorKernelBuildId, prior015BuildId } from './build.js'

const compatible = (id) => [buildId, previousBuildId, priorManifestId, priorAgentBuildId, priorKernelBuildId, prior015BuildId].includes(id)

// Separate DB keeps the v7 session database readable by earlier Workbench builds.
export function createSnapshots(suffix = '') {
  let opened
  function store() {
    return (opened ??= openDB('agent-workbench-snapshots' + suffix, 1, {
      upgrade(db) {
        db.createObjectStore('catalog')
        db.createObjectStore('payload')
      },
    }).catch((e) => {
      opened = undefined
      throw e
    }))
  }
  async function listSnapshots(sessionId) {
    const rows = await (await store()).getAll('catalog')
    return rows
      .filter((r) => !sessionId || r.sessionId === sessionId)
      .map((r) => ({
        ...r,
        compatible: compatible(r.build),
        legacy: r.build === previousBuildId,
        filesOnly: r.build !== buildId,
      }))
      .sort((a, b) => b.createdAt - a.createdAt)
  }
  async function readSnapshot(id) {
    const db = await store()
    const meta = await db.get('catalog', id)
    if (!meta) throw Error('找不到这个快照，可能已删除。')
    if (!compatible(meta.build)) throw Error('快照与当前内核或镜像不兼容，请使用创建时的版本。')
    const payload = await db.get('payload', id)
    if (!payload || payload.id !== id || payload.session?.id !== meta.sessionId) throw Error('快照不完整。')
    try {
      if (meta.build === previousBuildId) {
        if ('manifest' in payload) throw Error()
      } else if (!payload.manifest || payload.manifest !== (await manifest(meta, payload))) throw Error()
    } catch {
      throw Error('快照校验失败，已保留当前环境。')
    }
    return { meta, payload, filesOnly: meta.build !== buildId }
  }
  async function writePair(id, meta, payload, signal) {
    const db = await store()
    signal?.throwIfAborted()
    const tx = db.transaction(['catalog', 'payload'], 'readwrite', { durability: 'strict' })
    const abort = () => {
      try {
        tx.abort()
      } catch {}
    }
    signal?.addEventListener('abort', abort, { once: true })
    const writes = [tx.done]
    try {
      for (const [name, value] of [
        ['catalog', meta],
        ['payload', payload],
      ]) {
        const s = tx.objectStore(name)
        writes.push(value ? s.add(value, id) : s.delete(id))
      }
      await Promise.all(writes)
    } catch (e) {
      abort()
      await Promise.allSettled(writes)
      if (e.name === 'QuotaExceededError') throw Error('存储空间不足。请删除不需要的快照后重试。')
      throw e
    } finally {
      signal?.removeEventListener('abort', abort)
    }
  }
  async function deleteSnapshot(id) {
    if (!(await (await store()).get('catalog', id))) throw Error('快照已删除或不存在。')
    await writePair(id)
  }
  function treeBytes(node) {
    let size = node.data?.byteLength || 0
    if (node.children) for (const item of node.children.values()) size += treeBytes(item)
    return size
  }
  // IndexedDB keeps key order, Maps and byte arrays. Include inode identity and
  // every directory entry while hashing each hard-linked file only once.
  async function manifest(meta, { session, trees, sha, compressed }) {
    const nodes = [],
      ids = new Map(),
      pending = []
    function visit(node) {
      if (ids.has(node)) return ids.get(node)
      const id = nodes.length
      if (id >= 12003) throw Error('快照目录过大。')
      ids.set(node, id)
      const { data, children, ...entry } = node
      nodes.push(entry)
      if (data !== undefined) {
        if (!(data instanceof Uint8Array)) throw Error('文件无效。')
        pending.push(
          digest(data).then((hash) => {
            entry.data = hash
          }),
        )
      }
      if (children !== undefined) {
        if (!(children instanceof Map)) throw Error('目录无效。')
        entry.children = Array.from(children, ([name, child]) => [name, visit(child)])
      }
      return id
    }
    const mounts = Object.entries(trees).map(([key, tree]) => [key, tree.next, visit(tree.root)])
    await Promise.all(pending)
    return digest(new TextEncoder().encode(JSON.stringify([meta, session, sha, compressed, mounts, nodes])))
  }
  async function saveSnapshot(t, label, trees, bytes, terminals, network, signal) {
    // Each file occurs once. Rebuild the session's ordinary file arrays from the
    // 9p trees after restoring. Do not serialize profile, routes, tokens or callbacks.
    const { workspace, input, history, ...rest } = t
    const session = structuredClone(rest)
    session.nativeHistoryFile = history[0]?.name ?? null
    const id = crypto.randomUUID()
    const createdAt = Date.now()
    const raw = new Blob([bytes])
    const compressed = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function'
    const [machine, sha] = await Promise.all([
      compressed
        ? new Response(raw.stream().pipeThrough(new CompressionStream('gzip'), { signal })).blob()
        : raw,
      digest(bytes),
    ])
    const meta = {
      id,
      name: label || t.title,
      title: t.title,
      sessionId: t.id,
      createdAt,
      build: buildId,
      terminals,
      network,
      machineBytes: bytes.byteLength,
      storedMachineBytes: machine.size,
      size:
        machine.size +
        Object.values(trees).reduce((n, x) => n + treeBytes(x.root), 0) +
        new Blob([JSON.stringify(session)]).size,
    }
    const payload = { id, session, trees, sha, machine, compressed }
    payload.manifest = await manifest(meta, payload)
    await writePair(id, meta, payload, signal)
    return { ...meta, compatible: true, legacy: false }
  }
  return {
    listSnapshots,
    readSnapshot,
    deleteSnapshot,
    saveSnapshot,
    close() {
      opened?.then((d) => d.close()).catch(() => {})
      opened = undefined
    },
  }
}
export async function machineBytes(payload, expected) {
  try {
    if (!Number.isSafeInteger(expected) || expected < 1 || expected > 384 * 1024 * 1024) throw Error()
    const raw = payload.machine.stream()
    const stream = payload.compressed ? raw.pipeThrough(new DecompressionStream('gzip')) : raw
    const bytes = new Uint8Array(expected)
    let offset = 0
    for await (const chunk of stream) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    if (offset !== expected || (await digest(bytes)) !== payload.sha) throw Error()
    return bytes
  } catch {
    throw Error('快照校验失败，已保留当前环境。')
  }
}

async function digest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
}
