// The host judges a detached copy. Only the original draft and the matching
// native transcript may be committed, never replacement prose or a second turn.
export const answerText = (parts) => parts.filter((p) => p.kind === 'text').map((p) => p.text).join('\n')

export function verificationOptions({ verifyAnswer, verificationTimeoutMs = 15000 }) {
  if (verifyAnswer === undefined) return
  if (typeof verifyAnswer !== 'function') throw TypeError('verifyAnswer 必须是函数。')
  if (!Number.isSafeInteger(verificationTimeoutMs) || verificationTimeoutMs < 1 || verificationTimeoutMs > 2147483647)
    throw RangeError('verificationTimeoutMs 超出可用计时范围。')
  return { verifyAnswer, verificationTimeoutMs }
}

export const verificationErrors = {
  rejected: '宿主未通过本轮回答。请核对数据和操作回执。',
  timeout: '回答核验超时。请先核对已执行的操作。',
  error: '回答核验失败。请先核对已执行的操作。',
}

export async function verifyDraft(policy, candidate, controller) {
  const { verifyAnswer, verificationTimeoutMs } = policy
  const { signal } = controller
  const start = performance.now()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, verificationTimeoutMs)
  const stop = Promise.withResolvers()
  const cancelled = () => stop.resolve(false)
  signal.addEventListener('abort', cancelled, { once: true })
  let allowed = false,
    failed = false
  try {
    signal.throwIfAborted()
    allowed = (await Promise.race([verifyAnswer(structuredClone(candidate), signal), stop.promise])) === true
  } catch {
    // Verifier exceptions can contain credentials, unpublished answers or evidence.
    failed = true
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancelled)
  }
  const elapsedMs = performance.now() - start
  if (!signal.aborted && elapsedMs >= verificationTimeoutMs) {
    // A synchronous callback can block the timer. Never accept a late verdict.
    timedOut = true
    controller.abort()
  }
  const duration = Math.round(elapsedMs)
  if (timedOut) return { status: 'timeout', elapsedMs: duration }
  if (signal.aborted) return { status: 'cancelled', elapsedMs: duration }
  if (failed) return { status: 'error', elapsedMs: duration }
  return { status: allowed ? 'approved' : 'rejected', elapsedMs: duration }
}
