# 业务扩展实战 · Agent Workbench SDK 0.14.0

目标是让一个已有页面的功能同时供用户和助手调用。先用无模型的例子确认工作区和扩展能打开、关闭，再跟着随包的阅读器走完查询、授权、保存与故障恢复。

需要注入自定义组件时，另见 [交互组件、点击回传与生命周期](./A2UI.md)。在同一扩展中可同时声明 `ui.components`、工具、技能、MCP 和提示词。没有界面的应用可以直接跳过交互模块。

多技能扩展可先阅读 [技能与工具](./SKILLS.md)，运行 `/skills.html`。

## 第一步 · 用两个文件验证环境

在解压目录的 `site/` 下新增下面两个文件，和 `sdk/`、`runtime/` 同级。无需安装依赖，保留原来的首页。两个文件分开保存，让启动器按同源策略加载脚本。

**site/hello.html**

```html
<!doctype html>
<html lang="zh-CN">
  <meta charset="utf-8" />
  <title>第一个 Workbench 扩展</title>
  <h1>读书助手</h1>
  <output id="check">正在打开…</output>
  <script type="module" src="./hello.js"></script>
</html>
```

**site/hello.js**

```js
import { createAgent, version } from './sdk/index.js'

const out = document.getElementById('check')
const extension = {
  id: 'reader',
  version: '1.0.0',
  tools: [{
    name: 'current_book',
    description: '读取当前书名和总页数。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: () => ({ title: '山海之间', pages: 240 }),
  }],
}

async function check() {
  const agent = await createAgent({ applicationId: 'guide.reader' })
  try {
    const binding = await agent.mount(extension)
    const present = () => agent.capabilities().tools.some(t => t.name === 'current_book')
    if (!present()) throw Error('找不到 current_book')
    const result = await agent.exec('qjs', ['-e', 'print(50 * 101)'])
    if (result.exitCode !== 0) throw Error(result.stderr)
    await binding.dispose()
    if (present()) throw Error('卸载未生效')
    return 'SDK ' + version + ' · 扩展加载与卸载成功 · QuickJS ' + result.stdout.trim()
  } finally {
    await agent.dispose()
  }
}
try {
  out.textContent = await check()
} catch (error) {
  out.textContent = error.message
}
```

运行根目录的 `start.cmd` 或 `./start.sh`，访问启动器地址下的 `/hello.html`。应看到 **SDK 0.14.0 · 扩展加载与卸载成功 · QuickJS 5050**。它验证网页导入、目录变更、Linux 运行与资源释放。此时没有发出模型请求，工具的实际调用在下一步完成。

## 第二步 · 从可运行的阅读器开始

访问 `/minimal.html`，点击「阅读书签」，或直接打开 `/lab/bookmark.html`。这个示例已经随两种 ZIP 发布，不依赖上面的两个文件。按下表顺序读代码就能移植。

| 文件，均相对于 `site/lab/` | 边界 | 换成自己产品时怎么做 |
| --- | --- | --- |
| `bookmark-extension.js` | 只声明扩展、提示、技能、工具和接口 | 保留工厂形式，改成自己的工具、参数和业务接口 |
| `bookmark.js` | `host.read / approve / save / lookup`、本机示例存储、手动保存和页面刷新 | 将存储替换为已授权的服务，将确认交给产品 UI |
| `assistant.js` | 创建 SDK、挂载扩展、配置模型、显示消息和核对写入 | 可直接阅读其调用方式。已有聊天界面可自行订阅公开状态 |
| `bookmark.html` 与 `lab.css` | 表单、进度和故障模拟入口 | 可以全部替换。扩展工厂没有引入 DOM 或 CSS |

如果从源码仓库开发，编辑 `examples/lab/` 中的同名文件，再运行 `npm run build:sdk`。构建会复制到 `site/lab/`。不要只改构建输出。

### 试一次真实对话

先手动保存到第 12 页，再展开「连接模型」，填写地址、模型 ID 和必要的密钥并保存。使用支持工具调用与流式 Chat Completions 的模型。

1. 说「这本书还有几页没读？」。查看是否调用 `bookmark_read` 并引用 12 和 240，正确余量为 228 页。
2. 说「我读到第 42 页了，帮我保存」。确认框出现后先取消，页码和版本应保持不变。再试一次并同意，应显示第 42 页，版本只增加一次。
3. 展开「试一试丢失回执」，勾选模拟项。请助手保存到第 60 页并同意。书签已经改变，助手收到的写入结果暂时不明。
4. 若出现「核对回执」，点击它。也可先刷新再核对。若模型已经使用 `write_status` 核对，直接检查操作记录。无论谁核对，页码仍为 60，版本没有再次增加。
5. 卸载扩展，检查助手区的工具清单。手动保存仍应可用。重新加载后，查询返回最新书签。

模型可能选择追问、回答或调用不同工具。排查时记录实际工具调用、授权结果和页码，单凭一句「保存好了」无法判定成功。

## 第三步 · 接入自己的宿主

扩展工厂只接收一个宿主对象。以下片段在你已有的页面模块中使用，假定应用已经实现了上表中的 `host`，提供了真实的 `scope` 和 `profile`。从 `site/` 下的模块导入时，路径如下。

```js
import { createAgent } from './sdk/index.js'
import { createBookmarkExtension } from './lab/bookmark-extension.js'

export async function openReader(scope, profile, host) {
  return createAgent({
    ...scope,
    model: profile,
    extensions: [createBookmarkExtension(host)],
  })
}
```

固定启用的能力可在启动时通过 `extensions` 提供。运行中切换的能力用 `const binding = await agent.mount(extension)`。同一实例、同一扩展选一种装配方式。页面重新打开时重新提供宿主函数。不要将宿主回调或密钥写入快照。

- **范围**。`scope` 采用 `{applicationId, userId, workspaceId}`。业务服务必须独立校验身份，不能信任页面传来的 ID。示例固定单用户、单工作区，同一浏览器来源会保留书签。
- **模型**。`profile` 至少配置 `endpoint` 与 `model`，按需要提供 `key`。已有对话改用另一模型服务时先检查 `agent.historyTransfer(profile)`。必要时让用户确认或另建对话。
- **工具参数**。用 JSON Schema 标明必填项、类型、范围和额外字段策略。代码注册时填写 `bookmark_set` 这样的短名。模型传输层可能看到 `mcp__wb__bookmark_set`，不要在注册名上再拼前缀。
- **提示和技能**。扩展中的 `prompts` 提供简短常驻指引，`skills` 提供阅读进度算法。不要用关键词路由强制助手按固定次序查、写、结束。
- **升级和移除**。空闲时可用 `mount(next, {replace:true})` 整包替换，`binding.dispose()` 只移除绑定的版本。先解除依赖方再卸载。`revoke(id)` 用于紧急撤销，已完成的业务写入仍然有效。

### 宿主工具的四个接口

| 函数 | 接入规则 | 阅读器示例 |
| --- | --- | --- |
| `read()` | 普通读工具返回可给模型的最小 JSON。需分开 UI 数据时使用 `structured: true` | 返回 `page`、`total`、`revision`，不返回历史回执 |
| `approve(args, ctx)` | 由宿主掌握授权。配置了 `authorize` 后仅明确同意才允许执行 | 向用户显示书名和目标页，取消后不执行 `save` |
| `save(args, ctx)` | 写工具标注 `effect: 'write'`。检查权限、业务版本和参数，提交前调用 `ctx.assertActive()`。将 `ctx.signal` 传给可取消请求 | 手动和助手操作共用保存逻辑。助手的 `ctx.operationId` 关联原始回执 |
| `lookup(ctx)` | `reconcile` 只读，根据原操作 ID 查权威结果 | 找到回执返回 `{state:'committed', result}`。缺失时示例保守返回 `{state:'unknown'}` |

普通读取的返回值会交给模型。结构化结果可用 `modelContent` 放必要信息，`uiData` 放界面展示数据，`receipt` 放回执。宿主侧的字段也可能在本地持久化，请勿放入密钥。回执必须能证明本次提交，不能拿模型生成的文本当作回执。

### 三个容易混淆的编号

| 编号 | 来源 | 用途 |
| --- | --- | --- |
| `args.revision` | 业务对象 | 确认用户正在修改正确版本，避免覆盖他人更新 |
| `ctx.revision` | SDK 能力清单 | 辨别本轮使用哪一版工具目录 |
| `ctx.operationId` | SDK 分配给写入 | 用于业务去重和核对原始回执 |

`resourceKey(args)` 返回稳定的资源键，例如同一本书的所有更新都用 `book/demo`。同一资源有未核实的写入时，先处理原操作。`idempotencyKey(args)` 若使用，应返回稳定的业务请求编号，不能用书名、页码或所有写入共用的对象 ID 代替。示例只演示资源键和按操作 ID 核对。

## 第四步 · 分开处理提交、失败与未知

- 已提交，返回 `{ok:true, receipt:{...}, modelContent:{...}}`。无有效回执不能声称提交成功。
- 明确未提交，例如版本过期，返回 `{ok:false, code:'STALE_VERSION'}`。重新读取业务对象，保留用户草稿，让用户决定如何处理变更。
- 已发出写请求后断线，可能已经生效。保留异常，让 SDK 将结果记为 `unknown`。不要吞掉网络异常并声称 `ok:false`。界面展示待核对入口。
- 查询确认已生效时带回原始成功结果。只有业务方证明请求没有生效，才能返回 `{state:'not_committed'}`。暂时查不到、超时、无权访问都不能证明未提交。

在用户点击某条待核对记录时调用下面的函数。`pendingOperations()` 默认只列当前对话。只有产品明确授权时才开放 `{scope:'workspace'}`，同时标出记录所属的对话。

```js
async function checkReceipt(agent, operationId) {
  const op = await agent.reconcileOperation(operationId)
  if (op.state === 'committed') return { label: '已提交', receipt: op.result.receipt }
  if (op.state === 'not_committed') return { label: '未提交，请先重新读取数据' }
  return { label: '仍待核对，请勿重复提交' }
}
```

调用失败时保留待核对入口并显示原因。删除对话、隐藏卡片、等待固定秒数、重新发送一轮都不能证明之前的业务操作已经撤销。

## 上线前的移植检查

示例只供本机演示。它用一次 `localStorage.setItem` 保存书签和回执，浏览器清理数据后无法找回，回执会随使用增长。接入多人服务时应在服务端将访问检查、操作去重、业务版本比较、对象更新和回执持久化放入同一事务。核对接口同样校验权限，按原操作查历史结果，并制定记录保留策略。

| 测试 | 预期证据 |
| --- | --- |
| 无模型启动、反复加载和卸载 | 能运行本地计算，清单没有重复项，卸载后手动功能正常 |
| 只读、拒绝、越界参数 | 不产生业务写入，旧值和版本保留 |
| 查询后人工修改，助手再提交旧版本 | 版本冲突可解释，无覆盖 |
| 成功后断线、刷新、再次核对 | 唯一一次提交，查询回执不会再写 |
| 卸载后再核对 | 提示恢复对应的扩展，版本和权限不匹配时不冒用新工具 |
| 只说成功却没有调用 | 检查 `capabilities()`、模型实际收到的工具、`results`、`operationSummary` 和业务记录，分别定位装配、模型选择或业务执行问题 |

完整源码中，`npm run test:guides` 使用本地可控模型响应和真实浏览器来复现关键路径。真实模型的选择质量需另测。更多边界见 [架构与数据流](./ARCHITECTURE.md)、[接口说明](./SDK.md) 和 [AI 接入说明](./AI-INTEGRATION.md)。
