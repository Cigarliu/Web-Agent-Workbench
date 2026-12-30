# Agent Workbench 0.16.0 架构与维护

2026 年 12 月 15 日。应用拥有界面，浏览器 SDK 拥有运行环境，AgentC 执行工具循环。无界面指没有 React、DOM 渲染器与固定布局依赖。当前宿主仍依赖浏览器页面、Worker、IndexedDB 和安全上下文。关闭页面后不会在后台继续推理。

只接应用时先读 [定位与分工](./OVERVIEW.md)，再用 [扩展实战](./EXTENSION-GUIDE.md) 验证写入。接口见 [SDK 参考](./SDK.md)。本文提到的 `core/`、`examples/`、`tools/` 和 `tests/` 是完整源码路径。独立包中使用 `site/sdk/`、`site/runtime/` 和 `site/lab/` 即可运行。

## 依赖方向

```mermaid
flowchart TD
  U["React 工作台"] --> S["浏览器 SDK"]
  H["原生 HTML"] --> S
  H -->|可选| V["A2UI 适配器"]
  U --> V
  V <-->|发布与提交| S
  S <-->|"恢复与保存"| D["IndexedDB"]
  S --> P["提示词与工具目录"]
  S --> K["Unkernel Worker"]
  K --> A["Alpine 内的 AgentC"]
  A --> F["Shell 与文件系统"]
  A <-->|"MCP"| T["工具适配器"]
  P --> T
  T --> J["QuickJS 与 stdio 服务"]
  T --> M["远程 MCP 或宿主工具"]
  J --> F
  A <-->|"模型请求"| B["浏览器传输适配器"]
  B <--> L["模型服务"]
  K -.->|"HTTP 映射"| R["页面函数或授权基址"]
  K -.->|"可选出站"| W["Wisp 网关"]
```

| 边界 | 实现与责任 |
| --- | --- |
| 页面 | app/adapter.js、各 React 组件和 examples/minimal.js 只消费 SDK 入口，负责输入、展示、调用接口和用户确认。文件下载由 UI 触发，工作区快照与 ZIP 由核心生成。 |
| 公开 SDK | core/index.js、core/index.d.ts 封装初始化、锁、页面事件、会话、文件、工具、模型、网络、取消和资源释放。tools/sdk.mjs 单独构建，并拒绝 UI 层和 React、xterm、A2UI 等视图依赖。 |
| 会话 | core/workbench.js、storage.js 负责串行写入、草稿、会话切换、停止与恢复。Web Locks 按来源及 applicationId、userId、workspaceId 限定活动写入者。IndexedDB 数据库 agent-workbench-v7 保留 0.7.0 的记录。 |
| 提示词 | core/prompts.js 只做模块校验、排序合并、网络状态替换和个人指令追加。默认模块单独维护，可在 UI、SDK 或应用装配时替换。 |
| 运行与通信 | core/runtime.js、rpc.js 管理 Unkernel Worker、Alpine、文件挂载、AgentC ARM64 进程与 JSONL RPC。默认 1 个虚拟 CPU、288 MiB 来宾内存。启动时检查实际挂载、用户和必需文件。 |
| 模型 | core/provider.js 负责模型选项、鉴权、视觉输入和 SSE 传输。来宾仅拿到 wb-active 代号与占位密钥。模型目标 URL 和认证头由页面配置决定。 |
| 工具 | core/harness.js 与 extensions.js 使用官方 MCP SDK。内置工具用 Zod 检查参数，动态工具用 JSON Schema 校验。外部系统应在自己的工具实现中执行权限与版本检查。 |
| 交互 | core/surfaces.js 维护会话、修订号、挂载与提交，公开 SDK 不依赖 DOM 渲染实现。ui/ 负责官方处理器、目录、输入绑定、渲染和工具描述。详见 [交互接入](./A2UI.md)。 |
| 文件与报告 | core/files.js 处理普通文件、命名、容量、快照与安全预览。core/visual.js 只产生经过检查的报告数据。完整 UI 用 A2UI、Vega-Lite 与 Canvas 试绘。HTML 示例无需加载这些视图库。 |
| 网络与启动器 | core/network.js 管理当前会话网络选项和设备。launcher 目录中的 Go 程序仅绑定本机 IPv4 回环，提供静态文件、可选的模型或 MCP 转发和 Wisp 出站网关。无宿主机 Shell、任务队列和持久会话存储。 |

## 从打开页面到释放实例

`createAgent(options)` 返回已打开的实例。若需显示加载、占用和失败界面，可用 `new AgentHost(options)` 先订阅再 `open()`。下图按主路径展示 `getState().phase`。收尾时也可以对正在打开、运行或变更中的实例调用 `dispose()`。

```mermaid
stateDiagram-v2
  [*] --> created
  created --> opening : open
  opening --> blocked : 工作区占用
  opening --> failed : 恢复或装配失败
  opening --> ready : 初始化完成
  ready --> running : 任务执行
  running --> ready : 收尾完成
  ready --> changing : 切换或上传
  changing --> ready : 变更结束
  ready --> disposing : dispose
  blocked --> disposing
  failed --> disposing
  disposing --> disposed
  disposed --> [*]
```

| 信号 | 接入代码应做什么 | 容易误判的地方 |
| --- | --- | --- |
| `ready` | 主动读取状态、配置和 `capabilities()` | 恢复完毕时，模型连通性仍需单独验证。虚拟机可以尚未启动 |
| `blocked` | 提示关闭同分区的另一个页面，释放当前实例后重新连接 | 自动生成一套新 ID 会让用户以为历史消失 |
| `failed` | 显示真实原因，处理配置、存储或扩展冲突后重建实例 | 跳过失败的扩展继续开放业务写入会引入歧义 |
| `running` 或 `changing` | 让用户看见进度，停用冲突操作，处理 API 的忙碌错误 | `ready` 布尔值可以仍为真，判断空闲请看 `phase` |
| `disposing` | 停止发起操作，等待 `dispose()` 结束再打开同分区 | 页面退出时浏览器可能不等待异步保存，重要数据应主动 `commit()` 并备份 |

### 界面订阅与事件

界面拿到实例后立即渲染一次。`subscribe` 的回调不带状态参数，变化时重新调用 `getState()`。`onEvent` 适合进度和诊断，监听器只能收到注册以后的事件。若要捕获打开时的 `ready`，在选项中传 `onEvent`，或在 `open()` 前注册。离开视图时两处都要取消订阅。视图和实例各有自己的生命周期。

```js
function connectView(agent, render, track) {
  const paint = () => render(agent.getState())
  const offState = agent.subscribe(paint)
  const offEvent = agent.onEvent(e => {
    if (e.type === 'settled') track(e.sessionId, e.message.operationSummary.status)
  })
  paint()
  return () => {
    offState()
    offEvent()
  }
}
```

| 要观察的事 | 公开信号 | 注意 |
| --- | --- | --- |
| 这一轮从哪开始 | `run-started`、`sessionId`、`runId`、`sequence` | 切换对话后不要把旧事件追加到新消息。顺序号用于同一实例内的事件排序 |
| 流式增量与呈现 | `agent`、`part`、状态中的消息 | 界面用状态刷新正文，避免又把增量拼一次。保留原始空白和标点 |
| 宿主工具结果 | `tool-result`、结果中的 `operationSummary` | 只覆盖宿主工具语义，Shell、普通 MCP 副作用另行核实 |
| 一轮结束与保存 | `settled`、`saveState`、`durableRevision` | 消息结束不代表本地存盘成功，也不能证明远端写入成功 |
| 能力变化 | `capabilities` 事件与 `capabilities()` | 启动后先读清单。动态更新的 `staged` 表示等待原生引擎，`applied` 表示已经应用。`engine === null` 时无活跃的原生清单 |

## 一轮对话的数据流

以「帮我把书签改到第 42 页」为例。下图展示一种可能的调用顺序。是否查询、是否调用工具、是否继续询问由模型和 AgentC 在当前上下文中决定。业务代码只在工具边界检查请求。

```mermaid
sequenceDiagram
  participant UI as 页面
  participant S as 浏览器 SDK
  participant A as AgentC
  participant M as 模型服务
  participant H as 阅读器
  UI->>S: send 消息和附件
  S->>A: 恢复上下文并提交本轮
  loop 需要下一次模型响应
    A->>S: 请求模型
    S->>M: 通过配置的传输发送请求
    M-->>S: 流式响应
    S-->>A: 转发响应流
    opt 选择宿主工具
      A->>S: 工具名和参数
      S->>H: 参数校验后交给宿主授权和执行
      H-->>S: 业务结果或待核对状态
      S-->>A: 可交给模型的结果
    end
    S-->>UI: 状态变化与工具事件
  end
  A-->>S: 本轮结束
  S-->>UI: 完整消息和操作摘要
  UI->>S: commit 等待保存
```

1. UI 提交文字和浏览器 File。SDK 校验文件、解决同名冲突、提交草稿和附件快照，建立本轮运行标识。UI 不用选择会话 ID、上传到专用服务器或维护模型历史。
2. 首次需要 Linux 时，SDK 启动 Worker。/input 与 /wb 只读，/workspace 和 /history 可写。后两者分别保存当前文件和 AgentC 会话。人工终端与模型共用同一个会话的虚拟机。
3. SDK 组合系统提示词和已授权工具列表，恢复最近一次完整的 AgentC JSONL。来宾内的模型请求走 127.0.0.1:7827，由 BusyBox 和 wb_model 转给浏览器适配器，再直连或经本机转发。流式结果回到 AgentC。工具选择、下一次请求和自动压缩由 AgentC 管理。
4. read、write、edit、bash、ls、find 和 grep 是原生工具。MCP、文件计算、可视化或应用注入的函数均可按需组合。页面按快照和事件更新，不靠识别用户的关键词来选择工具。
5. AgentC 报告结束后读取 get_state 并保存新 JSONL。失败轮次保留界面记录，续聊用最近完整的上下文。文件副作用可能已生效。文件卡打开的是当前路径的内容，报告保存当时的数据。
6. 停止任务会终止本会话的虚拟机和进程。切换会话或页面隐藏时尝试保存，异常关页可能丢失最近变化。详情见 [SDK 接入说明](SDK.md)。

### 写入状态由谁确认

以书签扩展为例，阅读器负责保存「页码、业务版本、该操作的原始回执」。SDK 记录调用方、工具版本、操作 ID、状态和可用于核对的结果。两者之间没有跨系统事务。模型收到的工具输出只用于继续推理。

```mermaid
flowchart TD
  A["请求保存书签"] --> B{"通过校验和授权"}
  B -->|否| C["未执行业务写入"]
  B -->|是| D["记录操作 ID 与待确认状态"]
  D --> E["宿主检查业务版本并提交"]
  E -->|收到有效回执| F["committed"]
  E -->|确认未生效| G["not_committed"]
  E -->|中断或缺失回执| H["unknown"]
  H --> I["按原操作 ID 查询"]
  I -->|找到回执| F
  I -->|已证明没有提交| G
  I -->|证据不足| J["保留待核对状态"]
```

`reconcileOperation` 只查原操作。实现核对接口时应返回历史回执，保留当前业务对象的最新值。即使用户后来把页码改为 50，也应能查到当时保存 42 的那次操作。产品端应分开展示历史回执和当前业务状态。

## AgentC 进程边界

`core/runtime.js` 在每次创建原生 RPC 进程时都传入 `--sandbox none --access read-write --approval auto --network allow`。这一选择只作用于本应用的 Unkernel 来宾。首轮、重启、恢复会话和切换网络都走相同入口。保留 `--offline` 避免启动时探测模型目录，保留 `--no-approve` 禁止工作目录自动成为可信项目配置源。使用现有 AgentC 二进制，无须改内核、写设备白名单或给模型指令加例外分支。

Alpine 仍以 UID 1000 运行。操作系统的文件模式和来宾挂载继续生效。命令行丢弃输出使用 Shell 重定向。原生 `write` 需要在目标父目录新建临时文件并替换目标，不能用于覆盖字符设备。联网能力在 `network.js` 和 `routes.js` 组装。网页注入工具、模型和远程 MCP 由宿主授权。所有在同一 Linux 用户下执行的任务互相信任。

SDK 保存上一轮的 JSONL 副本。下一轮启动前检查原记录，结束时按 RPC `session_file` 核对文件名和已经提交的字节前缀，发现历史被截断时保留旧上下文。新快照记录当前历史文件名。上述措施可以发现意外删除，不能证明同一用户追加的内容可信。普通会话正文、索引和选择指针在 IndexedDB 里原子更新。本次实例的配置与明确持久化的配置分开管理。

## 上下文与参数

- 预留量自动值取最大输出加 1024 与窗口的 20% 中较大者，上限为窗口减 1536。触发参考值为总窗口减预留量。近期保留量自动取参考值的 42%，最多 20000。用户可给出明确预留和保留值。
- 计数依据为 AgentC 的上下文估算和服务的用量回执。实际是否可压缩由 AgentC 选择历史切点。手动压缩也会保留最近信息。上下文过短时允许无变化。
- 单次输出由服务支持、AgentC 请求和界面上限共同决定。附加参数可以覆盖默认采样和思考选项，允许的键在 `core/provider.js` 的 `extraParams` 中列出。用户不能用此入口重写目标、系统消息或工具集。
- 本机转发的请求体上限 32 MiB，包含图像编码后的内容。当前工具结果在界面详情内最多保留 12000 个字符。一般 RPC 单行接收缓冲区限制 16 MiB。当前 AgentC 的单次模型 HTTP 请求超时为 600 秒，本机转发等待响应头的上限为 300 秒。进程资源、服务限额及 RPC 超时与工具调用总次数无关。

## 工具契约

| 名称 | 调用与效果 |
| --- | --- |
| `mcp__wb__quickjs` | 接收源代码行数组 lines，保留缩进并以换行符连接，调用当前虚拟机的 qjs --std -e，使用 std 和 os 全局对象。当前目录 /workspace。默认标准输入为空，若要传入文件流可指定 stdin_file，限 8 MiB。90 秒单次执行、64 KiB 源码、标准输出及错误各 2 MiB 上限。返回退出状态与截短的输出，非零退出作为失败回执。也可用内置工具编写脚本并在 Shell 中运行。 |
| `mcp__wb__present` | 接收 title、可选 source、blocks。可任意组合 text、metric、table、chart，单报告 1 至 32 个块。图表支持最多 2000 条内联扁平数据、单一图元或最多 12 层。模型指定坐标映射、颜色、标记和图层。校验通过后发布结构化数据，完整 UI 另做试绘。拒绝外部数据源。 |
| `mcp__wb__preview_file` | 显示 /input 或 /workspace 中文件并给出格式、尺寸或字符数。仅允许普通文件，禁止向上跳转。预览文件最大 16 MiB，文本最大 1 MiB。SVG 走图片解码，HTML 经清洗后放入无脚本的 sandbox iframe。 |

例如，下列消息可以用指标和双层图表达同一组数据。组件树由适配器生成，用户无需手写。

```json
{
  "title": "周末访问量",
  "source": "演示数据",
  "blocks": [
    {"type":"metric","label":"两日合计","value":"201 次"},
    {"type":"chart","spec":{
      "data":{"values":[{"day":"周六","n":95},{"day":"周日","n":106}]},
      "encoding":{"x":{"field":"day","type":"ordinal","sort":null},"y":{"field":"n","type":"quantitative"}},
      "layer":[{"mark":{"type":"line","color":"#315edb"}},{"mark":{"type":"point","filled":true}}]
    }}
  ]
}
```

### 扩展包和执行边界

```mermaid
flowchart TD
  App["页面与业务包"] -->|mount| Check["SDK 检查依赖与版本"]
  Check -->|通过| Prepared["构建工具清单与 Skill 索引"]
  Check -->|失败| Prev["继续使用已发布版本"]
  Prepared --> RPC["AgentC 应用版本"]
  RPC -->|成功| Next["下轮请求采用新清单"]
  RPC -->|失败| Restart["回退配置或重建进程"]
  Restart --> Prev
  Next --> Tool["独立工具"]
  Tool --> Model["模型摘要"]
  Tool --> Host["业务回执与展示数据"]
```

capabilities.js 组合清单与依赖。effects.js 记录写入意图和回执。extensions.js 管理宿主函数和 MCP 串接。C 进程只见原生工具、受控 MCP 名称、组合后的提示和 Skill 索引。权限检查和数据版本属于宿主工具。业务补问、下一步动作与结束选择都留给模型。网络范围和工具访问不随模型意愿改变。具体事件、错误、迁移和重试语义见 [SDK 接入](SDK.md)。

### 按技能披露工具

`capabilities.js` 在挂载时验证技能到本包工具的引用并生成反向索引。`runtime.js` 每次发送创建独立状态。`disclosure.js` 配对原生读取事件、累积已选工具。`provider.js` 在对外模型请求中投影清单。`effects.js` 在入参解析与写入准备前检查本次已经公布的集合。这样不必在活动轮次内重新挂载 MCP 或重启来宾。详见 [时序和边界](./SKILLS.md)。

### 动态工具与网络

使用公开的 tools 选项注入宿主工具。实现接收已校验的参数和 AbortSignal，返回可序列化的结果。浏览器 JS 的执行权限由宿主控制。模型无权自行授权宿主程序、安装 MCP 或更改来宾网络配置。

运行时可导入 QuickJS stdio 脚本，或连接远程 Streamable HTTP 服务。发现工具会真正启动程序或连接服务。确认清单后保存，启用与首次调用时复核清单。密钥只在页面内存保存。空闲时通过 apply_capabilities 切换清单，原生进程与 Linux 可以继续运行。更新失败且结果未知时终止原生进程，保留最后一次完整的 JSONL。每个 MCP 服务最多发现 253 个工具，内置与扩展工具合计上限 256 个。外部工具清单序列化上限 800000 字节。单次动态 MCP 调用默认 90 秒，文本结果上限 512 KiB。这些限制不控制一轮中的调用次数。

Linux 网络由会话控制。关闭通用网络时仍可显式授权 HTTP 映射。默认恢复带网卡的快照时只保留网卡，不授予原网络权限。模型和远程 MCP 仍可使用各自的通道。开启时向 AgentC 声明工具实际网络能力。便携 Wisp 网关支持 IPv4、域名、TCP 和 UDP，逐连接校验目标，并使用经检查的 IP 发起连接。自定义网关使用该网关自己的访问策略。切换网络会重启虚拟机。网络能力仅限出站，不能据此推断公网目标可达。

### 根文件系统

基础镜像为 Alpine 3.24.4 ARM64，BusyBox 1.37.0。附带 file 与 libmagic、完整 magic.mgc、QuickJS-NG 0.11.0、TinyCC、sqlite3 3.54.1、jq 1.8.2、OpenSSL、OpenSSH 客户端和 OpenBSD nc。原有 Python 解释器、标准库、缓存和专用依赖已卸载。运行时没有 Python 初始化、延迟加载或后台下载逻辑。用户在自己的终端主动安装软件属于独立操作。

TinyCC 及其共享库由 apk 安装，构建时另从 tcc-dev、tcc-libs-static 和 musl-dev 提取头文件与必要的链接文件。两种前端共用一个镜像。系统提示词里的 TinyCC 模块可以编辑和关闭。SDK 继续复用 exec，AgentC 复用普通的 Shell 和文件工具。详见 [TinyCC 使用说明](TinyCC.md)。

根镜像以只读 EROFS 挂载。内核、AgentC 和根镜像是三个单独的资源。请保留字节范围支持。不要用整个镜像大小推算首屏耗时，实际读取量还受文件布局、缓存和命令影响。

## 从同一时间点恢复

```mermaid
flowchart TD
  A["SDK 获得变更锁"] --> B["Unkernel 暂停来宾"]
  B --> C["编码内核与磁盘覆盖层"]
  B --> D["复制 9p 挂载树和会话"]
  C --> E["校验摘要与压缩"]
  D --> F["IndexedDB 单事务"]
  E --> F
  F -->|"成功"| G["继续运行原环境"]
  F -->|"失败"| H["回滚并继续运行"]
  F -->|"用户恢复"| I["核对构建与摘要"]
  I --> J["另起 Worker 并接管终端"]
  J -->|"启动与保存成功"| K["切换到新会话"]
  J -->|"失败"| L["保留原环境"]
```

`core/snapshots.js` 使用独立数据库 `agent-workbench-snapshots`。目录和数据分开存储，保存或删除走同一个严格持久化事务。主对话数据库 `agent-workbench-v7` 无需升级。普通刷新恢复上次完成的对话和普通文件。完整运行现场需要手动保存和手动选择快照。

`Runtime.capture` 请求 `forkDisks: true`，在上游 `commit` 回调中同时复制三个宿主挂载点并编码内核。保存时清理空闲缓存，机器数据按浏览器能力 gzip 压缩，原始编码做 SHA-256 校验。`hold` 返回 `continue`。阻塞的 9p 请求只在尚未写入前短暂重试，存储与核验失败向调用者报告。这个过程不会触发一次模型调用。任务执行中拒绝保存、删除和恢复。

快照标识包含格式、上游、内核、AgentC、根镜像、挂载和设备布局。0.9.0 与 0.9.1 只允许迁移对话和文件。载入原生程序时 URL 带编译摘要，启动前再核验 SHA-256，避免同地址同时间戳升级时误用旧二进制。

挂载树保留 inode、文件内容、元数据、目录及软链接。只读的 `/wb` 从已固定的 AgentC 重新构造。正常文件大小限制仍适用。用独立 Worker 恢复，先接管可分离终端、检查来宾、保存新会话，再切换当前环境。不会回放未完成的模型请求。只恢复本应用在本来源保存的快照，不导入外来虚拟机。

## 网页与网络边界

`core/routes.js` 校验虚拟域名与目标。`core/network.js` 维护已有网关授权。Worker 内部用上游 `fetchRoutes` 处理 DNS、GET、HEAD、连接顺序和响应流。使用私有 MessagePort 把请求交给页面，响应体以可转移流交回。目标函数、真实基址、网关授权和 API 密钥都不进入快照配置。默认映射与通用网关均为空。

本地适配保存在 `tools/vendor/workbench.patch`。仅扩展上游 JS 的内存文件树导入导出、网络设备规格和 Worker 端口传递。内核补丁、CPU 模拟器、快照编解码和 HTTP 解析沿用上游实现。`core/vendor/fetch-routes.js` 是上游 `js/core/net-fetch.ts` 去除类型后的独立入口，用于低层后端组合，防止为了导出一个函数而在首屏载入整套 Worker。

## 维护 Unkernel

- 固定 Unkernel 242405bba3ba617b63044c03e6d7d8ce53bf82f1，本地 SDK 为 0.3.0-261230-242405b.wb.1。
- Linux 7.4 (87b69755cfd30f028f8f8822a7f1ea88036f7d88)，LLVM 22、Zig 0.16、ARM64 与 x86 JIT、KW_SMP=0、KW_RELEASE=1。保留原有可选渲染资源、288 MiB 内存、Alpine EROFS 和 AgentC。
- 从源码检出后，使用仓库内的 `runtime/wasm` 和 `public/runtime`。从压缩包重建时使用包内 `site/sdk/assets` 与 `site/runtime`。不要在首次构建前删除这两个目录。`npm ci` 读取本地 SDK 包和锁文件。`tools/runtime.mjs` 在清空站点前按摘要还原大型资产，避免在 ZIP 内重复放置 WASM。只重建 SDK 时无需 app、React 入口或 vite.config.js。
- 更换上游版本时，在干净源码树核对上游依赖和补丁，再应用 `tools/vendor/workbench.patch`。运行上游 `kernel/build.sh toolchain`、`binaryen`、`kernel`、`datadisk` 和 `base` 步骤，构建可选渲染资产或显式提供 `UNKERNEL_GL` 与 `UNKERNEL_VK`。安装上游锁定的 JS 依赖，完成类型检查和 `obuild`。同样的源码可按上游发行流水线构建，工具链差异可能改变产物摘要。
- 工作流 `kernel-242405b.yml` 编译单核内核与 Web SDK。将其产物解压到对应上游源码的 `dist/`。首次从 0.15.0 导入时，在基线工作树使用本版 tools/vendor 下的脚本，执行 `node tools/vendor/upgrade.mjs /path/to/unkernel`。每次导入使用原始 dist。此步骤只在切换版本时运行，源码和成品包的日常构建都无需再次导入。
- `x86.sh` 按 SHA-256 核对 Alpine 3.24.4 两个 minirootfs。可用 `WB_ALPINE_CACHE` 指向本地压缩包目录。`overlay.mjs` 使用上游 mkcpio.py 与 bundle.mjs 追加只读启动层，包含两个 musl 加载器和上游 kw-binfmt.sh，避免旧的 QEMU 注册抢先处理 x86。BusyBox 只在测试时上传。启动层随内核哈希绑定，定制镜像保持不变。普通会话以 UID 1000 运行，无需自动装包。
- 手动维护时，从项目根目录运行 `node tools/vendor/package.cjs /path/to/unkernel /tmp/web-package` 处理构建输出，再从临时目录用 `npm pack` 生成本地 tar 包。调整本地版本、依赖锁、`core/build.js` 和独立的 fetchRoutes 入口。首次更换版本需将新构建的三份 WASM 复制到 `node_modules/unkernel/dist` 后再打包。更换 AgentC 或 EROFS 也要同时更新摘要。快照不可跨构建静默复用。
- 回归至少运行 `npm test`、`npm run build`、`npm run test:snapshots`、`npm run test:snapshot-faults`、`npm run test:snapshot-ui`、`npm run test:routes`、`npm run test:network` 和原有的浏览器测试。所有 UI 操作只依赖 SDK 契约。`CHROME` 可指定本机 Chromium 可执行文件。

## 纯 Web 部署

部署 `site/` 的内容即可，支持子路径。站点需要安全上下文，开发时可用回环地址。保留响应头和类型映射。

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

将 wasm 作为 `application/wasm` 返回，JavaScript 使用正确的 JS 类型，允许 Worker，支持 EROFS 的字节范围请求。模型设置中选浏览器直连。目标服务须允许站点来源的 CORS、OPTIONS、GET 和 POST，以及 Content-Type 和 Authorization。HTTPS 页面访问明文 HTTP 服务可能被浏览器阻止。不要把密钥打入静态资源。保留随附的第三方许可说明。

自动连接会先探测本机版本的同源服务。本机模式校验 Host、Origin、来源以及启动时建立的随机令牌。转发接口分别用于模型发现、对话和 MCP 协议，拒绝重定向。Linux 网络使用独立的授权与 WebSocket 通道。只在信任的本地电脑上使用。转发能力没有多用户身份认证，不应反向代理到公网。来宾中的文件可被同一对话内的程序访问，不能用来隔离互不信任的用户。

## 从交付包重建

开发环境使用 Node.js 24、npm、Go 1.27.5，AgentC 交叉编译使用 Linux、GNU Make、Clang 19 和 LLD 19。先保留原始解压目录中的 site/runtime，首次 build 或 dev 前的脚本会复制镜像和 ARM64 程序到 public/runtime。重复构建使用本地的 public/runtime。更换镜像时需要更新校验摘要和许可证。

```sh
npm ci
npm test
npm run build
sh tools/launcher.sh
npm run bundle
npm run bundle:sdk
```

只需要 SDK 时运行 npm run build:sdk，并将 site/sdk 和 site/runtime 放在同一目录下。在完整包目录运行时会同步原生 HTML 示例。

仅在维护镜像时需要 tools/build-image.sh。该脚本接收 0.7.0 旧镜像、tools/image-additions.sha256 对应的已签名 Alpine ARM64 软件包目录和全新输出路径。需要 GNU tar、Node、erofs-utils 1.8.6 和本机构建用的 apk-tools 3.0.12，APK 环境变量可指向 apk.static。镜像构建不访问网络，校验基础镜像和追加软件包，重建后检查 APK 清单与 EROFS 一致性。正常构建直接使用已交付的精简镜像。

如果只更新界面，可沿用现有启动器。独立重编 ARM64 和可选的核心测试使用以下流程。上游源码单独由 Git 管理。构建脚本固定到下列提交，并在临时目录应用随包的 AgentC Core 源码差异。可使用环境变量 GO 指定 Go 路径。

```sh
git clone --branch workbench/core https://github.com/Cigarliu/agentc.git ../agentc
sh tools/build-agent.sh ../agentc
npm run build
```

原生复测请直接在 workbench/core 的 934e4c4c39ea9f66ca5cea5be7ce7231cf38a064 运行 make release、make check、sh tests/mcp.sh 及 python3 tests/control.py。网页重建脚本以 8fabe5707277c1ec75afba03cf0cbf4bc5b39a18 为基准，在临时目录应用 tools/agentc-core.patch，和远端已核对同树。不要在现有工作树重复套补丁。

## 来源

- [AgentC 固定源码](https://github.com/Cigarliu/agentc/tree/934e4c4c39ea9f66ca5cea5be7ce7231cf38a064)，MIT 许可见 notices/AgentC.txt，Mbed TLS 许可见 notices/mbedTLS.txt。
- [Unkernel 242405b](https://github.com/pithings/unkernel/tree/242405bba3ba617b63044c03e6d7d8ce53bf82f1)，内核、SDK 和第三方来源详见 notices/THIRD-PARTY.md、LICENSE 和 LICENSE-MIT。
- 根文件系统由早期工作台的 ARM64 镜像重新打包。详见 notices/alpine-packages.txt。对应 [Alpine 软件包](https://dl-cdn.alpinelinux.org/alpine/v3.24/main/aarch64/) 和 [构建配方](https://gitlab.alpinelinux.org/alpine/aports/-/tree/3.24-stable/main)。附加包摘要在 notices/alpine-apk-sha256.txt。
- 网页依赖与授权清单见 package-lock.json 和 site/licenses.txt。SDK 依赖许可见 site/sdk/licenses.txt。启动器使用 Go 标准库和 coder/websocket，授权见 notices/Go.txt 和 notices/coder-websocket.txt。

## 0.12.0 接入与故障边界

宿主提交一个扩展集合。SDK 固化包描述，校验整个依赖图，按依赖顺序发现服务，最后一次发布能力和就绪状态。失败需要释放同区锁。运行中替换包时，旧句柄不得卸载新的包。原生 AgentC 保留工具选择权。SDK 不解析用户意图，也不插入航空任务步骤。

RPC 中的工具开始事件与 MCP 调用分属两条独立通道。`core/call-link.js` 按规范化参数和工具名匹配未领取的开始事件，每项只能领取一次。已匹配项保留至原生结束事件。出现重叠的同名同参调用或活动原生编号冲突时，以 `AMBIGUOUS_CALL` 停止本轮后续宿主派发。已执行的写入仍按回执核对。见 [宿主核验与协议边界](./HOST-VERIFICATION.md)。若将来切换成支持同名同参并行乱序执行的内核，应在传输层同步传递原生调用 ID，再放开并发。当前结论只覆盖已打包的串行内核。未到达 MCP 的原生参数错误由结束事件补齐。

写入协议分为三部分。`operations.js` 定义资源范围、回执相容性与结果摘要。`effects.js` 校验参数、关联重放、请求授权和派发，负责向模型提供最小核对信息。`storage.js` 在工作区的同一 IndexedDB 事务中保存操作、未决索引和成功业务键。SDK 不在语言模型的循环里识别业务意图。

```mermaid
flowchart TD
  A["写工具请求"] --> B{"关联历史与资源"}
  B -->|"存在未决写入"| C["返回核对提示"]
  B -->|"已提交且版本与参数一致"| D["复用本会话回执"]
  B -->|"新操作"| E{"宿主授权"}
  E -->|"拒绝"| F["未派发"]
  E -->|"允许"| G["持久化 unknown"]
  G -->|"存储失败"| F
  G -->|"成功"| H["调用宿主"]
  H -->|"成功或明确拒绝"| I["原子更新回执及索引"]
  H -->|"中断或回执不明"| C
  C --> J{"按原编号只读核实"}
  J -->|"权威结论"| I
  J -->|"仍不明确"| K["保留未决状态"]
```

重试按已落库的意图、写入序号、工具名、扩展版本和规范化参数摘要核验。授权被拒绝可能使编号不连续。SDK 按实际记录的顺序读取，绝不填补编号空洞。重放冲突会中止同轮后续写入的重放。普通新请求遇到未决对象时，仅拦截发生冲突的写入。受保护的写入和回执查询按当前运行实例串行调度。中断或撤销后的过期回调不能修改新一轮状态。

工作区第一次访问未决索引时，事务会从 0.11 记录中补齐旧的 unknown 操作，包括已经删除的对话。随后直接查询未决索引。请完成单向升级，避免旧版本再写入同一数据库。清理只移除已经删除对话的已决记录，成功业务键保留摘要用于拒绝重复派发。快照恢复在新会话中进行，不会回滚外部业务，不能直接重试快照原会话的写操作。历史消息保留当时的结果，当前事实通过 operation 查询。

业务端在提交事务内核对权限、对象版本、请求摘要与操作编号，保证幂等，提供可查询的回执。SDK 的去重边界止于同一浏览器存储分区。清除站点数据、跨设备请求、外部 MCP 和任意 Shell 命令的副作用均需要业务系统自行提供保障。

具名分区与 Web Locks 用于区分同源页面的数据并避免同时写入。宿主自行提供可信身份。脚本和扩展均在同一信任边界内。终端文件变化立即标记为待保存，界面通知可以合并。程序主动关闭前应等待 commit 或 dispose 完成。浏览器进程强制退出没有最后一次异步保存保证。

## 多应用边界验证

原有三个业务模拟位于 examples/lab/cases。各自的对象模型和变更规则位于 warehouse.js、theatre.js、press.js。bridge.js 把它们的查询、写入和只读核对注册为扩展。每个应用独立注入技能和提示词，编排由模型决定。通用运行时不导入这些业务文件。

五个互动应用位于 examples/lab/play。每个产品模块声明快照、查询、规则和命令，界面模块负责输入与渲染。shell.js 协调界面、版本和历史，live.js 在已选应用中挂载扩展。confirm.js 只根据命令参数解释将发生的修改。每个应用注册一项技能和一组提示词。工具总计 10 个读、17 个写。SDK 和 AgentC 没有新增业务分支。

拖动手势从按下时的版本发出一次提交。手动编辑与助手调用走相同的领域校验和本地事务，人工操作不消耗模型配额。撤销和重做写入新版本，最近 32 步可回退，回执保留历史事实。界面显示最近 10 条事件，互动应用内部最多保留 200 条。咖啡挑战依据截止时间结算，切换轮次清空撤销链。照片导入、清除照片、启动计时、播放、下载和撤销均由用户掌握。照片和编辑历史由浏览器保管，模型工具只返回允许字段。若要删除导入内容，在该暗房点“清除本机照片”。

离线 HTML 由 tools/play.mjs 打包相同产品与视图。它单独读写本地进度，未开放浏览器存储时改为本页临时使用。它只能验证手动交互。正式集成和回执测试应使用 SDK 包或完整包。

业务 Worker 在单个 IndexedDB 事务中检查权限、版本、操作编号和参数，保存业务快照、事件和不可变回执，事务完成后再响应。不同角色共享业务账本，Agent 的对话、附件、密钥和运行状态按身份隔离。重复页只有一个可写入口。广播只通知刷新，接收方重新读取本地账本。示例按账本版本串行化写入，避免两个工具在结果未知时覆盖同一份状态。服务切换、其他标签和手工修改都可能使先前的读取过期。

演示中的时钟、角色和权限均可本地调整，不能用作真实身份凭据。真实接入必须由宿主实现受信的授权与持久化事务。工具返回的私有回执和 UI 数据不进入模型提示，模型可读结果仍需由应用最小化。

压缩请求沿用固定 AgentC 构建的工具为空、摘要系统消息和 Archived transcript 约定。浏览器的模型适配器标记历史边界，避免把最后一条旧消息当成新的指令。摘要仍为有损处理，金额、票据和版本以宿主查询为准。升级来宾时需要复测 tests/live-memory.mjs，并核对摘要适配条件。
