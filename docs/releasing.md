# npm 发布

包名为 [`@chenlongapps/opencode-token-usage`](https://www.npmjs.com/package/@chenlongapps/opencode-token-usage)，首次发布版本为 `0.2.1`。无作用域名称 `opencode-token-usage` 已由其他作者注册。

本次打包结构、宿主加载限制及本地对照数据见[源码发布验证](source-packaging.md)。

## 正常发布

发布链路只有一个工作流：[`publish.yml`](../.github/workflows/publish.yml)。

```text
Pull Request ─────────────→ verify + smoke（只检查，不发布）
main Push（版本未变）─────→ verify + smoke（只检查，不发布）
main Push（版本提高）─────→ verify + smoke
                               └──全部通过──→ publish
                                                ├──复用 verify 的同一份 tarball
                                                ├──npm Trusted Publishing / OIDC
                                                ├──轮询 registry 可见性
                                                └──GitHub API 创建 Tag、GitHub Release
workflow_dispatch(sha) ───→ 同一链路；已完成的步骤自动复用或跳过
```

1. `resolve` 读取 [`scripts/compatibility.mjs`](../scripts/compatibility.mjs) 的固定兼容宿主（最低 2.0.28、历史 minor 代表 2.1.4／2.2.7、当前 SDK 2.3.0），再从 npm 解析最近三个稳定版本并去重。
2. `verify` 运行 lint、typecheck、test、`npm run prepack`，再执行一次 `npm pack --ignore-scripts`。当前版本只转换 TSX，其余 TS 原样复制；历史版本沿用对应提交的准备流程。smoke 校验包清单、入口及源码对应关系并隔离安装同一份 tarball。控制器、兼容矩阵和 smoke 工具来自触发运行的 workflow 修订；插件源码来自目标提交。历史提交因此可用当前工具链重测。`pack` 同时比较 Push 前后 `package.json` 版本，写出 `kind=release|check` 和准确源 SHA。
3. `smoke` 的固定宿主 job 使用同一个 tarball；最新稳定版 job 允许失败，由 `compatibility-report` 汇总并告警，不影响发布门禁。固定宿主失败会使整个工作流失败，npm 不会发布。
4. `publish` 只在 main 的版本提高或明确恢复时运行。它下载本次运行 `verify` 上传的 artifact（不跨运行、不填写 artifact ID），再次校验 tarball 的 SHA-512、包内版本和 `gitHead`，然后：
   - npm 没有该版本且它比 `latest` 新：用 CI tarball 执行 `npm publish --provenance`；
   - npm 已有该版本且 `gitHead` 与目标提交一致：跳过发布，只做核对；
   - 更高版本已占据 `latest`：跳过，避免 `latest` 倒退。
   新发布最多轮询 registry 10 分钟（每 10 秒一次）。超时不等于发布失败，检查 registry 后重试同一提交即可。
5. `finalize` 在 npm 确认后运行，使用 GitHub API 创建或复用指向同一 SHA 的 `vX.Y.Z` Tag，再创建或复用 GitHub Release。Tag 已存在且指向正确提交时直接复用；指向其他提交时停止并报错，绝不覆盖或强推。

Pull Request 和普通 main Push 都执行完整检查，但 `kind=check` 时 `publish` 与 `finalize` 会被明确跳过，日志和摘要会写明原因。

## 发布新版本

```bash
npm version patch --no-git-tag-version
git add package.json package-lock.json
git commit -m "release: new version"
git push
```

`minor`／`major` 同理。不要在本机创建并推送 `vX.Y.Z` Tag；Tag 由发布工作流在 npm 确认后创建。可以随 PR 合入 `main`；PR CI 不能授权发布。

## 重试与恢复

| 状态 | 操作与结果 |
| --- | --- |
| CI 失败或取消 | 没有 npm 发布。修正暂时故障后重跑同一运行；若代码需要修改且尚未发布、也没有旧 Tag，可把修复合入 `main` 后恢复新 SHA 上的同版本。 |
| npm 发布失败或返回含糊 | 检查 registry 是否已接收，然后重跑失败的 `publish` job，或用原 SHA 手动触发。已存在且 `gitHead` 一致的版本不会再次发布。 |
| npm 已存在，但 Tag 或 Release 缺失 | 重跑失败的 `finalize` job，或触发 `publish.yml` 并传入该版本的源 SHA。工作流核对 npm `gitHead` 后只补 Tag／Release。 |
| Tag 已存在且指向正确提交 | 直接复用。 |
| Tag 已存在但指向其他提交 | 停止并报错，不自动覆盖或强推。选择与 Tag 对应的准确 SHA 恢复；两版都未发布时先人工确认应保留哪一个。 |
| CI artifact 过期（30 天） | 用原 SHA 手动触发，重新测试、构建和打包。若 npm 已有该版本，只要求 `gitHead` 与源 SHA 一致；即使重建字节不同，也不会重复发布，只补 Tag／Release。 |
| npm 已发布，但 GitHub 写入失败 | 只重跑 `finalize`。它先检查 npm 和 Tag 的实际状态，不重复执行 `npm publish`。 |
| GitHub 权限拒绝创建 Tag | 工作流会输出可直接执行的 `gh api .../git/refs` 恢复命令。使用有 `contents: write` 的维护者凭证创建一次，再重跑 `finalize`；不要改用长期 PAT 或强推。 |
| 多个 main Push | 每个 Push 有独立检查；`publish` job 使用 `queue: max` 串行写入 npm，避免旧版本覆盖较新的 `latest`。 |

手动恢复命令：

```bash
# 恢复某个准确的 main 提交（40 位 SHA）
gh workflow run publish.yml --ref main -f sha="$RELEASE_SHA"

# 不填输入：恢复当前 main
gh workflow run publish.yml --ref main
```

恢复历史提交时，SHA 必须仍在 `main` 第一父链上。工作流会重新运行必要测试，但不会移动已有 Tag，也不会用当前 `main` 的包冒充旧构建。

## 自动价格 patch

[`update-prices.yml`](../.github/workflows/update-prices.yml) 每 4 小时检查 models.dev，也可在 `main` 手动启动。快照无变化时结束；有变化时先检查差异及允许修改的三个文件，再同步提升 patch 并快进推送价格提交。`GITHUB_TOKEN` 推送不会触发 Push 工作流，因此价格任务显式 dispatch `publish.yml` 并传入刚推送的 SHA。之后使用相同的完整 CI 和发布链路。

未上架的手动版本会使价格任务延期。属于价格更新的未完成版本（包括 npm 已发布但尚缺 Tag 或 Release）会按原价格提交 SHA 恢复，避免再次提升 patch。并行 Push 若先改变 `main`，价格提交的非快进推送会失败。如果仓库规则要求所有改动通过 PR 才能进 `main`，现有价格机器人直推策略需要按仓库规则调整。

## GitHub 和 npm 设置

- **npm：**Trusted Publisher 继续使用 `chenlongapps` / `opencode-token-usage` / **`publish.yml`**，允许 `npm publish`；不需要 `NPM_TOKEN`。发布 job 使用 Node.js 24、npm >=11.5.1 和 `id-token: write`。工作流显示名称改为 `CI / publish` 不影响 Trusted Publisher，因为 npm 绑定的是文件名。如果 npm 配置了 Environment name，发布 job 必须使用同名 GitHub environment。
- **GitHub：**启用 Actions。`publish` job 需要 `actions: read`（下载同一次运行的 artifact）和 `id-token: write`；`finalize` 需要 `contents: write`（通过 API 创建 Tag／Release）；价格任务需要 `contents: write` 和 `actions: write`（推送 main、dispatch）；兼容性告警需要 `issues: write`。不需要长期 PAT。
- **分支保护：**PR 必需检查保持 `verify` 与 `smoke (2.0.28)`、`smoke (2.1.4)`、`smoke (2.2.7)`、`smoke (2.3.0)`；动态解析的最新稳定版 job 不应设为必需检查。固定版本由 `scripts/compatibility.mjs` 的 `FIXED_OPENCODE_VERSIONS` 决定；增减固定版本时同步更新分支保护。检查项按 job 名匹配；如果仓库保存了旧的、带 `CI` 工作流名的完整上下文，把前缀改为 `CI / publish`，job 名本身不变。
- **Tag 权限：**工作流用 GitHub API 创建 ref，而不是 `git push` Tag。这样不需要 GitHub App 的 `workflows` 权限，即使目标提交的树里包含 `.github/workflows` 文件也能创建。
- **Provenance：**`npm publish --provenance` 为 CI tarball 的字节摘要签名，npm provenance 记录执行发布的工作流及 GitHub SHA。实际构建 SHA 由 tarball 内的 `gitHead`、artifact 清单、发布摘要和最终 Tag 关联。

## 日志与排查

- `No version increase; this run builds and tests only and will not publish.`：普通 Push／PR，检查通过但没有发布。
- `Release intent: publish or reconcile the exact version built from this source commit.`：将进入发布或恢复。
- `... is already on npm from <sha>; skipping npm publish.`：幂等恢复。
- `... was superseded on npm; leaving latest unchanged.`：更高版本已是 `latest`。
- `Tag vX already points to ...; reusing it.`／`Created tag ...`：Tag 状态。
- `GitHub Release vX already exists; reusing it.`：Release 状态。
- `Tag vX points to ..., expected ...; refusing to move it.`：Tag 冲突，必须人工选择正确 SHA。

```bash
gh run list --workflow publish.yml --branch main --limit 5
npm view @chenlongapps/opencode-token-usage@X.Y.Z version gitHead dist.integrity --json
npm view @chenlongapps/opencode-token-usage dist-tags --json
```