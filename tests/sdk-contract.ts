// Compile only, before building. Unused @ts-expect-error directives fail the test.
// tsc --strict --exactOptionalPropertyTypes --noUncheckedIndexedAccess --noEmit --target ES2023 --module ESNext --moduleResolution bundler --lib ES2023,DOM tests/sdk-contract.ts
import {
  AgentHost,
  createAgent,
  environmentIssues,
  isAgentError,
  isTurnError,
  type AgentError,
  type Extension,
  type HostTool,
  type Operation,
  type Options,
  type Result,
  type Scope,
  type ToolContext,
  type TurnError,
  type WriteState,
  type WriteTool,
} from '../core/index.js'

const scope = { applicationId: 'inventory', workspaceId: 'demo', userId: 'local' } satisfies Scope
const spec = { name: 'stock', description: '库存件数', inputSchema: { type: 'object' } } as const
interface Stock { count: number }
declare function stock(): Promise<Stock>
declare function save(args: Record<string, unknown>, id: string, signal: AbortSignal): Promise<{ id: string }>
declare function findReceipt(id: string): Promise<{ id: string } | null>
declare function canWrite(id: string, ctx: ToolContext): boolean

const saveTool: HostTool = {
  ...spec,
  name: 'save_item',
  effect: 'write',
  resourceKey: args => 'item/' + String(args.id),
  idempotencyKey: args => String(args.requestId),
  authorize: (_, ctx) => canWrite(ctx.operationId, ctx),
  async run(args, ctx) {
    const intentId: string | undefined = ctx.intentId
    ctx.assertActive()
    const receipt = await save(args, ctx.operationId, ctx.signal)
    return { ok: true, modelContent: { id: receipt.id }, uiData: { args, intentId }, receipt }
  },
  async reconcile(ctx) {
    const receipt = await findReceipt(ctx.operationId)
    return receipt ? { state: 'committed', result: { ok: true, receipt } } : { state: 'unknown' }
  },
}
const extension = {
  id: 'inventory',
  version: '1.0.0',
  tools: [
    { ...spec, run: () => stock() },
    { ...spec, name: 'count', run: () => ({ count: 18 }) },
    { ...spec, name: 'flags', run: () => ({ ok: false }) },
    { ...spec, name: 'rows', run: () => [1, 2, 3] },
    { ...spec, name: 'info', structured: true, run: () => ({ ok: true, modelContent: 18, uiData: {} }) },
    { ...spec, name: 'decline', effect: 'write', run: () => ({ ok: false, code: 'STALE' }) },
    saveTool,
  ],
} satisfies Extension

export async function client(problem: (error: AgentError | TurnError) => void) {
  const issues: string[] = environmentIssues()
  if (issues.length) throw new Error(issues.join(', '))
  const options: Options = {
    ...scope,
    extensions: [{ id: 'display', version: '1', requires: { inventory: '1.0.0' } }, extension],
  }
  const host = new AgentHost(options)
  const off = host.onEvent((e) => {
    if (e.applicationId !== undefined) {
      const ids: string[] = [e.userId, e.workspaceId]
      console.log(ids)
    }
    if (e.type === 'tool-result') {
      const previous: WriteState | undefined = e.result.previousState
      console.log(e.result.code, previous)
    }
  })
  try {
    await host.open()
    const options = {scope:'workspace'} as const
    for (const item of await host.pendingOperations(options)) {
      await host.operation(item.operationId, options)
      await host.reconcileOperation(item.operationId, options)
    }
    const removed: number = await host.pruneOperations()
    console.log(removed)
    // @ts-expect-error No global operation scope
    await host.pendingOperations({scope:'all'})
    // @ts-expect-error A key must be deterministic and synchronous
    const asyncKey: WriteTool = {...saveTool, resourceKey: async () => 'invalid'}
    const pending: Operation[] = await host.pendingOperations()
    for (const item of pending) {
      const record: Operation = await host.reconcileOperation(item.operationId)
      const ownerVersion: string | null | undefined = record.packageVersion
      const intentId: string | undefined = record.intentId
      console.log(ownerVersion, intentId)
      if (record.state === 'committed') {
        const receipt: NonNullable<unknown> = record.result.receipt
        console.log(receipt)
      }
    }
    await host.commit()
  } catch (error) {
    if (isAgentError(error)) {
      const code: string = error.code
      if (code === 'UNSUPPORTED_ENVIRONMENT') console.log(error.issues)
      problem(error)
    } else if (isTurnError(error)) {
      const message: Result = error.messageRecord
      console.log(message.operationSummary.pending)
      const name: 'TurnError' | 'AbortError' = error.name
      console.log(name, message.results)
      problem(error)
    } else throw error
  } finally {
    off()
    await host.dispose()
  }
}

// Both legacy anonymous calls and named partitions with default IDs are valid.
export const legacy = () => createAgent()
export const named = () => createAgent({ applicationId: 'inventory', extensions: [extension] })

// A user or workspace alone cannot identify a named partition.
// @ts-expect-error applicationId is missing
void createAgent({ userId: 'u42' })
// @ts-expect-error applicationId is missing
new AgentHost({ workspaceId: 'w42' })
const incomplete = { userId: 'u42', workspaceId: 'w42' }
// @ts-expect-error the two IDs alone are invalid even when assigned via a variable
export const wrongScope: Scope = incomplete

// @ts-expect-error writes cannot return plain data
export const missingOk: HostTool = { ...spec, effect: 'write', run: () => 42 }
// @ts-expect-error a successful write must include a receipt
export const noReceipt: HostTool = { ...spec, effect: 'write', run: () => ({ ok: true }) }
// @ts-expect-error null does not prove a write occurred
export const nullReceipt: WriteTool = { ...spec, effect: 'write', run: () => ({ ok: true, receipt: null }) }
// @ts-expect-error undefined does not prove a write occurred
export const undefinedReceipt: WriteTool = { ...spec, effect: 'write', run: () => ({ ok: true, receipt: undefined }) }
// @ts-expect-error a confirmed write cannot have ok:false
export const contradictory: WriteTool = { ...saveTool, reconcile: () => ({ state: 'committed', result: { ok: false } }) }
// @ts-expect-error a reconciled write needs a receipt too
export const unconfirmed: WriteTool = { ...saveTool, reconcile: () => ({ state: 'committed', result: { ok: true } }) }
// @ts-expect-error structured reads must include a boolean ok
export const missingStructured: HostTool = { ...spec, structured: true, run: () => undefined }
// @ts-expect-error tool error codes are strings
export const wrongCode: HostTool = { ...spec, structured: true, run: () => ({ ok: false, code: 412 }) }
// @ts-expect-error a plain read must not expose host-only fields to the model
export const leakedData: HostTool = { ...spec, run: () => ({ uiData: { internal: true } }) }
// @ts-expect-error a complete structured result needs structured: true
export const wrapped: HostTool = { ...spec, run: () => ({ ok: true, modelContent: 18 }) }
// @ts-expect-error an asynchronous plain result cannot include a receipt either
export const leakedReceipt: HostTool = { ...spec, run: async () => ({ receipt: 'internal' }) }
// @ts-expect-error an asynchronous structured read needs a boolean ok
export const wrongFlag: HostTool = { ...spec, structured: true, run: async () => ({ ok: 'yes' }) }
// @ts-expect-error failed async validation must not fall through to the plain read overload
export const missingAsyncReceipt: HostTool = { ...spec, effect: 'write', run: async () => ({ ok: true }) }
// @ts-expect-error retryable is a boolean, not a status label
export const wrongRetry: HostTool = { ...spec, structured: true, run: () => ({ ok: false, retryable: 'yes' }) }
// @ts-expect-error an artifact reference is also a host-only field
export const leakedArtifact: HostTool = { ...spec, run: () => ({ artifactRef: 'private' }) }
