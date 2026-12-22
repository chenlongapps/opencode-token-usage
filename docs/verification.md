# 纯源码包与宿主兼容性验证

当前包直接导出 `src/index.ts` 和 `src/tui.tsx`，无根转发文件、编译步骤或中间输出目录。支持范围从 OpenCode 2.5.0 起，固定检查为 2.5.0、2.5.1 和 2.6.4。开发依赖 OpenTUI Core 和 Solid 为 0.9.18，SDK 仍为 2.3.0。以下旧版构建命令、兼容矩阵及测试结果只适用于各自当时的包。

## 缓存指标命名与文档（2026-12-22）

本地 macOS arm64，Node.js 22.23.2、npm 10.9.8。lint、typecheck 及 330 项单测通过。`npm run test:smoke` 使用 PATH 中的 OpenCode 2.6.7 通过全部 26 条检查；该版本不在当前 SDK 的固定验证组内，按既有策略先告警再执行实际检查。新增断言核对侧边栏 `Overall Cache Rate` 与数值在同一行。侧边栏宽度为 42 列（内容 37 列），标签与数值不会换行、截断或错位；`/token-usage` 的 Last Request 保留 `Cache Rate`，Session 与侧边栏使用 `Overall Cache Rate`。未重跑 2.5.0／2.5.1／2.6.4 固定矩阵，未运行远程 CI，未发布 npm。

## OpenTUI 0.9.18 与固定宿主（2026-12-20）

本地 macOS arm64，Node.js 22.23.2、npm 10.9.8。通过 `npm ci`、lint、typecheck、330 项单测及 `npm pack`。三个独立的 npm 宿主二进制均通过版本探测，分别使用隔离的安装目录、XDG、服务端、PTY 和本地模拟提供商执行完整 `npm run test:smoke`。

| OpenCode | 完整冒烟 | 本地诊断目录 |
| --- | --- | --- |
| 2.5.0（最低） | 通过，26 条 PASS | `token-usage-smoke-avD8zT` |
| 2.5.1 | 通过，26 条 PASS | `token-usage-smoke-3L0IEq` |
| 2.6.4 | 通过，26 条 PASS | `token-usage-smoke-XkwX6P` |

三次通过 `SMOKE_PACKAGE` 复用同一个 `chenlongapps-opencode-token-usage-0.5.52.tgz`。重新计算的 SHA-512、npm 打包结果及三个安装锁文件的 integrity 一致。此记录在测试后补写，重新打包会改变包含本文的制品。

```text
sha512-UJRiIwR8sreefxllCrljqRhBBK7mzNyyPbjXBlHiF6c+W1oyKkZlPNMXpRwskP6x+KpifuT/tut3bsvwKLg2/w==
```

- 开发树与三个安装树的 `npm ls --all` 均通过。开发树的 `@opencode/theme@2.3.0` 精确依赖私有的 Core 0.8.4，未强制覆盖。三个隔离安装均只有一套 Core／Solid 0.9.18，配合 solid-js 1.9.21（开发版固定 1.9.16）。这些是 npm 安装结果，宿主自行提供 TUI 运行时。Core 仍要求 Node >=26.4.0，Node 22 安装有 `EBADENGINE`。
- 真实宿主覆盖 TSX 加载、侧边栏刷新、详情及子代理弹窗、多种终端宽度、上下文、费用、TPS、TTFT、Run Time、分叉和压缩。抽查默认主题 ANSI 标题颜色一致。冒烟配置关闭宿主动画，180ms 滚动、无帧 API 时直接显示、卸载时停止帧及监听器清理由单测和源码检查覆盖。未逐帧比对动画、动态切换主题、拖动终端尺寸或在宿主内热卸载插件。
- 本次 npm 矩阵解析得到 2.6.2、2.6.3、2.6.4，去重后 2.6.4 仅在固定组执行。另用模拟状态核对固定与动态失败报告。未运行 2.6.2／2.6.3 冒烟、远程 CI、真实 Issue 创建或发布。

## 此前的双宿主验证（2026-12-15，OpenTUI 0.8.4）

本地 macOS arm64、Node 22.23.2、npm 10.9.8 下 lint、typecheck 及 329 项单测通过。2.5.0（`token-usage-smoke-jjoUUA`）和 2.5.1（`token-usage-smoke-FzTqAz`）分别以 npm 打包并隔离安装，完整冒烟均通过。测试使用独立服务端、终端和本地模拟提供商，覆盖侧边栏、详情弹窗、子代理、上下文、计价、性能指标、分叉和压缩。未运行远程 CI 或发布。Node 22 安装时仍有 OpenTUI 引擎警告。

# 历史对照实验（2026-12-15）

对照包将两个入口直接指向 `src/index.ts`、`src/tui.tsx`，保留根转发文件。隔离安装到 `node_modules` 后，2.0.28 和 2.3.0 的服务端激活成功，但 TUI 日志出现 `Cannot find package 'react' imported from …/src/tui.tsx`，空侧边栏超时。2.5.1 能渲染该包。SDK 对应的 OpenTUI 0.8.4 在 `scripts/solid-plugin.js` 中排除了 `node_modules`。2.0.28、2.1.4 的 [Host.resolve](https://github.com/anomalyco/opencode/blob/v2.0.28/packages/plugin/src/host.ts) 另需根入口才能加载本地目录；[2.2.7](https://github.com/anomalyco/opencode/blob/v2.2.7/packages/plugin/src/host.ts) 已支持本地包 exports。

当时保留 `dist/` 作为打包目录。普通 TS 逐字复制，TSX 单文件去类型后按 Solid universal 转换，不再生成声明文件。Node smoke 使用开发依赖 tsx 读取安装包内部模块，宿主进程独立加载。下方历史记录中的全量 build 命令仅适用于当时版本。

# 简化发布链路（2026-12-03）

旧链路把 CI、发布意图检测和 npm 发布拆成 `ci.yml` → `auto-release.yml`（`workflow_run`）→ `publish.yml` 三个工作流，并用 CI 运行 ID、attempt、artifact ID、源 SHA 和“历史证据搜索”串联。实际故障说明这层间接调度不可靠：

- `workflow_run` 依赖上游运行记录。兼容矩阵新增固定宿主后，旧的 0.5.20 CI 记录缺少 `smoke (2.1.4)`，`ciEvidence()` 把它当成不可授权证据；即使重新执行 CI，也还需要再次触发 Auto release，正常发布因此需要人工接力。
- artifact 只能通过跨运行的 ID 下载，链接参数多、过期或 attempt 变化后难以恢复；`auto-release` 还要搜索历史运行并决定是否重跑 CI。
- `finalize` 用 `git push` 创建 Tag。目标提交的树包含 `.github/workflows` 时，`GITHUB_TOKEN` 会因缺少 App 专属的 `workflows` 权限被拒绝，即使 npm 已经发布成功。
- 发布 job 使用 `concurrency.queue: max` 的工作流级队列；一次排队运行没有产生 job，v0.5.20 最终由人工发布和打 Tag 完成。

现在只保留一个发布工作流 `publish.yml`（显示名 `CI / publish`），`ci.yml` 和 `auto-release.yml` 已删除：

- 同一工作流的 `verify` 只构建并打包一次，`smoke` 和 `publish` 都下载这一次运行上传的 artifact；不再传运行 ID、attempt 或 artifact ID。
- main Push 在 `pack` 时比较 Push 前后 `package.json` 版本，`kind=release` 才进入 `publish`；PR 和普通 Push 是 `kind=check`，只检查不发布。
- `publish` 直接使用本次运行的 tarball。npm 已有同版本时校验 `gitHead`，一致就跳过 `npm publish`；registry 可见性仍轮询最多 10 分钟。
- `finalize` 用 GitHub API `POST /git/refs` 创建 Tag，避免 `git push` 对 workflow 文件所需的 `workflows` 权限；随后用 `gh release create --verify-tag` 创建或复用 Release。
- `publish` job 单独使用 `group: npm-publish-main`、`queue: max` 串行 npm 写入；CI 运行本身不排队，不会因为发布队列卡住而丢失检查。
- 历史恢复只需 `gh workflow run publish.yml --ref main -f sha=<40 位 SHA>`；工作流重新测试、构建，npm 已有版本时只补 Tag／Release。Tag 指向不同 SHA 时立即报错，不覆盖。

本地验证：`npm run lint`、`npm run typecheck`、`npm test`、`npm run build` 通过；`test/release.test.mjs` 覆盖 pack 清单、npm 状态复用、Tag API、Tag 冲突、Release 复用、重建字节差异恢复、价格更新和 registry 轮询。YAML 通过 Python `yaml.safe_load` 解析；actionlint 1.7.12 仅剩其尚未识别、但 GitHub workflow schema 与文档已支持的 job 级 `concurrency.queue` 提示。真实 GitHub 调度、npm OIDC／provenance 和 API Tag 创建仍需在远程确认。

远端现状：`v0.5.20` 已由人工发布到 npm 并存在指向 `5bcf8f1` 的 Tag，但 GitHub Release 缺失；旧发布工作流还留下一个 queued 运行。新流程使用独立的 `npm-publish-main` 并发组，不会被该旧运行阻塞；合并后可先取消旧运行，再用 `gh workflow run publish.yml --ref main -f sha=5bcf8f1286ba99b9e41f63636838049e665d54c4` 只补 Release（npm 已存在且 `gitHead` 一致，不会重发）。本次没有执行任何远端写入。

# OpenCode 兼容矩阵与每日最新版检测（2026-12-01）

`scripts/compatibility.mjs` 现在是兼容矩阵的唯一来源。固定宿主为 2.0.28（最低兼容版本）、2.1.4 与 2.2.7（2.1／2.2 minor 的最后一个稳定发布）和 2.3.0（当前 SDK）；运行时从 npm 读取 `@opencode/cli-linux-x64` 的稳定版本，取最近三个（本次为 2.4.1、2.4.2、2.4.3），排除预发行版本并与固定集合去重，总矩阵 7 个版本。`package.json` 的 SDK 仍固定在 2.3.0，不随宿主矩阵变化。

CI 的 `resolve` job 输出矩阵；`verify` 只构建、测试并打包一次；`smoke` 通过同一次运行的 artifact 名复用该 tarball，并以 `fail-fast: false` 并行运行。每个版本安装后先执行 `opencode --version` 并与请求版本严格比对，状态写入 `compatibility-status-<version>-attempt<N>`，诊断写入 `smoke-diagnostics-<version>-attempt<N>`。固定版本 job 失败会使 CI 失败并阻止发布；最新版 job 使用 `continue-on-error`，`compatibility-report` 汇总状态、输出错误注解并创建／复用 GitHub issue，但不会让 `publish` 失败。

`compatibility-latest.yml` 每日 02:23 UTC（北京时间 10:23）运行，也可在 `main` 手动触发；只解析最近三个稳定版本，构建一次 tarball 后并行检查，失败以 issue／注解报告，不进入发布链路。

本地使用 Node.js 22.23.4／npm 10.9.9：lint、typecheck、330 项测试、构建、`git diff --check` 通过；新增与修改的工作流通过 actionlint 1.7.12，仅忽略它尚未识别、但 GitHub schema 已支持的 `publish.yml` `concurrency.queue`；复合 action 通过 YAML 解析检查。`npm ci` 仍会在 Node 22 输出 OpenTUI 的 `EBADENGINE` 警告，与既有记录一致。

本地真实宿主完整打包冒烟（隔离安装、同一份本地打包产物、本地模拟提供商）：

| 宿主 | 通道 | 结果 | 诊断目录 |
| --- | --- | --- | --- |
| 2.0.28 | 固定 | 通过 | `token-usage-smoke-kuAWOA` |
| 2.1.4 | 固定 | 通过 | `token-usage-smoke-Fhh9XR` |
| 2.2.7 | 固定 | 通过 | `token-usage-smoke-m63s4V` |
| 2.3.0 | 固定 | 通过 | `token-usage-smoke-lSmomn` |
| 2.4.3 | 最新版 | 通过 | `token-usage-smoke-9QLLHL` |

本地运行中发现两处测试时序问题，按“等待宿主就绪、保持断言强度”处理，没有跳过用例、降低断言或修改插件业务逻辑：

- 2.0.28 首次在 `narrow usage dialog` 超时（诊断 `token-usage-smoke-1evfqf`，画面里命令面板已出现但 Enter 被吞）。命令入口改为等待 `/token-usage   Token usage` 的宿主命令面板出现后再发送 Enter，替代固定 250 ms 延迟；随后 2.0.28 通过。
- 2.2.7 一次在“live time stays on the same row”处出现行号 34≠33（诊断 `token-usage-smoke-lgpbqc`），复跑通过。`checkLiveRuntime` 改为在行号连续 300 ms 稳定后才取首帧，仍保留“同一行”“不含 Running”两条断言。

2.4.3 首次运行暴露两处 2.4 宿主变化：会话选择器标题从 `Sessions for project` 变为 `Search sessions in project`，后台子代理完成通知从 `<subagent sessionID="…">` 变为 `<background-result kind="subagent" sessionID="…">`。冒烟仅扩展为同时接受两种宿主格式，仍要求选择器实际出现、目标会话可见并实际消费完成通知；修复前的 `token-usage-smoke-tzwArF`、`token-usage-smoke-XmnRSp` 保留为诊断。

没有推送本次改动或触发远程 GitHub Actions；真实矩阵调度、`continue-on-error` 对发布链路的隔离、issue 告警和 npm OIDC 仍需在远程运行确认。

# CI 产物复用与发布恢复（2026-11-30）

本地使用 Node.js 22.23.2／npm 10.9.8，lint、typecheck、312 项测试、构建、打包检查和 `git diff --check` 均通过。新流程只构建并打包一次；OpenCode 2.0.28 和 2.3.0 均使用同一个本地 tarball 通过完整冒烟（诊断目录 `token-usage-smoke-RKj2iX`、`token-usage-smoke-N337IC`）。仍使用隔离安装与本地模拟提供商。

发布回归使用临时 Git 仓库与模拟 API，覆盖不可信或未成功的 CI、普通 Push、失败 job 重跑后的产物选择、丢失或串用产物、registry 内容不匹配、旧版本不覆盖 `latest`，以及 npm 已成功、GitHub Release 写入失败后恢复。四份 YAML 通过当前 GitHub Workflow schema 与 Bash 语法检查；actionlint 1.7.12 尚未识别已在 GitHub 文档和 schema 中定义的 `concurrency.queue`，仅忽略这一条诊断，其余检查通过。

没有推送本次改动或触发远程工作流，没有修改版本或创建正式 Tag／GitHub Release。真实 GitHub 调度、npm Trusted Publishing/OIDC 和 provenance 写入仍未验证。

# 侧边栏数字滚动动画的旧宿主兼容（2026-11-29）

[GitHub Actions 46259528749](https://github.com/chenlongapps/opencode-token-usage/actions/runs/46259528749) 的 `smoke (2.0.28)` 在 `scripts/smoke.mjs:442` 报 `Timed out: empty sidebar`；同一提交的 `verify` 与 `smoke (2.3.0)` 通过。诊断产物 `smoke-2.0.28` 中，`final-0.txt` 只有宿主空会话界面，没有任何插件行；`plugins.json` 仍把 `opencode-token-usage` 标为 `active` 且 `features.tui` 为真，`server.log` 无异常。真实原因为 TUI 端模块未加载，而不是渲染帧或断言等待时间不足：

```text
level=WARN ... message="plugin operation failed" component=plugin stage=read
  error="Export named 'onAnimationTick' not found in module 'opentui:runtime-module:%40opentui%2Fsolid'."
  entrypoint=.../@chenlongapps/opencode-token-usage/tui.js role=cli
```

## 根因与两版对比

提交 `f0316c5` 在 `src/ui/motion-solid.tsx` 使用 `import { onAnimationTick } from "@opentui/solid"`。宿主通过 `opentui:runtime-module:…` 虚拟模块链接插件，具名导入会在模块实例化阶段校验；旧宿主的 `@opentui/solid` 没有该导出，因此 `tui.js` 整体不执行，侧边栏、子代理摘要和命令槽都未注册。日志中的 `stage=read` 是链接失败，不是读取统计失败。

用同一探针插件在两个宿主中打印命名空间导出（本地真实二进制）：

| 能力 | OpenCode 2.0.28 | OpenCode 2.3.0 |
| --- | --- | --- |
| `@opentui/solid` 的 `onAnimationTick` | 不存在（`typeof` 为 `undefined`） | 存在（函数） |
| `@opentui/solid` 其他差异 | — | 新增 `RenderableContext`、`removeNode` |
| `CliRenderer` 帧 API | `setFrameCallback`／`removeFrameCallback`／`clearFrameCallbacks` | 另有 `requestAnimationFrame`／`cancelAnimationFrame`／`onAnimationTick`／`scheduleAnimationTick` 等 |
| 虚拟模块加载 | 支持命名空间导入；具名缺失导出会导致链接失败 | 同左，且导出齐全 |

## OpenCode 2.6.0 兼容性复核

Linux x64、本地模拟提供商、隔离 XDG，使用实际发布的 OpenCode 二进制、npm 打包安装和 PTY。2.5.1 与 2.6.0 完整冒烟各通过 26 项，包括用量、一级子会话、压缩、分叉、撤销、费用、首次计时和 TUI 交互；2.6.0 的子会话实时计时曾超时一次，最终完整重跑通过。多层／并行会话树的 SDK 统计另经实测；孙层 PTY 专项未取得可验证画面。未测 macOS、Windows、真实服务商或后台预计算压缩。本次不改变统计或 SDK。

原生 TPS 从 2.6.0 起可在隐藏推理或输出突发时取整请求跨度；缓存命中率采用与插件同样的分母，但可按回合或当前会话统计，显示精度也不同。冒烟分别核对原生与插件预期。npm 与 OpenTUI 0.9.18 共装时原包复现 ERESOLVE；修正后对 0.9.13 与 0.9.18 分别验证共装。不把 npm 可解析等同于独立运行 OpenTUI。

## 修复

- `src/ui/motion.ts` 新增 `animationTickOf()`：从命名空间对象读取 `onAnimationTick`，仅接受函数；缺失时返回 `undefined`。
- `src/ui/motion-clock.ts` 新增宿主帧绑定时钟与滚动值实现。无 ticker 时 `animated` 为 `false`，`follow()` 为空操作，快照经 `directValues()` 取整后立即写入；有 ticker 时沿用原 180ms 补间、共享 tick 和空闲自动退订。
- `src/ui/motion-solid.tsx` 改为 `import * as opentuiSolid from "@opentui/solid"`，模块加载时解析一次帧绑定。OpenCode 2.0.28 因此可以正常加载，统计值直接显示；2.3.0 继续显示滚动动画。
- 统计、定价、控制器、历史读取与面板行序均未改动；未删除测试、未放宽断言、未增加 smoke 超时。

## 验证

新增 4 项兼容回归测试（`test/motion-clock.test.ts`）：缺失／非法导出解析为 `undefined`；无 ticker 时快照直接显示且不订阅帧；有 ticker 时启动、补间并在落点退订；切换会话的重置不会倒滚。测试用 `solid-js` 浏览器构建注入反应式原语，因为 Node 条件解析到 effects 不执行的服务端构建。`npm run lint`、`npm run typecheck`、320 项 `npm test`、`npm run build` 通过。

两个宿主的完整 `npm run test:smoke` 均在本地通过：OpenCode 2.0.28 产物 `token-usage-smoke-g9SDIQ`，OpenCode 2.3.0 产物 `token-usage-smoke-6i1JKB`；修复前 2.0.28 的失败产物为 `token-usage-smoke-boRYRR`。两个新日志中 `plugin operation failed` 均为 0 次。2.3.0 后续统计断言读取的是更新后的数值，因此也验证了 tick 补间能够落点；未用固定帧截图断言动画中间值。本次结果未推送，远程 CI 需提交后另行确认。

# 0.5.13 源码分层与发布准备（2026-11-28）

`src/` 按职责拆分为 `core/`（用量与上下文统计、TPS／TTFT、耗时、价格快照）、`services/`（V2 API 来源、控制器、实时监视器、上下文捕获）和 `ui/`（`components/`、`panels/`、`dialogs/` 与 `presentation.ts` 展示转换），`tui.tsx` 只保留插件入口及侧边栏／子代理挂载。`scripts/build.mjs` 改为递归转换 `dist` 下全部 `.jsx`（含 `dist/ui/**`），Babel 无输出时失败；价格快照、发布与价格更新脚本、价格工作流、ESLint 忽略项及文档路径同步为 `src/core/pricing/`。统计口径、行序、快捷键与弹窗布局未变，本次未修改价格快照、依赖版本或界面行为。

环境：macOS、Node.js v22.23.2、npm 10.9.8。lint、类型检查、308 项自动化测试（零失败）、构建与 `git diff --check` 通过；构建产出 `dist/tui.js` 及 `dist/core/…`、`dist/services/…`、`dist/ui/…` 嵌套模块，`dist` 内无遗留 `.jsx`，`npm pack --dry-run` 仍包含 `dist/core/pricing/pricing.js`、类型声明与 `docs/pricing.md`。本次按发布计划未运行完整宿主冒烟，因此没有重新验证真实 OpenCode 中子代理视图与详情弹窗的运行时渲染；该结论沿用 0.5.7 及此前的宿主记录，不代表本次重构已通过完整集成检查。

# 历史 TPS 的集中交付降级（2026-11-26）

在 OpenCode 2.4.2 的隔离实例中，用本地 Responses SSE 复现两种只交付一个内容批次的场景：连续输出 delta 被合并，以及 `response.output_text.done` 单独交付完整文本。修复前两者均上报 115 Output、0 Reasoning，`streamed − firstToken` 均为 33ms，原生页脚和插件都显示 `3484.8 tok/s`。用户提供的 `4107.1 tok/s` 与 `115 ÷ 0.028` 一致；未获取该次请求的原始 SSE，无法断定是哪一层集中交付。

按 [OpenCode 2.4.2 的 step runner](https://github.com/anomalyco/opencode/blob/v2.4.2/packages/core/src/session/runner/step.ts)、[事件发布器](https://github.com/anomalyco/opencode/blob/v2.4.2/packages/core/src/session/runner/publish-llm-event.ts)及[消息投影](https://github.com/anomalyco/opencode/blob/v2.4.2/packages/core/src/session/message-updater.ts)追踪。事件的 `created` 由宿主 [bus](https://github.com/anomalyco/opencode/blob/v2.4.2/packages/core/src/bus.ts#L510-L526)用自己的时钟赋值：

| 字段 | 实际记录时机 |
| --- | --- |
| `time.created` | step 尝试启动时取服务端时钟，通过 `session.step.started.data.started` 保存；同 ID 重试会重置时间 |
| `time.firstToken` | OpenCode 处理首个文本／推理／工具输入开始（或相应工具调用／输入错误）时发布 `session.step.first-token`，早于对外发布合并后的文本或推理 delta。开始事件可能没有实际文本 |
| `time.streamed` | 读取提供商流结束并 flush 后发布 `session.step.streamed`，早于等待本地工具结算 |
| `time.completed` | step 结算时由 `session.step.ended`／`failed` 的时间写入；新 step 开始时，仍打开的上一条 assistant 也可能被投影结算。该字段可能包含工具及宿主收尾时间，原生轮次耗时还从该轮输入开始计时 |

[Responses SSE](https://developers.openai.com/api/docs/guides/streaming-responses)定义的是语义交付事件。[OpenCode Responses 适配器](https://github.com/anomalyco/opencode/blob/v2.4.2/packages/ai/src/protocols/open-responses.ts)可把只有 `.done` 的文本或推理摘要转换为普通增量；OpenCode 又把文本／推理增量按 100ms 批量发布，结束时可提前 flush。这层批处理影响插件实时看到的批次，首 token 事件本身在批处理前记录；上游集中到达或 done-only 可以让首输出标记紧挨流结束。原生 [TUI 页脚](https://github.com/anomalyco/opencode/blob/v2.4.2/packages/cli-rs/crates/tui/src/routes/session/messages/footer.rs#L398-L420)和旧 `preparePerformance()` 都用上报的输出与推理 token 除以该跨度；页脚统计当前轮，插件统计会话树。两者观测到的是交付边界，无法反推出模型内部生成时间。

修复保留至少 100ms 的有效原生交付跨度；短于一个增量合并周期或首 token 时间缺失／无效时，以有效且至少 100ms 的 `streamed − created` 计算带 `~` 的请求吞吐。不可靠的样本同时排除 token 和时长，只有 TPS 样本集受影响。以 4,800ms TTFT、28ms 交付跨度构造的回归样本显示 `~23.8 tok/s`。100ms 是计时可信度门槛，较长的单批交付仍无法仅由历史时间戳识别。

2.4.2 打包专项冒烟已通过：修复后集中 delta 的实际跨度为 23ms，原生 `5000.0 tok/s`，插件 `~212.6 tok/s`；done-only 为 30ms，原生 `3833.3 tok/s`，插件 `~214.6 tok/s`，重开 TUI 后保持；正常流原生与插件均为 `42.3 tok/s`。2.4.2 原生页脚不再绘制 TTFT，专项仍核对了原生事件、历史字段和插件 TTFT。记录见 `token-usage-smoke-u8jiNV`（修复前）和 `token-usage-smoke-hHmPwn`（修复后）的 `result.json`、`stream-events.json` 和终端快照。仅验证本地模拟提供商与真实 OpenCode，未调用真实 OpenAI 或其他付费模型。

本地 lint、typecheck、308 项测试、构建及 `git diff --check` 通过。回归覆盖 28ms 异常、零跨度、100ms 边界、缺失／乱序计时、正常高速多批交付、混合全树加权以及实时值切换到历史。OpenCode 2.3.0（`token-usage-smoke-hWlwmO`）和 2.0.28（`token-usage-smoke-WhIq3T`）完整冒烟通过，覆盖子代理、计费、实时 TPS／TTFT、耗时及历史恢复；2.0.28 缺少首 token 字段，历史 TPS 继续使用整请求计时并显示 `~`。隔离安装遇到 npm 临时解析不到 AWS／Smithy 传递依赖，验证时用仓库锁文件预填临时安装目录，实际产物仍由 `npm pack` 后隔离安装。

# 价格任务与手动发布窗口竞态（2026-11-17）

[价格任务 43924512241](https://github.com/chenlongapps/opencode-token-usage/actions/runs/43924512241) 首次在 UTC 2026-11-16 18:02:05 检查到 `0.4.25` 尚未出现在 npm，且 `v0.4.25` 是手动版本提交，于是报错。GitHub Release 在 18:02:19 才发布；[npm 发布任务 43924608496](https://github.com/chenlongapps/opencode-token-usage/actions/runs/43924608496) 随后成功，并于 18:05:19 完成 registry 可见性确认。这是发布窗口重叠，不是价格快照或 npm 发布失败。

`priceReleaseState` 现在对尚未打标签、或标签有效但属于手动发布的未上架版本返回显式 `deferred` 状态；CLI 写入输出与任务摘要，价格工作流跳过后续更新，下次调度重新检查。自动价格版本仍只重试原始、已验证的价格专用标签；损坏标签、自动提交混入其他文件、registry 网络／HTTP／响应错误仍然失败。

本地类型检查、273 项测试、构建、actionlint 1.7.12 工作流静态检查与 `git diff --check` 通过。回归覆盖打标签前后延期、后续文档提交、发布后恢复、异常标签、registry 故障与 CLI 输出／摘要。此次未改插件运行逻辑，未重跑宿主冒烟。

原任务已使用远程既有代码重跑成功，价格没有变化，未触发新版本发布；这验证了发布完成后的恢复，不代表新的延期分支已在 GitHub 运行。防复发修复当前仅在本地，未提交或推送，包版本仍为 0.4.25。

# 0.4.25 发布准备（2026-11-17）

[GitHub CI 43921929492](https://github.com/chenlongapps/opencode-token-usage/actions/runs/43921929492) 已在依赖升级提交 `c8906a8` 上通过：Node 22 干净安装、类型检查、测试、构建、打包检查，以及 OpenCode 2.0.28／2.3.0 的完整打包冒烟均成功。该 CI 检查的是版本升级和本节文档变更之前的提交；各次记录中的发布状态均以当时为准。

本地 macOS、Node.js 22.23.2 / npm 10.9.8 在版本升级前重新通过类型检查、269 项测试、构建、`npm pack --dry-run` 与 `git diff --check`。上述双宿主结果来自对应的真实 GitHub CI 运行及下方既有本地验证。

# SDK 2.3.0 与双宿主完整冒烟（2026-11-17）

环境：macOS arm64、Node.js v22.23.2、npm 10.9.8。`@opencode/plugin/client/schema/theme` 统一从 2.0.24 升至 2.3.0，OpenTUI 从 0.5.14 升至 0.8.4，Solid 与 `babel-preset-solid` 升至 1.9.16，以满足新版 OpenTUI 编译器的 peer 要求。插件业务源码无需迁移。

## 夹具修复与实际原因

- 使用旧 SDK 在真实 2.3.0 复现原子代理摘要超时。`requests.json` 与流事件证实：父会话初始回答、subagent 工具调用、工具返回后的回答、子代理回答，以及 `<subagent state="completed">` 通知后的父会话回答共 5 次模型调用。每次固定上报 1,270 tokens，总量 6,350、费用 `$0.0063` 正确；旧宿主同步等待子代理，只有 4 次调用、5,080 tokens、`$0.00504`。这是测试夹具的生命周期假设失效，不是插件重复计费。
- 冒烟按实际模拟提供商请求独立计算期望总量／费用，并逐条核对父子会话原始 assistant 数及五类 tokens，再检查父侧边栏、子摘要与弹窗、模型切换后的历史计价。`tree-fixture.json` 保存期望值和原始消息；`result.json` 记录实际调用数与总量。
- 2.3+ 等待子代理完成通知被父会话消费后再读取最终状态。空闲父会话耗时检查以该通知触发的合法父轮次结算后为基线；离屏回收场景在新宿主显式保持父提供商响应运行，在旧宿主仍保持父工具等待，均以真实 `session.active()` 核验。
- PTY stdout 直接以字节流交给 xterm，原始 ANSI 保存为 Buffer，修复 UTF-8 条形图字符跨块时被 `toString()` 解码为 `�` 的偶发断言失败。

## 完整打包集成结果

| SDK | 宿主 | 结果 | 全树调用 / tokens / 费用 |
| --- | --- | --- | --- |
| 2.3.0 | OpenCode 2.0.28 | 完整通过 | 4 / 5,080 / $0.00504 |
| 2.3.0 | OpenCode 2.3.0 | 完整通过 | 5 / 6,350 / $0.0063 |

两版均验证真实打包／隔离安装、侧边栏与标题点击、`/token-usage` 紧凑／详细／窄终端、子代理、模型切换／缺失上下文上限／价格回退、实时性能／Responses 突发与静默过期、原生累计与实时估算耗时、中断、首轮 synthetic 延续、视图恢复、终端焦点事件、异常流回收。2.3.0 另通过原生 `/usage` 共存及 first-token 性能／同屏页脚／新 TUI 历史恢复：TTFT 306ms，首 delta 晚 103ms，历史 TPS 43.6 tok/s。

真实分叉在两版均保留 `_序号` 继承 ID、独立根、继承上下文与来源计费；新调用只计分叉自身。真实 compaction 均为 `status === "completed"`，升序完整历史保留旧消息，压缩边界清除旧上下文，后续 assistant 恢复上下文，compaction 不计 assistant Steps。加速 25 小时的生命周期检查不代表实际等待 25 小时，终端焦点检查不代表物理多屏／App Nap／睡眠唤醒验证。

产物：

- 2.3.0：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-qsXSiu`
- 2.0.28：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-QMm0QN`
- 旧 SDK 的 2.3.0 总量失败复现：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-OLYgeh`

## 版本与 CI 策略

截至该次记录，当前 SDK 的已验证宿主列表收敛为 2.0.28、2.3.0，旧 SDK 的历史验证保留在下方，不自动继承。仍允许稳定版 `>=2.0.9 <3.0.0` 实际执行检查，未验证版输出警告。CI 新增固定双宿主完整冒烟矩阵、Python 终端环境及诊断产物上传；actionlint 静态检查通过，尚未推送或触发真实 GitHub Actions，不能将本地通过称为远程 CI 通过。

Node 22 干净 `npm ci`、类型检查、269 项自动化测试（零失败／跳过）、构建、`npm pack --dry-run --json`、`npm ls --all`、冒烟脚本语法检查与 `git diff --check` 通过。旧安装树在原地升级时触发 npm 10 的 Effect peer 解析冲突，重新生成锁文件并干净安装后解决；Solid／编译器协调升级后依赖树无 invalid peer。OpenTUI 的既有 Node >=26.4 引擎警告保留，Node 22 工具链与宿主内 TUI 的通过不代表独立 Node 22 原生渲染受支持。首次旧 SDK 打包安装还遇到继承 npm 缓存的 AWS ETARGET，使用独立缓存后恢复。包版本仍为 0.4.24，本次未提交、推送或发布。

# 0.4.24 发布前验证（2026-11-15）

本次在 Linux、Node.js 24.22.1、npm 11.9.0 环境中重新执行：干净安装（独立 npm 缓存）、`npm run typecheck`、269 项 `npm test`、`npm run build`、`npm pack --dry-run` 与 `git diff --check`，均通过。安装仍有固定 OpenTUI 依赖的 Node >=26.4 引擎警告。

同步中英文 README 的命令迁移与兼容性边界，并按标签差异补齐 0.4.12–0.4.24 更新日志。本环境没有 OpenCode 二进制，未重新运行真实宿主冒烟；2.0.28 完整回归与 2.3.0 部分验证沿用下方原始记录，2.3.0 子代理总量不匹配仍未解决。下方“未发布”描述保留各次验证当时的状态，实际发布以 GitHub Release 与 npm registry 为准。

# 验证记录

## 2026-11-16 · 详情命令改为 `/token-usage`（未发布）

`src/tui.tsx` 的斜杠命令从 `/usage` 统一改为 `/token-usage`，不注册旧名称别名，避免占用 OpenCode 2.3.0 的原生账户用量入口。命令 ID `opencode-token-usage.show`、命令面板标题 `Token usage`、标题点击和详情弹窗共用入口保留。中英文 README、当前产品约定和冒烟输入已同步；历史记录中的旧名称保持原样。

类型检查、269 项自动化测试和冒烟脚本语法检查通过。真实 OpenCode 2.3.0 的完整冒烟已通过构建／打包／隔离安装，实测原生 `/usage` 打开 Console 用量弹窗、`/token-usage` 打开插件详情；两者均不新增消息或提供商请求。紧凑／详细、关闭重开、标题点击、窄终端详情以及原生 TTFT／TPS 与历史恢复检查通过。

本轮 2.3.0 完整冒烟仍未全部通过：已越过原先的命令冲突，后来停在 `subagent usage summary with its own runtime`。`final-6.txt` 实际显示子代理摘要 `Total 6,350 · Cost $0.006`，而旧夹具固定期待 `Total 5,080 · Cost $0.005`；摘要本身已挂载，不能将该超时描述成命令改名失败或子代理面板缺失。此处尚未调整固定总量夹具，也不宣称完整 2.3.0 兼容验证通过。产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-CyDpUu`。

命令改名后的真实 OpenCode 2.0.28 完整冒烟通过，覆盖 `/token-usage`、标题点击、紧凑／详细／窄终端、子代理、耗时、模型／费用、流式性能、分叉、压缩与异常流回收等既有检查。产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-VWXWsr`。

插件包仍为 0.4.23，未升级版本、提交、推送或发布。

## 2026-11-16 · 原生 TTFT 与历史 TPS 对齐（未发布）

排查 OpenCode 2.3.0 的原生页脚与截图对应消息，确认宿主以 `time.firstToken − time.created` 计算 TTFT，并在文本／推理／工具输入开始处发布持久化 `session.step.first-token`。首个文本 delta 经过宿主 100ms 缓冲后才发布，旧插件用 delta 作为首 token 时点，因而稍晚。截图数据的原生 TTFT 为 1,926ms；输出 69 tokens，首 token 后的生成时长为 689ms，完整请求时长为 2,615ms，分别对应原生 `1.9s / 100.1 tok/s` 与旧插件 `2.0s / 26.4 tok/s`。本次没有保存截图当时的 ephemeral delta，不能据显示值断言它的精确毫秒值。

`src/core/performance.ts` 现在优先读取历史 `time.firstToken` 并监听原生首 token 事件，原生历史不会被缓冲 delta 覆盖。旧宿主仍回退到首个非空 delta 或可测 reasoning／tool 历史时间。历史 TPS 使用 `streamed − (firstToken ?? created)`，排除有效原生首 token 前等待；无效原生时间回退，零生成时长不伪造 TPS。重试复用消息 ID 时重置观察，以开始时间隔离旧尝试；迟到原生事件不延长完成保留期。全树平均范围、实时 TPS 的字节窗口／门槛／平滑及耗时逻辑保持原约定。

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包 0.4.23、SDK 2.0.24。类型检查、269 项自动化测试、构建、冒烟脚本语法检查和 `git diff --check` 通过。新增 12 项用例覆盖截图固定时间数据、原生／delta／历史优先级与乱序到达、完成保留期、重新打开、重试复用 ID、无效时间、零生成时长、全树加权和控制器仅内存更新。

真实 OpenCode 2.3.0 的 `npm run test:smoke -- --performance-only` 已通过打包、隔离安装、流式显示、完成后与原生页脚比较、真实原生事件重放及新 TUI 的纯文本历史恢复。实测 native TTFT 312ms，首 delta 晚 106ms；原生页脚为 `43.3 tok/s · 312ms ttft`，插件为 `TPS 43.3 tok/s / TTFT 0.3s`（原有秒级一位小数格式）。产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-HTcAHy`。

本轮 2.3.0 **完整**冒烟未通过：`/usage` 打开宿主的 OpenCode Console 用量弹窗而非插件详情，停在 `empty /usage dialog`；标题点击入口已通过。该命令冲突尚未修复，专项通过不能视为完整宿主兼容验证，既有验证版本列表未扩展。失败产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-61zsdm`。更早一次安装被 npm 过期缓存中的 AWS 依赖版本阻塞，改用独立新缓存后正常安装；Node 22 的既有 OpenTUI 引擎警告保留。

真实 OpenCode 2.0.28 的完整 `npm run test:smoke` 通过，确认缺少原生 first-token 字段的宿主仍可使用原有回退。覆盖实时 TPS／TTFT、侧边栏、`/usage` 紧凑／详细与窄终端、子代理汇总、原生累计耗时、模型切换／定价、Responses 突发与静默过期、真实分叉、已完成 compaction 与消息排序、异常流回收及首轮 synthetic 延续。旧宿主使用官方 npm 包经 SHA-512 校验后提取的独立二进制，未替换日常安装；产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-XV0SZj`。

集成请求由本地模拟提供商响应，未调用真实付费模型或修改日常 OpenCode 配置。本次未升级版本、提交、推送或发布。

## 2026-10-21 · 实时 TPS 显示门槛（未发布）

`src/core/performance.ts` 的实时估算仅在三项条件同时满足时开始计算和显示：单条 assistant 响应累计可观察增量至少 20 个估算 Token（UTF-8 字节数 / 4，即至少 80 字节）、当前约 2 秒窗口中至少 3 个按 100ms 合并的独立批次、有效观察跨度至少 500ms。首批内容计入累计门槛，但仍只作测速基线，不进入速度分子；不跨响应或子代理合并门槛。原有时间加权平滑、历史 TPS、TTFT 和 2000ms 静默过期规则不变。

窗口淘汰、静默过期和重连不清空同一响应的累计字节数，但恢复输出仍需重新满足当前窗口的批次和跨度条件。未就绪时保留历史 TPS，无历史则隐藏；增量和过期处理不新增历史读取或 API 调用。中英文 README 与产品约定已同步。

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包 0.4.14、SDK 2.0.24、真实 OpenCode 2.1.2。类型检查、256 项自动化测试、构建、冒烟脚本语法检查及 `git diff --check` 通过。新增 8 项测试覆盖 79/80/81 字节边界、UTF-8 与各类增量、100ms 合并边界、三批但不足 500ms、窗口淘汰、静默后恢复、跨响应／子代理隔离、重复／空增量，以及侧边栏和详情共享门槛且不读取历史。原有测速夹具拆分为三个有效批次，保持原吞吐和平滑断言；打包冒烟的受控流改为超过 80 字节，以继续验证实时显示。

`npm run test:smoke` 完整通过，涵盖打包／隔离安装后的实时显示、完成后回归服务端吞吐、Responses 摘要突发／done-only／静默过期，以及既有侧边栏、详情、子代理、耗时、真实分叉副本和已完成 compaction／消息排序检查。2.1.2 不在既有验证版本列表中，脚本按设计发出兼容性警告后继续；本次通过不代表重跑了旧宿主，也未调整该列表。Node 22 的既有 OpenTUI 引擎警告保留。本地模拟提供商未调用付费模型，未修改现有 OpenCode 配置。产物：`/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/token-usage-smoke-vb4kHD`。

本次未升级版本、提交、推送或发布。

## 2026-10-21 · 自动价格更新的分档测试修复（未发布）

[价格工作流 39519970473](https://github.com/chenlongapps/opencode-token-usage/actions/runs/39519970473) 在 `npm test` 阶段失败，尚未升级版本或发布。models.dev 为 `alibaba/qwen-plus` 新增超过 256,000 incoming tokens 的分档；测试请求的 1,000,000 input tokens 正确选中推理费率 12，但旧断言固定读取 `prices[0]` 的基础费率 4，导致普通测试及其嵌套重定价测试同时失败。生产定价算法无需修改。

`test/usage.test.ts` 改为按请求选择最高适用分档，再检查推理费率；新增固定夹具覆盖严格阈值、乱序多档、缓存读取参与阈值及缺失独立推理费率时使用当前档 output 价格。`test/price-update.test.mjs` 在隔离快照中主动加入乱序多档，不再只修改标量费率；修改断言之前，该夹具已复现相同类型的失败。

环境：macOS、Node.js v22.23.2、插件包 0.4.13。当前仓库的类型检查、248 项测试及构建通过。另在隔离副本实际运行 `npm run prices:update`，获得 313 条原厂价格（新增 2、移除 3、变化 17），随后类型检查、248 项测试、构建及 `npm pack --dry-run` 全部通过。隔离构建首次因副本漏拷 `tsconfig.build.json` 失败，补齐配置后通过，不是仓库构建故障。

隔离验证目录：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-price-fix-9ZczT3`。本次只修复测试并记录验证，未修改生产算法或工作流，未提交、推送、重跑 GitHub Actions 或发布 npm。

## 2026-10-14 · 首轮 Run Time 起点重置与重连归零（未发布）

无 idle 消息并不一定是旧历史：新会话的第一轮在执行结束前也没有该标记。此前每次 synthetic／steer 输入都被当成 legacy 轮次边界，工具延续时丢失首轮之前已经过去的时间；重新读取历史或重建视图可以重新暴露该少算。匿名固定夹具复现原先 `~1m 56s` 与正确 `~18m 57s` 的差异，不依赖屏幕操作。

`src/core/runtime.ts` 接收既有会话读取的原生时间元数据：有效 `time.created` 且尚未设置 `time.idle` 时，首轮使用首个 user／synthetic 输入，即使尚未产生第一条 idle 消息。工具、retry 与 steer 保持同轮，完成页脚替换重叠时长；首次 idle 前后的 native 小计一致。已有原生 idle 时间（包括零）或元数据未知的无标记旧历史仍使用最近输入。会话创建时间只用于区分边界语义，不代替缺失的输入时间、不会按会话年龄计时。`src/services/source.ts` 保留原有 `session.get()` 返回的时间字段，控制器复用它，没有新增请求、周期读取或持久化。

另修复 `src/services/controller.ts` 的重连窗口：历史读取可以早于可选 clock RPC 返回，不能把同一仍保留的开放轮次的可信 `~` 值替换成原生零小计。只有起点一致、此前 assistant 仍在历史中且不含当前轮的历史小计未变时保留冻结显示；等待可信锚点期间停止 ticker。完成／中断、回退删除及替换历史仍使用新历史的权威数值，允许合法向下校正，不使用最大值锁掩盖差异。

已核对 V2 插件／CLI／Client／API 文档、SDK 2.0.24 的 `SessionInfo.time`，以及版本固定的宿主 [`2.0.9 projector`](https://github.com/anomalyco/opencode/blob/v2.0.9/packages/core/src/session/projector.ts)、[`2.0.28 projector`](https://github.com/anomalyco/opencode/blob/v2.0.28/packages/core/src/session/projector.ts) 与 [`2.0.28 info`](https://github.com/anomalyco/opencode/blob/v2.0.28/packages/core/src/session/info.ts)：新建／分叉不继承 `time_idle`，原生执行结束记录它；未设置时 API 不输出 `time.idle`。2.0.28 的 `turnDuration`／`inputIndex`、分叉副本 ID、完成 compaction 与升序历史语义已复核；首轮的元数据修正避免其首次 idle 前临时误用 legacy 回退。

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包 0.4.9、SDK 2.0.24、OpenTUI 0.5.14、真实 OpenCode 2.0.28。此前 2.0.11／2.0.22／2.0.24／2.0.26 的验证记录保留，不宣称这些宿主本次全部重跑。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 247 项通过，新增 13 项首轮、恢复及适配器回归测试 |
| `npm run build` | 通过 |
| `node --check scripts/smoke.mjs`、`git diff --check` | 通过 |
| `npm run test:smoke` | 真实 OpenCode 2.0.28 打包／隔离安装的完整检查通过，含首轮延续场景 |

自动化测试覆盖多次 synthetic 投递造成的约 17 分钟少算、首次 idle 前后完成结算、首轮 steer／retry 页脚替换、无 marker 的分叉、旧历史最近输入、缺失／无效消息时间、同一视图刷新、sidebar／详情同时重建、暂停回调后一次补齐两分钟、慢校时期间冻结及恢复、新监视器的一次 clock 读取，以及历史替换／小计变化不能继承旧冻结值。暂停、重连和慢 RPC 由注入的事件、单调时钟与可控 Promise 验证，不是实际断网或操作系统暂停。

新增真实宿主首轮场景：本地模拟提供商先返回 subagent 工具调用，两个原生 synthetic inbox 项在同一轮投递，继续输出保持门控等待。确认消息中没有 idle、原生 `time.idle` 也未设置；打包算法与侧边栏均从最初输入计时，完成之前 native 小计保持零。可见耗时为投递前 `~4.4s`、投递后 `~7.2s`、新 TUI 恢复 `~8.7s`、终端失焦／恢复 `~9.2s`、紧凑／详细 `/usage` `~9.4s`，各实时值与服务端 clock 减原始输入相符。结束后两个 TUI 均恢复原生 9,564ms；原有上下文、定价、TPS／TTFT、Responses、子代理、分叉及 compaction 的完整检查也通过。模拟提供商只在本地，不调用付费模型、不修改现有 OpenCode 配置。

验证产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-DIvmzk`。`13-first-turn-*.txt`／`.ansi` 保存首轮各入口，`result.json` 的 `firstTurnRuntime` 保存最初输入、投递项、实测参考与显示值及最终 native 时长。2.0.28 已加入实际验证宿主记录；Node 22 的既有 OpenTUI 引擎警告与 MockTimers 实验警告保留。

用户报告的 **macOS 物理多屏切换** 尚未实机复验：上述终端焦点事件、新 TUI 恢复和模拟重连不代表已确认物理切屏是原因，也不代表已验证 App Nap 或睡眠／唤醒。中英文 README、产品约定与路线图已同步；版本、SDK 与价格快照未变，未升级版本、提交、推送或发布。

## 2026-10-11 · 性能监视器异常流回收（未发布）

`PerformanceMonitor` 在 `server.connected` 后重置近期 TPS 窗口，并通过 V2 `session.active()` 对账全部已跟踪的未结束流，包括离屏会话。未结束流静默 60 秒后进行共享活动检查，每次请求覆盖全部未结束流；确认 inactive 后保留 60 秒，再释放流、去重事件集合和 TTFT 观察。没有未结束流时停止活动查询，增量及 2 秒 TPS 窗口过期仍使用内存，不读取历史。状态请求有 5 秒超时；失败保留并重试，请求身份及逐流 revision 防止迟到响应覆盖新活动、重连及销毁。

历史 tokens／`time.streamed` 只表示提供商已交付，不能证明工具已完成，不再单独触发 TTFT／流状态回收。有效历史 `time.completed`、step／execution 结束或后继 step 可以结算，重复结束不延长保留期；旧结束／重试不能影响新 step，重试可撤销此前失败的回收。回收与静默检查都用本地单调时钟。服务端仍 running 的长工具等待、首 token 前等待和重试没有硬性寿命上限。

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包 0.4.9、SDK 2.0.24、OpenTUI 0.5.14。已复核 V2 插件、CLI 插件与官方 OpenAPI 文档，以及已安装 SDK 的 `session.active()` Promise 解包形状、execution／step／retry／tool 事件；活动集合覆盖本进程的前台执行，缺席才表示 inactive，读取异常不能代替空集合。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 234 项通过，新增 29 项生命周期、控制器及适配器回归测试 |
| `npm run build` | 通过 |
| `node --check scripts/smoke.mjs`、`git diff --check` | 通过 |
| `npm run test:smoke` | 真实 OpenCode 2.0.26 打包／隔离安装的完整复验通过，包含新增异常流场景 |

自动化测试覆盖无视图／无结束事件／无后续历史的自主回收、首 token 缺失、session 结束兜底、连续 step 替代、长工具等待及 streamed-only 历史、长重试、跨树重连、交错会话的共享查询、失败／超时重试、新 delta／工具进度／retry／execution 活动与慢查询竞态、重复重连及取消失效、旧状态响应、重复结束不续期、单调时钟、删除／销毁与空监视器停止查询。关闭全部控制器后回收离屏流，再打开对应会话不会恢复过期 TTFT。

首轮真实 OpenCode 2.0.26 的原有整套检查通过，新增场景因测试要求父会话必须有实时 TTFT 而超时。事件记录确认宿主可以直接交付完整工具参数、没有 `session.tool.input.delta`，父会话因此没有可测实时 TTFT；其流状态仍应保留。测试已改为同时确认父／子流存在，并保留实际可测的子会话 TTFT，不伪造父会话样本。首轮记录：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-nvGQ95`。

完整复验使用真实宿主执行 subagent 工具、由本地模拟提供商暂缓子会话输出；独立的打包监视器没有挂载视图，也没有接收历史对账。测试过滤其 step／execution 结束事件，注入与宿主相同的无 `created` 重连握手，并将该监视器的单调时钟加速至 1 小时、累计 25 小时。两次真实活动查询都包含父／子会话，两条流一直保留，子会话 TTFT 始终为 418ms；结束后第三次活动集合为空，监视器回收全部流与观察并停止定时任务。此处验证的是加速年龄及注入的事件丢失／重连路径，不是实际等待 25 小时或切断真实网络连接。

通过记录：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-WOFN5d`。`result.json` 的 `performanceLifecycle` 保存会话、90,000,000ms 加速年龄、可测 TTFT 与三次真实活动集合；`stream-events.json` 保存包括被过滤结束事件在内的宿主事件。原有侧边栏、详情、子代理、耗时、TPS 突发／过期、分叉和压缩检查全部通过。中英文 README、产品约定及路线图已同步；插件版本仍为 0.4.9，未升级版本、提交、推送或发布。

## 2026-10-11 · 构建清理与打包文件一致性

`scripts/build.mjs` 在 TypeScript 编译前递归清理 `dist`，目录不存在时也可构建；`npm pack` 的既有 `prepack` 钩子复用该流程。`scripts/smoke.mjs` 的打包断言改为从当前 `src` 推导完整 `.js`／`.d.ts` 清单，精确比对包内 `dist` 文件，统一检测残留、缺失以及未清理的 JSX 中间产物。

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包 0.4.9。本次执行本地构建与打包专项校验。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck`、`npm test` | 通过，205 项测试全部通过 |
| `npm run build` | 通过，原有孤儿 `dist/popover.js`／`dist/popover.d.ts` 已清理 |
| 实际 `npm pack --json` | 预置孤儿 JS、声明及嵌套残留后，`prepack` 全部清理；16 个源码模块对应 32 个 `dist` 文件，tarball 共 41 个文件，归档实际清单与 npm 清单一致 |
| 重复打包 | 连续两次完整 `prepack`／打包的 SHA-512 integrity 一致 |
| `node --check scripts/smoke.mjs` | 通过 |

打包验证产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-pack-EJkcwj/chenlongapps-opencode-token-usage-0.4.9.tgz`。

## 2026-10-10 · 移除 Run Time 运行状态动画（未发布）

侧边栏、子代理摘要／完整浮窗以及 `/usage` 紧凑／详细模式直接显示耗时，不再附加 `Running.`／`Running..`／`Running...`。移除 `src/running.ts`、动画专用计时器及其 5 项测试，清理仅供动画使用的会话 ID 传递；各入口的原生状态仍用于控制 `~` 实时估算，共享 500ms 耗时 ticker 与原生累计算法未改动。零值隐藏、不可用／未更新标记及面板末行顺序保持不变。

新增子代理摘要回归测试覆盖实时估算、未更新／不可用值与窄终端；smoke 改为检查耗时行不含运行提示、没有新增量时估算仍推进、完成／中断后恢复原生值，并断言打包产物不包含旧动画模块。中英文 README 与产品约定已同步，旧动画验证记录保留为历史记录。

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包 0.4.8、SDK 2.0.24、OpenTUI 0.5.14，真实宿主 OpenCode 2.0.26；沿用 V2 CLI 插件 API。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 205 项通过：移除 5 项动画测试，新增 1 项摘要回归测试 |
| `npm run build` | 通过；已清理本地旧动画构建产物 |
| `node --check scripts/smoke.mjs`、`git diff --check` | 通过 |
| `npm run test:smoke` | 真实 OpenCode 2.0.26 打包／隔离安装的完整检查通过 |

真实 TUI 在侧边栏、两种 `/usage`、子代理摘要／完整浮窗及 48 列子代理视图中均不再显示运行提示，并在没有新流式增量时继续推进 `~` 耗时。同一耗时行在观察期间位置不变；完成／中断后恢复不带 `~` 的原生累计值，空闲父会话不随子代理增长。零值隐藏以及原有标题点击、上下文、定价、TPS／TTFT、Responses 突发／静默、分叉与压缩检查全部通过，没有调用真实付费模型或修改现有 OpenCode 配置。

验证产物：`/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/token-usage-smoke-kuK7vo`，其中 `10-running-*-start.txt`／`advanced.txt` 保存各入口没有运行提示且耗时继续增长的画面，`result.json` 保存原生耗时、宿主版本与不含旧动画模块的打包文件列表。Node 22 的既有 OpenTUI 引擎警告与 MockTimers 实验警告保留。

插件版本、SDK、价格快照未变；未升级版本、提交、推送或发布。

## 2026-10-10 · 实时 TPS 突发增量保护（未发布）

`src/core/performance.ts` 合并 100ms 内的可观察增量，以每个近期窗口的首批增量作为计数基线，不把基线字节计入其时间戳之后的输出；有效跨度至少为 500ms，窗口仍为约 2 秒。EWMA 按经过时间计算权重，最多每 100ms 推进一次，与 delta 条数和视图读取次数解耦。超过窗口的服务端事件间隔或本地静默会重建基线并清除旧平滑值，不使用模型专属倍率、TPS 硬上限或隐藏 reasoning 猜测。

共享性能监视器的超时任务同时负责近期窗口与已有 TTFT 保留期清理：连续 2 秒没有新 delta 后，使实时估算过期并通知视图，回退到已准备的历史 TPS，没有历史值则隐藏该行。静默年龄只使用本地单调时钟，不拿客户端 epoch 减服务端时间；超时和增量均不读取历史或调用 API，也不改变原生 Run Time。TTFT 仍取 step 开始到首个原始增量，完成后的全树 assistant `Σ(Output + Reasoning) ÷ Σ(time.streamed − time.created)` 口径不变。读取失败、切换会话、多视图共享和子代理范围沿用现有控制器。

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包 0.4.8、SDK 2.0.24、OpenTUI 0.5.14。已复核 V2 插件／CLI 文档与版本固定的 OpenCode 2.0.26 Responses 适配器和事件总线：事件 `created` 是宿主发布时间，done-only 摘要可回退为 delta，并非内部 token 生成时钟。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 209 项通过，新增 12 项近期 TPS、突发、时钟、过期及共享控制器回归测试 |
| `npm run build` | 通过 |
| `node --check scripts/smoke.mjs`、`node --check test/fixtures/responses.mjs`、`git diff --check` | 通过 |
| `npm run test:smoke` | 真实 OpenCode 2.0.26 打包／隔离安装的完整检查通过，包含新增 Responses SSE 场景 |

自动化测试覆盖 10ms 摘要突发、同时间戳与碎片化基线、长暂停后恢复、500ms 边界、乱序／重复／空增量、UTF-8、时间加权平滑、有效高速不限幅、客户端／远程 epoch 偏差、无事件过期、并发独立过期、删除／销毁清理、TTFT 保留及多视图不读取历史。中英文 README 已同步说明首次测速延迟、静默回退及实测／估算口径差异。

新增本地 Responses SSE 模拟提供商，包含摘要 delta 突发、第二段 done-only 摘要、间隔 600ms 的文本和静默等待；宿主仍为真实 OpenCode，不调用付费模型或修改现有配置。首轮事件记录中，宿主将摘要交付为相隔 5ms 的 800／400 字节 delta，TUI 正确只显示 TTFT、不显示 TPS；失败的是标题误匹配断言，而非插件指标。限定为数值指标行后，完整复验通过：摘要突发不显示 TPS，后续文本显示 `~11.3 tok/s`，静默后隐藏 TPS、仍保留 `TTFT 0.3s`，完成后按服务端上报的 Output 200 与 Reasoning 800 恢复无 `~` 的历史吞吐。原有侧边栏标题、详情、窄终端、子代理、原生耗时、定价、分叉和压缩检查全部通过；不宣称真实 OpenAI 服务已验证。

验证产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-ZKisPX`，其中 `11-responses-burst.txt`、`11-responses-live.txt`、`11-responses-quiet.txt`、`11-responses-completed.txt` 保存四个阶段，`stream-events.json` 保存真实宿主事件，`result.json` 记录 Responses 实时与历史 TPS 及原有全套结果。Node 22 的既有 OpenTUI 引擎警告与 MockTimers 实验警告保留。

插件版本、SDK、价格快照未变；未升级版本、提交、推送或发布。

## 2026-10-10 · 点击侧边栏标题查看详情（未发布）

侧边栏 `Token Usage` 标题的左键单击复用 `/usage` 的 `UsageDialog` 与统一打开函数，默认紧凑模式，保留 `d` 切换、居中 large 弹窗、滚动及 Escape／esc 关闭。按标题所属的被查看会话打开，不改变统计口径或子代理摘要入口；仅弹窗挂载期间保留原有独立详情控制器，关闭沿用现有取消读取、订阅与 ticker 清理。

新增 `src/ui/components/click.ts`：匹配左键按下／同一位置松开，拖动取消，选中文字不触发；只有有效点击才阻止鼠标事件冒泡。OpenTUI 的文本普通点击也可能带 `isDragging: true`，因此不把该标记直接当作实际拖动。其他统计行未绑定打开事件，保留文字选择。

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包 0.4.8、SDK 2.0.24、OpenTUI 0.5.14，真实宿主 OpenCode 2.0.26；已复核 V2 插件／CLI 文档及已安装 OpenTUI 的鼠标选择语义。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 197 项通过，新增 5 项点击、防误触与选择事件回归测试 |
| `npm run build` | 通过，包含 click 模块与类型声明 |
| `node --check scripts/smoke.mjs`、`git diff --check` | 通过 |
| `npm run test:smoke` | 真实 2.0.26 打包／隔离安装的完整检查通过 |

真实终端新增断言覆盖空会话与已有用量、标题中键／右键、标题拖选、普通统计行不打开、切换会话后的正确身份、默认紧凑与 `d` 详细模式、Escape／点击 esc 关闭及重复打开后恢复默认模式。检查消息数量与模拟提供商请求数量均不增加；运行中的标题入口继续显示、推进并结算实时耗时。原有窄终端、子代理、全树累计、逐消息计价、未知上下文上限、分叉及已完成压缩检查全部通过。

验证产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-PAneuj`，其中 `01-sidebar-usage-dialog.txt`、`06-sidebar-usage-dialog.txt` 保存标题入口的空／有用量弹窗，`10-running-usage-*` 保存运行中的详情与三帧动画，`result.json` 记录真实宿主版本、打包文件与最终统计。Node 22 的既有 OpenTUI 引擎警告与 MockTimers 实验警告保留。

中英文 README 已同步入口与操作说明，并明确新入口仅在 2.0.26 完成集成验证。插件版本仍为 0.4.8，SDK 与 OpenTUI 依赖未变；未升级版本、提交、推送或发布。

## 2026-10-10 · 当前已耗时实时估算（未发布）

运行中 `Run Time`／`Time` 用 `~` 显示截至当前的累计耗时估算，首轮非零估算也可见，不预测最终或剩余时间。`src/core/runtime.ts` 从同一次完整历史扫描准备当前轮起点及已计入的重叠时长；显示值用当前轮估算替换同轮已有时长，`milliseconds` 仍只保存原生已完成累计。工具、重试及前台等待继续计时；terminal 回答／执行结束先冻结显示，刷新后以原生完成时间结算并移除 `~`，允许向下校正。读取失败保留冻结的估算及未更新标记，未知历史时间仍显示不可用。

新增 `src/services/runtime-monitor.ts`，以服务端时间锚点和本地单调时钟推进共享的 500ms ticker；时钟 tick 不扫描历史、不读取 API。启动／重连通过现有 `opencode-token-usage.context` RPC 的只读 `clock` 方法取得时间，不保存数据、不读 MCP、不进入模型调用链路；RPC 不可用或慢响应时，可用带时间戳的实时事件建立锚点，不阻塞实测统计。无可信锚点时保留原生累计值，不用客户端 epoch 时间猜测远程时间。各入口使用同一监视器，关闭最后一个估算视图后取消 ticker；会话切换隔离旧结果，空闲父会话不继承子代理的活动。

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包仍为 0.4.8、SDK 2.0.24、OpenTUI 0.5.14，真实宿主 OpenCode 2.0.26。已复核 V2 插件／CLI／RPC 文档及已安装 SDK；实际 2.0.26 的 synthetic `server.connected` 握手缺少 `created`。首轮集成因此暴露了新开安静子代理视图没有锚点的问题，已用可选只读 RPC 修复，并加入实际握手形状的回归夹具。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 192 项通过，新增 24 项估算、时钟、控制器及显示回归测试 |
| `npm run build` | 通过，包含 runtime monitor 与类型声明 |
| `node --check scripts/smoke.mjs`、`git diff --check` | 通过 |
| `npm run test:smoke` | 真实 2.0.26 打包／隔离安装的完整检查通过 |

自动化测试覆盖首轮、同轮 steer／retry 重叠替换、工具等待、历史空闲、legacy／无输入／分叉起点、terminal 完成后的迟到快照、失败冻结与恢复、无锚点降级、远程时间与客户端 epoch 偏差、共享 ticker 清理、可选 RPC 的慢响应／失败／取消／迟到结果及只读性。时钟偏差与读取失败由固定夹具验证，没有宣称在真实远程宿主注入这些故障。真实 TUI 在侧边栏、两种 `/usage`、子代理摘要／完整浮窗及 48 列视图分别捕获三个 Running 动画帧并确认无新流式增量时估算仍增长；验证首轮显示、切换／新开正在运行的会话、正常完成和中断后的精确结算、空闲父会话不随子代理增长，以及原有分叉、压缩、定价、上下文和 TPS／TTFT 检查。

验证产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-FxP0I5`，其中 `02-switched-streaming.txt` 与 `04-streaming.txt` 保存首轮实时值，`10-running-*` 保存各入口实时值及三帧动画，`result.json` 保存最终原生累计值。Node 22 的既有 OpenTUI 引擎警告与 MockTimers 实验警告保留。本次未升级版本、提交、推送或发布。

## 2026-10-10 · Run Time 运行状态动画

可见的 `Run Time`／`Time` 值按当前查看会话的原生 `context.data.session.status(sessionID)` 附加运行状态。新增 `src/running.ts`，每 500ms 循环 `Running.`／`Running..`／`Running...`，用空格补齐三个点的位置，避免右对齐数值及摘要后续字段移动。动画只更新显示信号，不读取消息历史、不估算未完成耗时，不把子代理活动状态归给空闲的父会话。零值隐藏、不可用／未更新标记以及 Run Time 末行顺序保持不变；进入空闲、隐藏时间项、关闭视图或切换会话时清理原计时器。

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包 0.4.8、SDK 2.0.24、OpenTUI 0.5.14，真实宿主 OpenCode 2.0.26。

已通过 `npm run typecheck`、168 项 `npm test`（新增 5 项动画循环、固定宽度、清理／重启与格式兼容回归测试）、`npm run build`、smoke 脚本语法检查、`git diff --check` 和完整 `npm run test:smoke`。真实打包／隔离安装在侧边栏、`/usage` 两种模式、子代理摘要／完整浮窗与 48 列子代理视图中分别捕获三个动画帧，确认行位置、累计数值及 Running 起始列不移动，生成中累计值不增长。中断／完成后移除运行提示并恢复已完成原生耗时；打开已经运行的子代理能恢复状态，空闲父会话不继承子代理的运行标记。零值隐藏及原有全套集成断言均通过。

Node 22 的既有 OpenTUI 引擎警告保留。本次未升级版本、提交、推送或发布。

验证产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-4anV5A`，其中 `10-running-*-1-dot.txt`／`2-dot.txt`／`3-dot.txt` 保存各入口的三个帧，`result.json` 保存最终原生耗时及原有集成结果。

## 2026-10-10 · 隐藏零耗时项

正常状态下确认累计原生耗时为零时，侧边栏、子代理摘要／完整浮窗以及 `/usage` 紧凑／详细模式均隐藏整个 `Run Time`／`Time` 项，不留空行或空字段。非零毫秒值、未知值 `—` 与 `Not updated`／`stale` 提示保留。耗时统计与刷新逻辑不变；窄终端没有 Time 时仍保留可用指标，而不是只剩标题。

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包 0.4.8、SDK 2.0.24、OpenTUI 0.5.14，真实宿主 OpenCode 2.0.26。

已通过 `npm run typecheck`、163 项 `npm test`、`npm run build` 和完整 `npm run test:smoke`。新增 3 项显示回归测试，覆盖零值隐藏、非零毫秒、无效／未知时间、未更新的零值仍带提示、其他面板行不变，以及窄终端摘要的字段和分隔符。真实打包／隔离安装检查覆盖空侧边栏、两种 `/usage` 模式、空子代理摘要／浮窗与 48 列视图；生成中继续隐藏零值，完成后恢复非零耗时，原有全套集成断言均通过。

Node 22 的既有 OpenTUI 引擎警告保留。本次未升级版本、提交、推送或发布。

验证产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-sC9gcQ`，其中 `01-empty-usage-dialog.txt` 与 `01-empty-child-narrow.txt` 保存零耗时隐藏后的界面。

## 2026-10-09 · Run Time 移至面板末行

将侧边栏与子代理完整浮窗的行序调整为 TPS → TTFT → Run Time；任一性能指标缺失时，Run Time 仍为最后一行。保留原有分组空行，统计口径与子代理单行摘要不变，`/usage` 继续在 Session 区域末行显示耗时。

已通过 `npm run typecheck`、160 项 `npm test`、`npm run build` 与真实 OpenCode 2.0.26 的完整 `npm run test:smoke`。行序测试覆盖只有 TPS、只有 TTFT、无性能数据及无效性能数值；真实终端分别核对侧边栏与子代理浮窗的末行位置。本次未升级版本、提交、推送或发布。

验证产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-8HSjAl`，其中 `05-message.txt` 显示 TPS、TTFT、Run Time 的最终行序。

## 2026-10-09 · 当前会话累计原生对话耗时（未发布）

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包仍为 0.4.7、SDK 2.0.24、OpenTUI 0.5.14，真实宿主为 PATH 中的 OpenCode 2.0.26。本次未升级插件或 SDK 版本、未修改价格快照，未提交、推送或发布。

新增 `src/core/runtime.ts`，复用 `message.list(order: "asc")` 的完整保留历史。口径核对版本固定的宿主源码 [`turnDuration` / `legacyTurns` / `inputIndex`](https://github.com/anomalyco/opencode/blob/v2.0.26/packages/tui/src/routes/session/rows.ts)：assistant 完成时间减去上一条 idle 之后首个 user／synthetic 输入的创建时间；无 idle 的旧历史取最近输入，无输入时取 assistant 创建时间，负差值按原生算法截为零。每个轮次只保留最终已完成回答的时长，工具调用等中间 step 不重复计入；未完成的 steer 保留同轮上一条已完成回答的值，后续完成时替换而不是叠加。先累加毫秒，再格式化为毫秒／一位小数秒／分时单位。

累计范围仅为当前查看会话，不额外加入子会话耗时；主会话等待子代理的跨度自然包含在主轮次内。轮次之间的空闲不增长，生成中的回答不做实时计时估算。失败／中断回答有原生完成时间戳时累计；历史完成时间缺失或无效时显示 `—`，不冒充完整的零值或小计。普通读取失败保留上次快照并标注未更新。分叉继承副本不继承累计值；压缩保留历史轮次，暂存回退不扣除，但已提交回退删除消息后相应耗时也移除。

侧边栏在用量与费用之后、TPS／TTFT 之前显示 `Run Time`；子代理摘要加入 `Time`，窄终端省略其他字段以保持单行，点击浮窗复用同一控制器；`/usage` 的 Session 区域独立显示 `Run Time (this session)`。原有 token、费用及性能统计仍覆盖会话树。已移除先前尝试的执行日志适配器、监视器与实时估算，不依赖默认未保存正文的实验性 `session.log`，也不需要服务端插件新增持久化。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 160 项通过，新增 23 项时间算法、5 项控制器与 3 项格式／行序／窄终端回归测试 |
| `npm run build` | 通过，产物包含 `dist/core/runtime.js` 与类型声明 |
| `npm run test:smoke` | 完整通过，真实打包／隔离安装 + OpenCode 2.0.26 + 本地模拟提供商 |

自动化测试覆盖多轮空闲、重叠页脚去重、首个／最近输入、synthetic／steer、没有输入时的回退、无用量消息、时间缺失及无效日期、失败／中断、压缩、分叉副本及开放轮次边界、累计值重建、会话切换迟到结果隔离、子代理刷新范围、刷新失败保留快照与暂存／已提交回退。时间计算没有额外请求或每秒读取，沿用原有分页与消息快照。

真实 TUI smoke 直接比对首次回答同屏的原生页脚与插件累计值，并以独立的向后扫描 oracle 核对逐轮毫秒合计；另验证空会话为 `0s`、生成中不伪造时长、空闲不增长、累计父轮次不额外加入子代理、切换和新 TUI 从消息历史恢复、子代理浮窗与 48 列单行摘要、中断增加已上报的原生时长，以及真实分叉不继承时间、已完成 compaction 保留升序完整历史。原有 `/usage`、模型切换、TPS／TTFT、未知上下文上限、逐消息定价等全部断言继续通过。

本轮原生耗时的真实集成仅验证 2.0.26；旧历史语义由固定夹具覆盖，没有据此宣称在所有旧宿主重新完成验证。SDK 的已验证宿主记录加入 2.0.26，保留 2.0.11／2.0.22／2.0.24 的既有记录。Node 22 MockTimers 与 OpenTUI 引擎警告保留，没有隐藏或强制绕过。

验证产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-22Efc0`，其中 `05-message.txt` 保存同屏原生页脚与 `Run Time`，`result.json` 保存各会话累计毫秒和宿主版本。

## 2026-10-09 · 统计钩子的 MCP 等待上限

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包仍为 0.4.6、SDK 2.0.24，真实宿主为 PATH 中的 OpenCode 2.0.25。未升级版本、提交、推送或发布。

MCP 元数据缓存缺失或失效时，共享读取默认最多等待 100 ms，构造参数可注入测试预算。独立定时器结束等待，同时通过 SDK 的 `AbortSignal` 请求中止读取；忽略取消的迟到成功／失败不会更新缓存或清除后续读取。超时或错误时复用旧元数据，不延长缓存 TTL，后续请求可重试；无缓存则跳过本次估算，保留已有估算与时间戳，不写入伪造零值。成功读取的空列表仍是有效缓存。持久化继续按会话顺序异步执行。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `node --import tsx --test test/context-capture.test.ts` | 专项 14 项通过，新增 11 项回归测试 |
| `npm test` | 129 项通过 |
| `npm run build` | 通过 |
| `npm run test:smoke` | 完整通过，打包／隔离安装 + 真实 OpenCode 2.0.25 + 本地模拟提供商 |

新增测试覆盖永久挂起、100 ms 默认预算与可注入预算、并发共享读取、TTL／事件失效后的旧缓存回退、空缓存、超时后重试、迟到成功／失败与新读取的竞争、同步／异步错误、定时器清理，以及会话删除、flush 和服务端钩子的有界 MCP 等待。挂起与迟到竞态使用可控 Promise 和模拟时钟验证；真实 smoke 验证正常宿主链路，未在真实宿主中注入 MCP 挂起。Node 22 的 MockTimers 实验性警告和 OpenTUI 安装引擎警告未隐藏。

验证产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-Syw70N`。

## 2026-10-09 · Last Request 与上下文上限解耦

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包 0.4.6、SDK 2.0.24，真实宿主为 PATH 中的 OpenCode 2.0.25。

`requestDetails` 独立提取所选 assistant 的五类 token、总量和消息时间，`contextUsage` 单独校验模型上限。Last Request 的分类占比以请求总量为分母；上限缺失、为零、负值或非有限值时，实测请求仍可显示。时间依次取同一条消息有效的 `streamed`、`completed`、`created`，缺失时隐藏；来源估算的 `capturedAt` 仅显示在 Context Breakdown。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 116 项通过，新增 3 项请求明细、时间与边界回归测试，并扩展控制器生命周期断言 |
| `npm run build` | 通过 |
| `npm run test:smoke` | 完整通过，打包／隔离安装 + 真实 OpenCode 2.0.25 + 本地模拟提供商 |

自动化测试覆盖有效／无效上限切换、请求分类与缓存率、时间优先级及无效日期、压缩与回退边界、子会话本地请求、刷新失败保留快照、跨会话清理，以及来源 RPC 缓慢／失败／返回另一轮请求的估算时间。

真实终端验证新增上限为 0 的活动模型：Context Window 显示不可用，Last Request 在紧凑／详细模式下仍显示 `Cache Read 1.0K`／`1,000 (78.7%)` 与 `Cache Rate 83.3%`，切回有效上限后恢复 Context。另核对两个标题各自显示实测 assistant 的流式结束时间和来源估算采样时间，并验证空请求不显示时间。完整 smoke 同时通过 100／48 列布局、子代理全树汇总、TPS／TTFT、定价、真实分叉及已完成压缩与消息排序检查。启动时按既有版本策略提示 2.0.25 未验证，随后实际完成全部检查。

验证产物：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-12xAKR`，其中 `08-unknown-context-limit.txt` 保存未知上限下的详细弹窗。

## 2026-10-07 · npm 发布可见性校验“假失败”修复

环境：macOS、Node.js v22.23.2、npm 10.9.8，本地包版本为 0.4.5、SDK 为 2.0.24。本轮仅修改发布校验、工作流、测试与文档，未修改价格快照或插件运行时代码，未升级版本、移动标签、提交、推送、重跑 GitHub 工作流或实际发布 npm。

只读诊断确认已有真实自动发布链路：

- [价格更新运行 37555311596](https://github.com/chenlongapps/opencode-token-usage/actions/runs/37555311596) 由 `schedule` 触发，验证、patch 提交／原子推送、GitHub Release 和 dispatch 均成功。
- [发布运行 37555363814](https://github.com/chenlongapps/opencode-token-usage/actions/runs/37555363814) 固定在 `v0.4.5`（`66e0584e1f125f2e5012b081014e42d7d8d57d19`）。`npm publish` 成功，生成 provenance，并在 UTC 01:06:28 提示包仍在处理、可能需几分钟才能可用；失败的是 UTC 01:08:21 的 registry 可见性校验。旧实现只查询 12 次、间隔 10 秒，约 2 分钟即超时。
- 当前 registry 查询已返回目标版本与 `latest` 均为 `0.4.5`，`gitHead` 匹配上述提交，`dist.shasum` 为 `75f8490aa51a974a5d76942a4e1ffa2d9d13fd3c`，与真实发布日志一致。因此不能把该工作流的失败结论当作 npm 未收到版本，更不能为此另升 patch。

修复将按次数重试改为默认 10 分钟总时限，使用单调时钟计算剩余预算；每次版本／`latest` 请求最多 30 秒，且不得超过剩余预算，等待同样按剩余时间截短。`NPM_VERIFY_TIMEOUT_MS` 与 `NPM_VERIFY_INTERVAL_MS` 可配置并校验合法性。日志显示轮询进度、当前 `latest` 与具体查询错误；最终超时仍返回非零退出码，在 Actions 摘要中保留最后原因及原标签重试提示，不用 `continue-on-error` 掩盖故障。发布校验步骤上限为 11 分钟，整个任务仍为 20 分钟；已发布版本跳过发布与 `latest` 核验，原有禁止倒退 `latest`、registry 故障不等于版本不存在等保护保持不变。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `node --test test/release.test.mjs` | 发布专项 23 项通过 |
| `npm test` | 113 项通过，比上轮净增 10 项发布校验回归测试 |
| `npm run build` | 通过 |
| `npm pack --dry-run` | 通过，执行 `prepack` 构建，包含 37 个发布文件 |
| `npm publish --dry-run` | 通过，执行类型检查、113 项测试与构建；未写入 registry |
| GitHub 工作流 | 三个工作流均通过官方 actionlint 1.7.12 检查，下载产物已校验 SHA-256 |
| npm 只读查询 | `publish-state` 返回 `published=true`；新版 `verify-published` 确认 `0.4.5` 与 `latest` |

回归测试用注入时钟模拟版本在 3 分钟后可见、`latest` 在 4 分钟后更新；同时覆盖 404、HTTP 401／403／429／500／503、网络及无效响应、最后原因保留、单次请求 30 秒上限、请求与等待共用预算、到期后不再发起 `latest` 查询或判定成功，以及真实 AbortSignal 中止挂起请求。CLI 测试预载本地 registry 模拟，不访问真实 npm，验证环境配置、超时非零退出码和失败／成功摘要。

以上真实 GitHub 运行属于修复前的已有标签；新校验逻辑尚未在新的真实发布工作流中验证。本次没有重跑 TUI smoke，之前的宿主验证记录保留。修复提交进入 `main` 后仅供后续新标签使用；旧标签不移动，重跑已可见的 `v0.4.5` 会由原实现跳过发布并核验现有版本。

## 2026-10-07 · SDK 2.0.24 升级

环境：macOS、Node.js v22.23.2、npm 10.9.8，插件包仍为 0.4.4。`@opencode/plugin`、`@opencode/client`、`@opencode/schema` 和 `@opencode/theme` 从 2.0.11 同步精确升级到 2.0.24；锁文件中的全部七个 OpenCode 包均为 2.0.24。OpenTUI 从 0.5.10 同步到 SDK 与 theme 配套的 0.5.14，没有追随独立发布的 0.5.15。未修改价格快照、未升插件包版本、未提交或推送、未实际发布 npm。

| 检查 | 结果 |
| --- | --- |
| `npm ci --no-audit --no-fund` | Node 22 下通过，保留 OpenTUI 引擎警告 |
| `npm run typecheck` | 通过 |
| `npm test` | 103 项通过，新增两项媒体封装与旧宿主兼容回归测试 |
| `npm run build` | 通过 |
| `npm pack --dry-run` | 通过，完整执行 `prepack` 构建，包含 37 个发布文件 |
| `npm run test:smoke`，默认宿主 2.0.24 | 完整通过，打包、隔离安装、真实服务端与 TUI |
| `OPENCODE_BIN=… npm run test:smoke`，独立宿主 2.0.22 | 完整通过 |
| `OPENCODE_BIN=… npm run test:smoke`，独立宿主 2.0.11 | 完整通过 |

新版 `@opencode/ai` 将请求媒体从平铺的 `mediaType` / `data` 改为 `media` asset。上下文来源估算现在优先读取 `part.media.mediaType`，同时兼容旧宿主的 `part.mediaType`；有文件名时仍优先按文件名估算，缺少标签时不伪造媒体 token。新增测试覆盖 bytes、base64 和 URL 负载不会计入文本 token，以及旧格式与缺失标签。插件入口、请求钩子、RPC、客户端分页及 TUI 插槽无需迁移，实测五类 token、上下文和计费口径不变。

OpenTUI 0.5.14 的原生 Node 运行时声明 Node `>=26.4.0` / Bun `>=1.3.0`。本轮 Node 22 干净安装和打包安装均报告 `EBADENGINE`，未强制绕过或隐藏警告；类型检查、测试与构建不运行原生 Node TUI，真实终端验证使用 OpenCode 自带运行时。因此保留项目 Node 22+ 要求，但不宣称独立 Node 22 原生 TUI 渲染受支持；启用 npm `engine-strict` 时仍须满足该依赖的 Node 引擎要求。

三版宿主均保留并通过原有完整断言：空会话、切换到生成中的会话、实时 TPS / TTFT、完成后精确吞吐、`/usage` 的紧凑／详细模式与 100 / 48 列布局、子代理全树累计和浮窗、按消息模型计费、模型切换与原厂价格回退、删除会话清理 RPC，以及真实分叉和 compaction。分叉继承 ID 仍带 `_序号` 后缀，用量只归原来源但占用分叉本地 Context；真实 compaction 仍为 `status === "completed"`，完整升序历史保留压缩前消息，压缩边界后的新 assistant 恢复 Context。全树 Total 5,080、费用 `$0.00504`、上下文上限 128,000 → 32,000 和回退费用 `$0.000149` 均未变化。

旧版宿主使用校验 npm SHA-512 完整性的官方 `@opencode/cli-darwin-arm64` 独立二进制，未修改日常 OpenCode 安装、用户配置或调用付费模型。当前 SDK 的已验证宿主列表更新为 2.0.11、2.0.22、2.0.24；2.0.9 / 2.0.10 未在本轮复测，保留下方历史记录，不据 smoke 可运行范围扩展兼容声明。

验证产物：
- OpenCode 2.0.24：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-gka7v0`。
- OpenCode 2.0.22：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-RpSxaf`。
- OpenCode 2.0.11：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-NQbaNC`。

## 2026-10-05 · 自动价格 patch 与 npm 发布链路（本地验证）

环境：macOS、Node.js v22.23.2、插件包仍为 0.4.4，SDK 仍锁定 2.0.11。本轮只修改价格更新与发布自动化、测试和文档，未更新真实价格快照、未推送提交或标签、未创建 GitHub Release，也未实际发布 npm。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 101 项通过，新增 16 项价格刷新／发布回归验证 |
| `npm run build` | 通过 |
| `npm pack --dry-run` | 通过，执行真实 `prepack` 构建 |
| `npm publish --dry-run` | 通过，完整执行类型检查、101 项测试与构建；未写入 registry |
| GitHub 工作流 | 通过 actionlint 1.7.12、YAML 解析和 bash 语法检查；检查工具来自官方发行且校验 SHA-256 |
| npm 只读查询 | 当前 `0.4.4` 已存在；发布状态为 `published=true`，价格恢复状态为 `retry=false` |

发布测试在临时仓库和本地 bare remote 中实际运行 `npm version patch`、受限提交、带注释标签及 `git push --atomic`，验证 `0.4.4 → 0.4.5` 的两个 package 文件同步、仅提交三个允许文件、版本钩子不执行，以及并发更新 `main` 时不覆盖远端提交或留下孤立标签。另覆盖未完成价格版本按原标签重试、禁止每日任务发布未完成的手动版本、已占用版本／标签、registry 故障与错误响应、锁文件不一致、`latest` 倒退和发布可见性延迟。

价格刷新覆盖无变化时跨日期保持字节不变、忽略未导入的上游元数据，以及新增、移除、零价、缓存、Reasoning 和档位差异。独立临时副本将全部生成模型的已有费率改为另一组数字，重新运行价格与用量测试，确认正常调价不再被写死的旧费率断言拦住；算法固定夹具和人工价格例外的精确断言仍保留。

真实 GitHub 定时任务、机器人推送／Release／dispatch 和 npm OIDC 写入尚未执行；需将这些变更提交到默认分支，并满足发布说明中的权限及 Trusted Publisher 配置后，在实际工作流中验证。此次未重新运行 OpenCode TUI smoke，之前已验证的宿主结果保留在下方。

## 2026-10-02 · smoke 宿主版本策略与兼容性

环境：macOS、Node.js v22.23.2、插件包 0.4.3。OpenCode SDK 仍精确锁定 2.0.11，未随本机 CLI 升级；本机默认宿主为 Homebrew 安装的 OpenCode 2.0.22。旧版基准使用校验 npm SHA-512 完整性的官方 `@opencode/cli-darwin-arm64@2.0.11` 独立二进制，没有降级或修改日常安装。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 85 项通过，含 6 项 smoke 版本与二进制选择回归测试 |
| `npm run build` | 通过，两版 smoke 的 `npm pack` 均执行真实构建 |
| `npm run test:smoke`，默认宿主 2.0.22 | 完整通过 |
| `OPENCODE_BIN=… npm run test:smoke`，独立宿主 2.0.11 | 完整通过 |

版本检查不再把补丁版本列为白名单：允许稳定版 `>=2.0.9 <3.0.0` 运行实际集成检查。尚未与当前 SDK 验证的宿主会输出警告，但不被提前拒绝；当前已验证列表为 2.0.11、2.0.22。低于最低版本、其他主版本以及无法解析的稳定版输出仍会失败。版本检查通过本身不代表兼容性已验证。`OPENCODE_BIN` 统一用于版本探测、隔离服务端与 TUI；相对路径在切换到临时项目之前解析，结果文件记录实际宿主版本与所选二进制。

本轮保留全部原有 token、费用、上下文、布局、子代理、TPS 与 TTFT 断言，并修正测试夹具的时序：实时场景提供多段、300ms 间隔的模拟文本，避免短片段被宿主批处理合并或跨出 2s TPS 窗口；模拟流在 TUI 观察到实时指标后才结束。隔离 CLI 配置关闭持久标签页，避免不同 TUI 进程复用其他会话的焦点；详细模式滚动持续等待真实目标行可见，避免旧宿主在重新排版前处理 End。压缩模拟响应使用宿主要求的结构化摘要格式。现有 OpenCode 配置未修改，也未调用付费模型。

两版真实宿主新增验证：分叉为独立根，继承 assistant ID 保留 `_序号` 后缀；继承消息仍占被查看会话的 Context，但不重复累计用量或 Steps；分叉自己的调用单独计价。真实压缩投影为 `status === "completed"`，`order: "asc"` 的完整历史仍保留压缩前消息，压缩后没有新 assistant 时隐藏旧 Context，新消息恢复 Context，compaction 不计为 assistant step。原有全树 Total 5,080、成本 `$0.00504`、上下文上限 128,000 → 32,000 与原厂回退价 `$0.000149` 均保持通过。

验证产物：
- OpenCode 2.0.22：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-93KAN2`。
- OpenCode 2.0.11：`/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/token-usage-smoke-p0SsRF`。

产物包含 `result.json`、终端捕获、已隐藏服务器密码的日志，以及流式事件、生成中的消息和压缩消息诊断文件。2.0.9、2.0.10 的历史记录保留在下方，本轮未重新执行这两个宿主；后续版本仍需实际运行 smoke，不能据版本范围宣称兼容。

## v0.4.3 开发验证（`/usage` 模型费率展示）

验证日期：2026-09-29。Node.js v22.23.2；SDK 2.0.11；真实宿主使用隔离的 `@opencode/cli-darwin-arm64@2.0.11`，包版本仍为 0.4.2。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 69 项通过 |
| `npm run build` | 通过 |
| `npm run test:smoke` | 通过，打包产物 + 真实 OpenCode 2.0.11 + 本地模拟提供商 |

`/usage` 的 By Model 详细模式按逐消息估算实际采用的 OpenCode／内置快照价格及上下文档位列出五类 token 费率和调用数；紧凑模式不显示费率。自动化测试覆盖同模型跨来源／档位、Reasoning 沿用 Output、零价、缺价和 `partial`，并核对逐模型与全树费用。真实宿主测试验证 160 × 54 与 100 × 28 终端的展开／收起、48 × 28 终端的单列费率，以及内置快照回退来源；未向付费模型发送请求。测试产物保存在 `/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/token-usage-smoke-4RnnLf`。

## v0.4.2（正确性与刷新性能）

验证日期：2026-09-26。Node.js v22.23.2；SDK 2.0.11；真实宿主使用校验 npm SHA-512 完整性的 `@opencode/cli-darwin-arm64@2.0.11` 隔离二进制。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 67 项通过 |
| `npm run build` | 通过 |
| `npm run test:smoke` | 通过，打包产物 + 真实 OpenCode 2.0.11 + 本地模拟提供商；新增删除会话后的 context 清理断言 |

TTFT 的快照先到、step 结束先到，以及缺少结束事件三种情况都有保留期清理测试；快照后继续收到 delta 时恢复实时估算，不提前丢失 TTFT。无关会话的创建与分叉不触发当前树刷新；新子代理仍立即纳入，切换会话仍隔离旧请求。流式性能更新使用每次完整快照预计算的历史基线，不再为每个 delta 遍历全部历史。

大会话树测试包含根会话和 80 个子会话：首次完整读取 161 个消息页；单个子会话变化后的完整快照只重读该会话的 1 页，跨会话读取同时最多 4 个。每次仍重新枚举子会话，以发现新增与删除；分页失败或请求超时不会替换上一次完整快照，重试后恢复。被查看会话的 Context 按 `SessionInfo.revert.messageID` 截断有效消息，再应用最后一次已完成 compaction 边界；测试覆盖回退、重新生成和压缩，阶段性回退不会扣除已产生的全树费用。

`context` 钩子累计记录 MCP 等待与存储写入耗时；MCP 名称缓存 30 秒，并在连接状态变化时失效。存储写入按会话顺序异步执行，模型请求不等待持久化完成；删除事件会等待该会话未完成的写入后清理 `context/<sessionID>`。自动化测试验证缓存、写入顺序、延迟与删除竞争；打包集成测试确认真实宿主删除会话后 RPC 返回空估算。

## v0.4.0（子代理用量浮窗）

验证日期：2026-09-24。Node.js v22.23.2；SDK 2.0.11，隔离的真实 OpenCode 2.0.11 宿主。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 62 项通过 |
| `npm run build` | 通过 |
| `npm run test:smoke` | 通过，打包产物 + 真实 OpenCode 2.0.11 + 本地模拟提供商 |

子代理视图原本通过 `session.composer.top` 常驻展示完整面板，挤占对话区高度；现在仅保留 `Token Usage · Context … · Total … · Cost … · TPS …` 一行实时摘要，不显示快捷键。点击该行可打开宿主原生居中弹窗；摘要与弹窗共享同一控制器及完整面板的精确数字和实时 TPS/TTFT。Esc 关闭浮窗后摘要继续刷新，不影响子代理运行。根会话侧边栏与 `/usage` 的五区详细弹窗保持原有入口。

真实终端集成在完成父／子代理调用后，确认子代理摘要显示 `Context 1,270 / 128,000 (1.0%)`、`Total 5,080`、`Cost <$0.01` 与实时 TPS，且没有快捷键或额外完整用量行。鼠标点击摘要打开的弹窗显示全树 `Steps 4`、`Input 400`、`Cache Read 4,000`；Esc 关闭后摘要保留，关闭浮窗未向模型发送消息。原有根会话 `/usage`、窄终端详细弹窗、活动模型切换与费用回退集成检查继续通过。

## v0.4.0（`/usage` 原生弹窗）

验证日期：2026-09-23。Node.js v22.23.2；`@opencode/plugin`、`@opencode/client` 等 SDK 精确锁定 2.0.11。弹窗布局参考本地 OpenCode 2.0.15 源码中的 `dialog-status.tsx`、`dialog-debug.tsx` 和 `dialog-shell-output.tsx`，通过插件公开的斜杠命令、弹窗、`session.hook("context")` 和 RPC 接口实现，并在真实 OpenCode 2.0.11 宿主中验证。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 62 项通过 |
| `npm run build` | 通过，输出 ESM 与类型声明 |
| `npm run test:smoke` | 通过，使用 `.tgz` 安装产物、真实 OpenCode 2.0.11 与本地模拟提供商 |

`/usage` 仅在会话页面注册为 CLI 斜杠／命令面板命令，打开原生弹窗而不向模型发送新消息。弹窗按当前查看会话展示最后一次已完成压缩后的上下文用量；五类 token 的占比以该条 assistant 消息的已用 context 为分母，窗口占用率以活动模型上下文上限为分母。会话树明细沿用侧边栏的完整分页、子代理汇总和分叉继承去重口径；按模型汇总的费用与全树 Est. Cost 共用逐消息计价规则，分别处理免费、缺价、`partial` 及内置官方价格回退。

自动化测试新增：五类 context 分类百分比、压缩边界与未知上限；混合模型和 compaction、价格回退、免费与缺价时逐模型费用对全树费用的核对；弹窗详细快照在子会话、刷新失败恢复和切换会话时的生命周期。打包集成测试确认空会话不会伪造上下文占用，真实 `/usage` 可打开与关闭、显示 1,270 token 当前上下文分类和模型费用；100 × 28 终端内滚动可到达模型费用；真实子代理合并后显示全树 5,080 token；切换活动模型后弹窗上限变为 32,000，历史消息费用仍列在原模型下。2.0.11 子代理视图最初处于宿主的子代理覆盖层，不提供斜杠输入；其全树面板验证继续由 `session.composer.top` 覆盖。

新增 **Context Sources · estimated**：服务端只在 `context` 钩子中观察最近一次已组装的模型请求，按可识别的消息文本、系统工具定义／Code Mode 目录、系统提示词、技能文本／目录、MCP 指令／工具以及其他内容分别估算，持久化的仅是六类数值、模型和采样时间；CLI 通过位置限定的 RPC 读取。估算使用 UTF-8 字节数近似，不是提供商真实 token 归因，媒体负载及提供商包装无法准确计量，也不会与含输出／推理的实测 Context 相加一致。未捕获过请求的会话显示不可用；服务端插件或 RPC 不可用时仍显示实测统计。测试覆盖六类独立归因、占比分母、无技能/MCP 时的零值、Code Mode 后续项目指令、工具结果媒体忽略、无效 RPC 数据，以及 RPC 缓慢／失败时不阻塞实测用量或串会话。真实 2.0.11 打包集成验证了请求钩子记录与 CLI 弹窗读取均生效。

## v0.4.0（`/usage` 弹窗信息架构重构）

验证日期：2026-09-23。Node.js v22.23.2；SDK 仍精确锁定 2.0.11。本轮只改弹窗的数据映射与呈现，统计与定价逻辑不变。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 62 项通过 |
| `npm run build` | 通过 |
| `npm run test:smoke` | 通过，真实 OpenCode 2.0.11 + 本地模拟提供商 |

信息架构由 `Context / Context Sources / Session Tree / Est. Cost by Model` 改为 **Context Window / Last Request / Context Breakdown / Session / By Model**：Context Window 只呈现上下文占用（分母为活动模型上限）并带条形图；原 Context 内的五类 token 迁入 Last Request 并补充该次请求的缓存率；`Context Sources · estimated` 改名 Context Breakdown；`Session Tree` 改名 Session，因为面板本来就是全树汇总而非树结构；`Est. Cost by Model` 改名 By Model。标题下方新增一行显示会话名与活动模型（多模型时显示模型数量），正文不再重复模型名，弹窗改用宿主 `centered` 选项垂直居中。

默认紧凑模式使用 K/M 缩写（< 1,000 精确、< 1,000,000 一位小数 K、≥ 1,000,000 两位小数 M，四舍五入不会出现 `1000.0K`），隐藏零值行，并把 Context Breakdown 的两类工具合并为 `Tools` 行按占比降序；按 `d` 切换详细模式，恢复精确数字、零值行、`System Tools` / `MCP Tools` 拆分以及 Session 逐类明细（含 Calls）。Session 单行汇总为 `steps · calls · tokens · cached% · cost`，其中 calls 与 By Model 各行同源，可与逐模型行核对。条形图宽度、Last Request 双列与内容宽度随宿主 `large` 档（88 列）收敛，窄终端自动改为单列并收窄条长。

自动化测试新增：`formatCompact` 边界、`bar` 填充与越界、`requestRows` 的紧凑／详细两态、`summarize().calls` 与 `summaryRows`、`countLabel` 单复数、`breakdownRows` 的工具合并、降序与零值策略。打包集成测试确认紧凑与详细两种模式可切换、`Used / Limit` 显示 `1.3K / 128.0K (1.0%)`、Context Breakdown 显示 `Tools` 合并行与条形图、Session 单行汇总、By Model 逐模型费用，以及 100 × 28 终端内滚动仍可到达模型费用。

尚未实现（属于后续评估）：真实的分叉／分支树统计、进度条以外的窗口告警色阶、公开价格目录。

## v0.3.3（GPT 与 Claude Fast 价格）

验证日期：2026-09-23。根据 [OpenAI API Pricing](https://developers.openai.com/api/docs/pricing) 与 [Claude Platform Pricing](https://platform.claude.com/docs/en/about-claude/pricing)，为当前快照中官方支持 Fast mode 的 GPT-5.5、GPT-5.6 Sol/Terra/Luna、GPT-6 Astra/Sol/Luna，以及 Claude Opus 4.8/5/5.5 分别加入独立 Fast 条目。Fast 费率按官方长上下文档位与缓存倍率记录；GPT-5.5 Fast 未公布长上下文费率，超过 272,000 个传入 token 时显示不可估价。条目分别限制到官方支持 Fast mode 的 OpenAI 与 Anthropic provider；快照由 76 个模型增至 86 个。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 51 项通过，覆盖 Fast 费率、缓存倍率、长上下文边界及普通版价格隔离 |
| `npm run build` | 通过 |

本轮只改动价格目录、对应测试及价格说明，未重跑打包集成 smoke 测试。

## v0.3.2（GPT-6 Sol / Luna 价格更新，SDK 2.0.11）

验证日期：2026-09-23。根据 [OpenAI API 更新日志](https://developers.openai.com/api/docs/changelog)，`gpt-6-sol` 和 `gpt-6-luna` 于 2026-09-22 发布；[官方定价页](https://developers.openai.com/api/docs/pricing)列出两者的 Standard 短、长上下文四类 token 费率。内置快照由 72 个模型增至 74 个。根据 [Sol](https://developers.openai.com/api/docs/models/gpt-6-sol) 与 [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) 模型说明，传入 token 超过 272,000 时才使用长上下文价格；同轮也将已有 OpenAI 条目的边界从 271,999 校正为 272,000。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 45 项通过，新增两款模型的费率、精确匹配和档位边界断言 |
| `npm run build` | 通过 |

本轮未重跑 `npm run test:smoke`；下方的打包集成记录对应更新前的 72 模型快照。

## v0.3.1（SDK 2.0.11）

验证日期：2026-09-23。环境：macOS、Node.js v22.23.2、npm 10.9.8、OpenCode v2.0.11；`@opencode/plugin`、`@opencode/client`、`@opencode/schema` 和 `@opencode/theme` 均精确锁定为 2.0.11。

### 自动化检查

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 44 项通过 |
| `npm run build` | 通过，输出 ESM 与类型声明 |
| `npm run test:smoke` | 通过，使用实际 `.tgz` 安装产物和真实 OpenCode 2.0.11 |

SDK 从 2.0.9 升级到 2.0.11 后，四个顶层 OpenCode 包及锁文件中的传递依赖均已统一到 2.0.11。`@opencode/plugin` 两版的导出结构一致；包内容差异除依赖版本外，仅为 `ToastOptions` 新增可选的 `sessionID` 类型字段。

本次发放在内置官方价格快照中新增 Anthropic `claude-opus-5-5`（2026-09-22 发布，$4 / $20，5 分钟缓存写入 $5，缓存读取按官方 0.05 倍基础输入价计为 $0.20），OpenRouter 圆点写法 `claude-opus-5.5` 注册为精确别名；快照由 71 个模型增至 72 个，新增测试锁定官方费率、0.05 倍缓存读取乘率、OpenRouter 与 Bedrock 包装格式匹配。

新增共享性能监视器测试覆盖：查看会话 A 时捕获独立会话 B 的流，切换到 B 后立即恢复实时 TPS/TTFT；生成中切走、继续接收 delta 再切回；控制器销毁重建后恢复共享流；不同会话树隔离、新子代理即时纳入，以及删除会话清理运行期状态。既有重复事件去重与完成后收敛为精确 TPS 的断言继续通过。

新增 Steps 计数覆盖：`summarize` 对带与不带 `tokens` 的 assistant 消息各计一个 step、compaction 与 user 消息不计、无 summary 时显示 `—`；`uniqueMessages` 链路上分叉继承副本不重复计数（快照 2 个 step、独立分叉树 1 个 step）、compaction 不产生 step、孙会话视图与根视图同为 6 个 step；行序断言锁定 Context → Steps → Input，无 Context 时 Steps 位于面板第一行。基准行数由 6 行调整为 7 行。

v0.3.0 成本测试覆盖：assistant 与 compaction 按消息实际 `model` 和五类 token 分别计算，混合模型树各自采用对应价格，消息自带 `cost` 不参与主 Est. Cost。当前 OpenCode 模型目录中的完整适用价格优先；适用档位或实际使用类别缺价时，整条消息回退到内置官方快照，不拼接两套费率。官方目录测试锁定 72 个 2026-03-22 至 2026-09-22 发布的模型、来源 URL、唯一 ID、OpenAI/xAI/通义千问/MiniMax/Sakana 长上下文与上下文档位边界，以及 OpenRouter、Bedrock、Vertex 等包装格式和明确别名；相似名称不得猜价。目录按 OpenCode 当前模型目录（`temp/models.json`，210 个模型）补齐主流厂商：OpenAI、Anthropic、Google、xAI、Mistral、Cohere 之外新增 Z.ai（GLM）、DeepSeek、Moonshot（Kimi）、阿里云百炼（Qwen）、小米（MiMo）、MiniMax、腾讯（混元）、StepFun、Meta、Inception、Upstage、Arcee AI、ByteDance Seed、Sakana、Aion Labs、美团（LongCat）；DeepSeek V4.1 Flash 与 V4 Pro 按厂商官方峰值最高价估算，旧 Flash、Vision Exp 和日期版本通过精确别名匹配。Step 5 Preview 的缓存写入按官方“cache-miss Input 包含首次缓存写入”规则使用 `$1 / M`。OpenRouter 圆点写法 `claude-opus-4.7`/`4.8`/`5.5`、官方 ChatGPT SKU `chat-latest`（别名 `gpt-chat-latest`）、Mercury 2.5、Solar Pro 4、Seed 2.1 Turbo、Fugu 版本、Aion 的 `aion-labs/` 前缀与 LongCat 网关链路同样通过精确别名匹配。窗口外的 `grok-4.20`、Fast/Priority 档、图片/音频/视频、免费与无官方标准价的模型均不收录；`kwaipilot/kat-coder-pro-v2.5`、`inclusionai/ling-3.0-*` 和 `bytedance-seed/seed-2.0-code` 只有网关或第三方报价，未据此猜价。缺价显示 `Est. Cost —`，已知小计与缺价消息并存时显示 `· partial`，明确零价显示 `$0.00`。

### 真实 OpenCode 集成

隔离 smoke 测试确认打包插件可加载；空会话隐藏无数据行并显示 `Steps 0`；在独立会话已经开始慢速流后，同一 TUI 切换过去会立即显示 `TPS ~…` 与 TTFT，完成后变为无 `~` 的精确 TPS；既有 token、上下文刷新、真实子代理全树累计、会话局部上下文及模型切换验证均继续通过。Steps 在真实集成中断言为：首条 assistant 完成后 `Steps 1` 且行序位于 Context 与 Input 之间；真实子代理场景下根视图与子代理视图均为 `Steps 4`（父 3 条 + 子 1 条），而被查看会话自身仍为 1。按 OpenCode 夹具价格计算，首条调用为 `$0.00126`，四条父/子代理调用累计 `$0.00504`；根会话切换到另一价格模型后，历史消息仍按自身模型保持 `$0.00504`，Context 则从 128,000 上限同步切换到 32,000。另一个模型在 OpenCode 目录中明确为 `cost: []`，其 `gpt-5.6-luna` 调用由打包产物内置官方价格计算为 `$0.000149`，TUI 显示 `Est. Cost <$0.01`；安装包同时断言包含 `dist/core/pricing/pricing.js`、类型声明与 `docs/pricing.md`。本次 smoke 使用官方 `@opencode/cli-darwin-arm64@2.0.11` 的隔离二进制（安装于 `/private/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/opencode/isolated-cli-2011`，机器默认宿主仍为 2.0.14，未放宽版本断言），测试产物保存在 `/var/folders/rw/bmx6c8hd737brl55m0_ff_b80000gn/T/token-usage-smoke-Zq62zn`。

### 验证边界

当前 SDK 2.0.11 与宿主 2.0.11 的组合已完整验证。验证时机器默认宿主已是 2.0.14，因此 smoke 使用校验完整性的官方 `@opencode/cli-darwin-arm64@2.0.11` 隔离二进制，没有放宽宿主版本断言。2.0.9 和 2.0.10 宿主的历史验证记录保留在下方，但升级 SDK 后未重新执行这两个旧宿主的打包矩阵。后续升级 SDK 或宿主时，仍需重新核对消息模型字段、模型价格结构、分叉副本、compaction 排序及 step/delta 事件语义。官方价格是 2026-09-23 的版本内快照，采用标准同步 API 公开价；DeepSeek 峰谷计费采用峰值最高价作为保守上界。网关溢价、区域价、免费额度、折扣、工具费及无法由五类 token 表示的计费不在估算内，详细范围见 `docs/pricing.md`。

## v0.2.1（TPS 与 TTFT）

验证日期：2026-09-20。环境：macOS、Node.js v22.23.2、npm 10.9.8、OpenCode v2.0.11；插件 SDK 依赖为 2.0.9。

### 自动化检查

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 29 项通过 |
| `npm run build` | 通过，输出 ESM 与类型声明，包括 `dist/core/performance.js` |
| `npm pack --dry-run` | 通过，`@chenlongapps/opencode-token-usage@0.2.1` 包含 19 个文件，压缩后约 20 KB |
| `npm publish --dry-run` | 通过，完整执行 `prepublishOnly`、`prepack` 并确认 public access；未写入 registry |
| `npm run test:smoke` | 通过，使用实际 `chenlongapps-opencode-token-usage-0.2.1.tgz` 安装产物 |

npm 发布前检查确认无作用域名称 `opencode-token-usage` 已由其他作者占用，因此本项目使用与 GitHub 仓库所有者一致的 `@chenlongapps/opencode-token-usage`。`0.2.1` 已发布到 [npm](https://www.npmjs.com/package/@chenlongapps/opencode-token-usage)，registry 查询确认 `latest` 指向 `0.2.1`。包元数据、公开 registry、GitHub Actions CI 与 Trusted Publishing/OIDC 发布工作流均已配置。`npm audit` 报告 2 个 low、11 个 moderate、0 个 high、0 个 critical，均来自固定的 OpenCode 2.0.9 / OpenTUI / OpenTelemetry 依赖链，当前锁定版本下没有可直接应用的完整修复。

新增测试覆盖：已完成 assistant 的 Output + Reasoning / 流式总时长加权 TPS；无效时间、零输出与 compaction 排除；reasoning/tool 历史 TTFT、纯文本历史不伪造样本、运行期样本覆盖历史；文本、推理、工具输入三类流式增量；UTF-8 字节估算、重复事件去重、并发活动流合并；无关会话忽略、新建子代理即时纳入、切换会话树清理；流式更新不读取数据源，完成后从估算 TPS 收敛到精确 TPS；性能行位于用量与费用之后，与前一组间隔一行，并保持格式与缺失隐藏。

### 真实 OpenCode 集成

`scripts/smoke.mjs` 使用带固定延迟的本地 OpenAI 兼容流，在真实 OpenCode 服务和 160 × 54 TUI 中验证：

- 空会话隐藏 TPS、TTFT、Context、Cache Write 与 Est. Cost，不显示伪零性能值。
- 第一段文本到达时，面板显示 `TPS ~2.4 tok/s` 与 `TTFT 0.4s`；`~` 明确表示按 UTF-8 字节估算的活动流速度。
- assistant 完成并刷新快照后，TPS 自动变为无 `~` 的 `62.9 tok/s`。打包产物的 `historicalPerformance` 返回 62.893… tok/s，且同屏 OpenCode 自带消息状态也显示 62.9 tok/s。
- 行顺序为 Context、五类 token、Cache Rate、Total、Est. Cost、空行、TPS、TTFT；Est. Cost 隐藏时仍在最后一条用量行后空一行。原有上下文、真实子代理全树累计与模型切换测试继续通过。
- 安装包包含 `dist/core/performance.js` 及其类型声明；结果文件记录宿主版本 2.0.11、Total 5,080 和性能值。
- scoped 包安装在 `node_modules/@chenlongapps/opencode-token-usage` 后，根入口、TUI 入口和所有运行时断言均通过。

### 口径与验证边界

- 精确 TPS 沿用 OpenCode 2 当前口径：全树可用 assistant 样本的 `Σ(Output + Reasoning) ÷ Σ(time.streamed - time.created)`；compaction 不参与。活动生成优先显示 UTF-8 增量按 4 字节/token 换算的估计值，多个活动流先合并 token 与时长再相除，最多每 100ms 发布一次且不触发完整快照读取。
- TTFT 从 `session.step.started.data.started` 到首个 `session.text.delta`、`session.reasoning.delta` 或 `session.tool.input.delta`。运行期样本可精确测量；历史 reasoning/tool 内容可使用自身 `time.created`，纯文本历史缺少首 token 时间，故不纳入平均。
- 2.0.11 的事件字段、流式显示、精确 TPS、子代理事件归属与打包加载已通过上述真实测试。SDK 仍固定 2.0.9；升级 SDK 或宿主到更高版本时仍需重新核对 step/delta 时间语义、compaction 排序和分叉副本规则。
- 实时 TPS 是近似展示，中文、emoji、工具 JSON 等不同 UTF-8 字节分布会影响 4 字节/token 的误差；完成后以服务端真实 token 与时间替换。

## v0.2.0（上下文用量）

验证日期：2026-09-20。环境：macOS、Node.js v22.23.2、npm 10.9.8、OpenCode v2.0.10；插件 SDK 依赖为 2.0.9。

### 自动化检查

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 23 项通过 |
| `npm run build` | 通过，输出 ESM 与类型声明 |
| `npm run test:smoke` | 通过，使用实际 `.tgz` 安装产物 |

新增测试覆盖：上下文取五类 token 之和、压缩边界（`completed` 重置窗口，`running` 与 `failed` 不重置）、跳过没有上报用量的消息、未知上限（缺失、零、负数、NaN、Infinity）隐藏、百分比超过 100%、上下文行位于面板第一行且百分比同行；视图消息顺序与被查看会话隔离；模型切换后重新读取上限；刷新失败时保留上次上下文并标注未更新。

### 真实 OpenCode 集成

`scripts/smoke.mjs` 沿用 v0.1.0 的隔离方式，并新增上下文断言：

- 空会话：面板保持 Input、Output、Reasoning、Cache Read、Cache Rate、Total 六行零值，不出现 `/ 128,000`、Context 行、Cache Write 与 Est. Cost。
- 首条 assistant 完成后：`Context  1,270 / 128,000 (1.0%)`，且该行出现在 `Input` 行之上（终端逐行比对行号）。同一时刻宿主自带侧边栏为 `Context 1,270 tokens 1% used`，用量与插件一致（宿主百分比取整，插件保留一位小数）。
- 子代理视图：树的累计 `Total 5,080`，而上下文仍为 `1,270 / 128,000 (1.0%)`，确认上下文只反映被查看会话、不随子树累计。
- 切换到 `usage-test/large`（夹具上限 32,000）后无需新消息即同步：`Context 1,270 / 32,000 (4.0%)`。
- 打包产物导出的 `contextUsage` / `viewedMessages` 直接断言为 `used 1270`、`limit 128000`、`percent 1.0`。

### 接口适配与验证边界

- 上下文口径参照 OpenCode 2.0.10 打包产物的侧边栏实现（`Ws`/`S6`）：最后一次 `completed` 压缩之后、最后一条带 `tokens` 的 assistant 消息的五类 token 之和。SDK 依赖仍为 2.0.9，2.0.9 宿主未单独核对这一显示算法。
- 宿主 `Ws` 还使用 `session.revert` 作为搜索上界；本版本不读取 revert 状态，回退会话的取值可能与宿主不同。
- 分母使用被查看会话的**活动模型**，而不是产生该用量的消息自身记录的模型；会话中途切换模型后两者可能不同。
- Est. Cost 与上下文上限使用同一活动模型解析规则，同样不使用消息自身记录的 `model` 字段：混合模型会话的 Est. Cost 按查看时活动模型统一重算，不等于各模型实际账单之和。真实集成只验证了单夹具模型下的价格重算，混合模型的失真未单独断言。
- 不显示进度条，上下文百分比与用量同行；行值加标签约 31 字符，窄侧边栏可能换行，响应式布局与进度条留待后续版本。
- 夹具 `usage-test/large` 的上下文上限改为 32,000 以便观测模型切换，`usage-test/small` 保持 128,000。

## v0.1.0

验证日期：2026-09-19。环境：macOS、Node.js v22.23.2、npm 10.9.8、OpenCode v2.0.10；插件 SDK 依赖为 2.0.9。

### 自动化检查

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 18 项通过 |
| `npm run build` | 通过，输出 ESM 与类型声明 |
| `npm run test:smoke` | 通过，使用实际 `.tgz` 安装产物 |

单元及组件逻辑测试覆盖五类 token、零值和缺失字段、缓存命中率、逗号分组与四舍五入边界、普通及缓存价格、推理费用、价格阶梯的严格阈值、免费模型、缺失价格、模型重算、多层后代、历史分页、compaction、继承历史去重、重复事件、请求隔离、卸载、读取失败与恢复。

游标适配还有独立回归测试：后续消息页不得重新传入 `order`；子会话游标自身包含 `parentID` 过滤条件。

### 真实 OpenCode 集成

`scripts/smoke.mjs` 在独立临时目录中执行 `npm pack` 与 `npm install`，使用安装后的根目录入口加载插件。真实 OpenCode 服务通过本地 OpenAI 兼容模拟端点生成消息，并调用内置 subagent 工具创建子代理。推理返回是固定测试数据，不是付费模型响应。

Python 3 为真实 TUI 提供 160 × 54 的伪终端，终端输出经 xterm 解析后进行断言并保存文本和 ANSI 捕获。

已验证：

- 主插件激活、TUI 插件加载；安装包包含根目录 `index.js` / `tui.js`、编译产物及类型声明。
- 空会话隐藏零值的 Cache Write 与 Est. Cost；基础统计行、宿主标题、Context 与费用区继续保留。
- 首条 assistant 完成后无需重新进入会话即可刷新：Input 100、Output 50、Reasoning 20、Cache Read 1,000、Cache Write 100，Total 1,270。
- 父会话三条 assistant 消息和一个真实子代理的一条消息共同累计为 Total 5,080，显示为 `5,080`。
- 父视图与子代理视图都显示 Input 400、Output 200、Reasoning 80、Cache Read 4,000、Cache Write 400、Cache Rate 83.3%。
- 切换根会话活动模型后，重新读取 `usage-test/large` 的价格并重算费用；模型切换费用重算另有数值单元断言。

### 接口适配与验证边界

- 2.0.10 的本地目录加载器通过根部 `index` / `tui` 文件发现入口，仅有 package exports 不足以加载本地目录，因此包包含转发入口；2.0.9 兼容性也已验证。
- 2.0.10 在子代理视图中不挂载侧边栏；通过官方 `session.composer.top` 插槽显示同一完整面板；2.0.9 兼容性也已验证。
- 完整历史使用 `message.list`，不使用会在压缩后截断历史的 `session.context`。
- 分叉副本识别依赖 2.0.9 的消息 ID 后缀约定；更高 OpenCode 版本尚未验证。
- 多层分页、压缩与分叉去重、故障恢复由自动化逻辑测试覆盖；真实 TUI 验证覆盖加载、正常消息、一级真实子代理和模型切换。

重现时运行 README 中的检查命令。烟雾测试会输出临时产物目录，包含 `result.json`、`plugins.json`、各阶段终端捕获和已隐藏服务器密码的日志。

## 2026-09-25 · 原厂价格半自动更新

`npm run prices:update` 从 models.dev API 提取经审核的原厂 Provider 自家文本型号，生成离线 `src/core/pricing/prices.generated.ts`：本次为 283 条生成价格，叠加已核实例外后为 296 条。脚本重跑时确认生成内容不变（新增、删除、变化均为 0）。例外与原厂过滤在 `src/core/pricing/overrides.ts`，精确别名在 `src/core/pricing/aliases.ts`；网关/地域/订阅报价不作为数据源。

已通过 `npm run typecheck`、55 项 `npm test` 和 `npm run build`。使用临时安装的 OpenCode v2.0.11 运行 `npm run test:smoke`，打包安装后的插件通过侧边栏、`/usage`、真实子代理、模型切换、无 OpenCode 价格时的内置回退等检查；打包产物包含生成快照、别名和例外模块。当前机器默认 OpenCode v2.0.16 未参与本次集成验证。
