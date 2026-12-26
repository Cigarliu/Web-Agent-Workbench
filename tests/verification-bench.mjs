// Measure only the opt-in host check with fixed in-memory evidence. No model,
// VM startup, tool I/O or logging is included in a timed interval.
import { verificationOptions, verifyDraft } from '../core/verification.js'
import assert from 'node:assert/strict'

const policy = verificationOptions({
  verifyAnswer(c) {
    return c.results.every((r) => r.ok && r.modelContent.count === 2) && c.text === 'COUNT=2'
  },
})
const samples = []
for (const n of [1, 64]) {
  const candidate = {
    sessionId: 'session', runId: 'run', intentId: 'intent', capabilityRevision: 1, input: 'count', attached: [],
    text: 'COUNT=2', parts: [{ kind: 'text', text: 'COUNT=2' }],
    steps: [], results: [],
    operationSummary: { status: 'succeeded', committed: 0, notCommitted: 0, pending: 0, blocked: 0, succeeded: n, failed: 0 },
  }
  for (let i = 0; i < n; i++) {
    const id = 'call-' + i
    const modelContent = { count: 2, evidence: 'x'.repeat(n === 1 ? 512 : 8192) }
    candidate.steps.push({ name: 'mcp__wb__count_load', id, ok: true, args: { i }, result: JSON.stringify(modelContent) })
    candidate.results.push({ name: 'count_load', toolCallId: id, runId: 'run', ok: true, state: 'succeeded', modelContent })
  }
  const ms = []
  for (let i = -30; i < 300; i++) {
    const start = performance.now()
    const decision = await verifyDraft(policy, candidate, new AbortController())
    const elapsed = performance.now() - start
    assert.equal(decision.status, 'approved')
    if (i >= 0) ms.push(elapsed)
  }
  ms.sort((a, b) => a - b)
  const quantile = (p) => Number(ms[Math.ceil(ms.length * p) - 1].toFixed(4))
  samples.push({ tools: n, jsonBytes: Buffer.byteLength(JSON.stringify(candidate)), runs: ms.length,
    p50Ms: quantile(0.5), p95Ms: quantile(0.95) })
}
console.log(JSON.stringify({ node: process.version, warmup: 30, samples }))
