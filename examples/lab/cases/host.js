// The worker and the offline demo share one transactional reducer.
// This is a local simulator, not an authentication boundary.
import { check, validate } from './contract.js'
let connection
export function database() {
  return (connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('workbench-example-products-v1', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('ledgers')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  }))
}
export async function transaction(product, workspace, request) {
  const db = await database()
  const key = product.id + '/' + workspace
  return new Promise((resolve, reject) => {
    const tx = db.transaction('ledgers', 'readwrite', { durability: 'strict' })
    const table = tx.objectStore('ledgers')
    const get = table.get(key)
    let response
    tx.oncomplete = () => resolve(response)
    tx.onabort = () => reject(tx.error || Error('保存中断'))
    get.onsuccess = () => {
      const result = evaluate(product, get.result, request)
      response = result.response
      if (result.write) table.put(result.write, key)
    }
  })
}

// The same reducer also drives the single-file preview if persistent storage is unavailable.
export function evaluate(product, previous, request) {
  let response
  const record = previous || {
    data: product.initial(),
    version: 1,
    events: [],
    receipts: {},
    allow: true,
  }
  try {
    const { type, op, args, operationId, role } = request
    const snapshot = () => ({
      data: record.data,
      version: record.version,
      events: record.events,
      allow: record.allow,
      ...(product.interactive
        ? {
            undo: !!record.past?.length && !product.finished?.(record.data),
            redo: !!record.future?.length && !product.finished?.(record.data),
            ...(product.accept
              ? {
                  hasPhotos: [record.data, ...(record.past || []), ...(record.future || [])].some(
                    (d) => !!d.blob,
                  ),
                }
              : {}),
          }
        : {}),
    })
    function remember() {
      record.past ??= []
      record.past.push(structuredClone(record.data))
      if (record.past.length > 32) record.past.shift()
      record.future = []
    }
    const commit = (name, detail) => {
      record.version++
      record.events.push({ at: record.version, name, role, detail })
      if (product.interactive && record.events.length > 200) record.events.shift()
    }
    if (type === 'read') response = snapshot()
    else if (type === 'manual' && product.interactive) {
      check(record.allow, 'FORBIDDEN', '已锁定更改，请先恢复授权。')
      check(args?.version === record.version, 'STALE_VERSION', '画面已变化，请核对后再操作。')
      record.past ??= []
      record.future ??= []
      if (product.accept && op === 'erase') {
        record.data = product.initial()
        record.past = []
        record.future = []
      } else if (product.shift && (op === 'shift' || op === 'reset')) {
        if (op === 'shift') product.shift(record.data)
        else record.data = product.initial()
        record.past = []
        record.future = []
      } else if (op === 'undo' || op === 'redo') {
        check(!product.finished?.(record.data), 'TIME_UP', '本轮已结束，成绩已结算。')
        const undo = op === 'undo'
        const from = undo ? record.past : record.future
        check(from.length, 'EMPTY', '没有可恢复的步骤。')
        ;(undo ? record.future : record.past).push(record.data)
        record.data = from.pop()
      } else {
        remember()
        if (op === 'reset') record.data = product.initial()
        else if (op === 'import' && product.accept) product.accept(record.data, args)
        else {
          check(Object.hasOwn(product.commands, op), 'NO_TOOL', '没有该操作。')
          const cmd = product.commands[op]
          validate(cmd.fields, args)
          const { version, ...rest } = args
          cmd.apply(record.data, rest)
        }
      }
      commit(op, '手动')
      response = snapshot()
    } else if (type === 'query') {
      check(Object.hasOwn(product.queries, op), 'NO_TOOL', '没有该查询。')
      response = { version: record.version, ...product.queries[op].read(record.data, role) }
    } else if (type === 'check') {
      response = Object.hasOwn(record.receipts, operationId)
        ? record.receipts[operationId]
        : { state: 'unknown' }
    } else if (type === 'control') {
      if (op === 'grant') record.allow = !record.allow
      else if (op === 'change' && !product.interactive) {
        if (product.id === 'warehouse') record.data.rates.north = record.data.rates.north === 3 ? 6 : 3
        else if (product.id === 'theatre') record.data.minute += 11
        else record.data.current = record.data.current === 'D1' ? 'D2' : 'D1'
      } else if (op !== 'bump') throw Error('未知变更')
      commit(op, op === 'grant' ? (record.allow ? '授权已恢复' : '已撤销写入权限') : '其他操作员已更新')
      response = snapshot()
    } else {
      check(
        type === 'write' &&
          Object.hasOwn(product.commands, op) &&
          typeof operationId === 'string' &&
          /^[\w.-]{6,128}$/.test(operationId),
        'NO_TOOL',
        '无效写入。',
      )
      const cmd = product.commands[op]
      validate(cmd.fields, args)
      const identity = JSON.stringify([
        role,
        op,
        Object.keys(args)
          .sort()
          .map((k) => [k, args[k]]),
      ])
      const cache = Object.hasOwn(record.receipts, operationId) && record.receipts[operationId]
      if (cache) {
        check(identity === cache.identity, 'REPLAY_MISMATCH', '同一编号的内容发生变化。')
        return { response: cache.result }
      }
      check(
        record.allow && (!product.allowed || product.allowed(op, role)),
        'FORBIDDEN',
        '权限已撤销或当前角色无权执行。',
      )
      check(args.version === record.version, 'STALE_VERSION', '其他人已经更新。请先重新查看最新状态。')
      const { version, ...rest } = args
      if (product.interactive) remember()
      const result = cmd.apply(record.data, rest)
      commit(op, JSON.stringify(rest))
      response = {
        ok: true,
        modelContent: { version: record.version, ...result },
        receipt: { op, operationId, version: record.version, private: 'LOCAL_AUDIT_ONLY' },
        uiData: { actor: role },
      }
      // Store a detached result so later business changes cannot mutate an old receipt.
      record.receipts[operationId] = structuredClone({ state: 'committed', identity, result: response })
    }
    return {
      response,
      write: !previous || type === 'write' || type === 'manual' || type === 'control' ? record : null,
    }
  } catch (e) {
    response = {
      ok: false,
      code: e.code || 'REJECTED',
      modelContent: { reason: e.message, currentVersion: previous?.version || 1 },
    }
    return { response }
  }
}
