// No model. Check both the commit receipt on disk and a newly opened host.
import { harness } from './harness.mjs'

await harness(async ({ page, site }) => {
  await page.goto(site + 'minimal.html')
  const result = await page.evaluate(async () => {
    const { createAgent } = await import('./sdk/index.js')
    let a = (await import('./minimal.js')).agent
    const id = a.getState().session.id
    const file = 'result.txt'
    const check = (ok, reason) => {
      if (!ok) throw Error(reason)
    }
    const waitFor = async (test, reason) => {
      const deadline = performance.now() + 10000
      while (!test()) {
        check(performance.now() < deadline, reason)
        await new Promise((resolve) => setTimeout(resolve, 2))
      }
    }
    const request = (r) =>
      new Promise((resolve, reject) => {
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
    const db = await request(indexedDB.open('agent-workbench-v7'))
    const decode = (f) => (f ? new TextDecoder().decode(f.bytes) : null)
    const read = () => (a.info(file) ? decode(a.file(file)) : null)
    const onDisk = async (expected, revision) => {
      const row = await request(db.transaction('records').objectStore('records').get(id))
      check(row?.durableRevision === revision, 'receipt does not match stored revision')
      check(decode(row.workspace.find((f) => f.name === file)) === expected, 'stale stored file: ' + expected)
    }
    let term
    const openTerminal = async () => {
      term = await a.openTerminal()
      // Flush the initial VM checkpoint before the first terminal mutation.
      await a.commit()
    }
    const write = async (value) => {
      await term.write((value === null ? 'rm ' + file : 'printf ' + value + ' > ' + file) + '\n')
      // Synchronize on the actual guest write, with no sleep for autosave.
      await waitFor(() => read() === value, 'terminal change not observed: ' + value)
    }
    const reopen = async (expected) => {
      await a.dispose()
      a = await createAgent()
      check(a.getState().session.id === id, 'session missing after disposal')
      check(read() === expected, 'stale file after disposal: ' + expected)
    }
    try {
      await openTerminal()
      await write('alpha')
      const first = await a.commit()
      check(first.sessionId === id && first.durableRevision > 0, 'unnamed session not committed')
      await reopen('alpha')

      await a.rename('terminal durability')
      await openTerminal()
      await write('bravo') // Same path and byte length.
      const second = await a.commit()
      await onDisk('bravo', second.durableRevision)
      await write('charl')
      await reopen('charl') // Disposal without a preceding commit.

      await openTerminal()
      const previous = a.getState().durableRevision
      await write('delta')
      const put = IDBObjectStore.prototype.put
      try {
        IDBObjectStore.prototype.put = function (value, key) {
          if (this.name === 'records' && key === id)
            throw new DOMException('synthetic quota error', 'QuotaExceededError')
          return put.apply(this, arguments)
        }
        const code = await a.commit().then(
          () => null,
          (e) => e.code,
        )
        check(code === 'SAVE_FAILED' && a.getState().saveState === 'failed', 'commit failure hidden')
        check(a.getState().durableRevision === previous && read() === 'delta', 'lost uncommitted version')
        await onDisk('charl', previous)
      } finally {
        IDBObjectStore.prototype.put = put
      }
      const recovered = await a.commit()
      check(!a.getState().warning && a.getState().saveState === 'saved', 'retry did not recover')
      await onDisk('delta', recovered.durableRevision)

      // Hold an earlier IndexedDB writer until the next terminal change is visible.
      // Completion of the old copy must leave the newer version pending for autosave.
      const blocker = db.transaction('records', 'readwrite').objectStore('records')
      let hold = true
      const keepAlive = () => {
        if (hold) blocker.get(id).onsuccess = keepAlive
      }
      keepAlive()
      const earlier = a.commit()
      try {
        await write('later')
      } finally {
        hold = false
      }
      const old = await earlier
      check(a.getState().saveState === 'pending', 'old commit marked a newer change saved')
      await waitFor(() => a.getState().saveState === 'saved', 'later edit was not autosaved')
      const latest = a.getState().durableRevision
      check(latest > old.durableRevision, 'later version did not advance')
      await onDisk('later', latest)

      await write(null)
      const removed = await a.commit()
      await onDisk(null, removed.durableRevision)
      await reopen(null)
      return {
        first: first.durableRevision,
        overwritten: second.durableRevision,
        latest,
        removed: removed.durableRevision,
      }
    } finally {
      db.close()
      await a.dispose()
    }
  })
  console.log('PASS terminal create, overwrite, dispose, quota retry, overlapping save, deletion', result)
})
