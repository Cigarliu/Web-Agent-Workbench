// Only host-declared writes participate. Shell and opaque MCP effects have no such contract.
import { failure, hash } from './capabilities.js'

const copy = structuredClone
export function workspaceScope({ scope = 'session' } = {}) {
  if (scope !== 'workspace' && scope !== 'session')
    throw failure('INVALID_SCOPE', '范围必须是 session 或 workspace。')
  return scope === 'workspace'
}
export function matchingTool(w, row) {
  return w.caps.tools.find((t) => t.effect === 'write' && compatible(w, t, row))
}
export function compatible(w, t, row) {
  const version = w.packages.get(t.owner)?.version ?? null
  return (
    row.owner === t.owner &&
    row.name === t.name &&
    row.version === t.version &&
    (row.packageVersion === undefined
      ? version === null || version === t.version
      : row.packageVersion === version)
  )
}

// Domain keys never enter a model message or the ledger as plaintext.
async function derive(key, scope, args) {
  if (!key) return
  let value
  try {
    value = key(copy(args))
    if (typeof value !== 'string' || !value.trim() || value.length > 1024) {
      if (value instanceof Promise) value.catch(() => {})
      throw Error()
    }
  } catch {
    throw failure('INVALID_WRITE_KEY', '扩展没有提供有效的写入标识。')
  }
  return hash(JSON.stringify([...scope, value]))
}

export async function writeIdentity(t, args) {
  const resourceDigest = await derive(t.resourceKey, [t.owner], args)
  const idempotencyDigest = await derive(t.idempotencyKey, [t.owner, t.name], args)
  return { resourceDigest, idempotencyDigest }
}

export function conflicts(a, b) {
  if (a.owner !== b.owner) return false
  if (a.idempotencyDigest && a.idempotencyDigest === b.idempotencyDigest) return true
  if (
    a.name === b.name &&
    ((a.digest && a.digest === b.digest) ||
      a.version !== b.version ||
      (b.packageVersion !== undefined && a.packageVersion !== b.packageVersion))
  )
    return true
  // Legacy tools have no resource identity. Serialise that tool, not the entire agent.
  if (!a.resourceDigest || !b.resourceDigest) return a.name === b.name
  return a.resourceDigest === b.resourceDigest
}

export function recovery(w, row) {
  const local = row.sessionId === w.t.id
  const canCheck = local && !!matchingTool(w, row)?.reconcile
  return {
    ...(local ? { operationId: row.operationId } : {}),
    state: 'unknown',
    retryable: false,
    waitingHelps: false,
    canReconcile: canCheck,
    nextAction: canCheck ? 'mcp__wb__write_status' : 'ask_host',
  }
}

// Summarise tool outcomes separately from conversational completion. Receipts confirmed
// during this turn override the earlier unknown in the summary, never in the audit trail.
export function summarize(results, verified = new Map()) {
  let notCommitted = 0,
    succeeded = 0,
    failed = 0,
    blocked = 0
  const pending = new Set(),
    commits = new Set()
  for (const entry of results) {
    if (entry.internal) {
      const data = entry.modelContent
      for (const row of data?.pending || []) if (!verified.has(row.operationId)) pending.add(row.operationId)
      if (data?.state === 'unknown' && !verified.has(data.operationId)) pending.add(data.operationId)
      if (!entry.ok) failed++
      continue
    }
    const state =
      entry.state === 'unknown' ? verified.get(entry.operationId)?.state || 'unknown' : entry.state
    if (state === 'unknown') pending.add(entry.operationId)
    if (state === 'committed') commits.add(entry.operationId)
    if (state === 'not_committed') notCommitted++
    if (state === 'succeeded') succeeded++
    if (state === 'failed') failed++
    if (entry.code === 'PENDING_WRITE') {
      blocked++
      if (!verified.has(entry.blockedByOperationId)) pending.add(entry.blockedByOperationId)
    }
  }
  const committed = commits.size,
    passed = committed + succeeded
  const status = pending.size
    ? 'pending'
    : notCommitted + failed
      ? passed
        ? 'partial'
        : 'failed'
      : passed
        ? 'succeeded'
        : 'none'
  return { status, committed, notCommitted, succeeded, failed, blocked, pending: pending.size }
}
