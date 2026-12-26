import test from 'node:test'
import assert from 'node:assert/strict'
import { verificationOptions, verifyDraft } from '../core/verification.js'
import { claimCall, closeCall, onNativeStep } from '../core/call-link.js'

const policy = (verifyAnswer, verificationTimeoutMs) => verificationOptions({ verifyAnswer, verificationTimeoutMs })
const session = () => ({ starts: [], waiters: [] })
const signal = () => new AbortController().signal
const native = (id, args = {}) => ({ name: 'mcp__wb__read', args, id })

test('verification must be explicitly enabled and have a bounded timer', () => {
  assert.equal(verificationOptions({}), undefined)
  assert.throws(() => policy(null), TypeError)
  for (const ms of [0, -1, 1.5, NaN, Infinity, 2 ** 31]) assert.throws(() => policy(() => true, ms), RangeError)
  assert.equal(policy(() => true).verificationTimeoutMs, 15000)
})

test('only a literal true commits and a verifier cannot mutate the original answer', async () => {
  const data = { parts: [{ text: 'exact' }], results: [{ receipt: { count: 1 } }] }
  for (const value of [true, false, 1, 'true', { accepted: true }, undefined, null]) {
    const decision = await verifyDraft(policy(async (copy) => {
      copy.parts[0].text = 'replaced'
      copy.results[0].receipt.count = 2
      return value
    }), data, new AbortController())
    assert.equal(decision.status, value === true ? 'approved' : 'rejected')
    assert.equal(data.parts[0].text, 'exact')
    assert.equal(data.results[0].receipt.count, 1)
  }
})

test('verifier exceptions and clone failures do not expose the draft or exception text', async () => {
  const secret = 'DO_NOT_PUBLISH'
  for (const data of [{ secret }, { invalid: () => secret }]) {
    const decision = await verifyDraft(policy(() => { throw Error(secret) }), data, new AbortController())
    assert.equal(decision.status, 'error')
    assert(!JSON.stringify(decision).includes(secret))
  }
})

test('timeout covers ignored signals and synchronous work that blocks timers', async () => {
  const deferred = Promise.withResolvers()
  for (const check of [() => deferred.promise, () => {
    const start = performance.now()
    while (performance.now() - start < 10) {}
    return true
  }]) {
    const ctrl = new AbortController()
    const decision = await verifyDraft(policy(check, 5), {}, ctrl)
    assert.equal(decision.status, 'timeout')
    assert(ctrl.signal.aborted)
  }
  deferred.resolve(true)
})

test('cancellation wins over a late acceptance, including a stop before callback entry', async () => {
  for (const before of [true, false]) {
    const ctrl = new AbortController()
    let entered = false
    if (before) ctrl.abort()
    const decision = verifyDraft(policy(() => { entered = true; return true }), {}, ctrl)
    ctrl.abort()
    assert.equal((await decision).status, 'cancelled')
    assert.equal(entered, !before)
  }
})

test('join uses canonical object keys, preserves array order and supports either channel first', async () => {
  const job = session()
  const first = claimCall(job, 'read', { a: 1, b: [2, 3] }, signal())
  onNativeStep(job, native('reverse', { b: [3, 2], a: 1 }))
  onNativeStep(job, native('forward', { b: [2, 3], a: 1 }))
  const second = await claimCall(job, 'read', { a: 1, b: [3, 2] }, signal())
  assert.equal((await first).id, 'forward')
  assert.equal(second.id, 'reverse')
  assert.equal(job.waiters.length, 0)
})

test('serial identical calls remain distinct and native-only failures are returned once', async () => {
  const job = session()
  for (const id of ['x', 'y']) {
    const step = native(id)
    onNativeStep(job, step)
    assert.equal((await claimCall(job, 'read', {}, signal())).id, id)
    step.ok = true
    assert.equal(closeCall(job, id), undefined)
    assert.equal(job.starts.length, 0)
  }
  const bad = native('bad')
  onNativeStep(job, bad)
  bad.ok = false
  assert.equal(closeCall(job, 'bad'), bad)
  assert.equal(closeCall(job, 'bad'), undefined)
})

test('duplicate native signatures or active IDs invalidate the run, even after claim', async () => {
  for (const other of [native('b'), native('a', { other: 1 })]) {
    const job = session()
    onNativeStep(job, native('a'))
    await claimCall(job, 'read', {}, signal())
    onNativeStep(job, other)
    assert.equal(job.callError.code, 'AMBIGUOUS_CALL')
    await assert.rejects(claimCall(job, 'read', { next: 1 }, signal()), { code: 'AMBIGUOUS_CALL' })
  }
})

test('overlapping identical MCP requests reject all pending waiters', async () => {
  const job = session()
  const attempts = [1, 2, 1].map((key) => claimCall(job, 'read', { key }, signal()))
  for (const attempt of attempts) await assert.rejects(attempt, { code: 'AMBIGUOUS_CALL' })
  assert.equal(job.waiters.length, 0)
})

test('cancelling an unmatched request leaves no waiter or poisoned state', async () => {
  const job = session()
  const ctrl = new AbortController()
  const waiting = claimCall(job, 'read', {}, ctrl.signal)
  ctrl.abort()
  await assert.rejects(waiting, { code: 'UNMATCHED_CALL' })
  assert.equal(job.waiters.length, 0)
  assert.equal(job.callError, undefined)
})
