# Agent Workbench SDK 0.14.0 · 交互界面

需要用户点选、填写、调整或观察实时结果时，可以把界面嵌入对话、侧栏、浮层或原有页面。应用先提供位置和可信组件，模型通过工具组合界面。浏览器 SDK 保存已发布的内容并处理交互。普通文字、文件和图表仍可各自使用。

## 两个最快的验证方法

- 启动解压包，访问启动器地址下的 `/interactive.html`。改小册子标题，把数量调到 130，取消加厚，点击松绿。另一块区域应改成绿色封面，显示 520 元。刷新保留已应用的选择。这个例子完全在本地执行，演示宿主自定义组件、两个挂载位置和本地回调。
- 在完整版首页连接支持工具的模型，输入「帮我挑周末读书会的时间，给我周六上午、周日下午两个能点的选项，我选完后再显示结果」。观察工具记录，点一次选项，再检查新的回复。模型可以自主决定是否使用这些工具。要测试指定工具时可在消息中直接要求使用 `ui_create` 和 `ui_update`。

## 普通 HTML 接入

将以下两个文件放到解压包的 `site` 下。部署保留 `sdk/` 与 `runtime/`，使用同源模块和 [SDK 的隔离头](./SDK.md)。使用独立的 `applicationId`，避免与其他产品共用存储。这个示例手动发布第一张卡片，不连接模型。

```html
<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<title>时段选择</title>
<main id="panel"></main>
<p id="result" role="status"></p>
<script type="module" src="./choose.js"></script>
</html>
```

```js
import { createAgent } from './sdk/index.js'
import { a2ui } from './sdk/ui/index.js'

const agent = await createAgent({
  applicationId: 'reader-events',
  extensions: [a2ui({
    slots: ['panel'],
    onAction({ context }) {
      document.querySelector('#result').textContent = '你选择了' + context.time
    }
  })]
})
const binding = agent.ui.mount({ panel: '#panel' })
const previous = agent.ui.inspect('times')
if (!previous || previous.submitted) {
  const choice = (id, label) => ({
    id, component: 'Button', label,
    action: { event: { name: 'select', context: { time: label } } }
  })
  agent.ui.publish({
    surfaceId: 'times', revision: previous?.revision, title: '你什么时候有空？',
    components: [
      { id: 'root', component: 'Row', children: ['sat', 'sun'] },
      choice('sat', '周六上午'), choice('sun', '周日下午')
    ]
  })
  await agent.commit()
}
// 单页应用卸载这个视图时调用 binding.dispose()
// 产品释放工作区时调用 await agent.dispose()
```

### 把点击交回模型

创建扩展时不提供 `onAction` 即可。以下是上面脚本的另一种启动方式。传入的 `model` 来自产品的运行时配置。绑定容器后再发送第一条消息。

```js
async function start(model) {
  const agent = await createAgent({
    applicationId: 'event-planner', model,
    extensions: [a2ui({ slots: ['panel', 'workspace'] })]
  })
  const binding = agent.ui.mount({ panel: '#panel', workspace: '#workspace' })
  agent.onEvent(event => {
    if (event.type === 'settled') {
      document.querySelector('#result').textContent = event.message.text
    }
  })
  await agent.send('我想办个读书会，给我两个可直接点选的时间。')
  return { agent, binding }
}
```

在 HTML 中补一个 `<div id="workspace"></div>`。`start` 使用第一段脚本的两个 import。单个页面可以只订阅事件，也可以把 `agent.getState().session.messages` 按消息顺序渲染。对于其中的 `surface` 片段，使用 `agent.ui.attach(dom, part)` 让交互内容出现在原回复处。全局挂载与逐条挂载二选一，避免同一张卡片出现两次。移除宿主节点前调用返回对象的 `dispose()`。

## 数据和权限

```mermaid
flowchart TD
  A["模型选择工具"] --> B{"输出类型"}
  B -->|静态| R["报告或 Markdown"]
  B -->|交互| C["校验组件、版本与绑定"]
  C -->|错误| A
  C -->|通过| D["保存已发布版本并渲染"]
  D --> E["用户提交"]
  E --> F{"校验来源和授权"}
  F -->|拒绝或过期| G["不交付事件"]
  F -->|默认| H["单独的用户输入"]
  F -->|宿主接管| I["本地回调"]
  H --> A
  A -->|业务操作| J["业务工具的授权和回执"]
```

- 交互仅表达意图。点「确认」不授予文件、业务写入或网络权限。业务工具仍应验证用户、对象、版本和操作，按 [扩展指南](./EXTENSION-GUIDE.md) 提供幂等键、回执与核对。模型无法给自己安装 React 组件或执行自定义脚本。
- `authorize(event, signal)` 可异步判断，只有显式返回 true 才接受。拒绝后可重选。授权等待中切换会话、撤下宿主、更新原界面或释放绑定，会使该次提交失效。异步回调应监听 `signal`。
- `onAction(event, signal)` 接管交付后不会再自动发给模型。回调前先保存消费记录。回调报错时不要假定外部操作没有发生，核对后再发布新版本。缺省交付会独立发起一轮请求，不动输入框草稿和待发附件。正常重试仍走 SDK 的相同意图机制。
- `event` 含 `sessionId`、`surfaceId`、`revision`、`sourceComponentId`、`name`、`label` 和 `context`。绑定字段按按钮声明解析。发布的规格和数据可被 `ui_inspect` 读取。热加载无关的业务工具或技能会保留正在填写的字段。未提交的输入只存在于当前渲染器，刷新、切换会话或重建界面时会丢弃。不要把密钥、后台票据或隐私数据放进规格。宿主专有数据另行保存在应用中。
- 同版本一次提交。运行中、已提交、被更新、已撤销或来自快照副本的控件不可再次提交。模型生成的交互在该轮完成后开放，新的助手轮次会让旧轮按钮转为历史记录。宿主直接发布的控件按其自身版本管理。持久化的是规格、修订号和提交状态。处理函数、React 实例和 DOM 节点不进快照。

## 工具和 SDK 对照

模型侧名称由 Workbench MCP 自动加上 `mcp__wb__` 前缀。扩展卸载后工具、提示和组件目录随之撤销。`a2ui({ prompt:false })` 可关闭内置提示。页面挂载位置由宿主提供，省略时仅有 `conversation`。

| 工具 | SDK | 语义 |
| --- | --- | --- |
| `ui_catalog` | `agent.capabilities().ui` | 列出组件、用法、版本、挂载位置和交付路径 |
| `ui_create` | `agent.ui.publish(input)` | 新建，需要 surfaceId、title 和 components。可选 slot、data |
| `ui_inspect` | `agent.ui.list()` 或 `inspect(id)` | 读取当前对话的摘要或已发布规格 |
| `ui_update` | `publish({surfaceId, revision, ...patch})` | 按 id 替换给出的完整组件，合并顶层 data。replace 为 true 时重建组件和数据 |
| `ui_remove` | `agent.ui.remove(id, revision)` | 移除指定版本，旧点击失效 |

发布返回 `{surfaceId, slot, title, revision, state}`，state 为 published 或 removed。published 表示已进入会话，并不保证用户看到内容，更不代表业务已完成。订阅 `surface` 事件获得增删改摘要，`part` 接收模型发布的消息片段，`ui-action` 接收已受理的用户输入。宿主直接发布后，需等待落盘时用 `await agent.commit()`。

## 组件约定

使用官方 `@a2ui/web_core` 的 Catalog、MessageProcessor、Surface 和 `@a2ui/react`。Workbench 用受限目录生成 A2UI 1.0 的 createSurface、updateDataModel、updateComponents 消息。更新先按版本合并，再用同一个目录预检整棵树。删除由宿主撤销并销毁处理器。当前入口不接受外部任意协议流、远程目录、可执行函数或任意 HTML。

| 组件 | 必填属性和部分可选项 |
| --- | --- |
| Column、Row、Card | children 为有序子组件 id 数组 |
| Text | text 为字符串或绑定路径 |
| Metric | label、value，可选 note |
| Table | columns、rows，每行与列数一致 |
| Chart | spec 为带内联数据的 Vega-Lite 描述，沿用相同的绘图校验 |
| TextField、CheckBox | label 和 value，分别绑定字符串或布尔值 |
| Slider | label、value、min、max，可选正数 step |
| Button | label、action.event.name，可选 action.event.context 和 variant |

```js
const form = {
  surfaceId: 'count', title: '到场人数', data: { n: 5 },
  components: [
    { id: 'root', component: 'Column', children: ['size', 'go'] },
    { id: 'size', component: 'Slider', label: '人数', min: 1, max: 10, value: { '@path': '/n' } },
    { id: 'go', component: 'Button', label: '继续',
      action: { event: { name: 'choose', context: { count: { '@path': '/n' } } } } }
  ]
}
const receipt = agent.ui.publish(form)
agent.ui.publish({ surfaceId: 'count', revision: receipt.revision, data: { n: 8 } })
```

组件 id 以英文字母开头，最多 64 个字符，其余字符用英文字母、数字或下划线。入口 id 为 root。每个组件恰好出现一次，不得有孤立节点和循环。每个界面最多 100 个组件、深度 12、512 KiB。每个会话最多 128 个活动界面、合计 4 MiB。移除会释放名额。这些是存储和渲染上限。没有新增模型工具调用次数限制。

## 注入自己的业务组件

```js
import { defineComponent, React, z } from './sdk/ui/index.js'

const badge = defineComponent({
  name: 'IssueBadge',
  usage: 'label: short issue label, count: non-negative number',
  schema: z.object({ label: z.string().max(64), count: z.number().min(0) }),
  render: ({props}) => React.createElement('strong', null, props.label + ' · ' + props.count)
})
const extension = await agent.mount({
  id: 'issues', version: '1', requires: { a2ui: '*' },
  ui: { components: [badge] }
})
// 可与 tools、skills、mcp 和 prompts 放在同一个扩展中。
await extension.dispose()
```

依赖图在生效前整体校验。组件名称不能重复。卸载先移除依赖方，再卸载 a2ui。组件语义变化要升级业务扩展版本。相同名称但不同版本的组件不会接管旧界面。自定义渲染器属于受信任的应用代码，仍应把参数视为不可信数据。完整例子见 `site/interactive.js`。

### 版本与迁移

- `site/sdk/index.js` 可独立运行。只有导入 `site/sdk/ui/index.js` 才加载可选界面和 React。完整 Web 工作台默认装配。请完整复制 `site/sdk/`，共享入口和分块文件需保持相对路径。
- 源码和锁文件统一使用 `zod@3.25.76`。基座、组件、报告和 A2UI 共用同一实例。组件请从适配器导入 `z`。MCP SDK 另用该发行包自带的 v4 兼容入口校验协议。不要将不同代的 schema 拼接在同一对象中。构建和浏览器测试分别检查重复打包和实例一致性。
- `present` 的模型输入没有变化。新 `part.spec` 和 `validateReport` 接收 `{title,source?,blocks}`。读取新旧记录请统一调用 `readReport(part.spec)`，旧的 elements 结构只用于读取。原生 HTML 可用 `mountReport(container, part.spec)`，返回可释放的绑定。图表引擎仍是 Vega-Lite，按需加载。
- 版本冲突收到 `UI_STALE` 后先读最新状态。`INVALID_SURFACE` 时核对入口、id、绑定字段和组件目录。`UI_UNAVAILABLE` 时检查扩展装配。恢复旧版完整工作台快照若遇到 `CAPABILITY_DRIFT`，请先核对新增交互工具和提示，再决定是否按当前能力恢复。普通会话不需要执行快照迁移。
