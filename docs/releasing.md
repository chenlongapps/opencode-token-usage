# npm 发布

包名为 [`@chenlongapps/opencode-token-usage`](https://www.npmjs.com/package/@chenlongapps/opencode-token-usage)，首次发布版本为 `0.2.1`。无作用域名称 `opencode-token-usage` 已由其他作者注册。

## 自动发布

```text
Pull Request ────→ CI（只做检查）
main Push ───────→ CI ──失败／取消──→ 结束
                    └──全部通过──→ Auto release
                                     ├──版本没变／已完成──→ 结束
                                     └──待发布或待补全──→ Publish to npm
                                                            ├──发布或复用同一份包
                                                            ├──核对 npm 内容与可见性
                                                            └──确认或补建 Tag、GitHub Release
```

1. [`ci.yml`](../.github/workflows/ci.yml) 运行 lint、typecheck、test、build 和实际打包。控制器固定来自触发运行的那份 `main` 修订：`verify` 先检出 `github.sha` 作为可信控制器，再把目标提交检出到 `source/`，lint、typecheck、test、build 在该目录按目标提交自己的脚本执行，`pack` 则由 `main` 的 `release-ci.mjs` 以该目录为工作目录运行；smoke 同样用 `main` 的复合 action 与 `scripts/smoke.mjs`，只把包元数据和 `dist` 期望清单指向 `source/`。因此历史提交无需包含当前的 `.github/actions/opencode-smoke` 或 `scripts/compatibility.mjs`，而 tarball 的 `gitHead`、清单 SHA、产物名仍只来自目标提交。`resolve` 读取 `scripts/compatibility.mjs` 中的固定兼容宿主（最低 2.0.28、各历史 minor 代表 2.1.4／2.2.7、当前 SDK 2.3.0），再从 npm 解析最近三个稳定版本并与固定集合去重，当前为 2.4.1–2.4.3。所有 smoke job 共用 `verify` 打出的同一份 tarball，记录实际安装版本并按版本上传诊断产物。固定宿主失败会使 CI 失败并阻止发布；最新稳定版 job 允许失败，由 `compatibility-report` 汇总并告警，不影响 `auto-release`。CI 在 Push 前后两个 SHA 之间比较稳定版本号；一次 Push 含多条 Commit 时是最终 `package.json` 的版本。普通 Push 不进入 npm 发布队列。
2. [`auto-release.yml`](../.github/workflows/auto-release.yml) 接收 CI 的 `workflow_run: completed`。它校验来源仓库、工作流、`main`、事件、结论、运行 ID、attempt、必需 job 和产物。若某个历史 CI 记录缺少当前矩阵新增的固定宿主 job（例如后来加入的 `smoke (2.1.4)`）或产物已过期，只记录诊断并跳过该记录，继续查找同一 SHA 的其他有效运行；全部不满足时才对同一 SHA 请求一次完整 CI，而不是终止发布。API 故障、不可信仓库、产物摘要或 SHA 绑定异常不会被跳过，仍会中止发布。普通 Push 的源 SHA 取可信的 CI `head_sha`；手动构建历史提交时，从绑定到该 CI 运行的产物名读取经 CI 输入校验的源 SHA，并在发布时再与包清单、`gitHead` 和完整性摘要交叉验证，不依赖运行标题等展示字段。上游运行若因旧矩阵无法授权，会回退到按该提交搜索其他证据。只有版本升级或明确恢复才检查 npm 与 Tag。通过后显式 dispatch `publish.yml`，传递固定的 CI 运行、attempt、产物 ID 和源 commit SHA。
3. [`publish.yml`](../.github/workflows/publish.yml) 独立运行，重新验证这些标识、当前 `main` 历史、归档摘要、tarball 的 SHA-512 和包内名字、版本、`gitHead`。发布只上传 `package.tgz`，禁用生命周期脚本，不安装项目依赖或重新打包。目标版本已存在时，只有 npm 的 `dist.integrity` 与 CI 包一致才能继续补全；仅明确的 npm 404 表示不存在。
4. 新发布验证目标版本、`dist.integrity` 和 `latest`；已存在的相同版本只核对该版本和完整性。通过后，独立的 `contents: write` job 创建或确认指向同一 SHA 的 annotated `vX.Y.Z` 和 GitHub Release。已有 Tag 不移动，已有 Release 不重写。校验最多等待 10 分钟（每 10 秒一次，单次请求最多 30 秒且受剩余预算约束）。

[`compatibility-latest.yml`](../.github/workflows/compatibility-latest.yml) 每日 02:23 UTC（北京时间 10:23）运行，也可在 `main` 手动触发。它只解析 npm 最近三个稳定版本，用当前 `main` 构建一次 tarball，并按版本运行完整 smoke。失败会创建或复用 `OpenCode X latest compatibility failure` issue，同时在运行摘要和注解中标记；它从不发布，也不构成发布门禁。npm 元数据不可用或包构建失败时该工作流会失败，但不会影响已经完成的 CI／发布链路。

发布新版本时：

```bash
npm version patch --no-git-tag-version
git add package.json package-lock.json
git commit -m "release: new version"
git push
```

`minor`／`major` 同理。可以随 PR 合入 `main`；分支上的 PR CI 结果不能授权发布。

## 重试与恢复

| 状态 | 操作与结果 |
| --- | --- |
| CI 失败或取消 | 没有发布。对同一 SHA 修复暂时故障可重跑 CI；若要修改代码且尚未发布、也没有旧 Tag，可将修复合入 `main` 后手动恢复新 SHA 上的同版本。 |
| npm 发布失败或返回含糊 | 确认 registry 是否已接收，然后重跑 **Publish to npm**，或用 **Auto release** 指定原 CI 运行。 |
| npm 已存在，但 Tag 或 Release 缺失 | 重跑原发布，或用原 CI 运行恢复。校验同一 tarball 与 SHA 后补全；不会再次执行 `npm publish`。 |
| Tag 已存在，npm 还没有该版本 | 必须使用指向该 Tag 的准确 CI SHA。已有 Tag 不代表 CI 通过。Tag 指向不同 SHA 或 npm 已存在不同内容时停止。 |
| CI 产物丢失、超过 30 天或运行已换 attempt | 用 **Auto release** 指定原 SHA；复用可用的成功产物，否则请求对同一 SHA 的新 CI。若 origin 或包内容不能重现，停止；不使用当前 `main` 的包冒充旧构建。 |
| 历史 CI 记录缺少新增的固定宿主 job | 无需重跑旧工作流：**Auto release** 会跳过不满足当前矩阵的记录，并在没有其他有效证据时对同一 SHA 触发一次使用当前 `main` 工具的完整 CI。日志会逐个记录跳过原因，不用旧记录降级发布门禁。 |
| 多个版本或连续 Push | 每个 `main` Push 保留独立 CI。发布队列一次只处理一个运行，最多等待 100 个，不取消进行中的发布；GitHub 调度顺序并非 SemVer 顺序。已被更高 npm `latest` 超过且尚未发布的版本正常跳过，避免 `latest` 倒退。较新 `main` 不会改变旧运行的目标 SHA。 |

```bash
gh workflow run auto-release.yml --ref main -f ci_run_id=123456789
gh workflow run auto-release.yml --ref main -f sha="$RELEASE_SHA" # 40 位提交 SHA
# 恢复当前 main 的准确 SHA，也可不填输入：
gh workflow run auto-release.yml --ref main
```

两个输入只能选一个。若 Tag 已存在，选择 Tag 对应的准确 SHA；需验证历史提交时，SHA 必须仍在 `main` 第一父链上。CI 控制器与 smoke 工具始终来自当前 `main`，目标提交只需包含可构建、可测试的插件源码，不再要求它自带新版的打包或 smoke 脚本。旧流程发布的版本可能没有当前格式的产物；若其 GitHub Release 缺失，须人工核对历史 npm provenance、Tag 和提交，再恢复历史 Release。不要调度旧标签上的工作流或移动已有标签。

`detect` 的失败信息按来源区分：`missing a successful <job>`／`artifact has expired` 属于可跳过的证据不足；`did not pass <job>` 是固定宿主门禁失败，直接阻止发布；`GitHub API ...: HTTP <status>` 是 API 或网络故障，需重试而不是换用别的记录；`not a successful trusted main run`、`Invalid npm artifact source`、`does not match` 属于信任或产物完整性问题，必须人工核对。

发布成功后某个 GitHub 写入失败，可重跑失败 job；若 CI 已重新运行或产物已过期，通过 Auto release 获得新的引用。npm 可见性超时不等于写入失败，重跑会先查实际状态。

```bash
gh run list --workflow ci.yml --branch main --limit 5
gh run list --workflow publish.yml --branch main --limit 5
npm view @chenlongapps/opencode-token-usage@X.Y.Z version gitHead dist.integrity --json
npm view @chenlongapps/opencode-token-usage dist-tags --json
```

## 自动价格 patch

[`update-prices.yml`](../.github/workflows/update-prices.yml) 每 4 小时检查 models.dev，也可在 `main` 手动启动。快照无变化时结束；有变化时先检查差异及允许修改的三个文件，再同步提升 patch 并快进推送价格提交。GitHub 不会为 `GITHUB_TOKEN` 推送自动运行 CI，因此价格任务显式 dispatch `ci.yml` 并传入刚推送的准确 SHA。从这个提交开始使用相同的完整 CI 和发布链路。

未上架的手动版本会使价格任务延期。属于价格更新的未完成版本（包括 npm 已发布但尚缺 Tag 或 Release）会按原价格提交 SHA 恢复，避免再次提升 patch。并行 Push 若先改变 `main`，价格提交的非快进推送会失败。完整测试在价格提交进入 `main` 后进行；若失败，该版本不会发布，后续价格更新会等待当前版本恢复。如果仓库的规则要求所有改动通过 PR 才能进 `main`，现有价格机器人直推策略需要按仓库规则调整。

## GitHub 和 npm 设置

- **npm：**已有 Trusted Publisher 无需更改。仍用 `chenlongapps` / `opencode-token-usage` / **`publish.yml`**，允许 `npm publish`；不需要 `NPM_TOKEN`。`publish.yml` 在 GitHub 托管 runner 用 Node.js 24、npm >=11.5.1 和 `id-token: write` 运行。如果 npm 的 Trusted Publisher 配置了 Environment name，发布 job 必须使用同名 GitHub environment。
- **GitHub：**启用 Actions，并允许对应 job 获得 `actions: write`（显式 dispatch）和 `contents: write`（创建 Tag／Release；价格任务还需快进写 `main`），兼容性告警 job 需要 `issues: write`。`GITHUB_TOKEN` 创建 Tag 或 Release 不会触发后续工作流，这条链路不依赖此类事件。PR 必需检查保留 `verify` 与 `smoke (2.0.28)`、`smoke (2.1.4)`、`smoke (2.2.7)`、`smoke (2.3.0)`；动态解析的最新稳定版 job 不应设为必需检查。固定版本由 `scripts/compatibility.mjs` 的 `FIXED_OPENCODE_VERSIONS` 决定，`scripts/release-ci.mjs` 从同一常量生成发布授权检查；增减固定版本时须同步更新 GitHub 分支保护。
- **Provenance：**`npm publish --provenance` 为 CI tarball 的字节摘要签名，npm provenance 记录执行发布的工作流及其 GitHub SHA。`main` 推进后，该工作流 SHA 可能与构建 SHA 不同；实际包的构建 SHA 由 tarball 中的 `gitHead`、固定的 CI 运行／产物 ID、发布摘要及最终 Tag 关联。没有把 `main` 新提交作为旧包的构建来源。
- **迁移：**合入前确认没有旧版发布工作流仍在处理同一个未上架版本；旧运行重跑使用旧定义。日常恢复使用 `main` 上的 Auto release。若需要从平台权限上限制旧标签或其他分支上的同名旧工作流，可配置只允许 `main` 的 GitHub environment，并在 npm Trusted Publisher 中绑定它；本次不依赖新增环境。
