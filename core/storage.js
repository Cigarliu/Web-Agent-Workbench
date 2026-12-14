import { openDB } from 'idb'
import { defaults, safeSettings } from './provider.js'

export function fresh() {
  return {
    id: crypto.randomUUID(),
    title: '新对话',
    updated: Date.now(),
    messages: [],
    tokens: 0,
    workspace: [],
    input: [],
    history: [],
    draft: '',
    attached: [],
    inputIds: {},
  }
}
export function recover(t) {
  t.inputIds ??= {}
  for (const f of t.input) t.inputIds['/input/' + f.name] ??= crypto.randomUUID()
  for (const m of t.messages) {
    if (m.status === 'running') {
      m.status = 'interrupted'
      m.error = '页面在运行时关闭。已恢复上一次完成的上下文。重试前请检查已生成的文件和待核实的写入。'
    }
  }
  return t
}
// Empty namespace preserves the original single-application databases.
export function partition({ applicationId, workspaceId, userId }) {
  if ([applicationId, workspaceId, userId].every((x) => x === undefined)) return { suffix: '', scope: {} }
  const scope = { applicationId, userId: userId ?? 'local', workspaceId: workspaceId ?? 'default' }
  for (const key of Object.values(scope))
    if (typeof key !== 'string' || !key.trim() || key.length > 128 || key.includes('\0'))
      throw TypeError('请指定有效的 applicationId、userId 和 workspaceId。')
  return { scope, suffix: ':' + JSON.stringify(Object.values(scope)) }
}

export function createStorage(suffix = '') {
  let db,
    closed = false
  // A request can throw synchronously before IDB has a chance to abort its
  // transaction. Keep the record, list and selected session in one commit.
  async function updateRecord(id, value, selected, signal) {
    const db = await database()
    signal?.throwIfAborted()
    const tx = db.transaction(['records', 'index', 'settings'], 'readwrite')
    const pending = [tx.done]
    const abort = () => {
      try {
        tx.abort()
      } catch {}
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      const records = tx.objectStore('records')
      const index = tx.objectStore('index')
      // Attachment bytes are immutable per input ID. Keep only references in
      // the frequently rewritten record. Index and attachments commit together.
      const settings = tx.objectStore('settings')
      const manifest = 'files/' + id
      const previous = (await settings.get(manifest)) || []
      const refs = (value?.input || []).map((f) => 'input/' + id + '/' + value.inputIds['/input/' + f.name])
      for (const old of previous) if (!refs.includes(old)) pending.push(settings.delete(old))
      if (value) {
        const input = value.input.map(({ bytes, ...file }, i) => {
          const ref = refs[i]
          if (!previous.includes(ref)) pending.push(settings.put(bytes, ref))
          return { ...file, ref, size: bytes.length }
        })
        if (previous.length !== refs.length || previous.some((x, i) => x !== refs[i]))
          pending.push(settings.put(refs, manifest))
        value = { ...value, input }
        pending.push(records.put(value, id))
        pending.push(index.put({ id, title: value.title, updated: value.updated }, id))
      } else {
        pending.push(settings.delete(manifest))
        pending.push(records.delete(id))
        pending.push(index.delete(id))
      }
      if (selected !== undefined) pending.push(tx.objectStore('settings').put(selected, 'current'))
      await Promise.all(pending)
    } catch (e) {
      abort()
      await Promise.allSettled(pending)
      signal?.throwIfAborted()
      throw e
    } finally {
      signal?.removeEventListener('abort', abort)
    }
  }
  async function database() {
    if (closed) throw Error('已关闭工作区。')
    if (!db)
      db = openDB('agent-workbench-v7' + suffix, 1, {
        upgrade(d) {
          for (const name of ['records', 'index', 'settings']) d.createObjectStore(name)
        },
      })
    return db
  }
  const range = (prefix) => IDBKeyRange.bound(prefix, prefix + '\uffff')
  // Old databases have op/ records only. Build the small pending index once,
  // in the same exclusive workspace lock as all new writes. Never scan receipts per call.
  let indexed
  async function transaction(fn) {
    const tx = (await database()).transaction('settings', 'readwrite', { durability: 'strict' })
    try {
      const result = await fn(tx.store)
      await tx.done
      return result
    } catch (error) {
      try {
        tx.abort()
      } catch {}
      await tx.done.catch(() => {})
      throw error
    }
  }
  function prepare() {
    return (indexed ??= transaction(async (store) => {
      if (await store.get('writes-index-v1')) return
      let cursor = await store.openCursor(range('op/'))
      while (cursor) {
        const row = cursor.value
        if (row.state === 'unknown') await store.put(row, 'pending/' + row.operationId)
        cursor = await cursor.continue()
      }
      await store.put(true, 'writes-index-v1')
    }).catch((e) => {
      indexed = undefined
      throw e
    }))
  }
  return {
    async list() {
      return (await (await database()).getAll('index')).sort((a, b) => b.updated - a.updated)
    },
    async read(id) {
      const tx = (await database()).transaction(['records', 'settings'])
      const t = await tx.objectStore('records').get(id)
      if (t)
        t.input = await Promise.all(
          t.input.map(async (f) => {
            if (f.bytes) return f
            const bytes = await tx.objectStore('settings').get(f.ref)
            if (!bytes || bytes.length !== f.size) throw Error('附件记录不完整。')
            return { name: f.name, mode: f.mode, bytes }
          }),
        )
      await tx.done
      return t ? recover(t) : fresh()
    },
    async current() {
      const id = await (await database()).get('settings', 'current')
      if (id !== undefined) return id
      try {
        return suffix ? null : localStorage.getItem('wb-current')
      } catch {
        return null
      }
    },
    async select(id) {
      await (await database()).put('settings', id, 'current')
    },
    save(t, signal) {
      return updateRecord(t.id, t, t.id, signal)
    },
    delete(id, nextId) {
      return updateRecord(id, null, nextId)
    },
    async operation(id) {
      return (await database()).get('settings', 'op/' + id)
    },
    async intentOperations(intentId) {
      return (await database()).getAll('settings', range('op/' + intentId + '.'))
    },
    async committedKey(digest) {
      return (await database()).get('settings', 'idem/' + digest)
    },
    async pendingOperations(sessionId) {
      await prepare()
      const rows = await (await database()).getAll('settings', range('pending/'))
      return sessionId === undefined ? rows : rows.filter((row) => row.sessionId === sessionId)
    },
    async writeOperation(row) {
      await prepare()
      return transaction(async (store) => {
        const key = 'op/' + row.operationId
        const old = await store.get(key)
        if (
          old &&
          (old.digest !== row.digest ||
            old.sessionId !== row.sessionId ||
            old.state === 'committed' ||
            (old.state === 'unknown') === (row.state === 'unknown'))
        )
          throw Error('写入记录状态已变化，请核对原回执。')
        const record = { ...row, updatedAt: Date.now() }
        await store.put(record, key)
        if (row.state === 'unknown') await store.put(record, 'pending/' + row.operationId)
        else await store.delete('pending/' + row.operationId)
        if (row.idempotencyDigest && row.state === 'committed')
          await store.add(
            { operationId: row.operationId, digest: row.digest },
            'idem/' + row.idempotencyDigest,
          )
      })
    },
    // Explicit maintenance only. Live retry slots and unresolved records never expire.
    async pruneOperations() {
      await prepare()
      const live = new Set(await (await database()).getAllKeys('index'))
      return transaction(async (store) => {
        let cursor = await store.openCursor(range('op/')),
          removed = 0
        while (cursor) {
          const row = cursor.value
          if (row.state !== 'unknown' && !live.has(row.sessionId)) {
            await cursor.delete()
            if (row.idempotencyDigest && row.state === 'committed')
              await store.put({ digest: row.digest }, 'idem/' + row.idempotencyDigest)
            removed++
          }
          cursor = await cursor.continue()
        }
        return removed
      })
    },
    close() {
      closed = true
      db?.then((d) => d.close()).catch(() => {})
      db = undefined
    },
    async extensions() {
      return (await database()).get('settings', 'extensions')
    },
    async saveExtensions(modules, servers) {
      return (await database()).put('settings', { modules, servers }, 'extensions')
    },
    async profile() {
      return { ...defaults, ...(await (await database()).get('settings', 'profile')), key: '' }
    },
    async legacyOrigin(profile) {
      // Before per-session provenance, the saved profile is the only available source.
      const original = await (await database()).get('settings', 'legacy-profile-origin')
      return original ?? (profile.model ? profile.endpoint : '')
    },
    async configure(p, origin) {
      const tx = (await database()).transaction('settings', 'readwrite')
      const done = tx.done
      try {
        // Commit the migration marker and the new default together, including an unknown ('') source.
        await Promise.all([
          tx.store.put(origin, 'legacy-profile-origin'),
          tx.store.put(safeSettings(p), 'profile'),
          done,
        ])
      } catch (e) {
        try {
          tx.abort()
        } catch {}
        await done.catch(() => {})
        throw e
      }
    },
  }
}
