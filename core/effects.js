import { failure, hash } from './capabilities.js'

const copy = structuredClone
function canonical(v) {
  if (!v || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map(canonical)
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map((k) => [k, canonical(v[k])]),
  )
}
const signature = (name, args) => JSON.stringify([name, canonical(args)])
// AgentC emits the native call id on RPC. The synchronous MCP exchange is on
// a different stream. Join once per invocation, including when MCP arrives first.
export function onNativeStep(job, step) {
  if (!step?.name?.startsWith('mcp__wb__')) return
  const key = signature(step.name, step.args)
  const index = job.waiters.findIndex((x) => x.key === key)
  if (index < 0) job.starts.push({ key, step })
  else job.waiters.splice(index, 1)[0].resolve(step)
}
// Invalid JSON can be rejected by the native client before MCP dispatch.
// Close only unclaimed steps. A dispatched write has its own receipt lifecycle.
export function onNativeEnd(w, job, id) {
  const i = job.starts.findIndex(({ step }) => step.id === id && step.ok != null)
  if (i < 0) return
  const { step } = job.starts.splice(i, 1)[0]
  if (step.ok || !id) return
  const name = step.name.slice('mcp__wb__'.length)
  const tool = w.caps.tools.find((t) => t.name === name)
  if (!tool) return
  const code =
    !step.args || Array.isArray(step.args) || typeof step.args !== 'object'
      ? 'INVALID_ARGUMENTS'
      : 'NATIVE_TOOL_ERROR'
  publish(w, job, {
    ok: false,
    code,
    name,
    runId: job.msg.runId,
    toolCallId: id,
    modelContent: step.result,
    state: tool.effect === 'write' ? 'not_committed' : 'failed',
    replayed: false,
  })
}
async function claimCall(job, name, args, signal) {
  const key = signature('mcp__wb__' + name, args)
  const index = job.starts.findIndex((x) => x.key === key && x.step.ok == null)
  if (index >= 0) return job.starts.splice(index, 1)[0].step
  const request = { ...Promise.withResolvers(), key }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10000)])
  const cancel = () => request.reject(failure('UNMATCHED_CALL', '未收到对应的原生工具调用标识。'))
  deadline.throwIfAborted()
  job.waiters.push(request)
  deadline.addEventListener('abort', cancel, { once: true })
  try {
    return await request.promise
  } finally {
    deadline.removeEventListener('abort', cancel)
    const idx = job.waiters.indexOf(request)
    if (idx >= 0) job.waiters.splice(idx, 1)
  }
}
function response(result) {
  return {
    content: [{ type: 'text', text: JSON.stringify(result.modelContent ?? null) }],
    isError: !result.ok,
  }
}
function structured(t, v) {
  const content = t.structured || t.effect === 'write' ? v?.modelContent : v
  try {
    if (typeof JSON.stringify(content ?? null) !== 'string') throw Error()
  } catch {
    throw failure('INVALID_RESULT', '模型可见内容必须可序列化为 JSON。')
  }
  if (!t.structured && t.effect !== 'write') {
    if (
      v &&
      typeof v === 'object' &&
      (['uiData', 'receipt', 'artifactRef'].some((k) => Object.hasOwn(v, k)) ||
        (typeof v.ok === 'boolean' && Object.hasOwn(v, 'modelContent')))
    )
      throw failure('INVALID_RESULT', '返回宿主或结构化字段的工具需要声明 structured: true。')
    return { ok: true, modelContent: v }
  }
  if (
    !v ||
    typeof v.ok !== 'boolean' ||
    (v.code !== undefined && typeof v.code !== 'string') ||
    (v.retryable !== undefined && typeof v.retryable !== 'boolean')
  )
    throw failure('INVALID_RESULT', '工具未提供有效的结构化执行状态。')
  if (t.effect === 'write' && v.ok && v.receipt == null)
    throw failure('MISSING_RECEIPT', '写入缺少回执，需要核对结果。')
  return copy({
    ok: v.ok,
    modelContent: v.modelContent ?? (v.ok ? { ok: true } : { ok: false, code: v.code ?? 'TOOL_ERROR' }),
    uiData: v.uiData,
    receipt: v.receipt,
    artifactRef: v.artifactRef,
    code: v.code,
    retryable: v.retryable,
  })
}
function publish(w, job, entry) {
  job.msg.results.push(entry)
  w.options.event({ type: 'tool-result', result: entry, runId: job.msg.runId })
  w.emit()
}
export function interruptWrites(w, job) {
  for (const row of job.pending.values()) {
    const code = 'UNCONFIRMED'
    publish(w, job, {
      ok: false,
      code,
      modelContent: { code, state: 'unknown' },
      name: row.name,
      runId: job.msg.runId,
      toolCallId: row.toolCallId,
      operationId: row.operationId,
      state: 'unknown',
      replayed: false,
    })
  }
  job.pending.clear()
}
function compatible(w, t, row) {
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
// The original request is never executed here. Only the authoritative host
// can turn an unknown outcome into a confirmed commit or confirmed non-write.
async function reconcile(w, t, row, ctx) {
  if (row.state !== 'unknown' || !t.reconcile) return row
  ctx.assertActive()
  const checked = await t.reconcile({ ...ctx })
  ctx.assertActive()
  let update
  if (checked?.state === 'committed') {
    const result = structured(t, checked.result)
    if (!result.ok) throw failure('UNCONFIRMED', '回执仍未确认。')
    update = { ...row, state: 'committed', result }
  } else if (checked?.state === 'not_committed') {
    update = { ...row, state: 'not_committed' }
  } else return row
  await w.store.writeOperation(update)
  return update
}
export async function checkOperation(w, operationId, signal) {
  const row = await w.store.operation(operationId)
  if (!row || row.sessionId !== w.t.id) throw failure('OPERATION_NOT_FOUND', '当前会话没有这笔操作。')
  if (row.state !== 'unknown') return row
  const t = w.caps.tools.find((tool) => tool.effect === 'write' && compatible(w, tool, row))
  if (!t) throw failure('CAPABILITY_DRIFT', '需恢复与原操作一致的工具和扩展版本。')
  const ctx = {
    ...w.scope,
    sessionId: w.t.id,
    runId: row.runId,
    intentId: row.intentId,
    toolCallId: row.toolCallId,
    operationId,
    signal,
    revision: w.capabilityRevision,
    assertActive: () => signal.throwIfAborted(),
  }
  return reconcile(w, t, row, ctx)
}
export async function dispatchTool(w, t, args, signal, parse) {
  const job = w.run,
    msg = job?.msg
  if (!msg || !w.vm || !w.caps.tools.includes(t)) throw failure('STALE_CALL', '本次调用已失效。')
  const step = await claimCall(job, t.name, args, signal)
  if (!step.id) throw failure('UNMATCHED_CALL', '缺少原生调用编号。')
  const ensure = () => {
    signal.throwIfAborted()
    if (w.run !== job || w.revoked.has(t)) throw failure('REVOKED', '工具已撤销或本轮已结束。')
  }
  const ctx = {
    ...w.scope,
    sessionId: w.t.id,
    runId: msg.runId,
    intentId: msg.intentId,
    toolCallId: step.id,
    signal,
    revision: msg.capabilityRevision,
    assertActive: ensure,
  }
  const write = t.effect === 'write'
  let row,
    previousState,
    replayed = false,
    state = write ? 'not_committed' : 'failed'
  const finish = (result) => {
    ensure()
    const wire = response(result)
    job.pending.delete(ctx.operationId)
    const entry = {
      ...copy(result),
      name: t.name,
      runId: ctx.runId,
      toolCallId: ctx.toolCallId,
      operationId: ctx.operationId,
      state,
      replayed,
      ...(previousState ? { previousState } : {}),
    }
    publish(w, job, entry)
    return wire
  }
  try {
    ensure()
    try {
      parse(args)
    } catch (e) {
      throw failure('INVALID_ARGUMENTS', e.message)
    }
    if (write) {
      if (job.writeBarrier) throw failure('PENDING_WRITE', '同一请求中有尚未核实或发生冲突的写入，请先核对。')
      const slot = job.writeIndex++
      ctx.operationId = msg.intentId + '.' + slot
      const digest = await hash(JSON.stringify([t.owner, t.version, t.name, canonical(args)]))
      state = 'unknown'
      const existing = await w.store.operation(ctx.operationId)
      ensure()
      state = 'not_committed'
      if (existing) {
        if (
          existing.digest !== digest ||
          existing.sessionId !== ctx.sessionId ||
          !compatible(w, t, existing)
        ) {
          previousState = existing.state
          job.writeBarrier = true
          throw failure('REPLAY_MISMATCH', '重试中的操作已变化，请核对原结果。')
        }
        state = existing.state
        if (state === 'unknown') job.pending.set(ctx.operationId, { ...existing, toolCallId: step.id })
        const checked = await reconcile(w, t, existing, ctx)
        ensure()
        state = checked.state
        if (state === 'committed') {
          replayed = true
          return finish(checked.result)
        }
        if (state !== 'not_committed') throw failure('UNCONFIRMED', '原操作结果未知，请向宿主核对。')
        job.pending.delete(ctx.operationId)
      }
      row = {
        operationId: ctx.operationId,
        sessionId: ctx.sessionId,
        runId: ctx.runId,
        intentId: ctx.intentId,
        toolCallId: step.id,
        name: t.name,
        owner: t.owner,
        version: t.version,
        packageVersion: w.packages.get(t.owner)?.version ?? null,
        digest,
        state: 'unknown',
      }
    }
    if (t.authorize && !(await t.authorize(copy(args), { ...ctx })))
      throw failure('FORBIDDEN', '宿主未授权本次操作。')
    ensure()
    if (write) {
      await w.flush()
      ensure()
      if (w.warning) throw failure('SAVE_FAILED', '无法保存写入标识，操作未派发。')
      await w.store.writeOperation(row)
      ensure()
      state = 'unknown'
      job.pending.set(ctx.operationId, row)
    }
    const result = structured(t, await t.run(args, { ...ctx }))
    ensure()
    const outcome = write ? (result.ok ? 'committed' : 'not_committed') : result.ok ? 'succeeded' : 'failed'
    if (write) await w.store.writeOperation({ ...row, state: outcome, result })
    state = outcome
    return finish(result)
  } catch (error) {
    if (w.run !== job || signal.aborted || w.revoked.has(t)) throw error
    if (write && state === 'unknown') job.writeBarrier = true
    const code = typeof error?.code === 'string' ? error.code : 'TOOL_FAILED'
    return finish({
      ok: false,
      code,
      modelContent: { error: String(error?.message ?? '工具执行失败。').slice(0, 1000), code, state },
    })
  }
}
