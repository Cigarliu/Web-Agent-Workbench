// Exercise the built JavaScript entry like an external application. No imports from core.
import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
await harness(async ({ page, site }) => {
  await page.goto(site + 'minimal.html')
  const audit = await page.evaluate(async () => {
    const { createAgent, AgentHost, isAgentError, environmentIssues } = await import('./sdk/index.js')
    const scope = { applicationId: 'entry-qa', workspaceId: 'store' }
    const tool = (name) => ({
      name,
      description: 'read stock',
      inputSchema: { type: 'object' },
      run: () => ({ value: 1 }),
    })
    const pkg = (id, tools = [], requires = {}) => ({ id, version: '1', tools, requires })
    const root = pkg('inventory', [tool('stock')])
    const ui = pkg('shelf', [], { inventory: '1' })
    const codes = []
    async function fails(expected, f) {
      try {
        await f()
      } catch (e) {
        if (!isAgentError(e) || e.code !== expected) throw Error(expected + ' /= ' + e.code + ' ' + e.message)
        codes.push(expected)
        return
      }
      throw Error('accepted invalid input: ' + expected)
    }
    await fails('INVALID_EXTENSION', () => createAgent({ ...scope, extensions: [ui] }))
    await fails('INVALID_EXTENSION', () =>
      createAgent({ ...scope, extensions: [ui, pkg('inventory', [], { shelf: '*' })] }),
    )
    await fails('DUPLICATE_EXTENSION', () => createAgent({ ...scope, extensions: [root, root] }))
    const a = await createAgent({ ...scope, extensions: [ui, root] })
    const order = a.capabilities().packages.map((x) => x.id)
    for (const [name, code] of [
      ['stock', 'DUPLICATE_TOOL'],
      ['Stock', 'INVALID_TOOL_NAME'],
      ['库存', 'INVALID_TOOL_NAME'],
      ['x'.repeat(65), 'INVALID_TOOL_NAME'],
      ['present', 'DUPLICATE_TOOL'],
    ]) {
      const t = tool(name)
      await fails(code, () => a.registerTool(t))
      await fails(code, () => a.mount(pkg('third', [t])))
      const options = { applicationId: 'tools', extensions: [root, pkg('third', [t])] }
      await fails(code, () => new AgentHost(options).open())
      await fails(code, () => createAgent({ applicationId: 'tools', tools: [tool('stock'), t] }))
    }
    const ok = await createAgent({ applicationId: 'tools' })
    await ok.dispose()
    const unchanged = a.capabilities().tools.map((t) => t.name)
    const ext = await a.registerTool(tool('t'.repeat(55)))
    await ext.dispose()
    await a.dispose()
    const wasm = globalThis.WebAssembly
    let issues
    try {
      globalThis.WebAssembly = undefined
      issues = environmentIssues()
      await fails('UNSUPPORTED_ENVIRONMENT', () => createAgent(scope))
    } finally {
      globalThis.WebAssembly = wasm
    }
    const b = await createAgent(scope)
    await b.dispose()
    return { order, unchanged, rejected: codes.length, issues }
  })
  assert.deepEqual(audit, {
    order: ['inventory', 'shelf'],
    unchanged: ['stock'],
    rejected: 24,
    issues: ['WebAssembly'],
  })
  console.log('first-contact', audit)
})
