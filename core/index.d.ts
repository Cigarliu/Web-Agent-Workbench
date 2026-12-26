// Public browser API. No UI package or Unkernel types are required by consumers.
export const version: string
export const unkernelCommit: string
export type FetchRoute = string | ((request: Request) => Response | Promise<Response>)
export type FetchRoutes = Record<string, FetchRoute>
export interface SnapshotInfo {
  id: string
  name: string
  title: string
  sessionId: string
  createdAt: number
  build: string
  compatible: boolean
  legacy?: boolean
  filesOnly?: boolean
  terminals: number
  network: boolean
  /** Stored kernel and approximate host data size, in bytes. */
  size: number
  machineBytes: number
  storedMachineBytes: number
}
export type SnapshotAction = 'create' | 'restore' | 'delete'
export interface NetBackend {
  lookup(name: string): Promise<string[]>
  connect(
    address: { host: string; port: number },
    events: {
      onConnect(): void
      onData(data: Uint8Array): void
      onEnd(): void
      onDrain(): void
      onClose(error: Error | null): void
    },
  ): {
    write(data: Uint8Array): void
    end(): void
    destroy(): void
    pause(): void
    resume(): void
    readonly buffered: number
  }
  udp?(
    address: { host: string; port: number },
    events: { onMessage(data: Uint8Array): void; onClose(error: Error | null): void },
  ): { send(data: Uint8Array): void; close(): void }
  ping?(host: string, timeoutMs: number): Promise<boolean>
  close?(): void
}
/** Raw Unkernel backend. Use AgentHost.setFetchRoutes for this SDK's worker. */
export function fetchRoutes(
  inner: NetBackend | undefined,
  routes: FetchRoutes,
  options?: { log?: (msg: string) => void },
): NetBackend & { close(): void }
export type Model = {
  endpoint: string
  model: string
  key?: string
  window?: number
  output?: number
  thinking?: 'auto' | 'off' | 'low' | 'medium' | 'high'
  vision?: boolean
  auto?: boolean
  reserve?: number
  keep?: number
  transport?: 'auto' | 'direct'
  extra?: string
  instructions?: string
}
export type PublicModel = Omit<Required<Model>, 'key' | 'extra'> & { needsKey?: boolean }
export type Network = { mode: 'off' } | { mode: 'local'; targets?: string[] } | { mode: 'wisp'; url: string }
export type PromptModule = { id: string; title: string; text: string; enabled: boolean }
export type Schema = { type: 'object'; [key: string]: unknown }
export interface ToolSpec {
  name: string
  description: string
  inputSchema: Schema
}
type AnonymousScope = { applicationId?: never; userId?: never; workspaceId?: never }
export interface NamedScope {
  applicationId: string
  workspaceId?: string
  userId?: string
}
/** Omit all IDs for the legacy partition, or supply at least applicationId. */
export type Scope = AnonymousScope | NamedScope
/** The host resolves default user and workspace IDs before invoking callbacks. */
type ResolvedScope = AnonymousScope | Required<NamedScope>
export type ToolContext = ResolvedScope & {
  sessionId: string
  runId: string
  intentId?: string
  toolCallId: string
  revision: number
  operationId?: string
  signal: AbortSignal
  assertActive(): void
}
export type WriteToolContext = ToolContext & { operationId: string }
type MaybePromise<T> = T | Promise<T>
export interface ToolResult {
  ok: boolean
  modelContent?: unknown
  uiData?: unknown
  artifactRef?: unknown
  receipt?: unknown
  code?: string
  retryable?: boolean
}
export type WriteState = 'unknown' | 'committed' | 'not_committed'
/** A successful write, including a reconciled one, must carry a non-null receipt. */
export type WriteSuccess = ToolResult & { ok: true; receipt: NonNullable<unknown> }
export type WriteResult = WriteSuccess | (ToolResult & { ok: false })
export type Reconciliation =
  { state: 'committed'; result: WriteSuccess } | { state: 'unknown' | 'not_committed'; result?: never }
export interface ToolOutcome extends ToolResult {
  state: WriteState | 'succeeded' | 'failed'
  /** State of the earlier operation when the retry's arguments do not match. */
  previousState?: WriteState
  /** Present only when the unresolved operation belongs to this session. */
  blockedByOperationId?: string
  /** SDK receipt inspection is separate from application tool outcomes. */
  internal?: boolean
  name: string
  operationId?: string
  runId: string
  toolCallId: string
  replayed: boolean
}
export type Operation = {
  operationId: string
  sessionId: string
  runId: string
  intentId?: string
  toolCallId: string
  name: string
  owner: string
  version: string
  /** null for standalone host tools. Older records may omit this property. */
  packageVersion?: string | null
  digest: string
  updatedAt?: number
  resourceDigest?: string
  idempotencyDigest?: string
} & (
  { state: 'committed'; result: WriteSuccess } | { state: 'unknown' | 'not_committed'; result?: ToolResult }
)
interface BaseTool<Context extends ToolContext> extends ToolSpec {
  version?: string
  network?: boolean
  authorize?(args: Record<string, unknown>, context: Context): MaybePromise<boolean>
}
type PlainScalar = string | number | boolean | null
/** Plain read results go to the model. Host-only fields require structured: true. */
export type PlainToolResult =
  | PlainScalar
  | (object & {
      uiData?: never
      receipt?: never
      artifactRef?: never
      // A Promise must match the asynchronous branch so its resolved value is checked.
      then?: PlainScalar | readonly unknown[] | Record<string, unknown>
    } & ({ modelContent?: never } | { ok?: string | number | null | object }))
export interface ReadTool extends BaseTool<ToolContext> {
  effect?: 'read'
  structured?: false
  run(args: Record<string, unknown>, context: ToolContext): MaybePromise<PlainToolResult>
}
export interface StructuredTool extends BaseTool<ToolContext> {
  effect?: 'read'
  structured: true
  run(args: Record<string, unknown>, context: ToolContext): MaybePromise<ToolResult>
}
export interface WriteTool extends BaseTool<WriteToolContext> {
  effect: 'write'
  structured?: boolean
  /** Pure, stable key shared by related writes of this owner. Defaults to the tool. */
  resourceKey?(args: Record<string, unknown>): string
  /** Stable business request identifier. A committed key cannot be reused for a new request. */
  idempotencyKey?(args: Record<string, unknown>): string
  /** Look up the receipt without performing the write again. */
  reconcile?(context: WriteToolContext): MaybePromise<Reconciliation>
  run(args: Record<string, unknown>, context: WriteToolContext): MaybePromise<WriteResult>
}
export type HostTool = ReadTool | StructuredTool | WriteTool
export interface Skill {
  name: string
  description: string
  body: string
  /** Local tool names to disclose after AgentCore reads this skill in the current send(). Unlisted tools stay visible. */
  tools?: string[]
  files?: Record<string, string | Uint8Array>
}
export interface UIComponent {
  readonly name: string
  readonly usage: string
}
export interface UIManifest {
  protocol: string
  slots: string[]
  delivery: 'agent' | 'host'
  components: (UIComponent & { owner: string; version: string })[]
}
export type Scalar = string | number | boolean | null
export type ComponentNode = { id: string; component: string; [key: string]: unknown }
export interface SurfaceSummary {
  surfaceId: string
  slot: string
  title: string
  revision: number
}
export type SurfaceReceipt = SurfaceSummary & { state: 'published' | 'removed' }
export type SurfacePart = SurfaceSummary & { kind: 'surface'; token: string; removed: boolean }
export type SurfaceState = SurfaceSummary & {
  token: string
  sessionId: string
  runId?: string
  submitted?: string
  data: Record<string, Scalar>
  components: ComponentNode[]
}
export type UIAction = Pick<SurfaceSummary, 'surfaceId' | 'revision'> & {
  sessionId: string
  name: string
  sourceComponentId: string
  label: string
  context: Record<string, Scalar>
}
export type SurfaceInput = { surfaceId: string; slot?: string; data?: Record<string, Scalar> } & (
  | { title: string; components: ComponentNode[]; revision?: undefined; replace?: boolean }
  | { title?: string; components?: ComponentNode[]; revision: number; replace?: boolean }
)
export type SlotTarget = string | Element
export type SurfaceBinding = { dispose(): void }
export interface SurfaceHost {
  list(): SurfaceSummary[]
  inspect(surfaceId: string): SurfaceState | undefined
  publish(input: SurfaceInput): SurfaceReceipt
  remove(surfaceId: string, revision: number): SurfaceReceipt
  mount(slots: Record<string, SlotTarget>): SurfaceBinding
  attach(target: SlotTarget, part: SurfacePart): SurfaceBinding
}
export interface Extension {
  ui?: { components?: readonly UIComponent[]; adapter?: object }
  id: string
  version: string
  requires?: Record<string, string>
  tools?: HostTool[]
  prompts?: PromptModule[]
  skills?: Skill[]
  mcp?: Service[]
}
export interface Binding {
  readonly id: string
  readonly version: string
  readonly revision: number
  dispose(): Promise<boolean>
}
export interface Manifest {
  ui?: UIManifest
  packages: { id: string; version: string; requires: Record<string, string> }[]
  tools: { name: string; owner: string; version: string; effect: 'read' | 'write' }[]
  skills: { name: string; description: string; owner: string; tools?: string[] }[]
  servers: { id: string; enabled: boolean; locked: boolean; tools: string[] }[]
  prompts: string[]
}
export interface EngineState {
  revision: number
  mode: string
  tools: string[]
  skills: string[]
  context_tokens: number
  tool_bytes: number
  skill_bytes: number
  system_bytes: number
  max_tokens: number
  reserve: number
  keep: number
  auto_compact: boolean
}
export interface Capabilities extends Manifest {
  revision: number
  engine: EngineState | null
}
export type ContextUsage = Partial<EngineState> & {
  context_tokens: number
  window: number
  max_tokens: number
  active: boolean
}
export type Service = { id: string; replace?: boolean } & (
  { kind: 'http'; url: string; key?: string; direct?: boolean } | { kind: 'quickjs'; code: string }
)
export type ServiceState = { id: string; enabled: boolean; locked: boolean; tools: string[] } & (
  { kind: 'http'; url: string; direct: boolean; needsKey: boolean } | { kind: 'quickjs'; code: string }
)
export type WorkspaceFile = { name: string; path: string; bytes: Uint8Array; mode?: number; stamp?: string }
export type FileInfo = { name: string; size: number; mode?: number; stamp?: string }
export type Preview = { path: string } & (
  | { kind: 'html' | 'text' | 'markdown'; text: string; characters: number }
  | { kind: 'image'; url: string; width: number; height: number }
)
export type ReportBlock =
  | { type: 'text'; body: string }
  | { type: 'metric'; label: string; value: number | string; note?: string }
  | { type: 'chart'; spec: Record<string, unknown> }
  | { type: 'table'; columns: string[]; rows: Scalar[][] }
export type Report = { title: string; source?: string; blocks: ReportBlock[] }
/** Available when opening a conversation saved by an older release. */
export type LegacyReport = {
  root: string
  elements: Record<string, { type: string; props: Record<string, unknown>; children: string[] }>
}
export function readReport(input: unknown): Report
export type Part =
  | SurfacePart
  | { kind: 'text'; text: string }
  | { kind: 'file' | 'artifact'; path: string; size: number; stamp?: string }
  | { kind: 'report'; spec: Report | LegacyReport; reportId?: string }
export type Step = {
  /** Transport-local MCP request ID for a matched host tool. Not an operation ID. */
  mcpRequestId?: number | string
  name: string
  id?: string
  ok?: boolean
  time?: number
  result?: string
  args?: unknown
  started?: number
}
export type UserMessage = {
  interaction?: UIAction
  role: 'user'
  text: string
  attached: string[]
  intentId?: string
  inputIds?: Record<string, string>
}
export type OperationScope = { scope?: 'session' | 'workspace' }
export interface OperationSummary {
  status: 'none' | 'succeeded' | 'partial' | 'failed' | 'pending'
  committed: number
  notCommitted: number
  pending: number
  blocked: number
  succeeded: number
  failed: number
}
export type AnswerCandidate = ResolvedScope & {
  runId: string
  sessionId: string
  intentId: string
  capabilityRevision: number
  input: string
  attached: string[]
  text: string
  parts: Part[]
  steps: Step[]
  results: ToolOutcome[]
  operationSummary: OperationSummary
}
export interface Verification {
  status: 'approved' | 'rejected' | 'timeout' | 'error' | 'cancelled'
  elapsedMs?: number
}
export type AssistantMessage = {
  verification?: Verification
  /** A detected conflict invalidated the association between RPC and MCP. */
  errorCode?: 'AMBIGUOUS_CALL'
  role: 'assistant'
  runId?: string
  sessionId?: string
  intentId?: string
  capabilityRevision?: number
  results?: ToolOutcome[]
  operationSummary?: OperationSummary
  model: string
  parts: Part[]
  steps: Step[]
  status: 'running' | 'done' | 'stopped' | 'error' | 'interrupted'
  started: number
  elapsed?: number
  error?: string
  thinking?: string
  thinkTime?: number
  compact: boolean
}
export type Result = AssistantMessage & {
  operationSummary: OperationSummary
  runId: string
  sessionId: string
  intentId: string
  capabilityRevision: number
  results: ToolOutcome[]
  text: string
  files: string[]
}
export type State = ResolvedScope & {
  phase:
    'created' | 'opening' | 'blocked' | 'failed' | 'ready' | 'running' | 'changing' | 'disposing' | 'disposed'
  sequence: number
  saveState: 'pending' | 'saved' | 'failed'
  durableRevision: number
  capabilityRevision: number
  /** Opaque process generation, not the guest PID. */
  processId?: string
  session: {
    id: string
    title: string
    messages: (UserMessage | AssistantMessage)[]
    tokens: number
    attached: string[]
    draft: string
    input: FileInfo[]
    hasContext: boolean
  }
  sessions: { id: string; title: string; updated: number }[]
  files: FileInfo[]
  model: PublicModel
  network: { mode: Network['mode']; targets?: string[] }
  fetchRoutes: string[]
  snapshotAction: SnapshotAction | null
  pendingTerminals: string[]
  ready: boolean
  locked: boolean
  started: boolean
  generation: number
  busy: boolean
  moving: boolean
  uploading: boolean
  status: string
  warning: string
}
export type AgentEvent = ResolvedScope & { sequence: number; sessionId: string; runId?: string } & (
    | { type: 'surface'; surface: SurfaceSummary; action: 'create' | 'update' | 'remove' }
    | { type: 'ui-action'; action: UIAction }
    | { type: 'run-started'; runId: string }
    | { type: 'verification-started'; runId: string }
    | { type: 'skill-loaded'; skill: string; tools: string[] }
    | { type: 'tool-visibility'; skills: string[]; total: number; visible: number; schemaBytes: number }
    | { type: 'tool-result'; result: ToolOutcome; runId: string }
    | { type: 'capability-drift'; snapshotId: string; previous: Manifest; current: Manifest }
    | { type: 'ready'; sessionId: string }
    | {
        type: 'agent'
        event: { type: string; delta?: { type: string; text: string }; [key: string]: unknown }
      }
    | { type: 'settled'; message: Result }
    | { type: 'part'; part: Part }
    | {
        type: 'capabilities'
        servers: string[]
        revision: number
        status: 'staged' | 'applied'
        engineRevision?: number
      }
    | { type: 'network'; mode: Network['mode'] }
    | { type: 'snapshot'; action: SnapshotAction; id: string; sessionId: string }
    | { type: 'fetch-routes'; names: string[] }
    | { type: 'network-log' | 'error'; message: string }
  )
export type Options = Scope & {
  /** Opt in to deferred answer publication. Only literal true accepts. Effects are not rolled back. */
  verifyAnswer?: (candidate: AnswerCandidate, signal: AbortSignal) => MaybePromise<boolean>
  /** Default 15000. Limits the host check, not model generation. */
  verificationTimeoutMs?: number
  confirmReport?: (reportId: string, signal: AbortSignal) => MaybePromise<boolean>
  model?: Model
  modules?: PromptModule[]
  tools?: HostTool[]
  /** Any order. Resolve dependencies and publish the entire set before ready. A failure releases the workspace. */
  extensions?: Extension[]
  network?: Network
  fetchRoutes?: FetchRoutes
  assets?: string | URL
  onEvent?: (event: AgentEvent) => void
  validateReport?: (report: Report) => void | Promise<void>
}
export type ExecResult = { exitCode: number; stdout: string; stderr: string }
export interface Terminal {
  readonly sessionId?: string
  output: ReadableStream<Uint8Array>
  ended: Promise<unknown>
  write(data: string | Uint8Array): Promise<void>
  resize(cols: number, rows: number): void
  close(): Promise<void>
}
export class AgentHost {
  readonly ui: SurfaceHost
  constructor(options?: Options)
  open(): Promise<this>
  getState(): State
  capabilities(): Capabilities
  contextUsage(): Promise<ContextUsage>
  mount(extension: Extension, options?: { replace?: boolean }): Promise<Binding>
  unmount(id: string): Promise<boolean>
  revoke(id: string): Promise<boolean>
  registerTool(tool: HostTool): Promise<Binding>
  installSkill(skill: Skill): Promise<Binding>
  listSkills(): Manifest['skills']
  refreshMCP(id: string): Promise<ServiceState>
  commit(): Promise<{ sessionId: string; durableRevision: number }>
  operation(id: string, options?: OperationScope): Promise<Operation | null>
  /** Defaults to the current session. Explicit workspace scope includes deleted sessions. */
  pendingOperations(options?: OperationScope): Promise<Operation[]>
  /** Ask the matching write tool for its receipt. Never calls its run method. */
  reconcileOperation(id: string, options?: OperationScope): Promise<Operation>
  /** Forget settled receipts from deleted sessions only. Committed key digests survive. */
  pruneOperations(): Promise<number>
  subscribe(fn: () => void): () => void
  revision(): number
  onEvent(fn: (event: AgentEvent) => void): () => void
  historyTransfer(profile?: Model): {
    sessionId: string
    from: string
    to: string
    messages: number
    attachments: number
    requiresApproval: boolean
  }
  configure(profile: Model, options?: { allowHistoryTransfer?: boolean }): Promise<void>
  modelConfig(): Model
  send(text?: string, options?: { files?: File[] | FileList }): Promise<Result>
  /** Retry the last failed or interrupted request without replacing the current draft. */
  retry(): Promise<Result>
  attachmentAvailable(message: UserMessage, path: string): boolean
  stop(): Promise<void>
  compact(): Promise<Result>
  draft(text: string): void
  restoreDraft(message: UserMessage): void
  switchTo(id?: string): Promise<void>
  remove(id: string): Promise<void>
  rename(title: string): Promise<void>
  attach(files: File[] | FileList): Promise<void>
  toggle(path: string): void
  deleteFile(path: string): Promise<void>
  file(path: string): WorkspaceFile
  fileBlob(path: string): Blob
  info(path: string): Partial<FileInfo> | null | undefined
  preview(path: string): Promise<Preview>
  zip(): Promise<Blob>
  exec(
    command: string,
    args?: string[],
    options?: { input?: string | Uint8Array; signal?: AbortSignal; maxBuffer?: number },
  ): Promise<ExecResult>
  openTerminal(id?: string): Promise<Terminal>
  createSnapshot(name?: string): Promise<SnapshotInfo>
  listSnapshots(sessionId?: string): Promise<SnapshotInfo[]>
  /** Always returns the id of an independent new session. No implicit network permission. */
  restoreSnapshot(
    id: string,
    options?: {
      network?: Network
      fetchRoutes?: FetchRoutes
      sessionOnly?: boolean
      allowCapabilityChanges?: boolean
    },
  ): Promise<string>
  deleteSnapshot(id: string): Promise<void>
  getModules(): PromptModule[]
  previewPrompt(modules?: PromptModule[]): string
  setModules(modules: PromptModule[]): Promise<void>
  getNetwork(): Network
  setNetwork(network: Network, routes?: FetchRoutes): Promise<void>
  getFetchRoutes(): string[]
  getRouteTargets(): Record<string, string>
  setFetchRoutes(routes: FetchRoutes): Promise<void>
  getServers(): ServiceState[]
  inspectMCP(service: Service): Promise<ToolSpec[]>
  installMCP(service: Service, expected?: ToolSpec[]): Promise<ServiceState>
  setMCPEnabled(id: string, enabled: boolean, key?: string): Promise<void>
  removeMCP(id: string): Promise<void>
  restart(): Promise<void>
  flush(): Promise<void>
  dispose(): Promise<void>
}
export function createAgent(options?: Options): Promise<AgentHost>
export interface AgentError extends Error {
  code: string
  /** Missing browser capabilities for UNSUPPORTED_ENVIRONMENT. */
  issues?: string[]
}
export interface TurnError extends Error {
  name: 'TurnError' | 'AbortError'
  messageRecord: Result
}
export function isAgentError(error: unknown): error is AgentError
export function isTurnError(error: unknown): error is TurnError
/** Browser prerequisites that are missing, or an empty list when supported. */
export function environmentIssues(): string[]
export function checkEnvironment(): boolean
export function limits(p: Required<Pick<Model, 'window' | 'output'>> & Partial<Model>): {
  window: number
  output: number
  reserve: number
  keep: number
  threshold: number
}
export function normalize(p: Model): Required<Model> & { needsKey: boolean }
export function endpoint(url: string): string
export function discover(
  p: { endpoint: string; key?: string; transport?: Model['transport'] },
  signal?: AbortSignal,
): Promise<{ id: string; window?: number; output?: number; vision?: boolean }[]>
export function defaultModules(): PromptModule[]
export function composePrompt(
  modules: PromptModule[],
  network?: Network,
  instructions?: string,
  routes?: string[],
): string
export function networkOptions(network?: Network): Network
export function size(bytes: number): string
export function inspectFile(file: WorkspaceFile): Promise<Preview>
export function checkedChart(spec: Record<string, unknown>): Record<string, unknown>
export const blocks: Record<'text' | 'metric' | 'table' | 'chart', { parse(value: unknown): unknown }>
