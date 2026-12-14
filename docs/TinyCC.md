# 在浏览器里使用 TinyCC

Agent Workbench 的标准 Linux 镜像内置 TinyCC。完整工作台和纯 HTML 示例通过相同的浏览器 SDK 调用。无需安装编译器，模型也可以像普通终端用户一样自行用 C 编写小程序。

## 两分钟体验

1. Windows x64 解压整个包，双击 start.cmd。Linux x64 用 start.sh。默认打开[本机工作台](http://127.0.0.1:8796/)。建议用同一浏览器和地址复测持久化。
2. 在新对话下点 **试跑 TinyCC**。示例在当前会话创建唯一子目录，将 examples/scan.c 写入其中，编译成 scan，用 QuickJS 生成 512 KiB 的固定样本。两个查询会实际执行，结果应分别为 34944 和 33592。
3. 在右侧预览中复制以 cd 开头的那行。打开终端，运行该命令，接着执行下列命令。第一行应打印 31096，第二行应打印 34944。

```sh
./scan pairs.bin 42
tcc -run scan.c pairs.bin 17
```

刷新后打开原对话，终端将回到 /workspace。进入刚才的目录就能重新使用 scan。二进制文件由 Linux 来宾执行，Windows 宿主无需 ARM 设备。清除站点数据会一同清除在这里生成的程序。请下载重要源码、测试输入和结果。

## 让助手自己尝试

配置好支持工具调用的模型，新建对话，试着输入以下需求。

> 用 TinyCC 在当前工作区写个小工具，读一个每行一个整数的文件，输出最大值、最小值和总和。自己准备一组有正数和负数的样本，编译，运行，并用另一种办法核对。保留源代码、可执行文件和样本，告诉我下次怎么使用。

这是供你体验的指令。模型自由决定使用哪些工具。本版只在可编辑的提示词模块中声明 TinyCC，通用工具循环没有为编译、修正或结束增加分支。首页按钮运行的是自带示例，与模型自主完成上述任务分开验证。

## 选用和复用

- 简单筛选、联表、排序和分组优先使用 sqlite3 与合适的索引。JSON 处理可直接使用 jq。
- 探索文件可组合 file、hexdump、QuickJS 和 DataView。先核对字节序、记录长度和缺失值。格式不明时不要猜测关键字段。
- 明确的数据格式需要反复扫描时，可将经样本校验的解析逻辑保存为独立 C 命令。对长度、范围、短读和退出码做校验。编译后先用小样本与第二种实现对照。
- 普通会话保存工作区文件和可执行权限。手动快照可将程序与运行现场恢复到独立的副本。没有自动安装、跨对话索引、对外发布或自动运行第三方二进制的功能。不要执行陌生来源的程序。命令可使用当前会话已获授权的网络和文件权限。
- 后续若增加技能管理，可以用说明文档、源码、输入输出约定、样例和测试组成一个版本。ELF 作为构建缓存，按源码、工具链和目标 ABI 匹配。允许用户显式启用、停用和回退，按需查找。编译成功本身不等于可对外使用。

## 构建说明

仅重建根文件系统时需要 0.7.0 基础镜像和已签名 APK。详见 [构建说明](ARCHITECTURE.md)。运行和构建 Web 应用时直接使用随包提供的 0.9.0 镜像。

```sh
sh tools/build-image.sh /path/to/0.7.0/alpine.erofs /path/to/apks /path/to/new.erofs
node tests/tiny.mjs
node tests/scan-bench.mjs
```

所需工具为 GNU tar、Node、erofs-utils 1.8.6 和 apk-tools。tests 脚本需在安装开发依赖后运行，并提供 CHROME 或 Playwright 的 Chromium。基准脚本可通过环境变量 ROWS=262144 切换大样本。

- 输入包名称和 SHA-256 在 tools/image-additions.sha256 中，来源为 Alpine 3.24 ARM64 的 [community](https://dl-cdn.alpinelinux.org/alpine/v3.24/community/aarch64/) 与 [main](https://dl-cdn.alpinelinux.org/alpine/v3.24/main/aarch64/)。本次构建前已用 Alpine 公钥验证这些包。
- TinyCC 0.9.27_git20250619-r1 采用 LGPL-2.1-or-later。[对应上游源码 5fad6dc](https://dev.alpinelinux.org/archive/tcc/tcc-5fad6dc4a3cdb7c9094129a4c76e5d2599e94414.tar.gz) 由 Alpine 归档。notices/tinycc 包含构建配方 tcc-APKBUILD、配置模板、LGPL 原文及 musl 的版权信息。源码包与模板已按配方末尾的 SHA-512 核对。日常使用无需下载源码包。
- musl-dev 1.2.6-r3 只选取动态链接所需的头文件、启动文件、链接入口和少量兼容库。未装完整 libc.a、GCC、C++ 或 SQLite 开发包。目标为 Linux AArch64 musl。该程序经 Unkernel 在浏览器中执行，不能按物理 ARM64 的性能估算。
- tcc 与 tcc-libs 是 38 个已安装包中的两项。开发包只提取列在构建脚本中的必要文件。可用 apk info -e tcc、command -v tcc 和实际编译确认。
