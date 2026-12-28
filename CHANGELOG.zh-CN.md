# 更新日志

[English](CHANGELOG.md) | 简体中文

按版本倒序记录主要功能、行为变更与修复。条目依据 Git 标签之间的实际差异整理；带标签版本的日期取自标签记录，不等同于 npm 上架时间。早期未打标签版本单独列于文末，日期取自对应提交。仅同步 models.dev 价格快照的连续补丁版本可能合并为一个版本区间；每个版本仍保留各自的 compare 链接。

价格条目反映对应版本的内置快照，不代表当前费率或提供商账单。当前用法与统计口径见 [README.zh-CN.md](README.zh-CN.md)，历史检查及验证边界见[验证记录](docs/verification.md)。

## [未发布]

暂无未发布变更。

## [0.5.86] - 2026-12-28

### 变更

- `Run Time`／`Time` 改为合并当前查看会话及其后代的执行区间，不再只累加被查看会话自身的已完成轮次。并行重叠只计一次，整个子树都空闲的间隔不计；父会话空闲时，经 `session.active()` 确认仍在运行的后代继续计时。所有在线区间共用同一时钟 tick，重叠轮次不会被重复累加；缺失时间仍显示 `—`。

## [0.5.78 – 0.5.85] - 2026-12-25 – 2026-12-28

- 8 个补丁版本同步 models.dev 原厂价格快照。

## [0.5.77] - 2026-12-25

### 变更

- 价格工作流检查 models.dev 的频率由每 4 小时改为每 8 小时。离线快照、审核规则与发布路径不变。

## [0.5.68 – 0.5.76] - 2026-12-22 – 2026-12-25

- 9 个补丁版本同步 models.dev 原厂价格快照。

## [0.5.67] - 2026-12-22

### 变更

- 侧边栏全树缓存指标更名为 `Overall Cache Rate`，并补充累计公式说明（`Σ Cache Read ÷ Σ (Input + Cache Read + Cache Write)`）。计算逻辑、统计范围与精度不变。Last Request 仍使用 `Cache Rate`，由分组明确其单次请求口径；OpenCode 原生 `cached` 仍只反映最近一次已上报请求。

## [0.5.65 – 0.5.66] - 2026-12-22

- 2 个补丁版本同步 models.dev 原厂价格快照。

## [0.5.64] - 2026-12-21

### 变更

- 冒烟夹具改用共享的 `concentratedText` 常量构造集中交付与 done-only 响应，使模拟提供商、插件历史 TPS 检查与原生页脚检查不会彼此漂移。统计口径不变。

## [0.5.58 – 0.5.63] - 2026-12-19 – 2026-12-21

- 6 个补丁版本同步 models.dev 原厂价格快照。`v0.5.58` 的标签日期早于 `v0.5.57`；此处按版本排序，日期保留标签记录原值。

## [0.5.57] - 2026-12-20

### 变更

- OpenTUI Core 和 Solid 开发依赖从 0.8.4 升至 0.9.18，SDK 保持 2.3.0，同级依赖范围不变。
- 固定宿主为 OpenCode 2.5.0（最低）、2.5.1 和 2.6.4，完整冒烟均须通过。最近三个稳定版复用同一份 tarball，重叠版本只执行一次并保留强制检查。仅动态新增宿主的失败不阻塞发布并触发 Issue 反馈。

## [0.5.50 – 0.5.56] - 2026-12-17 – 2026-12-19

- 7 个补丁版本同步 models.dev 原厂价格快照。

## [0.5.49] - 2026-12-17

### 修复

- npm 安装允许与 OpenCode 2.5.1／2.6.0 使用的 OpenTUI 0.9.13／0.9.18 同级依赖共存，保留原有 0.8.4。
- 在真实宿主冒烟中核对 OpenCode 2.6.0 的原生 TPS 和缓存命中率显示，不改动插件统计口径。

## [0.5.45 – 0.5.48] - 2026-12-16 – 2026-12-17

- 4 个补丁版本同步 models.dev 原厂价格快照。

## [0.5.44] - 2026-12-15

### 变更

- 安装包改为直接发布 `src/` 下的 TypeScript 与 TSX 源码，经 `./src/index.ts` 与 `./src/tui.tsx` 导出。`dist` 构建、Babel／Solid TSX 转换、`prepack` 准备步骤及旧版 `index.js`／`tui.js` 入口文件均已移除；打包与安装不再需要编译，本地开发也不再构建。
- 最低宿主改为 OpenCode 2.5.0，这是首个经核实会在已安装包内转换 Solid TSX 的版本线；更低版本可激活服务端，但可能渲染不出侧边栏。SDK 仍固定为 2.3.0，固定矩阵为 2.5.0 与 2.5.1。

## [0.5.43] - 2026-12-15

### 变更

- 打包准备从独立的 `build` 脚本改为由 `scripts/prepare-tui.mjs` 支撑的 `prepack` 钩子，`npm pack` 始终基于当前源码重建 `dist`，已删除的模块不会残留在安装包中。

## [0.5.22 – 0.5.42] - 2026-12-04 – 2026-12-15

- 21 个补丁版本同步 models.dev 原厂价格快照。

## [0.5.21] - 2026-12-03

### 新增

- 打包冒烟检查移入可复用的 `.github/actions/opencode-smoke` action，并新增定时 `compatibility-latest` 工作流检查近期稳定宿主，失败时开启或复用同一个 Issue。

### 修复

- 自动发布不再因历史 CI 记录缺少新增的固定宿主 job 而整体失败。`detect` 会把缺少 job、产物过期或包来自其他提交的记录记为诊断并跳过，继续查找同一 SHA 的其他运行；全部不满足时才对同一 SHA 请求一次完整 CI。固定宿主测试失败、API 故障、不可信运行和产物摘要／SHA 异常仍然直接中止。
- CI 拉取完整源码历史，使发布调度可从任意提交比较推送范围；证据校验也会拒绝并非由 `release` 运行产出的匹配产物。历史提交不再需要自带 `.github/actions/opencode-smoke` 或 `scripts/compatibility.mjs`，tarball 仍由目标提交构建。

## [0.5.20] - 2026-11-30

- 同步 models.dev 原厂价格快照。

## [0.5.19] - 2026-12-01

### 修复

- 实时与历史 TPS 现在依据 OpenCode 的提供商原生元数据，而非模型名，区分完整推理轨迹与提供商摘要、加密／脱敏链或思考签名。摘要字节不进入实时窗口；仅暴露摘要的 step 即使交付跨度超过 100ms，历史 TPS 也使用 `streamed − created` 跨度。
- 已完成的历史 TPS 现在是最终值，不再加 `~` 前缀；该标记仅用于实时流式估算。冒烟期望已与隐藏推理对齐。

## [0.5.18] - 2026-11-30

### 修复

- CI 证据改为信任运行的 `head_sha`，不再从工作流显示标题中解析提交 SHA；发布复用产物前会枚举并校验该运行的产物 ID、摘要与源 SHA。
- CI 与发布工作流不再设置自定义运行名称，运行以工作流标识；发布文档说明了源 SHA 的选择方式。

## [0.5.17] - 2026-11-30

### 新增

- 新增自动发布工作流：校验后升级 patch 版本、原子推送提交与标签，并触发 npm OIDC 发布。未完成的发布可按原版本恢复，工作流也会配置推送提交所用的 Git 身份。

### 修复

- 加入滚动动画后，OpenCode 2.0.28 不再丢失侧边栏。该宿主的 `@opentui/solid` 较旧且没有 `onAnimationTick`，原有具名 ESM 导入在链接阶段失败，整个 TUI 插件被跳过。现在改为从命名空间导入解析帧绑定，不可用时面板直接显示新值；支持该绑定的宿主继续保留 180ms 滚动。

## [0.5.16] - 2026-11-29

### 新增

- 侧边栏累计数字会从屏幕上已有的值滚动到新值。首个完整快照、新出现的行及切换会话直接显示新值。该效果只属于展示层，统计、定价、控制器行为及历史读取均不变。TPS、TTFT 和 Run Time 不做补间，因为它们刷新频繁，较长的动画会一直追不上。

## [0.5.15] - 2026-11-29

### 变更

- 更新日志改为两个文件：`CHANGELOG.md` 保存英文历史，`CHANGELOG.zh-CN.md` 保存中文历史，两者互相链接。

## [0.5.14] - 2026-11-28

### 新增

- 侧边栏 `Token Usage` 标题悬停时高亮整行，两个弹窗中可点击的 `esc` 与 `d details` 文字由 muted 变为 base，与宿主自身的鼠标反馈一致。悬停状态仅存在于指针，不会打开弹窗、改变统计或发送消息。

## [0.5.13] - 2026-11-28

### 变更

- 源码按职责分层：`src/core/`（用量与上下文统计、TPS／TTFT、耗时、价格快照）、`src/services/`（V2 API、控制器、实时监视器、上下文捕获）、`src/ui/`（组件、面板、弹窗与展示转换）；`src/tui.tsx` 只保留插件入口挂载。统计口径、界面布局与公开行为不变。
- 构建脚本递归转换 `dist` 下全部 JSX 产物（含嵌套组件目录），不再只处理单个 `tui.jsx`；Babel 无输出时直接失败。包导出入口与打包内容不变。
- 价格快照、发布与价格更新脚本、价格工作流、ESLint 忽略项及文档同步改用 `src/core/pricing/` 路径。

## [0.5.12] - 2026-11-28

- 同步 models.dev 原厂价格快照。

## [0.5.11] - 2026-11-27

- 同步 models.dev 原厂价格快照。

## [0.5.10] - 2026-11-27

- 同步 models.dev 原厂价格快照。

## [0.5.9] - 2026-11-27

- 同步 models.dev 原厂价格快照。

## [0.5.8] - 2026-11-26

- 同步 models.dev 原厂价格快照。

## [0.5.7] - 2026-11-26

### 修复

- 历史 TPS 改用全树 `Σ(Output + Reasoning) ÷ Σ(采用的时长)`：有效的 `streamed − firstToken` 至少 100ms 时使用原生交付跨度；不足一个宿主增量合并周期或首 token 时间缺失／无效时，回退到有效且至少 100ms 的 `streamed − created` 整请求时长，任一已计样本回退则整项带 `~`。`completed` 可能包含工具结算，不作为回退。
- 无法计时的 step 不贡献 TPS 的分子或分母；集中交付或仅在 done 中返回内容时，不再把整段输出算成数万 tok/s。
- 冒烟夹具新增集中交付与 done-only 响应，覆盖原生页脚与插件历史 TPS 的降级行为。

## [0.5.6] - 2026-11-26

- 同步 models.dev 原厂价格快照。

## [0.5.5] - 2026-11-25

- 同步 models.dev 原厂价格快照。

## [0.5.4] - 2026-11-25

- 同步 models.dev 原厂价格快照。

## [0.5.3] - 2026-11-24

- 同步 models.dev 原厂价格快照。

## [0.5.2] - 2026-11-24

- 同步 models.dev 原厂价格快照。

## [0.5.1] - 2026-11-23

### 变更

- 实时 TPS 保留 2 秒快速窗口，增加最长 30 秒的稀疏交付回退和自适应静默过期。不改变历史 TPS 或 TTFT；正估算值低于 `0.1` 时显示 `~<0.1 tok/s`。
- 中英文 README 同步 TPS 行为说明，安装说明改用最新版本。

## [0.5.0] - 2026-11-23

### 变更

- 内置价格快照按 models.dev 的标准模型或计费 SKU 保留一套费率：优先采用原厂非零价，没有时选用网关或其他提供商的参考价。插件运行时仍不联网查询价格。
- 完整非零的 OpenCode 价格优先，价格不完整时按整条消息回退。明确区分独立计费模式，不套用基础型号费率。
- 仅对已核实对应付费型号的 Free SKU 使用参考价，并在 `By Model` 标注 `Free usage reference`；其他有效零价仍保留（已核实的端点例外除外）。估算费用不代表实际扣费。

## [0.4.28] - 2026-11-20

- 同步 models.dev 原厂价格快照。

## [0.4.27] - 2026-11-19

- 同步 models.dev 原厂价格快照。

## [0.4.26] - 2026-11-17

- 同步 models.dev 原厂价格快照。

## [0.4.25] - 2026-11-17

### 变更

- OpenCode SDK 升至 2.3.0，OpenTUI 升至 0.8.4，Solid 与编译器升至 1.9.16；项目仍支持 Node.js 22+ 工具链，OpenTUI 独立原生运行时的 Node.js 要求见兼容性说明。
- 完整打包集成检查在 OpenCode 2.0.28 和 2.3.0 上通过；冒烟夹具按实际模型请求核验子代理汇总，并修复 PTY 输出跨块时的 UTF-8 解码。
- CI 新增上述两个固定宿主的完整冒烟矩阵及诊断产物。

## [0.4.24] - 2026-11-15

### 变更

- 插件详情命令统一为 `/token-usage`，不再注册 `/usage` 别名，避免与 OpenCode 原生命令冲突；侧边栏标题点击与命令面板入口仍可用。
- TTFT 优先采用原生首 token 事件与历史时间，避免 delta 缓冲延迟；历史 TPS 排除首 token 前等待，旧宿主保留回退。重试复用消息 ID 时隔离旧样本。
- 同步中英文升级与兼容性说明，补齐 0.4.12–0.4.23 更新日志。OpenCode 2.0.28 完整打包回归及 2.3.0 详情／原生性能专项已在既有验证中通过；2.3.0 完整冒烟仍有子代理总量夹具不匹配，不能视为完整兼容。

## [0.4.23] - 2026-11-13

- 同步 models.dev 原厂价格快照。

## [0.4.22] - 2026-11-13

- 同步 models.dev 原厂价格快照。
- 定价回归测试不再依赖动态目录的固定模型数量。

## [0.4.21] - 2026-11-10

- 同步 models.dev 原厂价格快照。

## [0.4.20] - 2026-11-10

- 同步 models.dev 原厂价格快照。

## [0.4.19] - 2026-10-30

- 同步 models.dev 原厂价格快照。
- 价格快照检查频率由每天调整为每 4 小时。

## [0.4.18] - 2026-10-27

- 同步 models.dev 原厂价格快照。

## [0.4.17] - 2026-10-24

- 同步 models.dev 原厂价格快照。

## [0.4.16] - 2026-10-23

- 同步 models.dev 原厂价格快照。
- 更新中英文功能与开发文档。

## [0.4.15] - 2026-10-22

- 同步 models.dev 原厂价格快照。
- 实时 TPS 仅在单响应累计至少 20 个估算 token、当前窗口至少三批且跨度至少 500ms 时显示。

## [0.4.14] - 2026-10-21

- 同步 models.dev 原厂价格快照。
- 修复自动价格更新的多档费率测试，使用固定夹具覆盖档位选择。

## [0.4.13] - 2026-10-20

- 同步 models.dev 原厂价格快照。

## [0.4.12] - 2026-10-18

- 同步 models.dev 原厂价格快照。

## [0.4.11] - 2026-10-15

### 变更

- 同步 models.dev 原厂价格快照：新增 NVIDIA `nvidia/nemotron-3.5-super-vl-120b-a12b` 条目，移除 `nvidia/nemotron-3-super-120b-a12b` 条目。

## [0.4.10] - 2026-10-14

### 变更

- 更新 models.dev 原厂价格快照。
- 补充真实 OpenCode 2.0.28 的打包集成验证。

### 修复

- 保留完整首轮耗时：尚无首次 idle 的新会话中，synthetic 投递、steer 与工具延续不再重置 `Run Time` 起点。
- 等待重连校时时保留同一开放轮次的可信耗时显示，避免历史刷新将其归零；完成、回退删除与历史替换仍以原生历史为准。
- 通过服务端活动集合对账离屏及静默流，回收丢失结束事件的流、事件去重状态与 TTFT 观察；仍运行的工具、重试及首 token 等待不会按静默时长误清理，查询失败时保留状态并重试。
- 构建前清理 `dist`，避免已删除模块和其他旧产物进入安装包。

## [0.4.9] - 2026-10-10

### 新增

- 运行中以 `~` 显示含当前轮已过去时间的会话累计耗时估算，首轮非零估算也可见；完成或中断后恢复原生已完成耗时，不预测最终或剩余时间。
- 使用服务端时间锚点与共享 500ms 单调时钟推进耗时；时钟更新只操作内存，不定时读取消息历史。
- 左键单击侧边栏 `Token Usage` 标题打开与 `/usage` 相同的详情弹窗，不发送模型消息；拖选和非左键不会误触。

### 变更

- 实时 TPS 合并 100ms 内的增量，首批仅作基线，至少观察 500ms 后才显示估算，平滑改为按经过时间推进。
- 流式增量静默 2 秒后，实时 TPS 在内存中过期并回退历史值；无历史值时隐藏，恢复输出后重新建立基线。
- 各入口隐藏确认零值的 `Run Time`／`Time`，不留下空行；非零实时估算、不可用和未更新标记仍保留。

## [0.4.8] - 2026-10-10

### 新增

- 侧边栏、子代理摘要／弹窗及 `/usage` 显示当前查看会话的累计原生对话耗时。每轮只计最终已完成回答，不额外累加子代理耗时；侧边栏和完整面板中的 `Run Time` 位于末行。
- 从保留的完整消息历史恢复耗时，处理同轮回答替换、压缩、分叉和回退；缺失时间显示不可用，读取失败保留旧值并标注未更新。

### 变更

- 提高小额费用的显示精度：正值低于 `$0.001` 显示 `<$0.001`，至 `$0.01`（含）显示三位小数，更大金额显示两位；明确零价仍显示 `$0.00`。

## [0.4.7] - 2026-10-09

### 新增

- `Last Request` 显示所选 assistant 消息的实测请求时间，与 `Context Breakdown` 的估算采样时间分开。

### 修复

- 将 `Last Request` 与模型上下文上限解耦，未知或无效上限不再隐藏已上报的 token 明细与缓存率。
- 实时 TPS 的平滑状态由增量更新，而不是由读取推进，避免侧边栏、子代理与详情弹窗同时读取时影响结果。
- MCP 元数据读取默认最多等待 100ms；超时或失败复用旧缓存，无缓存时跳过本次来源估算，迟到响应不覆盖新缓存。
- npm 发布可见性校验改为默认共用 10 分钟总预算，支持配置超时与轮询间隔、输出进度并保留真实错误，减少 registry 延迟造成的“假失败”。

## [0.4.6] - 2026-10-08

### 变更

- OpenCode SDK 从 2.0.11 升级至 2.0.24，OpenTUI 同步至 0.5.14。
- 来源估算兼容新版 `part.media.mediaType` 与旧版 `part.mediaType`，仍不将媒体负载当作文本 token。
- 更新 models.dev 原厂价格快照。
- 明确 OpenTUI 原生 Node 运行时要求 Node >=26.4；项目的 Node.js 22+ 工具链要求不变，插件 TUI 在 OpenCode 宿主内运行，启用 `engine-strict` 时须满足依赖的引擎要求。

## [0.4.5] - 2026-10-07

### 变更

- 价格更新任务从创建待审 PR 改为校验后自动升级 patch、原子推送提交与标签，并触发 npm OIDC 发布；快照无变化时不发布。
- 未完成的自动价格发布重试原标签；registry 故障不再当作版本不存在，并防止 `latest` 倒退。
- 上游无相关变化时保持生成文件不变，避免仅更新时间戳触发发布。
- 更新 models.dev 原厂价格快照。

## [0.4.4] - 2026-10-02

### 变更

- 实时 TPS 改用约 2 秒的近期滚动窗口和平滑值，不再将首 token 前的等待计入实时交付速度；完成后仍使用已上报用量计算历史 TPS。
- smoke 检查允许稳定版 OpenCode 2.0.9 及以上的 2.x 宿主实际运行；未验证版本警告后继续检查，不将版本检查通过等同于兼容性验证。
- 支持通过 `OPENCODE_BIN` 统一选择版本探测、服务端和 TUI 使用的二进制，并补充真实分叉、压缩及消息排序检查。
- 更新 models.dev 原厂价格快照。

## [0.4.3] - 2026-09-29

### 新增

- `/usage` 的 By Model 详细模式展示实际采用的五类 token 费率、OpenCode／内置快照来源、上下文档位及调用数。

### 变更

- 缓存未变化会话的完整消息历史并限制跨会话读取并发，减少大会话树中单个会话变化后的重复读取。
- 流式性能更新复用预先计算的历史基线，不再为每个增量遍历全部历史；无关会话事件不触发当前树刷新。
- 来源估算缓存 MCP 元数据，按会话异步持久化，减少模型请求等待；删除会话时清理已保存的估算。
- 更新 models.dev 原厂价格快照。

### 修复

- 按回退消息截断被查看会话的上下文，再应用已完成压缩边界。
- 修复历史快照、结束事件到达顺序及结束事件缺失时的 TTFT 保留与清理。

## [0.4.2] - 2026-09-25

### 新增

- `npm run prices:update` 从 models.dev 提取审核过的原厂文本模型价格，生成离线快照。
- 每日价格检查工作流：通过校验后创建或更新同一个待审 PR，此版本尚不自动合并或发布。
- 支持独立 Reasoning 费率，未单列时沿用 Output 费率。

### 变更

- 将生成价格、精确别名、原厂来源白名单与人工价格例外拆分维护；插件运行与构建均不联网下载价格。

## [0.4.1] - 2026-09-24

### 新增

- 子代理视图改用 Context、Total、Cost、TPS 单行实时摘要；点击打开居中的完整统计弹窗，Esc 关闭后摘要继续刷新，不中断子代理。

### 变更

- 将完整面板的 `Cost` 更名为 `Est. Cost`，强调费用为估算值而非提供商账单。

### 修复

- 修复用量面板文本意外换行的问题。

## [0.4.0] - 2026-09-23

### 新增

- `/usage` 原生居中详情弹窗，不向模型发送消息，支持滚动及 Escape 关闭。
- Context Window、Last Request、Context Breakdown、Session、By Model 五个独立区域，展示上下文、请求明细、来源估算、全树汇总和逐模型费用。
- 默认紧凑模式使用 K/M 数字、隐藏零值并合并工具分类；按 `d` 切换精确数字、零值行和完整分类，布局适配窄终端。
- 通过服务端 `context` 钩子记录最近组装请求的六类来源估算，仅保存分类数值，不保存提示词正文；RPC 不可用时仍显示实测统计。

## [0.3.4] - 2026-09-23

### 新增

- 增加 OpenAI GPT 与 Anthropic Claude Opus Fast 模式的独立价格条目，限制为对应原厂提供商，避免混用普通模型或网关费率。
- 对未公开的 Fast 长上下文价格保持不可估价，不推测缺失费率。

## [0.3.3] - 2026-09-23

### 新增

- 增加 Meta Muse Spark Contributor 条件价，明确其允许 Meta 将提示词与回答用于训练的适用条件。

### 修复

- 完善 OpenCode 零价与内置快照的选择：完整非零 OpenCode 价格优先；完整零价仅在快照覆盖实际使用的 token 类别时才被替代，否则保留零价。
- 网关模型匹配增加终尾 `-free`／`:free` 的精确基础 ID 查找，不剥离其他后缀或按相似名称猜价。

## [0.3.2] - 2026-09-23

### 新增

- 增加 GPT-6 Sol 与 GPT-6 Luna 的官方短、长上下文价格。

### 修复

- 将相关 OpenAI 模型的长上下文切换边界校正为传入 token 超过 272,000。

## [0.3.1] - 2026-09-23

### 新增

- 增加 Claude Opus 5.5 的官方价格、缓存费率及 OpenRouter 精确别名。

## [0.3.0] - 2026-09-23

### 新增

- 内置可追溯的厂商官方价格快照，支持价格档位、缓存、推理，以及网关精确 ID、明确别名和已知包装格式匹配。
- 区分明确免费、价格不可用与仅部分消息可计价的 `partial` 状态。

### 变更

- 费用改为按每条 assistant／compaction 消息记录的实际模型分别估算，不再按当前活动模型统一重算历史。
- 完整适用的 OpenCode 价格优先，缺价时整条消息回退内置快照，不拼接两套费率。

## [0.2.5] - 2026-09-22

### 新增

- 显示全会话树的 `Steps`：每条 assistant 消息计一步，不要求其已上报 tokens，用户与 compaction 消息不计，分叉继承副本不重复计数。

## [0.2.4] - 2026-09-22

### 修复

- 共享性能监视器在插件生命周期内捕获各会话的流，切换到已开始生成的会话、切走后返回或重建视图时可恢复实时 TPS／TTFT。
- 隔离不同会话树的性能样本，删除会话时清理其运行期状态。

## [0.2.3] - 2026-09-20

### 变更

- OpenCode SDK 依赖升级并固定至 2.0.11。
- 增加简体中文 README、插件预览图，并完善版本提交、标签推送与发布说明。

## [0.2.2] - 2026-09-20

### 变更

- 仅同步 `package.json` 与锁文件中的版本号，无运行时功能变更。

## 早期未打标签版本

以下版本由提交中的包版本、差异及验证记录确认；链接指向提交范围或源码，不虚构版本标签。日期为提交日期，不据此推断 npm 发布时间。

### [0.2.1] - 2026-09-20

- 增加 TPS 与 TTFT；实时 TPS 使用可观察流式增量估算并标记 `~`，完成后回到已上报 token 与时长计算的历史值。
- 支持文本、推理和工具输入增量，合并并发流、去重事件，流式性能更新不读取完整历史。
- 使用 `@chenlongapps/opencode-token-usage` 包名完成首次 npm 发布，并增加 CI 与 npm Trusted Publishing／OIDC 发布工作流。

### [0.2.0] - 2026-09-20

- 增加当前查看会话的 `Context`：最近一次已完成压缩后的上下文用量／活动模型上限及一位小数百分比，不随子树累计。
- 模型切换后同步更新上限；缺少可靠用量或有效上限时隐藏，允许百分比超过 100%。

### [0.1.0] - 2026-09-19

- 提供 OpenCode 2 主插件与 TUI 入口，在侧边栏及子代理视图展示用量。
- 分页读取完整会话树，累计五类 token、缓存命中率与 Total，并去重分叉继承消息。
- 提供按当前活动模型及价格档位计算的初版费用估算、千位分组与零值隐藏。
- 支持事件驱动刷新、会话切换隔离，以及读取失败时的不可用／未更新提示与自动恢复。

[未发布]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.86...HEAD
[0.5.86]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.85...v0.5.86
[0.5.85]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.84...v0.5.85
[0.5.84]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.83...v0.5.84
[0.5.83]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.82...v0.5.83
[0.5.82]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.81...v0.5.82
[0.5.81]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.80...v0.5.81
[0.5.80]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.79...v0.5.80
[0.5.79]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.78...v0.5.79
[0.5.78]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.77...v0.5.78
[0.5.77]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.76...v0.5.77
[0.5.76]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.75...v0.5.76
[0.5.75]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.74...v0.5.75
[0.5.74]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.73...v0.5.74
[0.5.73]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.72...v0.5.73
[0.5.72]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.71...v0.5.72
[0.5.71]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.70...v0.5.71
[0.5.70]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.69...v0.5.70
[0.5.69]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.68...v0.5.69
[0.5.68]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.67...v0.5.68
[0.5.67]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.66...v0.5.67
[0.5.66]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.65...v0.5.66
[0.5.65]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.64...v0.5.65
[0.5.64]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.63...v0.5.64
[0.5.63]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.62...v0.5.63
[0.5.62]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.61...v0.5.62
[0.5.61]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.60...v0.5.61
[0.5.60]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.59...v0.5.60
[0.5.59]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.58...v0.5.59
[0.5.58]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.57...v0.5.58
[0.5.57]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.56...v0.5.57
[0.5.56]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.55...v0.5.56
[0.5.55]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.54...v0.5.55
[0.5.54]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.53...v0.5.54
[0.5.53]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.52...v0.5.53
[0.5.52]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.51...v0.5.52
[0.5.51]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.50...v0.5.51
[0.5.50]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.49...v0.5.50
[0.5.49]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.48...v0.5.49
[0.5.48]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.47...v0.5.48
[0.5.47]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.46...v0.5.47
[0.5.46]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.45...v0.5.46
[0.5.45]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.44...v0.5.45
[0.5.44]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.43...v0.5.44
[0.5.43]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.42...v0.5.43
[0.5.42]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.41...v0.5.42
[0.5.41]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.40...v0.5.41
[0.5.40]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.39...v0.5.40
[0.5.39]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.38...v0.5.39
[0.5.38]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.37...v0.5.38
[0.5.37]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.36...v0.5.37
[0.5.36]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.35...v0.5.36
[0.5.35]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.34...v0.5.35
[0.5.34]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.33...v0.5.34
[0.5.33]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.32...v0.5.33
[0.5.32]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.31...v0.5.32
[0.5.31]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.30...v0.5.31
[0.5.30]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.29...v0.5.30
[0.5.29]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.28...v0.5.29
[0.5.28]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.27...v0.5.28
[0.5.27]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.26...v0.5.27
[0.5.26]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.25...v0.5.26
[0.5.25]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.24...v0.5.25
[0.5.24]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.23...v0.5.24
[0.5.23]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.22...v0.5.23
[0.5.22]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.21...v0.5.22
[0.5.21]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.20...v0.5.21
[0.5.20]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.19...v0.5.20
[0.5.19]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.18...v0.5.19
[0.5.18]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.17...v0.5.18
[0.5.17]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.16...v0.5.17
[0.5.16]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.15...v0.5.16
[0.5.15]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.14...v0.5.15
[0.5.14]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.13...v0.5.14
[0.5.13]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.12...v0.5.13
[0.5.12]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.11...v0.5.12
[0.5.11]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.10...v0.5.11
[0.5.10]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.9...v0.5.10
[0.5.9]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.8...v0.5.9
[0.5.8]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.7...v0.5.8
[0.5.7]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.6...v0.5.7
[0.5.6]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.5...v0.5.6
[0.5.5]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.4...v0.5.5
[0.5.4]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.3...v0.5.4
[0.5.3]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.2...v0.5.3
[0.5.2]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.28...v0.5.0
[0.4.28]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.27...v0.4.28
[0.4.27]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.26...v0.4.27
[0.4.26]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.25...v0.4.26
[0.4.25]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.24...v0.4.25
[0.4.24]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.23...v0.4.24
[0.4.23]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.22...v0.4.23
[0.4.22]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.21...v0.4.22
[0.4.21]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.20...v0.4.21
[0.4.20]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.19...v0.4.20
[0.4.19]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.18...v0.4.19
[0.4.18]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.17...v0.4.18
[0.4.17]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.16...v0.4.17
[0.4.16]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.15...v0.4.16
[0.4.15]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.14...v0.4.15
[0.4.14]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.13...v0.4.14
[0.4.13]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.12...v0.4.13
[0.4.12]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.11...v0.4.12
[0.4.11]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.10...v0.4.11
[0.4.10]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.9...v0.4.10
[0.4.9]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.8...v0.4.9
[0.4.8]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.7...v0.4.8
[0.4.7]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.6...v0.4.7
[0.4.6]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.5...v0.4.6
[0.4.5]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.4...v0.4.5
[0.4.4]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.3...v0.4.4
[0.4.3]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.3.4...v0.4.0
[0.3.4]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.3.3...v0.3.4
[0.3.3]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.3.2...v0.3.3
[0.3.2]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.2.5...v0.3.0
[0.2.5]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/chenlongapps/opencode-token-usage/compare/dd0df79...v0.2.2
[0.2.1]: https://github.com/chenlongapps/opencode-token-usage/compare/49f63fa...dd0df79
[0.2.0]: https://github.com/chenlongapps/opencode-token-usage/compare/1e3aec0...49f63fa
[0.1.0]: https://github.com/chenlongapps/opencode-token-usage/tree/1e3aec0

[0.5.78 – 0.5.85]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.77...v0.5.85
[0.5.68 – 0.5.76]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.67...v0.5.76
[0.5.65 – 0.5.66]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.64...v0.5.66
[0.5.58 – 0.5.63]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.57...v0.5.63
[0.5.50 – 0.5.56]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.49...v0.5.56
[0.5.45 – 0.5.48]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.44...v0.5.48
[0.5.22 – 0.5.42]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.21...v0.5.42
