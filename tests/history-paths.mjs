// Unscoped legacy profiles did not tag each conversation with its original model endpoint.
import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
await harness(async ({ page, site }) => {
  await page.goto(site + 'minimal.html')
  const old = await page.evaluate(async () => {
    const { agent: a } = await import('./minimal.js')
    await a.configure({ model: 'test', endpoint: 'https://alpha.example/v1' })
    a.draft('old')
    const { sessionId } = await a.commit()
    await a.switchTo()
    a.draft('new')
    await a.commit()
    await a.dispose()
    await new Promise((resolve, reject) => {
      const open = indexedDB.open('agent-workbench-v7')
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction(['records', 'settings'], 'readwrite')
        const records = tx.objectStore('records')
        const get = records.get(sessionId)
        get.onsuccess = () => {
          const data = get.result
          data.history = new TextEncoder().encode('legacy history')
          data.messages = [{ role: 'user', text: 'old original', attached: [] }]
          delete data.historyEndpoint
          records.put(data, sessionId)
        }
        tx.objectStore('settings').delete('legacy-profile-origin')
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onabort = () => reject(tx.error)
      }
      open.onerror = () => reject(open.error)
    })
    return sessionId
  })
  await page.reload()
  const current = await page.evaluate(async (old) => {
    const { agent: a } = await import('./minimal.js')
    await a.configure({ model: 'test', endpoint: 'https://beta.example/v1' })
    await a.switchTo(old)
    return a.historyTransfer()
  }, old)
  assert.equal(
    current.requiresApproval,
    true,
    'A legacy session silently inherited another session’s new provider',
  )
  assert.equal(current.from, 'https://alpha.example/v1')
  assert.equal(current.to, 'https://beta.example/v1')
  await page.reload()
  const after = await page.evaluate(async () => {
    const { agent: a } = await import('./minimal.js')
    const next = a.modelConfig()
    const failures = []
    for (const attempt of [() => a.configure(next), () => a.send('do not transfer'), () => a.compact()]) {
      try {
        await attempt()
      } catch (e) {
        failures.push(e.code)
      }
    }
    const failure = failures.join(',')
    await a.configure(next, { allowHistoryTransfer: true })
    return { failure, approved: !a.historyTransfer().requiresApproval }
  })
  assert.deepEqual(after, { failure: 'HISTORY_TRANSFER,HISTORY_TRANSFER,HISTORY_TRANSFER', approved: true })
  console.log('PASS cross-provider legacy binding on an inactive conversation, reload and explicit consent')
})
