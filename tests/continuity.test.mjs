import test from 'node:test'
import assert from 'node:assert/strict'
import { Workbench } from '../core/workbench.js'
import { wireBody, normalize } from '../core/provider.js'
const model = normalize({ model: 'fixture' })
test('Only the pinned no-tool checkpoint envelope gains a summary boundary', () => {
  const transcript = [
    {
      role: 'system',
      content: 'You are compacting a coding-agent conversation for another agent.\n## Critical Context',
    },
    { role: 'user', content: 'remember project C83' },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: 'reply OK only' },
  ]
  const original = structuredClone(transcript)
  const payload = wireBody(model, { messages: transcript })
  assert.match(payload.messages.at(-1).content, /End of archived messages/)
  assert(payload.messages.some((t) => t.content.includes('C83')))
  assert.deepEqual(transcript, original)
  assert.deepEqual(
    wireBody(model, { messages: transcript, tools: [{ type: 'function' }] }).messages,
    original,
  )
  assert.deepEqual(wireBody(model, { messages: transcript.slice(1) }).messages, transcript.slice(1))
})
function testHost() {
  const w = new Workbench({ scope: {}, hidden: () => false })
  w.ready = true
  w.locked = false
  w.profile = model
  return w
}
test('An earlier save cannot publish a clean state while a later draft is still pending', async () => {
  const w = testHost()
  const barrier = Promise.withResolvers(),
    saving = Promise.withResolvers(),
    copies = []
  w.store = {
    async save(copy) {
      copies.push(copy)
      saving.resolve()
      await barrier.promise
    },
  }
  w.draft('earlier')
  const first = w.flush()
  await saving.promise
  w.draft('latest')
  barrier.resolve()
  await first
  assert.equal(w.saveState, 'pending')
  await w.commit()
  assert.equal(w.saveState, 'saved')
  assert.equal(copies.at(-1).draft, 'latest')
  assert.equal(w.list[0].title, 'latest')
  assert.equal(w.durableRevision, 2)
})
test('Only valid current files reach a user turn and rejection keeps the draft', async () => {
  const w = testHost()
  w.t.attached = ['/workspace/before.csv']
  w.t.workspace = [{ name: 'after.csv', bytes: new Uint8Array([1]) }]
  w.t.draft = 'keep this'
  await assert.rejects(w.send(), /重新选择/)
  assert.equal(w.t.draft, 'keep this')
  assert.equal(w.t.messages.length, 0)
  assert.deepEqual(w.t.attached, ['/workspace/before.csv'])
  assert(!w.busy)
})
