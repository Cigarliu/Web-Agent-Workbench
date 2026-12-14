import { schema } from './contract.js'
export function connect(app, workspace, role) {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
  let sequence = 0,
    failed = false
  const requests = new Map()
  function close() {
    failed = true
    worker.terminate()
    for (const task of requests.values()) task.reject(Error('服务已关闭。'))
    requests.clear()
  }
  worker.onerror = close
  worker.onmessageerror = close
  worker.onmessage = ({ data: { id, result, error } }) => {
    const task = requests.get(id)
    if (!task) return
    requests.delete(id)
    if (error) task.reject(Error(error))
    else task.resolve(result)
  }
  const call = (request) => {
    if (failed) return Promise.reject(Error('服务未启动。'))
    const id = ++sequence
    const pending = Promise.withResolvers()
    requests.set(id, pending)
    try {
      worker.postMessage({ id, app, workspace, request: { ...request, role } })
    } catch (e) {
      requests.delete(id)
      pending.reject(e)
    }
    return pending.promise
  }
  return { call, close }
}
export function extension(product, host, ui) {
  const tools = []
  for (const [name, q] of Object.entries(product.queries)) {
    tools.push({
      name,
      description: q.description,
      inputSchema: schema({}),
      run: () => host.call({ type: 'query', op: name }),
    })
  }
  for (const [name, cmd] of Object.entries(product.commands)) {
    tools.push({
      name,
      description: cmd.description,
      effect: 'write',
      inputSchema: schema(cmd.fields),
      resourceKey: () => product.id,
      idempotencyKey: (args) => String(args.version),
      authorize: async (args, ctx) => {
        const latest = await host.call({ type: 'read' })
        ctx.assertActive()
        if (!latest.allow || (product.allowed && !product.allowed(name, ctx.userId))) return false
        if (latest.version !== args.version) throw Object.assign(Error('数据过期'), { code: 'STALE_VERSION' })
        return ui.confirm(cmd.description, args, name, ctx.signal)
      },
      run: async (args, ctx) => {
        const fault = ui.takeFault()
        if (fault === 'conflict') await host.call({ type: 'control', op: 'bump' })
        if (fault === 'revoke') await host.call({ type: 'control', op: 'grant' })
        ctx.assertActive()
        const response = await host.call({ type: 'write', op: name, args, operationId: ctx.operationId })
        await ui.refresh()
        if (response.ok && (fault === 'lost' || fault === 'offline')) {
          if (fault === 'offline') ui.disconnect()
          throw Error('simulated response loss')
        }
        return response
      },
      reconcile: async ({ operationId }) => {
        if (!ui.online()) return { state: 'unknown' }
        const { state, result } = await host.call({ type: 'check', operationId })
        return state === 'committed' ? { state, result } : { state: 'unknown' }
      },
    })
  }
  const rules =
    product.skill +
    (product.interactive
      ? '用户随时会亲自操作。每轮需要写入前先查询现状，不能沿用上轮的版本号。每次更改后依据最新返回值继续。'
      : '') +
    ' 所有业务写入都需当前 version，状态和权限可能随时变化。遇到拒绝或版本冲突，向用户解释并保留原请求，未经用户同意不再提交。'
  return {
    id: product.id,
    version: '1.0.0',
    tools,
    skills: [
      {
        name: product.id + '-guide',
        description: product.title + '的业务约定与核对方法。',
        body: rules,
        files: { 'notes.txt': product.hint },
      },
    ],
    prompts: [
      {
        id: product.id + '-policy',
        title: product.title,
        enabled: true,
        text: '你在使用本地演示应用「' + product.title + '」。' + rules,
      },
    ],
  }
}
