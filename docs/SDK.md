# Agent Workbench SDK 0.15.0

浏览器内的 Agent 运行环境，2026 年 12 月 15 日。入口为 `site/sdk/index.js`，类型声明为同目录的 `index.d.ts`。独立 SDK 包已经带上 HTML 示例、运行资源和启动器。完整包另含 React 客户端、源码、构建脚本和测试。

建议按需求选一个入口。第一次接入从 [产品定位与角色](./OVERVIEW.md) 开始，了解运行过程看 [架构和数据流](./ARCHITECTURE.md)，开发工具看 [扩展实战](./EXTENSION-GUIDE.md)，交给编程助手时使用 [AI 接入说明](./AI-INTEGRATION.md)。本页保留完整 API 说明。

## 宿主核验预览

在 `createAgent` 中传入 `verifyAnswer(candidate, signal)` 可暂存整轮回答，只有返回布尔值 `true` 才会发布。可用 `verificationTimeoutMs` 设置核验限时，默认 15 秒。结果从 `message.verification` 读取。已发生的工具写入仍须按回执处理。核验模式不转发原生流式事件，禁止工具直接修改实时交互界面。详见 [宿主核验、调用关联与评测](./HOST-VERIFICATION.md)。

## 0.14.0 技能与按需工具

`Skill.tools?: string[]` 声明需要读取技能才展示的本包工具。模型通过现有 `read` 选择一个或多个技能。下一次推理就能使用这些工具。`agent.listSkills()` 返回对应的工具名，`onEvent` 新增 `skill-loaded` 和 `tool-visibility`。未关联工具维持常驻，旧扩展不需要修改。示例页 `/skills.html` 和 [接口及排障指南](./SKILLS.md) 演示这一过程。

升级时请在同一来源和工作区下配套替换 `site/sdk/` 与 `site/runtime/`，同步更新使用的示例和启动器。保留 0.13.0 的备份。技能映射会纳入快照能力指纹。原生引擎、Linux 镜像及其内存快照格式保持不变。

## 0.13.0 交互与报告迁移

通过 [交互接入指南](./A2UI.md) 和 `/interactive.html` 体验原生 HTML 接入。`import { a2ui } from './sdk/ui/index.js'` 后，将 `a2ui()` 传入 `extensions`，或通过 `await agent.mount(a2ui())` 热加载。`agent.ui.mount({conversation:'#panel'})` 绑定容器。默认按独立用户输入回传点击。传入 `onAction` 后改由宿主处理。

| 接口 | 用途 |
| --- | --- |
| `agent.ui.list()` 和 `inspect(id)` | 当前会话的可用界面摘要和已发布版本 |
| `agent.ui.publish(input)` 和 `remove(id,revision)` | 发布、按版本修改与移除，返回值含当前修订号 |
| `agent.ui.mount(slots)` 和 `attach(node,part)` | 指定位置或按会话消息逐条挂载，释放时调用绑定对象的 dispose |
| `agent.capabilities().ui` | 已安装的组件、工具交付方式及挂载位置 |
| `agent.onEvent(fn)` | 新增 surface、ui-action 事件及 surface 消息片段 |
| `readReport(spec)` | 读取新版报告数据和以前的报告结构，返回 title、可选 source 和 blocks |
| `mountReport(target,spec)` | 可选界面模块提供的原生报告渲染与释放 |

**升级注意**　`present` 工具的输入契约不变。新版消息的 `part.spec` 和试绘回调 `validateReport` 使用经过检查的报告数据。旧记录仍可能带 elements，请通过 `readReport` 统一读取。若曾直接遍历 elements，升级调用方后再部署。旧版无界面接入无需安装交互适配器。类型分别在 `site/sdk/index.d.ts` 和 `site/sdk/ui/index.d.ts`。

## 0.12.5 接入变化

四份指南随独立 SDK 和完整版一起分发。启动后打开 `/minimal.html`，选择「阅读书签」。可先手动保存，再连接模型试用读取、写入、拒绝授权和丢失回执后的核对。原生引擎和方法签名沿用 0.12.4，两处 MCP 握手版本与 `version` 导出一致。从 0.12.4 升级请保持原浏览器来源、端口和工作区 ID，先备份重要数据，再整套替换 SDK 与运行资源。同一构建标识下的兼容快照可恢复进程。

## 使用 OpenCode Go

1. 使用本版自带的启动器，连接方式选自动。模型地址填 `https://opencode.ai/inference/go/openai/v1`，在模型设置里输入自己的 Go 密钥。
2. 获取模型并选择支持工具调用的对话模型，例如 `deepseek-v4.1-flash`。核对服务给出的上限，按需要调整上下文与最大输出。能列出模型只表示获取了目录，仍需发起实际请求验证账户权限。
3. 对话请求由启动器标识客户端。SDK 根据本地对话编号派生同一对话稳定的匿名标识，不向服务发送工作区名称或本地会话票据。仅部署静态 SDK 时可接自己的兼容转发服务，按 [OpenCode Go 要求](https://opencode.ai/docs/console/go/#where-can-i-use-it) 设置客户端和会话请求头。

默认启动器直接连接模型服务。如部署环境要求通过系统配置的 HTTPS 代理访问模型，可在启动前设置 `WB_MODEL_ENV_PROXY=1` 和 `HTTPS_PROXY`。仅对启动器转发的 HTTPS 模型请求生效，遵循 `NO_PROXY`，不会开启虚拟机外网。请使用可信代理。


## 先跑一次

1. 解压后在 Windows x64 双击 `start.cmd`。Linux x64 运行 `chmod +x start.sh workbench-linux && ./start.sh`。保持窗口打开。Windows 启动器未签名。
2. 打开启动器显示的本机地址。SDK 包的首页就是原生 HTML 示例，完整包访问同一地址的 `/minimal.html`。点击“运行 QuickJS 示例”得到 5050。点击“运行 TinyCC 示例”可在同一镜像中用 C 算出 5050。这一步无需模型、宿主机 JavaScript 运行时或外网。
3. 要对话，展开“连接模型”，填写兼容 OpenAI Chat Completions 的地址、模型 ID 和必要的密钥。选择支持流式响应和工具调用的服务。模型在外部服务运行。下载重要结果后关闭页面，当前 Linux 进程随页面结束。

普通工作台和原生 HTML 示例使用同一默认分区。同一分区只允许一个活动写入页，关闭先前页面后可以点击重新连接。具名分区之间可以同时使用。

## 在自己的产品里接入

一个实例绑定一个应用、一个用户和一个工作区。页面负责展示及提供可信的宿主能力。SDK 接管会话、文件、运行时、快照和工具注册。C 进程接收配置、执行开放的模型循环。业务方单独维护数据版本、写入授权和回执。新应用须自行提供稳定 ID。

先把需要的扩展交给 `createAgent`。以下示例只演示一轮请求，请把模型地址和 ID 换成自己的配置。常驻页面可以复用返回的实例，退出工作区时再释放。

```js
import { createAgent, environmentIssues, isAgentError, isTurnError } from './sdk/index.js'

const issues = environmentIssues()
if (issues.length) throw new Error(issues.join('、'))

let agent
try {
  agent = await createAgent({
    applicationId: 'inventory', userId: 'local', workspaceId: 'demo',
    model: { endpoint: 'http://127.0.0.1:8000/v1', model: 'my-model' },
    extensions: [{
      id: 'stock', version: '1.0.0',
      prompts: [{ id: 'stockinfo', title: '库存', enabled: true, text: '数量以工具返回的记录为准。' }],
      skills: [{ name: 'stock-guide', description: '查阅库存记录', body: '使用 stock 查询当前库存。' }],
      tools: [{
        name: 'stock', description: '返回当前库存件数。',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        run: () => ({ count: 18 })
      }]
    }]
  })
  const answer = await agent.send('当前有多少件？')
  const failed = answer.results.filter(item => !item.ok)
  if (failed.length) console.warn('有工具未完成', failed.map(item => item.code))
  else console.log(answer.text)
  await agent.commit()
} catch (error) {
  if (isAgentError(error) && error.code === 'WORKSPACE_BUSY') {
    console.warn('工作区已在另一页打开。请先关闭占用页，再重新连接。')
  } else {
    if (isTurnError(error)) console.warn('本轮未完成', error.messageRecord.runId)
    throw error
  }
} finally {
  await agent?.dispose()
}
```

调用 SDK 的页面不需要实现 Agent Loop。最小接入入口为 `site/minimal.html`。两个基础示例位于 `site/lab/data.html` 和 `site/lab/map.html`。数据小站用 QuickJS 计算两列非负数文本，支持忽略表头。文本在当前标签页中暂存。场地编辑器按 100 × 60 米平面示意图处理标记，原点位于左上角。两页均可直接操作，无需模型。地图工具和人工操作共用同一写入函数。业务宿主可以独立替换地图与持久化实现。

应用实验室入口为 `site/lab/play/hub.html`。添加参数 ?app=room、beat、photo、prism 或 cafe 可进入对应互动应用。每个页面单独设置模型。下方三个业务模拟使用 `site/lab/cases/studio.html`。在地址后分别添加 `?app=warehouse`、`?app=theatre` 或 `?app=press` 可以打开调拨、票务或数据发布。每个应用注入工具、技能和提示词模块。演示账本由 Web Worker 和 IndexedDB 保存。切换到复核员后需要为该角色单独设置模型。演示角色仅用于验证流程，生产系统应由受信宿主鉴别身份、检查授权并保存回执。

### 作用域和生命周期

- 不传作用域沿用旧版同源分区。传 `userId` 或 `workspaceId` 时必须同时传 `applicationId`。只提供 applicationId 时，userId 缺省为 local，workspaceId 缺省为 default。各 ID 为非空白字符串，最多 128 个 UTF-16 码元，不能含空字符。三者共同决定会话、配置、附件、快照、操作记录与写入锁。每个分区只容许一个活动写入者。同一页面内的多个组件应共享该实例。跨页面接力时先在原页等待 `commit()` 和 `dispose()`，再在新页打开同一分区。同源脚本仍有同源权限。互不信任的应用应使用独立来源。宿主业务存储也要按用户和工作区分区。
- 使用 `new AgentHost(options)` 时，先订阅再 `await open()`。打开前后可观察 phase，依次出现 created、opening、ready 或 blocked、failed。运行时可能为 running 或 changing。关闭后为 disposed。争用写入锁返回 WORKSPACE_BUSY，关闭占用页后新建实例重试。页面卸载由 SDK 清理，主动换应用时请等待 dispose 完成。
- `historyTransfer(profile)` 预览目标地址、历史消息和附件规模。所有应用切换已有历史的模型端点时默认返回 HISTORY_TRANSFER。可新建会话或经确认调用 `configure(profile,{allowHistoryTransfer:true})`。这个检查也适用于默认工作台，已经保存的会话和新建会话分别判断。切换模型供应商前，应先检查历史和附件。令牌需由调用者重新提供。
- `getState()` 生成独立副本。频繁记录变化时用 revision 和 onEvent，按需提取完整状态。事件带 sequence、sessionId、可用的作用域和 runId。sequence 在实例内递增。订阅只接收后续变化，接入后自行读取初始状态。run-started、tool-result 和 settled 提供运行与工具关联信息。部分记录可能只存在于旧版会话中。
- `commit()` 会等待持久化，返回 sessionId 和 durableRevision。失败抛出 SAVE_FAILED，可恢复空间后补存。旧的 flush 保留非抛错行为。saveState 取 pending、saved 或 failed。持久化原件按会话和文件 ID 复用，普通草稿提交不重写附件。磁盘配额、浏览器清理和用户清除站点数据仍会影响可恢复性。
- 在 `catch` 中用 `isAgentError(error)` 判断能否按字符串 `error.code` 分支，用 `isTurnError(error)` 判断是否附有 `error.messageRecord`。已进入对话的失败或停止可以从这条记录读到 `results`。其他错误请保留原始信息，避免依赖本地化文案。工具单项失败也可能出现在成功结束的对话里。

### 扩展管理

| 调用 | 约定 |
| --- | --- |
| createAgent({ extensions })、new AgentHost({ extensions }).open() | 数组顺序不限，允许依赖项排在使用方之后。SDK 整体验证，按依赖顺序探测服务，在 ready 前一次发布全部扩展。失败时释放工作区锁 |
| mount(extension) | 单次注册 tools、prompts、skills、mcp。检查冲突和 requires，探测服务。全部成功才发布当前清单 |
| mount(extension, {replace:true}) | 在空闲时替换，旧句柄 dispose 不会移除新版本。requires 接受确切版本或星号。循环依赖、缺失依赖和冲突拒绝整包 |
| registerTool(tool)、installSkill(skill) | 单项注册的便捷接口，返回同样的 Binding |
| binding.dispose()、unmount(id) | 正常卸载。忙碌时返回 BUSY。被依赖的包须先移除依赖方 |
| revoke(id) | 在依赖检查通过后中止当前任务，撤掉扩展。不可撤销已发生的写入。宿主提交前仍要核对权限与资源版本 |
| capabilities()、listSkills() | 读取已发布的清单。engine 为空表示原生会话尚未运行，已挂载内容将在启动时应用 |
| contextUsage() | 返回窗口、输出量及原生引擎可用时的上下文估算和字节数。字节数不能直接代表 token 数 |
| refreshMCP(id) | 重新发现单独安装的持久服务。扩展包内服务随包替换。独立服务看 getServers，全部服务看 capabilities().servers |

扩展是宿主提交的可信 JS 对象。每次打开页面都要提供当前扩展。凭据和函数不会通过快照复活。SDK 在接入时复制清单并固定实现引用，宿主仍需自行管理闭包内的可变业务数据。实现语义改变时必须提升版本。包安装前先审核 QuickJS 脚本，探测本身就会运行代码。事务只保证本地清单发布，外部服务可能已经收到请求。

如果需要运行中替换扩展，保留 `mount` 返回的句柄。单次挂载失败会保留现有实例与写入锁。下例在挂载或卸载失败时仍然释放实例。如果多处复用同一实例，最后一步由持有实例的页面统一负责。

```js
import { createAgent } from './sdk/index.js'

export async function withExtension(options, extension, use) {
  const agent = await createAgent(options)
  try {
    const binding = await agent.mount(extension)
    try {
      return await use(agent)
    } finally {
      await binding.dispose()
    }
  } finally {
    await agent.dispose()
  }
}
```

每个 Skill 由 name、description、body 与可选 files、tools 构成，files 接受相对路径到字符串或 Uint8Array 的映射。原生进程看到索引和只读路径，正文按需读取。启用 Skill 不会授予读写权限。提示词只提供引导。SDK 和 C 端均不根据用户语句决定业务流程。

### 写入、重试和展示

先按返回内容选择工具类型。SDK 支持同步函数和返回 Promise 的函数。

| TypeScript 类型 | 声明方式 | 返回约定 |
| --- | --- | --- |
| `ReadTool` | 默认，或 `effect: 'read'` | 返回可以直接交给模型的 JSON 值。例如 `{ count: 18 }` 或业务数据 `{ ok: false }` |
| `StructuredTool` | `structured: true` | 返回 `ToolResult`，其中 `ok` 是布尔值。用 `modelContent` 指定模型可见内容，用 `uiData` 等字段提供宿主数据 |
| `WriteTool` | `effect: 'write'` | 自动采用结构化结果。成功必须返回 `{ ok: true, receipt }`，回执不能为 null 或 undefined。确认未提交才返回 `{ ok: false, code }` |

普通只读工具如果在顶层返回 `uiData`、`receipt`、`artifactRef` 任一字段，或同时返回布尔 `ok` 和 `modelContent`，SDK 会报告 `INVALID_RESULT`，阻止把整份结果发给模型。此检查仅针对顶层字段。宿主应自行筛选模型可以读取的数据。收到 `{ ok: false }` 这种纯业务数据时，普通只读工具本身仍视为执行成功。若要表达工具失败，请选用结构化结果。

下面的 TypeScript 示例将业务接口注入扩展。业务层在提交时复核授权和对象版本，在同一事务中保存变更及带 `operationId` 的回执。查询回执时也要检查访问权限。完整的浏览器示例见 `site/lab/map.js`。

```ts
import type { AgentHost, Extension, Reconciliation, WriteToolContext } from './sdk/index.js'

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
      resourceKey: args => 'item/' + String(args.name).trim(),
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

// 可信宿主挂载对应版本的工具后，可在空闲时核对整个工作区。
export async function checkWrites(agent: AgentHost) {
  const scope = { scope: 'workspace' } as const
  for (const pending of await agent.pendingOperations(scope)) {
    const row = await agent.reconcileOperation(pending.operationId, scope)
    console.log(row.operationId, row.state)
  }
}
```

1. 写工具的 `authorize`、`run`、`reconcile` 收到的 `ctx.operationId` 始终为字符串。SDK 在派发写入前将标识和摘要持久化为 `unknown`。如果连接中断、提交状态无法确定，请在 `run` 中抛出异常。写入已发生但缺少回执会导致 `MISSING_RECEIPT`，此时也需对账。
2. `operation(id)` 读回单条记录，找不到时返回 null。`pendingOperations()` 仅列出当前会话中状态为 `unknown` 的写入。`reconcileOperation(id)` 查询匹配工具的 `reconcile` 并返回操作记录，不调用写工具的 `run`。宿主可返回 `{state:'committed',result:{ok:true,receipt}}`、`{state:'not_committed'}` 或 `{state:'unknown'}`。普通查询超时、暂时查不到回执或缺少权威确认时，保留 `unknown`。
3. `retry()` 沿用用户意图标识，按写入顺序、包与版本、工具名和规范化参数校验回放。已提交时复用回执，确认未提交时才允许再次执行。参数不匹配时以 `REPLAY_MISMATCH` 拒绝，`previousState` 表示之前的操作状态。重新 `send()` 产生新意图。取消和撤权不能证明外部变更已回滚。Shell、普通远程 MCP、模型改变写入顺序或换会话重新表达意图均不自动获得跨系统去重保证。
4. 受控结果的 modelContent 进入模型上下文。receipt、uiData 和 artifactRef 留给宿主，可在 Result.results 或 tool-result 读取。使用文件引用承载大数据。模型文案、工具结果、业务提交、图表呈现、持久化完成彼此独立。只有界面确实渲染后才返回 confirmReport 成功。未接入渲染器时返回 published。
5. 快照清单包含工具描述、版本、Skill 资源、MCP 和提示词的摘要。差异会触发 capability-drift 和 CAPABILITY_DRIFT。审核后可用 `restoreSnapshot(id,{allowCapabilityChanges:true})` 采用当前能力。恢复对话不会回滚业务数据库。恢复后重读当前业务版本。旧引擎的快照仅支持 sessionOnly。

### 写入范围与业务幂等

| 扩展提供的字段 | 生效范围 | 建议 |
| --- | --- | --- |
| `effect: 'write'` | 同一分区内的同一扩展和工具 | 只要有一笔未核实的写入，后续同工具写入就要先核实。其他工具照常可用 |
| `resourceKey(args)` | 同一扩展下拥有相同资源键的写工具 | 编辑、删除同一对象时都返回相同的稳定对象 ID。不同对象可以独立变更。旧记录没有资源键时按同一工具保守处理 |
| `idempotencyKey(args)` | 同一扩展同一工具的一次业务请求 | 使用宿主已登记且可验证的请求编号。相同编号已提交时，同会话同参数可复用原回执。更换参数、工具版本或会话不能以该编号再次写入 |

两个键函数都是同步纯函数，返回非空字符串，上限 1024 个 UTF-16 码元。键索引使用带作用域的 SHA-256 摘要。勿在参数中传入凭据。只有业务确实具备稳定请求编号时才配置幂等键。不要把商品 ID 当作每次采购的请求编号，避免两次合法采购被合并。保留同一键规则的工具应使用稳定标识。业务语义变化时更新版本，升级前先清理未决事务。

未声明幂等键时，成功后的全新 `send()` 可以再次执行相同操作。用户说“再试一次”不会自动继承前一轮的意图。若使用 `retry()`，SDK 核对原请求已持久化的写入序列，跳过未派发形成的编号空洞。快照副本不能直接重放原会话的失败请求。

若提供 `authorize`，只接受布尔值 `true`。字符串、对象、数字和异常均不放行。授权异常中符合 `^[A-Z][A-Z0-9_]{1,63}$` 的 `code` 作为公开错误码保留，请只使用不含敏感信息的稳定枚举。回执查询只调用 `reconcile`，宿主须在该回调内验证读取权限。未查到记录只有在业务端能权威证明没有提交、后续也不会迟到提交时才可返回 `not_committed`。互相矛盾的回执保留未决状态。

### 对话结束与操作结果

`send()`、`retry()`、`settled.message` 和 `TurnError.messageRecord` 均有 `operationSummary`。原 `status` 只表示对话进程状态。界面可独立展示业务操作摘要，无需从模型文字推断是否成功。

| operationSummary.status | 意义 |
| --- | --- |
| `none` | 没有可汇总的宿主操作 |
| `succeeded` | 本轮统计的宿主操作全部成功 |
| `partial` | 成功与未完成的操作同时存在 |
| `failed` | 存在失败，且没有成功项 |
| `pending` | 涉及未确认写入，优先提示核对 |

`committed` 按本轮不同的已提交操作编号计数，包含复用的回执。`notCommitted` 统计确认未写入或派发前被拦截的尝试，`blocked` 统计因未决写入被拦的次数。`pending` 统计本轮涉及的未决记录，其他会话的不可见阻塞合并提示。`succeeded` 与 `failed` 统计读工具成功和失败，核对失败也计入失败。成功的只读核对不增加提交次数。摘要以本轮结束为准，后续核对在原消息旁展示新结论。原始 `results` 留作审计，不改写历史。该摘要不覆盖来宾命令和外部 MCP。

### Agent 与宿主如何核对

存在写工具时，运行时保留 `write_status` 名称，注册 `mcp__wb__write_status`。无写工具的应用不增加此项。模型可用空对象列出本会话未决的编号，再用 `{operationId}` 只读核实。模型看不到其他会话的编号、完整回执、界面数据或核对异常原文。无法确认时 `recovery` 携带 `retryable: false`、`waitingHelps: false`、`canReconcile` 和 `nextAction`。收到 `ask_host` 应说明需要宿主核实。调用时机由 Agent 决定。

对于可信的上层宿主，`operation(id)`、`pendingOperations()`、`reconcileOperation(id)` 默认仅处理当前会话。最后一个参数显式传 `{scope:'workspace'}` 可管理同一用户及工作区内其他会话的写入，包括删除对话后留下的记录。核对回调使用原始会话、轮次、工具调用和操作编号。禁止把整个工作区查询结果直接放进模型上下文。

删除会话不会取消已派发的变更。可信宿主在确认不再需要已删除对话的历史回执时，可空闲调用 `await agent.pruneOperations()`，返回移除条数。未决操作、未删除会话的记录和已成功的业务键摘要始终保留。浏览器清除站点数据或用户改用其他设备时，必须依赖业务端的事务幂等保障。

### 失败后如何处理

监听 `tool-result` 可在本轮结束前更新界面。用 `runId` 区分轮次，用 `toolCallId` 关联原生调用。参数校验未通过或工具尚未派发时可能没有 `operationId`。不要在事件回调中并发修改工作区。待实例回到 `ready` 后再查询记录或执行对账。

| 在哪里读取 | 代码 | 页面处理 |
| --- | --- | --- |
| `isAgentError(error)` 后的 `error.code` | `UNSUPPORTED_ENVIRONMENT` | 展示 `environmentIssues()` 列出的缺失能力，检查部署响应头和浏览器支持 |
| 同上 | `WORKSPACE_BUSY`、`BUSY` | 前者需释放占用页并重新创建实例，后者需等待当前实例完成操作 |
| 同上 | `DUPLICATE_TOOL`、`INVALID_TOOL_NAME` | 前者检查同名工具、MCP 映射名和内置保留名，后者检查字符范围和长度 |
| 同上 | `OPERATION_NOT_FOUND`、`CAPABILITY_DRIFT` | 对账时检查是否打开了原会话，是否挂载了相同扩展及工具版本 |
| `ToolOutcome.code` | `INVALID_ARGUMENTS`、`FORBIDDEN` | 参数未通过校验或宿主未授权，工具未执行 |
| 同上 | `INVALID_RESULT`、`MISSING_RECEIPT` | 检查工具返回格式。若写入状态未知，先核对业务回执 |
| 同上 | `UNCONFIRMED`、`REPLAY_MISMATCH`、`PENDING_WRITE` | 核对原操作。重放冲突会暂停同轮后续写入，未决写入只阻止关联的操作 |
| 同上 | `INVALID_WRITE_KEY`、`AUTHORIZATION_FAILED`、`SAVE_FAILED` | 确认键函数、授权回调或本地存储，本次未派发 |
| 同上 | `RECEIPT_SAVE_FAILED`、`CHECK_FAILED` | 回执保存或查询失败，检查宿主及本地存储后重新核对 |
| 同上 | `IDEMPOTENCY_CONFLICT`、`ALREADY_COMMITTED` | 该业务键已有成功记录，核对原请求，不自动更换键重发 |

同一个请求中，扩展如果已经确认本次操作没有落库，应返回 `{ok:false, code, modelContent}`，并在 modelContent 中说明失败原因。这样模型可以继续修正输入。如果操作可能已经落库而回包丢失，扩展可以按原操作编号只读核验。核验仍无结论时才抛出异常并保留待核对记录。不要把所有服务端错误都当作拒绝，也不要把普通参数错误伪装成连接中断。

收到 `PENDING_WRITE` 时，本次尝试没有派发，之前的关联操作仍未确认。同会话事件中的 `blockedByOperationId` 指向该操作。即使工作区显示空闲，延时和刷新都不能证明原操作是否成功。请让用户能在本轮结束后核对原编号，再依据确认结果决定下一步。

若记录已确定，直接返回已存状态。工具没有提供 `reconcile` 时，未知记录保持原状。错误码也可能来自宿主，请为未识别的代码保留通用提示。

## 来宾权限

从 0.9.1 开始，SDK 在 Alpine 内固定以 `--sandbox none --access read-write --approval auto --network allow` 启动 AgentC。普通 HTML、完整工作台和自定义 UI 共用此策略。宿主无需调用额外的开关。AgentC 的 Shell、QuickJS、本地 MCP 和交互终端以同一个普通用户运行。可使用 `exec('sh', ['-ec', 'id -u && ls >/dev/null 2>&1'])` 检查 SDK 终端，原生工具的对照测试在完整包的 `tests/agent-guest.mjs`。

任意来宾进程可以读取同一会话的附件与历史、写工作区和用户目录，且可使用已授权的网络。只给当前任务注册需要的工具。宿主函数必须自行核对对象权限及外部副作用。默认 Linux 通用联网和网址映射均关闭。模型与远程 MCP 的浏览器连接独立管理。请将互不信任的用户或工作负载隔离在各自受控的环境和存储中。

## 换成自己的 HTML

保留 `site/sdk/` 与 `site/runtime/`。以下代码可替换 `site/index.html` 与 `site/main.js`，在此前配置好模型的站点启动。示例使用外部模块，符合便携启动器的脚本策略。

```html
<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<title>我的助手</title>
<form id="ask">
  <input id="question" placeholder="想做什么？">
  <input id="attachments" type="file" multiple>
  <button>发送</button>
</form>
<pre id="answer"></pre>
<script type="module" src="./main.js"></script>
</html>
```

```js
import { createAgent } from './sdk/index.js'

const agent = await createAgent()
const form = document.querySelector('#ask')
const out = document.querySelector('#answer')
form.onsubmit = async event => {
  event.preventDefault()
  form.querySelector('button').disabled = true
  try {
    const result = await agent.send(document.querySelector('#question').value, {
      files: document.querySelector('#attachments').files
    })
    out.textContent = [result.text, ...result.files].join('\n')
    form.reset()
  } catch (err) {
    out.textContent = err.message
  } finally {
    form.querySelector('button').disabled = false
  }
}
```

真实的 `minimal.js` 还包含模型设置、历史呈现、停止和下载。首次使用也可以传入 `createAgent({ model: { endpoint, model, key } })`，或调用 `await agent.configure({ endpoint, model, key })` 保存非敏感选项。变量由可信的设置表单提供。请勿在公开 JS 文件里写密钥。页面刷新时要重新输入密钥和附加请求参数。

## 调用规则

| 需求 | 公开接口与语义 |
| --- | --- |
| 启动 | `createAgent(options?)` 自动获取写入锁，恢复上次对话和配置。首次需要 Linux 才启动。自行管理首屏加载时用 `new AgentHost(options)` 和 `await agent.open()`。 |
| 对话 | `send(text, { files })` 自动挂载附件，返回 `text`、`files`、`parts`、`steps`。文件路径用 `agent.file(path).bytes` 读取。对话轮数和工具次数没有产品层硬上限。 |
| 状态 | `subscribe(() => render(agent.getState()))` 订阅变化并返回取消函数，首次画面主动调用一次 render。快照含对话和文件元数据，不含密钥、附加 JSON、附件字节和 Wisp 地址。 |
| 事件 | `onEvent(fn)` 或构造时传 `onEvent`。类型包括 ready、run-started、agent、part、tool-result、verification-started、settled、skill-loaded、tool-visibility、capabilities、capability-drift、snapshot、fetch-routes、network、network-log、error。原生增量位于 `event.event.delta`。有消息重置或工具穿插时，应按快照重绘。 |
| 取消和恢复 | `stop()` 中止本轮并停止当前 Linux，保留已写文件。失败会拒绝 Promise，已进入对话的错误可读 `error.messageRecord`。续聊使用最后完整提交的 AgentC 上下文。不会自动重放有副作用的命令。 |
| 上下文 | `configure` 可传 window、output、reserve、keep、auto、thinking、vision、transport、extra、instructions。自动压缩由 AgentC 处理。手动调用 `compact()`。模型列表用 `discover({endpoint,key})`。仅受信任的设置页调用 `modelConfig()` 读完整配置。 |
| 可选会话管理 | `switchTo()` 新建，`switchTo(id)` 切换，`rename(title)` 改名，`remove(id)` 删除。历史来自 `getState().sessions`。 |
| 可选文件管理 | `attach(files)` 添加附件，`toggle(path)` 切换引用，`file(path)`、`info(path)`、`preview(path)`、`deleteFile(path)` 操作单个文件，`zip()` 返回工作区 Blob。原件用 /input 开头的绝对路径，输出也可用相对路径。 |
| 命令和终端 | `exec(command,args,options)` 在 /workspace 运行并返回 exitCode、stdout、stderr。选项可传 input、signal、maxBuffer。交互终端用 `openTerminal()`，持续读取 output，调用 write、resize 和 close。 |
| 生命周期 | 使用同一实例串行提交变更。切换网络或对话会结束当前虚拟机。切换端点、模型、窗口或思考配置会重开 AgentC。重启 Linux 使用 restart()。单页应用卸载时等待 dispose() 释放锁。 |

每次发送时都能省略会话 ID、文件路径和历史。SDK 返回的报告是结构化数据。原生示例只显示标题，完整工作台用 A2UI 与 Vega-Lite 绘图。第三方界面可自行渲染 `part.spec`，需要试绘时在创建实例时提供 `validateReport(spec)`。在无渲染器的情况下，工具只报告已发布的数据。

### 文件、重试与保存

- `fileBlob(path)` 返回单个普通文件的 Blob。工作区超限时仍可用它逐个下载文件，再 `deleteFile(path)`、`await flush()`，确认 `getState().warning` 已消失。超限状态的未保存内容仅在当前页面内，刷新会丢失。下载大文件还需要浏览器有足够可用内存。
- `attachmentAvailable(message, path)` 检查用户消息里的附件是否仍可引用。来自 `/input` 的引用需要匹配原件 ID。原件删除后重新上传同名文件会生成新路径。没有 ID 的旧历史需要重新选择附件。普通工作区路径读取当前文件。
- `await retry()` 仅重发最后一次失败、中断或已停止的普通请求，沿用该请求的引用并保留后来编辑的草稿。引用丢失时拒绝重发。请在有副作用的操作前确认重试意图。
- 停止或任务出错后，SDK 从最后完成的 AgentC 记录续聊。发现会话文件缺失、截断或此前保存的前缀已变更时拒绝提交。此检查用于发现意外改动，同一用户下的程序依然具有写权限。

## 环境快照

工作台顶部的「快照」和纯 HTML 页的「环境快照」调用同一组接口。首次保存会按需启动 Linux。只在上一轮已结束且没有其他变更进行时调用。下例不需要模型。

```js
import { createAgent, unkernelCommit } from './sdk/index.js'

const agent = await createAgent()
await agent.exec('sh', ['-ec', 'echo first >/tmp/note && echo base >report.txt'])
const saved = await agent.createSnapshot('整理前')
console.log(unkernelCommit, await agent.listSnapshots())

await agent.exec('sh', ['-ec', 'echo later >/tmp/note && echo next >report.txt'])
const sessionId = await agent.restoreSnapshot(saved.id)
const result = await agent.exec('sh', ['-ec', 'cat /tmp/note report.txt'])
console.log(sessionId, result.stdout) // first 和 base
await agent.deleteSnapshot(saved.id)
```

| 接口 | 行为 |
| --- | --- |
| `createSnapshot(name?)` | 名称最多 64 个字符，省略时使用对话标题。返回 `SnapshotInfo`。保存完成或失败后，当前环境继续运行。 |
| `listSnapshots(sessionId?)` | 按保存时间倒序读取本来源下的目录。可只读指定对话的快照，列表不会解码内存。 |
| `restoreSnapshot(id, options?)` | 创建独立副本，返回新会话 ID。默认恢复完整机器。传 `{ sessionOnly: true }` 使用全新 Linux，恢复对话、附件和工作区文件，舍弃终端、临时进程和用户目录的运行状态。副本成功后才结束原 Linux，原对话仍可回看。 |
| `deleteSnapshot(id)` | 删除本地快照目录项和数据。原对话、已有副本和其他快照不受影响。删除对话后，其快照仍需单独删除。 |

`SnapshotInfo` 包含快照 `id`、`name`、原会话 `sessionId` 和 `title`、时间戳 `createdAt`、`build`、`compatible`、终端数量 `terminals`、是否带网卡 `network`。`machineBytes` 是原生编码后的长度，`storedMachineBytes` 是实际保存的机器数据长度，`size` 是加上会话和文件后估算的字节数。浏览器支持时使用 gzip，文件树另存。IndexedDB 的实际占用还包括索引和元数据。

- filesOnly 表明旧运行时无法恢复内存。0.9.0 及 0.9.1 快照在这里需要 sessionOnly。legacy 标识 0.9.0 的旧摘要格式。
- 保存时使用 Unkernel 原生 `snapshot({ forkDisks: true, commit, hold })` 和 `encodeSnapshot`。同时保存内核内存、临时目录、对话草稿、附件、工作区、AgentC 的 JSONL 以及挂载目录的 inode、软链接与权限。写入事务失败时不留下半条快照。后台持续读写可能暂时无法暂停，此时等任务结束再保存。
- 恢复使用 `decodeSnapshot`、`createKernel({ restore })` 及原生终端接管。先校验版本和机器数据，再启动副本。恢复时短暂需要两份运行环境的空间。切换失败时保留原环境。再次切换或刷新页面仍按正常会话规则处理，需要保留运行状态时再次保存快照。
- `getState().snapshotAction` 为 `create`、`restore`、`delete` 或 `null`。`onEvent` 在成功时收到 `{ type: 'snapshot', action, id, sessionId }`。恢复事件中的 `sessionId` 指向副本。UI 等待相应 Promise 完成后再发起变更。
- `openTerminal()` 自动接管第一条待接管的终端，也可按 `getState().pendingTerminals` 返回的 ID 调用 `openTerminal(id)`。环境变量、进程和当前目录在终端里，网页模拟器的滚动历史不在快照里。
- AgentC 在下一轮使用已保存的历史重新连接。不会重发上一次请求。外部 TCP、MCP 和模型流不会恢复。当前页面的模型设置、系统提示词、已安装工具和密钥继续由宿主管理，快照不备份这些配置。刷新后请按需要重填模型密钥。
- 默认恢复到关闭通用网络、清空网址映射的副本。带网卡的快照可显式传 `{ network, fetchRoutes }` 重新授权。无网卡时请先离线恢复。启用网络需重启 Linux。网络权限和回调函数不会从快照自动继承。
- 快照只在同一浏览器配置、同一来源和兼容的运行版本中可用。不同端口的存储彼此独立。快照未额外加密，终端里输入的口令、进程内存、文件和聊天中的敏感信息可能被保存。请按需删除，重要文件另外下载。清理站点数据会移除本地快照。

## 用 fetchRoutes 提供网页资源

可在不打开通用出站网络的情况下，让 Linux 通过虚拟域名读取网页提供的数据。下例注册一个函数和一个地址，命令只访问本页函数。实际集成时应限制返回的字段。

```js
import { createAgent } from './sdk/index.js'

const agent = await createAgent({
  fetchRoutes: {
    'data.internal': async (request) => {
      const url = new URL(request.url)
      if (url.pathname !== '/status') return new Response(null, { status: 404 })
      return Response.json({ version: 3, records: 42 })
    },
    'docs.internal': 'https://example.org/public'
  }
})
const r = await agent.exec('wget', ['-qO-', 'http://data.internal/status'])
console.log(r.stdout, agent.getFetchRoutes())
await agent.setFetchRoutes({}) // 撤销全部映射
```

| 调用 | 用途 |
| --- | --- |
| `createAgent({ fetchRoutes })` | 在首次启动前注入。`AgentHost` 构造参数相同。 |
| `setFetchRoutes(table)` | 替换当前会话的全部映射，保留通用网络配置。更改会重启 Linux。 |
| `getFetchRoutes()` | 返回域名数组。`getState().fetchRoutes` 与 `fetch-routes` 事件只包含名称。 |
| `getRouteTargets()` | 供可信配置页面读取网址目标，不返回回调函数。 |
| `setNetwork(network, table?)` | 一次更换通用网络和映射。省略第二项时保留映射。彻底关闭两者用 `await agent.setNetwork({mode:'off'}, {})`。 |
| `restoreSnapshot(id, {fetchRoutes: table})` | 给原先带网卡的副本重新授权，避免二次启动。 |

映射域名最多 254 个，支持普通 HTTP 80 端口的 GET 和 HEAD。`http://docs.internal/a?q=1` 对应 `https://example.org/public/a?q=1`。SDK 的基址映射只接受 HTTPS 或本机回环 HTTP，禁止 URL 内嵌用户、密码、查询或片段，禁止跟随重定向。只转发 Range 和缓存验证头，浏览器请求省略凭据。目标仍需支持 CORS 和站点隔离策略。不要把密钥写到域名、路径或查询参数里。

回调得到标准 `Request`，可返回 `Response` 或 Promise。回调在页面端执行，必须自行校验路径、参数和授权，避免把任意 URL、内部管理接口和可修改状态的操作暴露给来宾。回调返回响应头的等待上限为 60 秒。模型提示词只看到可访问的虚拟域名，不会自动获得目标地址或回调源码。

当通用网络关闭时，未映射的外部目标不可访问。开启网关时，其他请求按 Wisp 规则处理，HTTPS 及其他端口不走 HTTP 映射。映射是单独授权的访问路径，请不要假定网关允许列表也会过滤网页回调。切换会话、重新加载页面或释放实例会清除授权。应用在初始化时传入固定映射，等同于每次打开重新授权。

### 原生低层接口

SDK 还导出上游的 `fetchRoutes(inner, routes, options?)`，用于显式组装 Unkernel 网络后端。它返回带 `close()` 的 `NetBackend`，原生 URL 转发遵循上游规则。以下示例只验证后端名称解析。给 Workbench 的 Web Worker 注入数据时用上面的高层接口，函数无法直接经结构化克隆传递。

```js
import { fetchRoutes } from './sdk/index.js'
const backend = fetchRoutes(undefined, {
  'test.internal': () => Response.json({ ok: true })
})
try {
  console.log(await backend.lookup('test.internal'))
} finally {
  backend.close()
}
```

## 内置的 TinyCC

两个客户端都使用同一份 Alpine ARM64 根镜像。下面的示例直接从标准输入编译 C 并运行，不需要联网安装任何依赖。

```js
const source = '#include <stdio.h>\nint main(void){puts("hello");return 0;}\n'
const c = await agent.exec('tcc', ['-run', '-'], { input: source })
if (c.exitCode !== 0) throw Error(c.stderr)
console.log(c.stdout)
```

也可以用 agent.attach 上传本地 C 源文件，再调用 agent.exec 运行 tcc -o /workspace/scan /input/scan.c。可执行文件和普通文件一样在本对话刷新后保留。当前没有全局技能注册或跨对话自动安装。

## Linux 文件处理

```js
const result = await agent.exec('qjs', ['--std', '-e', `
  const input = std.open('/input/sample.dat','rb')
  if (!input) throw Error('missing file')
  const buf = new ArrayBuffer(4)
  if (input.read(buf, 0, 4) !== 4) throw Error('short header')
  input.close()
  print(new DataView(buf).getUint32(0, true))
`])
if (result.exitCode !== 0) throw Error(result.stderr)
```

这个例子假定文件头已知为小端无符号整数。遇到陌生格式，可先用 file、hexdump、strings 等观察样本。libmagic 只识别已知特征。QuickJS 提供 std 和 os，没有 Node.js 的 require、Buffer 或浏览器 DOM。文本用 `std.loadFile(path)`。写入时分别调用 `f.puts(String(value))`、`f.close()`。用 sqlite3 导入 CSV、做统计和关联，jq 处理 JSON。此版没有 Python 解释器、自动安装器或本地 Python MCP。

## 注入能力

宿主提供函数和 JSON Schema，SDK 做参数检查。宿主负责对象权限、业务版本、确认和实际操作。函数要尊重 signal，提交不可逆操作前重新核验。宿主工具可以单独注入，业务界面无需改动 AgentC。

```js
const agent = await createAgent({
  tools: [{
    name: 'read_selection',
    description: '读取用户主动选中的项目',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: async (_, { signal }) => {
      signal.throwIfAborted()
      return { title: document.querySelector('[aria-selected="true"]')?.textContent ?? null }
    }
  }]
})
```

会访问外部系统的宿主工具应标注 `network: true`。注入的 JS 在页面权限内运行，Linux 网络设置只管理来宾流量。

| 标识 | 命名与容量 |
| --- | --- |
| 宿主工具名 | 1–55 位小写英文字母、数字或下划线。名称需在所有扩展和启用的 MCP 工具中唯一。内置名称 `quickjs`、`present`、`preview_file` 已保留 |
| MCP 服务 ID | 小写英文字母开头，最多 20 位小写字母、数字、下划线。工具名会转为小写，并将其他字符替换为下划线。拼上 `服务ID__` 前缀后仍需满足工具名约束 |
| 扩展 ID | 小写英文字母开头，最多 64 位小写字母、数字、下划线、短横线。版本标识为非空白字符串，最长 80 个 UTF-16 码元 |
| Skill 名称 | 与扩展 ID 同一字符范围，最多 48 位。全部扩展合计最多 256 项 Skill |
| 提示词模块 ID | 英文字母开头，最多 48 位英文字母、数字、下划线、短横线，允许大写。合计最多 60 项模块 |

每个工具的 `inputSchema` 根类型为 `object`，序列化后不超过 64 KiB。宿主和启用的 MCP 工具合计最多 253 项，工具清单的 JSON 编码还需控制在 800,000 字节内。

### 系统提示词

```js
const modules = agent.getModules()
modules.push({id:'tone',title:'文风',enabled:true,text:'先给结论，再解释依据。'})
console.log(agent.previewPrompt(modules))
await agent.setModules(modules)
```

按数组顺序合并启用项，替换 `{{network}}` 为当前网络描述，最后追加模型设置中的个人指令。可以用 `defaultModules()` 恢复，须从 SDK 显式导入。保存后对同一分区内的所有会话生效。单独传给 createAgent 的初始模块只在本次实例生效，显式保存后持久化。

### 运行时安装 MCP

```js
const source = await (await fetch('./example-mcp.js')).text()
const service = { id:'words', kind:'quickjs', code:source }
const tools = await agent.inspectMCP(service)
// 在可信 UI 中展示清单并取得用户确认后再调用
await agent.installMCP(service, tools)
await agent.setMCPEnabled('words', false)
await agent.setMCPEnabled('words', true)
await agent.removeMCP('words')
```

- 发现本地工具就会执行脚本，因此先审核来源。脚本在当前 Alpine 运行，可访问本会话的附件、工作区和已授权网络。只支持单文件 QuickJS 脚本，源码上限 64 KiB，标准输入输出按行交换 JSON-RPC。请勿把凭证放进源码。
- 远端可用 `{id,kind:'http',url,key,direct}`，协议为 Streamable HTTP。使用 HTTPS 或回环 HTTP，URL 禁止嵌入密码、查询串和片段。direct 为 true 时浏览器直接连接，服务须正确配置跨域和 MCP 会话响应头。支持 Bearer，未集成 OAuth、旧 SSE 协议或任意 npm 包的安装。
- 清单可通过 `getServers()` 查询。替换已有服务需要 `replace:true`。如服务清单发生变化须重新检查，使用密钥的服务在刷新后锁定。已保存的服务可用 `setMCPEnabled(id,true,key)` 重新授权。工具结果支持文本和结构化 JSON。
- 同一会话在空闲时修改服务、工具或提示词可复用原生进程，MCP 连接可重新建立。清单出现不确定状态时停止原生进程，下一轮从已确认的 JSONL 重建。

## 开启出站网络

```js
await agent.setNetwork({mode:'local', targets:['example.org:443']})
// 纯静态站点可改用自己部署并信任的 Wisp 网关
// await agent.setNetwork({mode:'wisp', url:'wss://gateway.example/wisp/'})
await agent.setNetwork({mode:'off'})
```

默认关闭。便携网关支持 IPv4 TCP 与 UDP，域名由网关解析。留空目标列表允许访问公网。仅在明确授权后才能访问指定内网 IPv4 和端口。授权 127.0.0.1 的指定端口后，在 Linux 使用 host.workbench 加同一端口。切换会话和刷新会关闭用户设置的联网权限。本机网关授权最长 24 小时。自定义网关按该服务配置执行，服务方可见目标与未加密数据。模型服务和远程 MCP 有独立通信通道。

## 部署与数据

普通 HTML 使用原生 ESM。使用 HTTPS 或本机回环服务。每个使用 SDK 的页面和相应的 Worker 都要满足跨源隔离条件。直接双击本地 HTML 文件无法满足条件。页面需返回以下响应头。

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

### 多页面和静态部署

1. 将同一版本的 `site/sdk/` 和 `site/runtime/` 原样复制到静态资源目录，例如 `/vendor/workbench/0.15.0/`，保留 SDK 的 `chunks/`、`assets/` 和许可说明。每页从同一地址导入 `/vendor/workbench/0.15.0/sdk/index.js`。使用打包工具时可以将这份 ESM 入口作为外部模块，避免移动入口后丢失相对资源路径。
2. 默认运行资源目录为 SDK 入口相邻的 `../runtime/`。如果另行部署 `agentc` 和 `alpine.erofs`，可传 `assets: new URL('/assets/workbench/0.15.0/runtime/', location.origin)`。目录 URL 必须以斜杠结尾。相对字符串按 SDK 模块地址解析，页面所处的路由深度不参与解析。`assets` 不改变 SDK 自己的分块和 WASM 路径。
3. JS 和 MJS 返回 JavaScript 模块类型，WASM 使用 `application/wasm`。为 `alpine.erofs` 提供字节范围请求，确认 Range 请求返回 206 及正确的 Content-Range。避免把缺失的静态资源回退到应用首页。纯静态部署还需要模型与远程 MCP 服务允许浏览器跨域访问。启动器只适合单用户本机使用。
4. 用 `environmentIssues()` 检查缺失能力，空数组等价于 `checkEnvironment() === true`。浏览器需支持 Web Locks、IndexedDB、Web Worker、WebAssembly、`crypto.randomUUID`、`Promise.withResolvers`、`AbortSignal.any` 和 `AbortSignal.timeout`。没有 Web Locks 时无法安全地打开可写工作区。预检通过后仍需验证存储权限与资源响应。各页面都应离线运行一次 `agent.exec('qjs', ['-e', 'print(50 * 101)'])`，确认退出码为 0、输出为 5050。

### 从 0.10 升级

- 保持原有来源、端口和工作区 ID。先保存会话、下载重要结果并关闭旧页面。升级前在原版本核对未确认的写入，尤其是准备改名或替换版本的工具。各页面一起切换到新的版本目录，并检查缓存和 Service Worker 规则是否仍引用旧文件。
- 类型声明与 JS 入口一起更新。原有的 `mount`、`registerTool` 和 `installSkill` 继续可用。把返回宿主字段的只读工具改为 `structured: true`，把会执行写入的工具标记为 `effect: 'write'`，为成功写入和已确认的对账结果补齐回执。用 `satisfies Extension` 或明确的 `WriteTool` 类型检查独立定义的工具，避免字面量类型被拓宽。
- 如果已有 TypeScript 代码通过 `interface` 继承了 `Scope`、`Options`、`HostTool` 等类型，请改用交叉类型，例如 `type AppOptions = Options & { locale: string }`。这些声明现在使用联合类型来区分合法的配置组合。仅需具名分区时可直接使用 `NamedScope`。
- 在完整工程中构建后，可用已有的 TypeScript 编译器执行 `tsc --strict --exactOptionalPropertyTypes --noUncheckedIndexedAccess --noEmit --target ES2023 --module ESNext --moduleResolution bundler --lib ES2023,DOM tests/sdk-client.ts tests/sdk-contract.ts`。前者使用构建后的公开声明，后者覆盖源声明的正确用法和应被拒绝的输入。
- 在测试分区验证双页争用、释放后重开、历史文件与回执查询，再切换正式页面。检查旧快照的 `compatible` 和 `filesOnly` 标记。切回旧版本前先备份当前数据，避免两版交替写入同一分区。

会话、普通设置、工具清单和脚本保存在浏览器本地，未额外加密。附件只读，当前会话里的程序仍可读取它们。原始附件合计最多 64 MiB、500 个，工作区普通文件快照最多 64 MiB、4000 个目录条目。普通刷新不恢复临时进程、软链接和空目录，手动环境快照可以保留这些内容。网络关闭也不影响内容被发送给所选模型或已授权的远程工具。请在使用前审核文件与目标服务，及时下载重要结果。

## 从 0.10.0 迁移业务扩展

1. 用稳定的 applicationId、userId 和 workspaceId 绑定当前业务空间。旧版只传 applicationId 的调用沿用原分区。将已有应用移到新 workspaceId 会建立独立的会话分区，宿主须先确认旧记录属于该业务库。Web Locks 是必需能力。接入时先查看 environmentIssues()。
2. 对静态扩展使用 options.extensions。依赖顺序由 SDK 决定，动态 mount 仅能依赖已挂载的包。工具名使用 1 至 55 个小写英文字母、下划线或数字。使用者无需手动等待 AgentC 或 Linux 启动。
3. 普通读取结果直接送给模型。带界面私有数据时显式声明 structured 并将公开部分放入 modelContent。普通读取不会递归识别业务自定义的敏感字段。模型可见值须能用 JSON 表达。原生层拒绝非对象或破损 JSON 时，宿主会收到带 INVALID_ARGUMENTS 的结果，modelContent 保存原生错误文本。未启用的工具、其他原生外壳命令等仍需查看 steps。
4. 写工具成功返回非空 receipt，只有确知未提交才返回 ok 为 false。连接断开后结果存疑时抛错并实现 reconcile。pendingOperations 默认仅列出当前会话的未决操作。未获权威结果前向用户展示待核对，避免引导用户重复发送。按相同意图重试已提交的操作直接取回执，单独发消息会产生新的意图。更换工具或包的业务含义时更新版本号。
5. 对话作为整体正常结束与其中的业务操作成功是两项判断。界面需要检查 results 和 steps。使用 isTurnError 读取失败轮的 messageRecord，使用 isAgentError 处理带 code 的错误。二者分别判断。首次发送失败后，具名应用向其他模型服务重发原消息也必须获得用户确认。

## 0.12.4 流式消息

以下流式规则适用于未启用 `verifyAnswer` 的默认模式。一轮用户输入可以产生多条助手消息。原生 `message_update` 的增量只追加一次，`text`、`thinking` 和 `tool_args` 各自独立。一次 SSE 可以带来多个增量。一个消息结束时，SDK 只校对这条消息内的正文。发生重试时会回滚当前尝试，保留之前的文字、工作结果与工具记录。

自定义 UI 用 `agent.subscribe` 订阅状态变化，按 `agent.getState().session.messages` 中的 `parts` 渲染。若直接监听原生事件，应在 `message_reset` 和 `message_end` 重新读取 SDK 状态。不要把结束事件的完整正文再次追加，也不要按标点补字或按相邻字符串去重。手动停止或输出达到上限时，已收到的内容仍可查看，最终状态以 SDK 为准。

升级时同步更新 SDK 和运行资源。0.12.3 快照可用 `restoreSnapshot(id, { sessionOnly: true })` 恢复对话与文件。全量内存恢复要求完全相同的运行时指纹。

## 0.12.2 接入检查

- 未命名的默认分区和具名分区都执行历史传递检查。保存前调用 agent.historyTransfer(next)，当 requiresApproval 为真时向用户展示来源和目标，经明确同意后调用 agent.configure(next, { allowHistoryTransfer: true })。切回较早的会话仍须核对。旧版会话缺少单独的来源记录时，升级时保存的服务地址作为共同来源。原设置也缺失时，切换前需要确认未知来源。目标地址和密钥不能从其他身份继承。
- agent.draft() 将未发送文字保存在当前会话。普通发送、重试和恢复草稿检查每个引用。工作区内的文件若被终端改名，先取消失效引用并选回新路径。业务切换前可用 await agent.commit() 确认本地持久化，不能依赖浏览器关闭时异步工作一定完成。
- 在 site/lab/cases/studio.html 中体验 3 种本地业务。源码树对应 examples/lab/cases/。所有应用使用公共 SDK 接口，不需要主工作台组件。模拟服务只在本机写入，可从「另开空白账本」开始新的独立演示。
