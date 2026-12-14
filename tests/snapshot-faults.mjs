import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
// Test only on a fresh isolated origin created by the harness. Fail the second
// IndexedDB write deliberately, then alter only the test snapshot's metadata.
await harness(async ({ page, site }) => {
  await page.goto(site + 'minimal.html')
  const results = await page.evaluate(async () => {
    const a = (await import('./minimal.js')).agent
    const fail = async (p) => {
      try {
        await p
      } catch (e) {
        return e.message
      }
      throw Error('unexpected success')
    }
    const run = async (c) => (await a.exec('sh', ['-ec', c])).stdout.trim()
    await run('echo original >/tmp/proof;echo first > output')
    const current = a.getState().session.id
    const running = run('sleep 0.3')
    const locked = await fail(a.createSnapshot())
    await running
    const add = IDBObjectStore.prototype.add
    let quota
    try {
      IDBObjectStore.prototype.add = function (...args) {
        if (this.name === 'payload') throw new DOMException('simulated quota', 'QuotaExceededError')
        return add.apply(this, args)
      }
      quota = await fail(a.createSnapshot('quota'))
    } finally {
      IDBObjectStore.prototype.add = add
    }
    if ((await a.listSnapshots()).length) throw Error('orphan metadata')
    const secret = await run('cat /tmp/proof')
    const saved = await a.createSnapshot('fault')
    await run('echo later >/tmp/proof')
    const req = (r) =>
      new Promise((resolve, reject) => {
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
    const db = await req(indexedDB.open('agent-workbench-snapshots'))
    const history = await req(indexedDB.open('agent-workbench-v7'))
    const keys = async () =>
      Promise.all(
        ['records', 'index'].map((name) => req(history.transaction(name).objectStore(name).getAllKeys())),
      )
    const before = await keys()
    const put = IDBObjectStore.prototype.put
    try {
      IDBObjectStore.prototype.put = function (value, key) {
        if (this.name === 'settings' && key === 'current' && value !== current)
          throw new DOMException('simulated final write failure', 'QuotaExceededError')
        return put.apply(this, arguments)
      }
      const failure = await fail(a.restoreSnapshot(saved.id))
      if (!failure.includes('simulated final write failure')) throw Error(failure)
    } finally {
      IDBObjectStore.prototype.put = put
    }
    if (
      JSON.stringify(await keys()) !== JSON.stringify(before) ||
      (await req(history.transaction('settings').objectStore('settings').get('current'))) !== current ||
      a.getState().session.id !== current ||
      (await run('cat /tmp/proof')) !== 'later'
    )
      throw Error('partial session commit')
    history.close()
    async function edit(store, fn) {
      const tx = db.transaction(store, 'readwrite')
      const s = tx.objectStore(store)
      const x = await req(s.get(saved.id))
      fn(x)
      await req(s.put(x, saved.id))
    }
    await edit('catalog', (x) => {
      x.build = 'old'
    })
    const incompatible = await fail(a.restoreSnapshot(saved.id))
    if ((await a.listSnapshots())[0].compatible) throw Error('build id ignored')
    await edit('catalog', (x) => {
      x.build = saved.build
    })
    const mismatch = await fail(
      a.restoreSnapshot(saved.id, { fetchRoutes: { 'wrong.internal': () => Response.json({}) } }),
    )
    await edit('payload', (x) => {
      x.sha = 'wrong'
    })
    const corrupt = await fail(a.restoreSnapshot(saved.id))
    const proof = await run('cat /tmp/proof')
    const same = a.getState().session.id === current
    await a.remove(current)
    const independent = (await a.listSnapshots()).length
    await a.deleteSnapshot(saved.id)
    const counts = await Promise.all(
      ['catalog', 'payload'].map((k) => req(db.transaction(k).objectStore(k).count())),
    )
    db.close()
    return {
      locked,
      quota,
      incompatible,
      mismatch,
      corrupt,
      secret,
      proof,
      same,
      independent,
      counts,
      bytes: [saved.machineBytes, saved.storedMachineBytes],
    }
  })
  console.log(results)
  assert.match(results.locked, /当前操作/)
  assert.match(results.quota, /空间不足/)
  assert.match(results.incompatible, /不兼容/)
  assert.match(results.mismatch, /网卡/)
  assert.match(results.corrupt, /校验失败/)
  assert.equal(results.secret, 'original')
  assert.equal(results.proof, 'later')
  assert(results.same)
  assert.equal(results.independent, 1)
  assert.deepEqual(results.counts, [0, 0])
  assert(results.bytes[1] < results.bytes[0])
  console.log(
    'PASS atomic snapshot and session commit rollback, busy rejection, incompatible device, damaged payload, delete independence',
  )
})
