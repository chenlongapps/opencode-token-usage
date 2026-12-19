# OpenCode 2 源码发布验证（2026-12-15）

## 当前方案

`npm pack` 直接收录 `src/` 下的 21 个 TS 和 8 个 TSX 文件，包含价格快照。OpenCode 通过包名与 `exports` 加载服务端和 TUI，工作目录和安装包共用相同入口。插件不再直接依赖 Babel 或 Solid 编译预设，OpenTUI 仍会间接引入它们。独立 Node 22 无法直接加载依赖目录中的 TS，冒烟工具只在测试进程注册 `tsx`。

本地完整验证结果见[验证记录](verification.md)。最低支持版本选为 2.5.0。下方保留旧方案的测量数据，以便区分各次验证的归档。

## 历史实验

基线为 `06cd0b3`，两种包均为 `@chenlongapps/opencode-token-usage@0.5.42`。本地 macOS arm64、Node 22.23.2、npm 10.9.8。未触发远程 CI 或发布。

## 旧宿主的 TSX 限制

[插件文档](https://opencode.ai/v2/docs/build/plugins/)说明了多入口包的解析方式。[参考插件](https://github.com/chenlongapps/opencode-change-history/blob/aa456713a81bd16f7d74e43eb3a3c4b262418a61/package.json)只导出 TUI。Token Usage 的服务端还要注册上下文 Hook、存储清理、时间校准与分类估算 RPC。

- 旧包用 tsc 生成 JS、JSX 和声明文件，再由 Babel 对所有 JSX 应用 Solid universal 转换。根文件负责旧版目录加载。
- [2.0.28 的 Host.resolve](https://github.com/anomalyco/opencode/blob/v2.0.28/packages/plugin/src/host.ts) 对已命名包按子路径解析，服务端先看 server，再看根导出，TUI 看 tui。未提供包名的目录按根文件解析。2.1.4 行为相同。[2.2.7](https://github.com/anomalyco/opencode/blob/v2.2.7/packages/plugin/src/host.ts) 到此次实测的 2.5.1 支持按目录的 name 和 exports 解析。
- [Bun 源码扫描](https://github.com/anomalyco/opencode/blob/v2.3.0/packages/plugin/src/source.bun.ts)用于依赖跟踪，实际加载交由宿主。[TUI 启动代码](https://github.com/anomalyco/opencode/blob/v2.3.0/packages/tui/src/plugin/runtime-plugin-support.bun.ts)注册 OpenTUI 运行时支持。当时项目使用的 @opentui/solid 0.8.4 的 scripts/solid-plugin.js 明确排除 node_modules。仅证明工作目录中的 TSX 可以运行，无法推断安装后的行为。
- 纯源码对照包导出 src/index.ts 和 src/tui.tsx，根文件转发到相同源文件。2.0.28 和 2.3.0 服务端激活，TUI 均报告 `Cannot find package 'react' imported from …/src/tui.tsx`，侧边栏超时。2.5.1 完整 smoke 通过。当时为兼容旧宿主保留了 TSX 转换。

## 历史混合包

`npm pack` 的 prepack 清理 dist，复制 21 个 TS 文件，再将 8 个 TSX 分别去类型、按 Solid universal 转为 JS。对照归档确认全部 TS 与源码相同，所有 UI JS 与旧包逐字节相同。价格快照随包发布，没有新增动态导入、安装脚本、网络请求或运行时依赖。相对 .js 导入由宿主解析到同名 TS 或已转换的 JS。保留 @babel/core、babel-preset-solid 和 TypeScript。重新计算 lockfile 后无差异。

包面向 OpenCode。独立 Node 22 不支持直接导入 node_modules 中的 TS，外部 TS 使用方也不再获得独立的 TUI 声明文件。smoke 仅在自身 Node 进程用开发依赖 tsx 读取已安装模块，宿主独立运行。CI 仍按[发布指南](releasing.md)复用同一份归档。

| 本地测量 | 旧包 | 混合包 |
| --- | ---: | ---: |
| 压缩字节 | 159,907 | 152,799 |
| 解包字节 | 707,232 | 652,258 |
| 文件 | 67 | 38 |
| 直接运行 / peer / 开发依赖 | 1 / 3 / 16 | 1 / 3 / 16 |
| npm 隔离安装包数（含插件） | 374 | 374 |
| 准备与打包 | 3.812 s | 1.169 s |
| lint、typecheck、单测、准备与打包 | 24.183 s | 17.350 s |
| 服务端启动至插件 active | 476 ms | 440 ms |
| 启动远程 TUI 至首屏显示统计 | 1,367 ms | 1,371 ms |

准备与打包按 CI 的显式准备加 npm pack --ignore-scripts 计时。全流程为单次本地对照，不含 npm ci、矩阵、网络和调度，单测本身有波动。加载数据为 2.0.28 各三次中位数，包含进程启动及轮询，不能推断插件自身耗时有显著变化。同一隔离安装目录先装旧包，再以同版新包替换，确认旧入口消失；卸载、重装后重启服务端和 TUI，验证激活、侧边栏与 clock RPC。

## 历史混合包集成验证

完整矩阵共用本地 npm pack 归档，SHA-256 为 `76bcc2e94c4b89744a11ac9536c91fa74f1c3dfda24ff57dbebb77d65bea5f30`。直接打包与显式准备后禁用脚本打包的字节相同。服务端与 TUI 分进程，经回环 HTTP 连接，使用本地模拟提供商。覆盖用量、上下文、服务端捕获与存储清理、RPC、费用回退、TPS、TTFT、Run Time、子代理、模型切换、弹窗、窄屏、分叉、Undo / Redo 的 stage / clear API 和已完成压缩。未模拟跨机器网络，未调用付费模型。

| 通道 | OpenCode | 完整 smoke |
| --- | --- | --- |
| 固定 | 2.0.28、2.1.4、2.2.7、2.3.0 | 全部通过 |
| npm 最近三个稳定版 | 2.4.6、2.5.0、2.5.1 | 全部通过 |
| 额外探测 | 2.0.9、2.0.14 | 新旧包均在空子会话摘要处超时 |

额外探测的两个版本均已激活服务端、渲染主侧边栏并打开详情弹窗。子会话终端画面仍显示完整侧边栏，未出现预期的单行摘要。基线包使用旧脚本独立复现，后续项目未执行，不能将这两个版本列为完整通过。未改动最低版本、门禁或断言。当前 smoke 另外在 2.0.28 对旧 JS 与声明文件包完成了历史重测。

初版混合包并发测试中 2.3.0 的 BURST 跨度为 130 ms，触发原有小于 100 ms 断言。最终包错峰复测为 25 ms，保留原阈值。两种包的 lint、类型检查及 329 项单测均通过，无跳过。actionlint 1.7.12 仍提示既有的 concurrency.queue 字段。Node 22 的 OpenTUI 引擎警告仍在。

另用临时 Git 仓库模拟 PR，执行 packForCI 和 verifyTarball，核对写入 gitHead 的归档、版本及 SHA-512 清单。使用该 CI 归档在 2.3.0 完整复测通过。该归档包含临时提交标识，与上方普通 npm pack 归档分开记录。未实际验证 GitHub runner、npm OIDC、Provenance 或跨机器连接。
