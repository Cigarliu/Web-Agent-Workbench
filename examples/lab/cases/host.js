// Independent business host. Only this worker has write access through the product API.
// This is a local simulator, not an authentication boundary.
import { check, validate } from './contract.js'
const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('workbench-example-products-v1', 1)
  request.onupgradeneeded = () => request.result.createObjectStore('ledgers')
  request.onerror = () => reject(request.error)
  request.onsuccess = () => resolve(request.result)
})
export async function transaction(product, workspace, request) {
  const db = await database
  const key = product.id + '/' + workspace
  return new Promise((resolve, reject) => {
    const tx = db.transaction('ledgers', 'readwrite', { durability: 'strict' })
    const table = tx.objectStore('ledgers')
    const get = table.get(key)
    let response
    tx.oncomplete = () => resolve(response)
    tx.onabort = () => reject(tx.error || Error('保存中断'))
    get.onsuccess = () => {
      const record = get.result || {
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
        })
        const commit = (name, detail) => {
          record.version++
          record.events.push({ at: record.version, name, role, detail })
        }
        if (type === 'read') response = snapshot()
        else if (type === 'query') {
          check(Object.hasOwn(product.queries, op), 'NO_TOOL', '没有该查询。')
          response = { version: record.version, ...product.queries[op].read(record.data, role) }
        } else if (type === 'check') {
          response = Object.hasOwn(record.receipts, operationId)
            ? record.receipts[operationId]
            : { state: 'unknown' }
        } else if (type === 'control') {
          if (op === 'grant') record.allow = !record.allow
          else if (op === 'change') {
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
            response = cache.result
            return
          }
          check(
            record.allow && (!product.allowed || product.allowed(op, role)),
            'FORBIDDEN',
            '权限已撤销或当前角色无权执行。',
          )
          check(args.version === record.version, 'STALE_VERSION', '其他人已经更新。请先重新查看最新状态。')
          const { version, ...rest } = args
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
        if (!get.result || type === 'write' || type === 'control') table.put(record, key)
      } catch (e) {
        response = {
          ok: false,
          code: e.code || 'REJECTED',
          modelContent: { reason: e.message, currentVersion: get.result?.version || 1 },
        }
        // No put was issued if domain validation failed.
      }
    }
  })
}
