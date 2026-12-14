# Agent Workbench 验收说明

基线 0.11.0，适用独立工作台、无界面 SDK 和随附的原生 HTML 示例。业务扩展自有的测试和模型数据由各自的项目管理。

## 干净检出

使用 Node.js 24、Go 1.27、Playwright Chromium 和支持 sh 的本地环境。

```sh
npm ci
npm run build
sh tools/launcher.sh
npx playwright install chromium
npm run test:release -- --go
npm run bundle
npm run bundle:sdk
```

环境变量 CHROME 可以指定本机 Chromium 文件路径。GO 可指定 Go 程序绝对路径。传入 WB_PREVIOUS 指向旧工作台解压目录，可以增加跨版本升级检查。将新包解压到独立目录并把 WB_HOME 指向该目录，再运行发布测试可同时验证完整性清单。

## 验收条件

- 工具结果和调用编号一一对应。可确定的未写入返回失败结果。已派发但结果不明的写入必须保留待核实状态，不能因为宿主空闲、连接中断或时间流逝而自动放行。
- 接入方须在写入事务中保留可查询的回执，拒绝同一个操作编号搭配不同参数。成功回执被重复查询不会再次写入。核对只读取原操作的证据。
- 不受信的工具结果不能越权改变宿主状态。扩展卸载、工具撤销、重放与授权拒绝必须独立覆盖。会话、文件、快照和网络许可按 SDK 契约隔离。
- 只用原生 HTML 即可运行 SDK 例子，构建阶段检查 SDK 产物没有引入界面依赖。浏览器验证实际执行 ARM64 来宾和 AgentC，检查终端、TinyCC、文件恢复、快照及网络路由。
- 版本发布需验证 Windows 启动器格式、脚本换行和 Linux 启动链。跨平台构建不代替 Windows 实机验收。

默认检查使用本地回放模型。在获得模型服务的使用授权后，可经进程环境配置 MODEL_BASE 和 MODEL_ID，执行 `npm run test:release -- --live`。私有凭据、日志、真实会话和模型输出不得加入仓库。
