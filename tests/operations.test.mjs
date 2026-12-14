import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeIdentity, conflicts, summarize, workspaceScope } from '../core/operations.js'
import { pinTool } from '../core/capabilities.js'
import { extensionTools } from '../core/extensions.js'

const note = {
  name: 'save',
  description: 'save',
  owner: 'desk',
  version: '1',
  effect: 'write',
  inputSchema: { type: 'object' },
  run: () => {},
}
test('Keys protect related tools, independent resources, legacy rows and changed extensions', async () => {
  const spec = { ...note, resourceKey: (args) => args.id, idempotencyKey: (args) => args.request }
  async function row(t, id, request) {
    return { ...t, ...(await writeIdentity(t, { id, request })) }
  }
  const original = await row(spec, 'one', 'request-A')
  assert.equal(conflicts(original, await row(spec, 'two', 'request-B')), false)
  assert.equal(conflicts(original, await row({ ...spec, name: 'remove' }, 'one', 'request-B')), true)
  assert.equal(conflicts(original, await row({ ...spec, owner: 'another' }, 'one', 'request-A')), false)
  assert.equal(conflicts(original, await row(spec, 'two', 'request-A')), true)
  assert.equal(conflicts(original, await row({ ...spec, version: '2' }, 'two', 'request-B')), true)
  assert.equal(conflicts(original, note), true)
  assert.equal(conflicts(note, { ...note, name: 'other' }), false)
  assert.equal(JSON.stringify(original).includes('request-A'), false)
})
test('Invalid or asynchronous resource keys cannot silently disable protection', async () => {
  for (const f of [
    () => '',
    () => undefined,
    async () => 'key',
    () => {
      throw Error('host-only')
    },
  ]) {
    await assert.rejects(writeIdentity({ ...note, resourceKey: f }, {}), { code: 'INVALID_WRITE_KEY' })
  }
  assert.throws(() => pinTool({ ...note, effect: 'read', resourceKey: () => '' }), {
    code: 'INVALID_EXTENSION',
  })
  assert.throws(() => workspaceScope({ scope: 'system' }), { code: 'INVALID_SCOPE' })
  for (const authorize of [false, null, 'true', 1]) {
    assert.throws(() => pinTool({ ...note, authorize }), { code: 'INVALID_EXTENSION' })
  }
  assert.throws(() => extensionTools([], null, [note, { ...note, name: 'write_status' }]), {
    code: 'DUPLICATE_TOOL',
  })
  assert(!extensionTools([], null, []).length)
})
test('A receipt checked and replayed in the same turn only counts once', () => {
  const results = [
    { state: 'unknown', operationId: 'one' },
    { state: 'committed', operationId: 'one', replayed: true },
  ]
  const checked = new Map([['one', { state: 'committed' }]])
  const r = summarize(results, checked)
  assert.equal(r.status, 'succeeded')
  assert.equal(r.committed, 1)
  assert.equal(r.pending, 0)
  assert.equal(results[0].state, 'unknown')
  assert.equal(summarize([]).status, 'none')
})
