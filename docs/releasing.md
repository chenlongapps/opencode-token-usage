# npm 发布

包名为 [`@chenlongapps/opencode-token-usage`](https://www.npmjs.com/package/@chenlongapps/opencode-token-usage)，首次发布版本为 `0.2.1`。无作用域名称 `opencode-token-usage` 已由其他作者注册，不要修改为该名称。

## Trusted Publishing

若尚未配置，在 npm 包设置的 Trusted Publisher 中添加 GitHub Actions：

- Organization or user：`chenlongapps`
- Repository：`opencode-token-usage`
- Workflow filename：`publish.yml`
- Allowed action：允许 `npm publish`

GitHub Actions 的发布任务需要 `id-token: write`，并使用 GitHub 托管 runner、Node.js 24 和 npm >= 11.5.1；现有 `publish.yml` 已包含这些配置。无需新增长期 `NPM_TOKEN`。若配置了 npm 的 Environment name，还需让工作流使用同名 GitHub environment。

## 从 main 自动发布

`.github/workflows/auto-release.yml` 监听 `main` 上涉及 `package.json`、发布工作流或发布脚本的 Push，也可在 Actions 中选择 `main` 手动运行：

1. Push 比较前后两个提交中的 `version` 字段；一次 Push 可包含多个 Commit，只比较最终版本。版本未变化且已发布时跳过；若当前版本仍未发布，则继续恢复上次失败留下的待发布版本。手动运行直接比较当前版本与 npm。
2. 拒绝版本降级、非稳定版本号（例如预发布版本）以及 `package.json`／`package-lock.json` 版本不一致。
3. 查询 npm：目标版本已发布则跳过；未发布时要求它高于 npm `latest`；registry 故障或无法确认时直接失败，不把错误当作“未发布”。
4. 安装依赖并执行 lint、类型检查、测试、构建、打包内容和完整 smoke test。
5. 配置 `github-actions[bot]` 的仓库级 Git 身份，创建 annotated Tag（例如 `v0.5.17`）并推送；已有同名 Tag 只允许复用同一提交，绝不移动或强制覆盖。
6. 创建 GitHub Release，使用 GitHub 自动生成的 Release Notes；已有 Release 保持不变。
7. 显式触发该 Tag 上的 [`publish.yml`](.github/workflows/publish.yml)，由它完成唯一的 npm 发布入口。

开发者只需要：

```bash
npm version patch --no-git-tag-version
git add .
git commit -m "release: new version"
git push
```

`npm version --no-git-tag-version` 会同步更新 `package.json` 和 `package-lock.json`，但不会创建本地提交或 Tag；后续步骤由 GitHub Actions 完成。发布 minor 或 major 版本时，把 `patch` 换成 `minor` 或 `major`。

自动发布工作流需要 `contents: write`（创建 Tag 和 Release）与 `actions: write`（显式触发 `publish.yml`）。`publish.yml` 会再次校验当前 ref 确实是匹配版本的 Tag，通过 npm Trusted Publishing 的 OIDC 身份发布，并核验 registry 可见性。npm 会为公开仓库与公开包自动生成 provenance。所有 npm 发布任务使用同一个并发组串行执行，已存在的 npm 版本会跳过 `npm publish`。

### 并发、重跑与失败恢复

- 自动发布自身按 `main` 串行执行且不取消进行中的任务，避免多个版本同时创建 Tag 或 Release。短时间内连续推送多个版本时，被更新 Push 取代的旧运行不会重放；最新运行按照自己的 Push 前后版本处理。
- 创建 Tag 前会重新读取远端 `main` 和 Tag。验证期间 `main` 出现更新版本时中止，避免旧版本覆盖 `latest`；如果只是新增无关提交且版本未变，仍为已验证的版本提交打 Tag。
- Tag 已存在且指向同一提交，或指向包含相同版本的祖先提交时，重跑会复用它且不移动；指向其他提交时失败并要求人工检查，不使用 `--force`。
- 发布工作流或脚本的修复提交会重新触发检查；即使版本未变，只要当前版本仍不在 npm，就会恢复该版本的发布。因此修复 Tag 身份等失败后不需要额外升版本。
- npm 中已有目标版本时直接跳过。已经创建的 GitHub Release 不会重复创建，也不会被改写。
- GitHub Release 创建成功但 npm 发布失败时，重新运行原自动发布或直接重试原 Tag 的 `publish.yml`；不会因为失败自动增加版本号。
- `npm publish` 成功但可见性校验超时：先查询目标版本和 `latest`，等待 npm 处理；确认可见后重试原 Tag。持续 registry 故障不会被当作版本不存在或发布成功。
- 自动发布在检测到版本升级或未发布版本恢复时执行完整检查。已有自动发布 Tag 的恢复运行跳过重复测试和构建，直接继续创建 Release 并触发 `publish.yml`；人工预先创建的 Tag 仍须通过完整检查后才复用。

## 自动价格 patch

`.github/workflows/update-prices.yml` 每 4 小时检查 models.dev，也可在 Actions 中选择 `main` 手动运行：

```text
更新每个模型只保留一个官方／参考来源的快照（无变化就结束）
→ lint、类型检查、测试、构建、打包检查
→ patch 升级（如 0.4.4 → 0.4.5）
→ 只提交快照与两个 package 文件
→ 原子推送 main 和 vX.Y.Z
→ 创建 GitHub Release
→ 显式 dispatch 标签上的 publish.yml
→ npm OIDC 发布并核验 registry
```

价格工作流继续拥有自己的版本升级、Release 和发布重试。自动发布识别价格专用提交后会立即跳过，避免重复验证和重复发布。手动版本升级与价格任务同时发生时，两者都不会强制覆盖：价格任务的原子推送在 `main` 已变化时失败，普通 Push 也会被 Git 的非快进检查拒绝；同步最新 `main` 后重新运行对应任务即可。

不创建待审 PR，也不等待人工合并。前提是仓库允许工作流的 `contents: write`、`actions: write`，且 `main`／标签规则允许 Actions 机器人推送；若强制 PR 审核或禁止机器人推送，应先调整发布策略，脚本不会绕过保护规则。新厂商、新系列、别名及人工价格例外仍须单独审核。

使用 `GITHUB_TOKEN` 创建的 Tag、Release 和 Push 不会触发另一个工作流，因此自动发布和价格任务都会显式发送 `workflow_dispatch`。发布是独立的 `publish.yml` 运行，检出固定版本标签，继续匹配现有 npm Trusted Publisher，并将 provenance 关联到实际发布的提交。自动发布或价格更新工作流成功只表示已请求发布；最终以 `publish.yml` 的结果为准。

### 失败与重试

- 检查失败：不创建 Tag、不创建 Release、不发布、不升级版本。需要修改代码时，修复后再次升级 patch 版本并 Push；已通过验证但后续步骤失败的 Tag 可直接重跑，不重复升版本，也不要强推或移动已有 Tag。
- 版本未变化、目标版本已发布或属于自动价格发布：正常跳过，不重复运行完整检查。
- 远端 `main` 在验证期间出现更新版本：不创建旧版本 Tag；重新运行最新 Push 的自动发布。无关提交不会阻止已验证版本打 Tag。
- 标签／npm 版本已被占用、Tag 指向其他提交、registry 故障或新版本不高于 npm `latest`：停止，不猜测版本或倒退 `latest`。
- 自动价格标签已推送，但创建 Release、dispatch 或 npm 发布失败：下一次价格任务先重试该标签，不再升 patch。
- npm 已收到版本：重跑发布任务会跳过 `npm publish`，不修改已有版本或其 dist-tag。
- `npm publish` 成功但可见性校验超时：不另升版本或移动标签。先查询目标版本与 `latest`；版本已出现时重跑原标签，版本尚未出现时等待 npm 处理。

若修复的是自动发布工作流或脚本，重跑旧运行仍会使用旧提交中的实现；合并修复后手动恢复当前 `main` 上的待发布版本：

```bash
gh workflow run auto-release.yml --ref main
```

重试标签上的发布（不要选择 `main`）：

```bash
gh workflow run publish.yml --ref vX.Y.Z
```

## 确认发布

```bash
gh run list --workflow auto-release.yml --limit 1
gh run list --workflow publish.yml --limit 1
npm view @chenlongapps/opencode-token-usage version dist-tags --json
```

npm 接受发布后可能需要几分钟才能完成处理和更新 `latest`。确认新版本和 `latest` 均已出现在 registry 后，发布才算完成。

可见性校验默认每 10 秒轮询，网络请求和等待共用 **10 分钟总时限**；单次请求最多 30 秒，也不能超出剩余预算。日志区分目标版本尚未可见、版本可见但 `latest` 仍旧、HTTP／网络错误，并显示尝试次数和已用时间。超时仍返回非零退出码，在日志与 Actions 摘要中保留最后原因和原标签重试提示，但不会将“未完成校验”断言为“npm 发布失败”。

`scripts/release.mjs verify-published` 的时间配置可通过环境变量调整，单位为毫秒，必须为 `1` 至 `2147483647` 的整数：

| 变量 | 默认值 | 含义 |
| --- | --- | --- |
| `NPM_VERIFY_TIMEOUT_MS` | `600000` | registry 校验总时限 |
| `NPM_VERIFY_INTERVAL_MS` | `10000` | 两次失败轮询之间的等待时间，最后一次按剩余预算缩短 |

`publish.yml` 显式使用上述默认值，校验步骤上限为 11 分钟，整个发布任务上限仍为 20 分钟；调大校验时限时须同步检查这两个 Actions 上限。新发布要求目标版本及 `latest` 均匹配；重跑已发布版本仅核验该版本，不要求较新的 `latest` 倒退。

工作流与脚本固定在版本标签的提交上。修复提交合并到 `main` 后仅供后续新标签使用；重跑旧标签仍使用旧实现，但已可见的版本会直接跳过发布并通过核验。不要为了更新发布脚本移动已发布标签。

## 常见问题

- 修改了 `package.json` 但没有自动发布：确认 Push 落在 `main` 且涉及 `package.json`、自动发布工作流或发布脚本；只有目标版本已发布或属于价格专用提交时才会跳过，版本未变但尚未发布时会恢复。
- `Git working directory not clean`：`npm version` 要求工作区干净，先提交或暂存现有改动；自动发布使用的 `--no-git-tag-version` 不会创建本地 Tag。
- GitHub 没有新 Tag：检查自动发布检测与验证步骤；失败不会自动升版本，也不会创建指向其他提交的 Tag。
- Tag 已存在但指向其他提交：工作流会失败且不会移动 Tag。人工确认旧 Tag 和版本来源后再处理。
- 标签存在但没有发布到 npm：确认 GitHub Release 已创建并触发了 `publish.yml`，或执行 `gh workflow run publish.yml --ref vX.Y.Z` 后检查运行结果。
- npm 暂时返回旧版本或 404：发布可能仍在处理，等待几分钟后使用 `npm view` 重新查询。
- Actions 显示失败但 `npm publish` 已输出成功：检查失败步骤是否为 registry 可见性校验。可分别查询 `npm view @chenlongapps/opencode-token-usage@X.Y.Z version` 和 `npm view @chenlongapps/opencode-token-usage dist-tags --json`，确认后重跑原标签，不要为消除这个超时另发一个版本。

若 Release 标签与 `package.json` 版本不一致，工作流会在发布前失败。