// Compile only, after the SDK build. This file imports the distributed declarations.
// tsc --strict --noEmit --target ES2023 --module ESNext --moduleResolution bundler --lib ES2023,DOM tests/sdk-client.ts
import {
  createAgent,
  type Extension,
  type AgentEvent,
  type ToolContext,
  type AgentHost,
  type Reconciliation,
  type WriteToolContext,
} from '../site/sdk/index.js'

export async function consumer(read: (ctx: ToolContext) => Promise<number>) {
  const agent = await createAgent({ applicationId: 'qa', workspaceId: 'case-4', userId: 'tester' })
  const extension: Extension = {
    id: 'test',
    version: '1',
    skills: [{ name: 'inventory', description: '检查库存', body: '以新回执为准。', tools: ['count'] }],
    tools: [{
      name: 'count',
      description: '查询数量',
      inputSchema: { type: 'object', properties: {} },
      structured: true,
      async run(_, ctx) {
        return { ok: true, modelContent: await read(ctx) }
      },
    }],
  }
  const off = agent.onEvent((event: AgentEvent) => {
    if (event.type === 'skill-loaded') console.log(event.skill, event.tools)
    if (event.type === 'tool-visibility') console.log(event.skills, event.total, event.visible, event.schemaBytes)
    if (event.type === 'tool-result') console.log(event.result.operationId, event.result.state)
    if (event.type === 'settled') console.log(event.message.results.map((x) => x.state))
  })
  try {
    const binding = await agent.mount(extension)
    const { window, max_tokens } = await agent.contextUsage()
    const summary: [number, number, string, string[]] = [
      window, max_tokens, agent.getState().phase, agent.listSkills().map((s) => s.name),
    ]
    await binding.dispose()
    await agent.commit()
    return summary
  } finally {
    off()
    await agent.dispose()
  }
}

export function migration(host: AgentHost, id: string) {
  return host.restoreSnapshot(id, { sessionOnly: true, allowCapabilityChanges: true })
}

// TypeScript example from docs/SDK.md against the distributed declarations.
interface Store {
  canWrite(args: Record<string, unknown>, ctx: WriteToolContext): Promise<boolean>
  save(args: Record<string, unknown>, operationId: string, signal: AbortSignal): Promise<{ id: string }>
  reconcile(operationId: string, ctx: WriteToolContext): Promise<Reconciliation>
}

export function inventory(store: Store): Extension {
  return {
    id: 'inventory', version: '1.0.0',
    tools: [{
      name: 'save_item', description: '保存指定名称的记录',
      effect: 'write',
      inputSchema: {
        type: 'object', properties: { name: { type: 'string', minLength: 1 } },
        required: ['name'], additionalProperties: false
      },
      authorize: (args, ctx) => store.canWrite(args, ctx),
      async run(args, ctx) {
        ctx.assertActive()
        const receipt = await store.save(args, ctx.operationId, ctx.signal)
        return { ok: true, modelContent: { id: receipt.id }, uiData: args, receipt }
      },
      reconcile: ctx => store.reconcile(ctx.operationId, ctx)
    }]
  }
}

// 打开原会话、挂载对应版本的工具后，在空闲时逐笔查询。
export async function checkWrites(agent: AgentHost) {
  for (const pending of await agent.pendingOperations()) {
    const row = await agent.reconcileOperation(pending.operationId)
    console.log(row.operationId, row.state)
  }
}
