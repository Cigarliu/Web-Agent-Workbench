// The two streams are only order-independent for distinct signatures. Never
// guess by FIFO for concurrent identical calls. The error is scoped to this run.
export function canonical(v) {
  if (!v || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map(canonical)
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map((k) => [k, canonical(v[k])]),
  )
}
const signature = (name, args) => JSON.stringify([name, canonical(args)])

function conflict(job) {
  job.callError ??= Object.assign(Error('原生工具调用无法唯一关联，已停止本轮宿主派发。请核对回执。'), {
    code: 'AMBIGUOUS_CALL',
  })
  for (const waiter of job.waiters.splice(0)) waiter.reject(job.callError)
  return job.callError
}

export function onNativeStep(job, step) {
  if (!step?.name?.startsWith('mcp__wb__') || job.callError) return
  const key = signature(step.name, step.args)
  if (job.starts.some((x) => x.key === key || (step.id && x.step.id === step.id))) {
    conflict(job)
    return
  }
  const index = job.waiters.findIndex((x) => x.key === key)
  job.starts.push({ key, step, claimed: index >= 0 })
  if (index >= 0) job.waiters.splice(index, 1)[0].resolve(step)
}

// Keep claimed calls visible until RPC completion, including during authorization.
export function closeCall(job, id) {
  const i = job.starts.findIndex(({ step }) => step.id === id && step.ok != null)
  if (i < 0) return
  const { step, claimed } = job.starts.splice(i, 1)[0]
  if (!claimed && !job.callError) return step
}

export async function claimCall(job, name, args, signal) {
  signal.throwIfAborted()
  if (job.callError) throw job.callError
  const key = signature('mcp__wb__' + name, args)
  const match = job.starts.find((x) => x.key === key)
  if (match?.claimed || job.waiters.some((x) => x.key === key)) throw conflict(job)
  if (match) {
    match.claimed = true
    return match.step
  }
  const request = { ...Promise.withResolvers(), key }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10000)])
  const cancel = () =>
    request.reject(Object.assign(Error('未收到对应的原生工具调用标识。'), { code: 'UNMATCHED_CALL' }))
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
