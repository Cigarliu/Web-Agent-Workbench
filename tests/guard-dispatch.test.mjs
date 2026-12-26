import test from 'node:test'
import assert from 'node:assert/strict'
import { dispatchTool, onNativeStep } from '../core/effects.js'
import { createSurfaceHost } from '../core/surfaces.js'

async function duringAuthorization(effect) {
  const entered = Promise.withResolvers(), release = Promise.withResolvers()
  let ran = 0
  const tool = {
    name: 'probe',
    owner: 'qa',
    version: '1',
    effect,
    authorize: () => {
      entered.resolve()
      return release.promise
    },
    run: () => ++ran,
  }
  const job = {
    starts: [], waiters: [], msg: { results: [], intentId: 'intent', runId: 'run' },
    pending: new Map(), writes: Promise.resolve(), writeIndex: 0, verified: new Map(),
  }
  const ledger = []
  const w = {
    vm: {}, t: { id: 'one' }, caps: { tools: [tool] }, run: job, revoked: new Set(), packages: new Map(),
    flush: async () => {},
    store: { pendingOperations: async () => [], writeOperation: async (row) => ledger.push(row) },
  }
  const step = { id: 'first', name: 'mcp__wb__probe', args: {} }
  onNativeStep(job, step)
  const result = dispatchTool(w, tool, {}, new AbortController().signal, () => {}, 12)
  await Promise.race([entered.promise, result])
  assert.equal(step.mcpRequestId, 12)
  onNativeStep(job, { ...step, id: 'second' })
  release.resolve(true)
  await assert.rejects(result, { code: 'AMBIGUOUS_CALL' })
  assert.equal(ran, 0)
  assert.deepEqual(job.msg.results, [])
  assert.deepEqual(ledger, [])
}

for (const effect of ['read', 'write'])
  test('overlap while awaiting authorization prevents ' + effect, () => duringAuthorization(effect))

test('a tool cannot mutate a live surface during deferred publication', () => {
  const w = { t: { surfaces: [] }, run: { draft: {} }, subscribe: () => () => {} }
  const ui = createSurfaceHost(w)
  assert.throws(() => ui.bridge.change({}, { assertActive() {} }), { code: 'UI_VERIFICATION' })
  assert.deepEqual(w.t.surfaces, [])
})
