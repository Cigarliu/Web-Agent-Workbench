import { failure, hash } from './capabilities.js'
import { compatible, matchingTool, conflicts, writeIdentity, recovery } from './operations.js'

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
    if (!result.ok || checked.ok === false) throw failure('UNCONFIRMED', '回执仍未确认。')
    update = { ...row, state: 'committed', result }
  } else if (checked?.state === 'not_committed') {
    if (checked.result !== undefined || checked.receipt != null || checked.ok === true)
      throw failure('UNCONFIRMED', '核对结果相互矛盾，写入仍待确认。')
    update = { ...row, state: 'not_committed' }
  } else return row
  await w.store.writeOperation(update)
  return update
}
export async function checkOperation(
  w,
  operationId,
  signal,
  workspace = false,
  ensure = () => signal.throwIfAborted(),
) {
  const row = await w.store.operation(operationId)
  ensure()
  if (!row || (!workspace && row.sessionId !== w.t.id))
    throw failure('OPERATION_NOT_FOUND', '当前会话没有这笔操作。')
  if (row.state !== 'unknown') return row
  const t = matchingTool(w, row)
  if (!t) throw failure('CAPABILITY_DRIFT', '需恢复与原操作一致的工具和扩展版本。')
  const ctx = {
    ...w.scope,
    sessionId: row.sessionId,
    runId: row.runId,
    intentId: row.intentId,
    toolCallId: row.toolCallId,
    operationId,
    signal,
    revision: w.capabilityRevision,
    assertActive: ensure,
  }
  return reconcile(w, t, row, ctx)
}

// Read-only model capability. No workspace enumeration, host exceptions, receipts or UI payloads.
async function inspect(w, job, { operationId }, signal, ensure) {
  if (!operationId) {
    const pending = await w.store.pendingOperations(w.t.id)
    return { pending: pending.map((row) => ({ tool: row.name, ...recovery(w, row) })) }
  }
  let row
  try {
    row = await checkOperation(w, operationId, signal, false, ensure)
  } catch (e) {
    ensure()
    if (e?.code === 'OPERATION_NOT_FOUND')
      throw failure(
        'OPERATION_NOT_FOUND',
        '当前会话没有这个编号。用 write_status({}) 列出本会话待核实的原编号。查不到编号不能判定写入失败，请勿重发写入。',
      )
    if (e?.code === 'CAPABILITY_DRIFT') throw failure('CAPABILITY_DRIFT', '请宿主恢复原工具版本后核对。')
    throw failure('CHECK_FAILED', '核对失败，原记录保持不变。请交由宿主核对，不要重发。')
  }
  ensure()
  if (row.state !== 'unknown') job.verified.set(operationId, row)
  return row.state === 'unknown'
    ? { ...recovery(w, row), nextAction: 'ask_host' }
    : { operationId, state: row.state, retryable: row.state === 'not_committed', waitingHelps: false }
}

// AgentC may change tool order on retry. Compare against actual durable dispatches,
// including sparse operation IDs left by denied calls in 0.11. Never fill an old hole.
async function preflight(w, job, t, args, ctx, ensure, attempt) {
  if (job.replayConflict) throw failure('REPLAY_MISMATCH', '重试顺序已变化，请核实原请求。')
  if (job.retry && !job.slots) {
    const records = await w.store.intentOperations(ctx.intentId)
    const slot = (r) => Number(r.operationId.split('.').at(-1))
    job.slots = records.sort((a, b) => slot(a) - slot(b))
    const attempts = w.t.messages.filter((m) => m.intentId === ctx.intentId).flatMap((m) => m.results || [])
    for (const row of [...records, ...attempts]) {
      if (row.operationId?.startsWith(ctx.intentId + '.'))
        job.writeIndex = Math.max(job.writeIndex, slot(row) + 1)
    }
  }
  const existing = job.slots?.[0]
  const digest = await hash(JSON.stringify([t.owner, t.version, t.name, canonical(args)]))
  const keys = await writeIdentity(t, args)
  ensure()
  const mismatch = (operation) => {
    attempt.previousState = operation.state
    job.replayConflict = true
    throw failure('REPLAY_MISMATCH', '重试中的操作已变化，请核对原结果。')
  }
  if (existing) {
    ctx.operationId = existing.operationId
    if (existing.digest !== digest || existing.sessionId !== ctx.sessionId || !compatible(w, t, existing))
      mismatch(existing)
    const prior = await w.store.operation(existing.operationId)
    ensure()
    if (!prior) mismatch(existing)
    attempt.state = prior.state
    if (prior.state === 'unknown') {
      attempt.unresolved = prior
      job.pending.set(ctx.operationId, { ...prior, toolCallId: ctx.toolCallId })
    }
    const checked = await reconcile(w, t, prior, { ...ctx, runId: prior.runId, toolCallId: prior.toolCallId })
    ensure()
    attempt.state = checked.state
    if (checked.state === 'unknown') throw failure('UNCONFIRMED', '原操作结果未知，请核对回执。')
    attempt.unresolved = undefined
    job.pending.delete(ctx.operationId)
    if (checked.state === 'committed') {
      job.slots.shift()
      return { replay: checked }
    }
  }
  const row = {
    operationId: existing?.operationId ?? ctx.intentId + '.' + job.writeIndex++,
    sessionId: ctx.sessionId,
    runId: ctx.runId,
    intentId: ctx.intentId,
    toolCallId: ctx.toolCallId,
    name: t.name,
    owner: t.owner,
    version: t.version,
    packageVersion: w.packages.get(t.owner)?.version ?? null,
    digest,
    ...keys,
    state: 'unknown',
  }
  const pending = (await w.store.pendingOperations()).find((other) => conflicts(row, other))
  ensure()
  if (pending) {
    attempt.unresolved = pending
    throw failure('PENDING_WRITE', '相关写入尚未核实。请核对原操作，等待或重发无法确认结果。')
  }
  if (row.idempotencyDigest) {
    const marker = await w.store.committedKey(row.idempotencyDigest)
    ensure()
    if (marker) {
      attempt.previousState = 'committed'
      if (marker.digest !== digest)
        throw failure('IDEMPOTENCY_CONFLICT', '此业务编号已提交，参数与原请求不同。')
      const prior = marker.operationId && (await w.store.operation(marker.operationId))
      ensure()
      if (
        !prior ||
        prior.sessionId !== ctx.sessionId ||
        prior.state !== 'committed' ||
        !compatible(w, t, prior)
      )
        throw failure('ALREADY_COMMITTED', '此业务编号已提交，不能再次写入。请向宿主查询结果。')
      if (existing) job.slots.shift()
      return { replay: prior }
    }
  }
  // A positive verification already proved this exact call in this turn.
  const verified = [...job.verified.values()].find(
    (v) =>
      v.state === 'committed' && v.digest === digest && v.sessionId === ctx.sessionId && compatible(w, t, v),
  )
  if (verified) {
    if (existing) job.slots.shift()
    return { replay: verified }
  }
  ctx.operationId = row.operationId
  return { row }
}

export async function dispatchTool(w, tool, args, signal, parse) {
  const job = w.run,
    msg = job?.msg
  const internal = tool === null
  const t = internal ? { name: 'write_status', effect: 'read' } : tool
  if (!msg || !w.vm || (!internal && !w.caps.tools.includes(t)))
    throw failure('STALE_CALL', '本次调用已失效。')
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
  const attempt = { state: write ? 'not_committed' : 'failed' }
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
      state: attempt.state,
      replayed: !!attempt.replayed,
      ...(internal ? { internal: true } : {}),
      ...(attempt.previousState ? { previousState: attempt.previousState } : {}),
      ...(attempt.unresolved?.sessionId === ctx.sessionId && attempt.state !== 'unknown'
        ? { blockedByOperationId: attempt.unresolved.operationId }
        : {}),
    }
    publish(w, job, entry)
    return wire
  }
  const execute = async () => {
    let row
    try {
      ensure()
      // Check the last advertised set before validation, authorization or write bookkeeping.
      const skills = w.caps.skillTools?.get(t.name)
      if (skills && !w.vm.active?.disclosure?.advertised(t.name))
        throw failure(
          'SKILL_REQUIRED',
          '此工具尚未加载。使用 read 读取以下任一技能的 SKILL.md，然后按最新工具声明调用。' +
            skills.join('、'),
        )
      try {
        parse(args)
      } catch (e) {
        throw failure('INVALID_ARGUMENTS', e.message)
      }
      if (internal) {
        const modelContent = await inspect(w, job, args, signal, ensure)
        attempt.state = 'succeeded'
        return finish({ ok: true, modelContent })
      }
      if (write) {
        const plan = await preflight(w, job, t, args, ctx, ensure, attempt)
        ensure()
        if (plan.replay) {
          ctx.operationId = plan.replay.operationId
          attempt.replayed = true
          attempt.state = 'committed'
          return finish(plan.replay.result)
        }
        row = plan.row
      }
      if (t.authorize) {
        let allowed
        try {
          allowed = await t.authorize(copy(args), { ...ctx })
        } catch (error) {
          // Hosts use stable public reason codes for policy or revision failures.
          // Do not forward transport errors, stack traces or the exception message.
          const code =
            typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(error.code)
              ? error.code
              : 'AUTHORIZATION_FAILED'
          throw failure(code, '宿主无法核实授权，本次操作未执行。')
        }
        if (allowed !== true) throw failure('FORBIDDEN', '宿主未授权本次操作。')
      }
      ensure()
      if (write) {
        await w.flush()
        ensure()
        if (w.warning) throw failure('SAVE_FAILED', '无法保存写入标识，操作未派发。')
        try {
          await w.store.writeOperation(row)
        } catch {
          throw failure('SAVE_FAILED', '无法保存写入标识，操作未派发。')
        }
        ensure()
        if (job.slots?.length) job.slots.shift()
        attempt.state = 'unknown'
        attempt.unresolved = row
        job.pending.set(ctx.operationId, row)
      }
      const result = structured(t, await t.run(args, { ...ctx }))
      ensure()
      const outcome = write ? (result.ok ? 'committed' : 'not_committed') : result.ok ? 'succeeded' : 'failed'
      if (write) {
        try {
          await w.store.writeOperation({ ...row, state: outcome, result })
        } catch {
          throw failure('RECEIPT_SAVE_FAILED', '写入已派发，回执保存失败。请核对原操作。')
        }
      }
      attempt.state = outcome
      attempt.unresolved = undefined
      return finish(result)
    } catch (error) {
      ensure()
      const code = typeof error?.code === 'string' ? error.code : 'TOOL_FAILED'
      const detail = attempt.unresolved ? recovery(w, attempt.unresolved) : undefined
      const message =
        attempt.state === 'unknown'
          ? '写入结果尚未确认，请按原编号核实。'
          : String(error?.message ?? '工具执行失败。').slice(0, 1000)
      return finish({
        ok: false,
        code,
        ...(detail ? { retryable: false } : {}),
        modelContent: { error: message, code, state: attempt.state, ...(detail ? { recovery: detail } : {}) },
      })
    }
  }
  // Serialize local ledger transitions, including receipt lookups. A pending resource
  // does not suspend independent calls or the model loop. The browser lock spans tabs.
  if (!write && !internal) return execute()
  const work = job.writes.then(execute)
  job.writes = work.catch(() => {})
  return work
}
