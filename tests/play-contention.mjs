// Competing atomic writes, undo, then replay the original operation ID and verify it cannot run again.
import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
await harness(async ({ page: p, site }) => {
  await p.goto(site + 'lab/play/hub.html')
  const result = await p.evaluate(async () => {
    const { connect } = await import('../cases/bridge.js')
    const tests = [
      ['room', 'set_palette', { palette: 'blue' }],
      ['beat', 'set_tempo', { bpm: 120 }],
      ['photo', 'set_tone', { field: 'contrast', value: 22 }],
      ['prism', 'flip_mirror', { tile: 'A' }],
      ['cafe', 'add_ingredient', { ingredient: 'milk' }],
    ]
    const out = []
    for (const [id, op, body] of tests) {
      const hosts = Array.from({ length: 6 }, () => connect(id, 'test-idb', 'operator'))
      let OK = 0,
        stale = 0,
        manual = 0,
        receipts = 0
      const a = hosts[0]
      for (let round = 0; round < 40; round++) {
        const orig = await a.call({ type: 'read' })
        const { version } = orig
        const cmd = {
          type: 'write',
          op,
          args: { version, ...body },
          operationId: 'request-' + id + '-' + round,
        }
        const h = round % hosts.length
        const commands = hosts.map((_, i) => ({
          ...cmd,
          type: round % 8 && i === h ? 'manual' : 'write',
          operationId: cmd.operationId + '-' + i,
        }))
        const responses = await Promise.all(hosts.map((host, i) => host.call(commands[i])))
        const win = responses.findIndex((s) => !s.code)
        if (win < 0) throw Error('none ' + id)
        OK += responses.filter((s) => !s.code).length
        stale += responses.filter((s) => s.code === 'STALE_VERSION').length
        if (commands[win].type === 'manual') manual++
        const next = await a.call({ type: 'read' })
        if (next.version !== version + 1) throw Error('revision mismatch')
        await a.call({ type: 'manual', op: 'undo', args: { version: next.version } })
        const rolled = await a.call({ type: 'read' })
        if (JSON.stringify(orig.data) !== JSON.stringify(rolled.data)) throw Error('undo mismatch')
        if (commands[win].type === 'write') {
          const cached = await a.call(commands[win])
          const mismatch = await a.call({
            ...commands[win],
            args: { ...commands[win].args, version: rolled.version },
          })
          if (mismatch.code !== 'REPLAY_MISMATCH')
            throw Error('changed parameters accepted under identical operation id')
          if (!cached.ok || JSON.stringify(cached) !== JSON.stringify(responses[win]))
            throw Error('receipt mismatch')
          if ((await a.call({ type: 'read' })).version !== rolled.version) throw Error('applied twice')
          receipts++
        }
      }
      out.push({ id, OK, stale, manual, receipts })
      hosts.forEach((h) => h.close())
    }
    return out
  })
  for (const { OK, stale, manual, receipts } of result) {
    assert.equal(OK, 40)
    assert.equal(stale, 200)
    assert.equal(manual + receipts, 40)
  }
  console.log(JSON.stringify(result))
})
