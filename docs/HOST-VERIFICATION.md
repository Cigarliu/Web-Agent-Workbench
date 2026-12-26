# Workbench 0.15.0 宿主核验预览

这个分支沿用 0.15.0 的运行时和快照标识。默认界面照常流式显示。只有创建 SDK 实例时显式传入 `verifyAnswer`，该实例才会等宿主核验后发布整轮回答。

适合启用核验的场景包括统计结果、带版本号的数据和有回执的业务操作。宿主必须有独立证据，能明确判断回答是否符合要求。一般闲聊可以继续使用默认实例。SDK 本身不会判断事实，也不会请求第二个模型。

## 一个可复现的例子

假设应用只允许回答一行 `COUNT=数字`，并已注册只读工具 `count_load`。工具按当前用户的权限返回 `{ count: 2 }`。宿主逐项核对本轮工具结果、调用编号和完整正文。即便数字正确，带有其他段落、卡片或文件的答案也不符合这个例子的约束。

```js
const agent = await createAgent({
  applicationId: 'checked-count',
  model,
  tools: [countTool],
  verificationTimeoutMs: 5000,
  verifyAnswer(c, signal) {
    signal.throwIfAborted()
    if (c.parts.length !== 1 || c.parts[0].kind !== 'text') return false
    if (c.results.length !== 1 || c.steps.length !== 1) return false
    const [result] = c.results
    const [step] = c.steps
    if (!result.ok || result.name !== 'count_load' || result.state !== 'succeeded') return false
    if (result.runId !== c.runId || !step.ok || step.id !== result.toolCallId) return false
    if (c.operationSummary.status !== 'succeeded') return false
    const count = result.modelContent?.count
    return Number.isSafeInteger(count) && count >= 0 && c.text === 'COUNT=' + count
  },
})
```

多租户业务还需核对数据所属用户、查询范围和版本。数据有时效要求时，核验器可以用当前登录凭据只读复查，并向请求传递 `signal`。不得把整份候选、回执或用户密钥发送到公共模型或日志。宿主回调是受信代码，建议只做只读操作。

## 发布顺序

1. AgentC 负责推理、选择工具和结束本轮。宿主照常在工具执行前校验参数和授权。工具写入继续走原有回执流程。
2. SDK 将正文、报告、文件引用和原生步骤留在当轮内存里。界面能看到开始事件和宿主工具的审计结果。此时读取 `getState()` 或调用 `flush()` 都不会拿到待审正文。
3. 原生轮次正常完成后，SDK 发出 `verification-started`。核验器收到独立副本，包括作用域、会话、轮次、意图、能力版本、原始输入、附件路径、正文、全部展示项、步骤和宿主操作摘要。步骤和回执可能含敏感内容。
4. 只接受布尔值 `true`。通过后一次性发布原稿并采用匹配的原生上下文。修改副本不会改写历史。失败时重置本轮运行环境，恢复上次通过的原生上下文。用户输入、错误记录和工具回执继续留在宿主会话。
5. 界面按 `settled.message` 或 `getState()` 渲染。核验模式不发原始 `agent` 或 `part` 增量，不在通过后补播原始事件。手动 `compact()` 属于上下文维护，跳过回答核验。

| 结果 | 从哪里读取 | 处理 |
| --- | --- | --- |
| `approved` | 返回值的 `verification.status` | 展示一次原稿，另行检查操作摘要 |
| `rejected` | `TurnError.messageRecord.verification.status` | 未放行，保留回执 |
| `error` | 同上 | 检查核验器和输入，异常原文不对外透传 |
| `timeout` | 同上 | 核对宿主响应和回执，迟到的结果无效 |
| `cancelled` | `AbortError.messageRecord.verification.status` | 核验期间停止，未发布原稿 |

未进入核验阶段时可能没有 `verification`。计时由 `verification.elapsedMs` 给出，主动取消时可缺省。默认限时 15000 毫秒，范围为 1 到 2147483647 的整数，仅覆盖核验。同步代码占用主线程时计时器不能强制打断它，返回时仍会检查是否超时。耗时工作应放在可取消的异步任务中。

## 需要单独控制的边界

- **写入和展示分开处理。** 核验发生在工具执行之后。写入前的权限、版本、确认与事务幂等由宿主控制。拒绝回答不会撤销写入，也不会自动重试。结果为 `pending` 时先核对原操作。对相同意图手动 `retry()` 时，已提交且参数与版本一致的宿主写入可以复用回执。另发 `send()` 会产生新意图。
- **核验只控制回答发布。** `tool-result`、操作记录、工作区实际文件、终端、网络及外部 MCP 的副作用仍遵循原有规则。不要将未经检查的回执、工具输出或文件内容直接拼入面向用户的答案。不要把核验器当权限隔离层。
- **交互界面。** `present` 和文件预览暂存为 `staged`。仍可调用受信的 `validateReport`，不在核验前调用 `confirmReport`。核验时拒绝工具直接创建、更新或删除实时 A2UI 界面，返回 `UI_VERIFICATION`。采用交互界面的产品需在通过后由宿主发布或沿用默认模式。
- **观测。** 以 `runId` 关联开始、工具结果、核验和结束事件。工具步骤中 `id` 对应 `toolCallId`，`time` 为原生耗时。已匹配的宿主工具步骤可带 `mcpRequestId`，其有效范围仅限该次 MCP 连接。请用 `operationId` 核对写入。指标只记录状态、数量和耗时。

## 基础库决策

本次冻结 AgentC、定制 Alpine、Unkernel WASM 和 RPC v1。Workbench 只增加可选的发布检查与调用关联保护。保持单一 AgentC 循环，业务规则、模型评测和回执判断放在宿主。

| 项目 | 已验证的行为 | 允许继续修改基础库之前应满足的条件 |
| --- | --- | --- |
| 跨通道标识 | 原生 RPC 有工具调用 ID。当前托管 MCP 的 `tools/call` 只带工具名和参数。SDK 在串行执行下按工具名和规范化参数匹配，发现歧义后停止当轮新的 SDK 宿主工具派发，返回 `messageRecord.errorCode = AMBIGUOUS_CALL`。 | 确有并行同参需求时，先为托管 MCP 协商可选能力，再用双方约定的命名空间元数据传递原生 ID。覆盖新旧端、乱序、重复编号、取消、无标识降级和回执重放。 |
| 运行中补充指令 | 当前 RPC 在忙时接收的后续提示进入下一轮，有两个独立的结束事件。Workbench 保留忙态保护。 | 如确需修改本轮计划，先定义安全接纳点、目标轮次、已接纳与已生效的区别、过期和取消语义。验证写入过程中不会中断提交或自动重做，再评估暴露原生能力。 |

上述扩展均为待评估的协议设计。仅凭匹配工具名、参数和到达顺序无法可靠识别所有并行同参调用。若在工具执行后才观察到冲突，已发生的副作用仍需按回执核实。

## 独立验证

在完整工程安装依赖、Chromium 和 Go 启动器后运行以下命令。可设置 `WB_HOME` 指向独立 SDK 解压目录。设置 `WB_EVAL_OUT` 可以保存不含正文、原始参数或回执的 JSON 指标。

```sh
npm ci
npx playwright install --with-deps chromium
npm run build
sh tools/launcher.sh
node --test tests/verification.test.mjs tests/guard-dispatch.test.mjs
node tests/verification-bench.mjs
npm run eval:host
npm run test:release -- --go
```

`verification-bench.mjs` 在 Node 中测量创建取消控制器、复制候选、应用本地布尔规则和处理裁决的耗时。每组先预热 30 次，再取 300 次的中位数与 P95。结果不含模型、网络、虚拟机和业务接口耗时。

`eval:host` 用本机固定 SSE 响应，实际运行 Chromium、便携启动器、Linux 来宾中的 AgentC、托管 MCP 和浏览器存储。对照组和核验组接收同一条错误回答。测试还覆盖正确放行、同一消息中两次相同工具调用、报告、异常、超时、停止、重载、手动重试以及回执丢失。该评测衡量宿主行为，无法估计生产模型的事实错误率。

原生协议基线由单独的 `AgentC stdio compatibility` 工作流检查，固定源码提交为 `934e4c4c39ea9f66ca5cea5be7ce7231cf38a064`。打包测试将发布物里的三个运行时文件与 Workbench 提交 `007b62b5e44975f3edc58774f03e22e1e73b7fac` 比较，并从同源 0.15.0 测试会话与快照恢复。
