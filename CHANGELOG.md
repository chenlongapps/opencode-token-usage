# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

Major features, behavior changes, and fixes are listed in reverse version order. Entries are compiled from the actual differences between Git tags; dates for tagged versions come from the tag records and are not npm publication times. Early untagged versions are listed separately at the end, with dates taken from the corresponding commits. Consecutive patch releases that only sync the models.dev price snapshot may be grouped into one version range; every version still links to its own compare range.

Price entries reflect the built-in snapshot for that version and do not represent current rates or provider bills. See [README.md](README.md) for current usage and statistics conventions, and the [verification record](docs/verification.md) for historical checks and validation boundaries.

## [Unreleased]

No unreleased changes.

## [0.5.86] - 2026-12-28

### Changed

- `Run Time` / `Time` now merges the execution intervals of the viewed session and its descendants instead of summing only the viewed session's finished turns. Parallel work counts once, intervals where the whole subtree is idle are excluded, and an idle parent keeps counting while its descendants are confirmed running through `session.active()`. All live spans share one clock tick, so overlapping turns are never added twice; missing timing still displays `—`.

## [0.5.78 – 0.5.85] - 2026-12-25 – 2026-12-28

- Synced the models.dev first-party price snapshot in eight patch releases.

## [0.5.77] - 2026-12-25

### Changed

- The price workflow now checks models.dev every 8 hours instead of every 4 hours. The offline snapshot, review rules and publication path are unchanged.

## [0.5.68 – 0.5.76] - 2026-12-22 – 2026-12-25

- Synced the models.dev first-party price snapshot in nine patch releases.

## [0.5.67] - 2026-12-22

### Changed

- Rename the sidebar's tree-wide cache metric to `Overall Cache Rate` and document its cumulative formula (`Σ Cache Read ÷ Σ (Input + Cache Read + Cache Write)`). Calculation, scope and precision are unchanged. Last Request keeps `Cache Rate` because its section already scopes the value to one call; OpenCode's native `cached` still reports only the latest reported request.

## [0.5.65 – 0.5.66] - 2026-12-22

- Synced the models.dev first-party price snapshot in two patch releases.

## [0.5.64] - 2026-12-21

### Changed

- Smoke fixtures now build concentrated-delivery and done-only responses from the shared `concentratedText` constant, so mock providers, the plugin's historical TPS checks and the native footer checks cannot drift apart. Runtime accounting is unchanged.

## [0.5.58 – 0.5.63] - 2026-12-19 – 2026-12-21

- Synced the models.dev first-party price snapshot in six patch releases. The `v0.5.58` tag records a date earlier than `v0.5.57`; the order follows the versions, and dates are kept as recorded.

## [0.5.57] - 2026-12-20

### Changed

- Upgrade the OpenTUI Core and Solid development dependencies from 0.8.4 to 0.9.18. Keep SDK 2.3.0 and the existing peer ranges.
- Require packaged smoke tests on OpenCode 2.5.0 (minimum), 2.5.1 and 2.6.4. The three latest stable hosts share the same tarball. Overlapping versions run once as required checks. Only failures outside the fixed set are non-blocking and trigger latest-host issue reporting.

## [0.5.50 – 0.5.56] - 2026-12-17 – 2026-12-19

- Synced the models.dev first-party price snapshot in seven patch releases.

## [0.5.49] - 2026-12-17

### Fixed

- Allow npm installations with the OpenTUI 0.9.13 and 0.9.18 peer pairs used by OpenCode 2.5.1 and 2.6.0, while retaining the previous 0.8.4 peer pair.
- Check OpenCode 2.6.0’s native TPS and cache-rate display in the real-host smoke suite without changing plugin accounting.

## [0.5.45 – 0.5.48] - 2026-12-16 – 2026-12-17

- Synced the models.dev first-party price snapshot in four patch releases.

## [0.5.44] - 2026-12-15

### Changed

- The package now publishes the TypeScript and TSX sources under `src/` directly through `./src/index.ts` and `./src/tui.tsx`. The `dist` build, Babel/Solid TSX conversion, `prepack` preparation and the legacy `index.js` / `tui.js` entry files are gone, so packing and installation need no compilation and local development no longer builds.
- The minimum host is now OpenCode 2.5.0, the first verified line that transforms Solid TSX inside installed packages; older hosts can activate the server but may fail to render the sidebar. The SDK stays pinned to 2.3.0 and the fixed matrix is 2.5.0 and 2.5.1.

## [0.5.43] - 2026-12-15

### Changed

- Preparing the package moved from a standalone `build` script to a `prepack` hook backed by `scripts/prepare-tui.mjs`, so `npm pack` always rebuilds `dist` from the current sources and deleted modules cannot survive into the package.

## [0.5.22 – 0.5.42] - 2026-12-04 – 2026-12-15

- Synced the models.dev first-party price snapshot in 21 patch releases.

## [0.5.21] - 2026-12-03

### Added

- The packaged smoke checks moved into a reusable `.github/actions/opencode-smoke` action, and a scheduled `compatibility-latest` workflow checks recent stable hosts and opens or reuses one issue when they fail.

### Fixed

- Auto release no longer aborts because a historical CI record lacks a newly added fixed-host job. `detect` reports and skips records with missing jobs, expired artifacts or a package built from another commit, then keeps searching other runs for the same SHA; when none qualifies it requests one full CI run for that same SHA. Fixed-host test failures, API outages, untrusted runs and artifact digest/SHA anomalies still abort.
- CI fetches the complete source history, so a release dispatch can compare the pushed range from any commit, and the evidence check now rejects a matching artifact that the run did not produce as a `release`. A historical commit no longer needs to carry `.github/actions/opencode-smoke` or `scripts/compatibility.mjs`, while the tarball is still built from the target commit.

## [0.5.20] - 2026-11-30

- Synced the models.dev first-party price snapshot.

## [0.5.19] - 2026-12-01

### Fixed

- Live and historical TPS now tell a full reasoning trace from a provider-declared summary, an encrypted/redacted chain or a thought signature using OpenCode's provider-native metadata instead of the model name. Summary bytes never enter the live window, and a step that exposes only a summary uses the `streamed − created` span for historical TPS even when its delivery span exceeds 100 ms.
- Completed historical TPS is now a final value and is no longer prefixed with `~`; only the live streaming estimate keeps that marker. Smoke expectations were aligned with hidden reasoning.

## [0.5.18] - 2026-11-30

### Fixed

- CI evidence now trusts the run's `head_sha` instead of parsing a commit SHA out of the workflow display title, and it enumerates and validates the run's artifacts, including their ID, digest and source SHA, before a release reuses them.
- CI and publish workflows no longer set explicit run names, so a run is identified by its workflow, and the release documentation explains how the source SHA is selected.

## [0.5.17] - 2026-11-30

### Added

- An auto-release workflow bumps the patch version after validation, pushes the commit and tag atomically, and triggers the npm OIDC publish. An unfinished release can be resumed for its original version, and the workflow configures the Git identity used for the pushed commit.

### Fixed

- OpenCode 2.0.28 no longer loses the sidebar after the rolling animation was added. That host provides an older `@opentui/solid` without `onAnimationTick`, so the named ESM import failed at link time and the whole TUI plugin was skipped. The frame binding is now resolved from a namespace import and the panel falls back to direct values when it is unavailable; hosts with the binding keep the 180 ms roll.

## [0.5.16] - 2026-11-29

### Added

- Sidebar cumulative numbers now roll from the value already on screen to the new value. The first complete snapshot, newly appearing rows and session switches are shown directly. This is display-only: statistics, pricing, controller behavior and history reads are unchanged. TPS, TTFT and Run Time are not tweened because their frequent refresh would keep a long animation permanently behind.

## [0.5.15] - 2026-11-29

### Changed

- The changelog now ships as two files: `CHANGELOG.md` keeps the English history and `CHANGELOG.zh-CN.md` keeps the Chinese one, each linking to the other.

## [0.5.14] - 2026-11-28

### Added

- The sidebar `Token Usage` title highlights its row on hover, and the clickable `esc` and `d details` labels in both dialogs brighten from muted to base, matching the host's own mouse feedback. Hover state is local to the pointer and never opens a dialog, changes statistics or sends a message.

## [0.5.13] - 2026-11-28

### Changed

- Source code is now layered by responsibility: `src/core/` (usage and context statistics, TPS/TTFT, timing, price snapshot), `src/services/` (V2 API, controller, live monitors, context capture), and `src/ui/` (components, panels, dialogs, presentation transforms); `src/tui.tsx` only mounts the plugin entry point. Statistics conventions, UI layout, and public behavior are unchanged.
- The build script recursively transforms every JSX artifact under `dist` (including nested component directories) instead of only `tui.jsx`; Babel fails immediately when it produces no output. Package exports and packed contents are unchanged.
- Price snapshots, release and price-update scripts, the price workflow, ESLint ignores, and documentation references now use the `src/core/pricing/` path.

## [0.5.12] - 2026-11-28

- Synced the models.dev first-party price snapshot.

## [0.5.11] - 2026-11-27

- Synced the models.dev first-party price snapshot.

## [0.5.10] - 2026-11-27

- Synced the models.dev first-party price snapshot.

## [0.5.9] - 2026-11-27

- Synced the models.dev first-party price snapshot.

## [0.5.8] - 2026-11-26

- Synced the models.dev first-party price snapshot.

## [0.5.7] - 2026-11-26

### Fixed

- Historical TPS now uses the tree-wide `Σ(Output + Reasoning) ÷ Σ(accepted spans)`: a valid `streamed − firstToken` of at least 100 ms uses the native delivery span; when it is shorter than one host delta-merge cycle or the first-token timestamp is missing or invalid, TPS falls back to a valid `streamed − created` full-request span of at least 100 ms, and the whole row is marked `~` if any counted sample uses that fallback. `completed` is not a fallback because it can include tool settlement.
- Steps without usable timing contribute neither tokens nor time to TPS; concentrated delivery or done-only content no longer turns an entire output burst into tens of thousands of tok/s.
- Smoke fixtures now include concentrated-delivery and done-only responses, covering the fallback behavior of the native footer and the plugin's historical TPS.

## [0.5.6] - 2026-11-26

- Synced the models.dev first-party price snapshot.

## [0.5.5] - 2026-11-25

- Synced the models.dev first-party price snapshot.

## [0.5.4] - 2026-11-25

- Synced the models.dev first-party price snapshot.

## [0.5.3] - 2026-11-24

- Synced the models.dev first-party price snapshot.

## [0.5.2] - 2026-11-24

- Synced the models.dev first-party price snapshot.

## [0.5.1] - 2026-11-23

### Changed

- Live TPS keeps the 2s fast window and adds a sparse-delivery fallback of up to 30s plus adaptive silence expiry. Historical TPS and TTFT are unchanged; positive estimates below `0.1` display as `~<0.1 tok/s`.
- The English and Chinese READMEs now describe TPS behavior consistently, and installation instructions use the latest version.

## [0.5.0] - 2026-11-23

### Changed

- The built-in price snapshot keeps one rate schedule per models.dev standard model or billing SKU: first-party non-zero prices take priority, then gateway or other-provider reference prices when those are unavailable. The plugin still does not query prices online at runtime.
- Complete non-zero OpenCode prices take precedence; incomplete prices fall back per whole message. Independently billed modes are explicitly distinguished and never charged at the base model's rates.
- Only Free SKUs with a verified paid counterpart use reference prices, labeled `Free usage reference` in `By Model`; other valid zero prices are kept (except for reviewed endpoint exceptions). Estimated cost is not an actual charge.

## [0.4.28] - 2026-11-20

- Synced the models.dev first-party price snapshot.

## [0.4.27] - 2026-11-19

- Synced the models.dev first-party price snapshot.

## [0.4.26] - 2026-11-17

- Synced the models.dev first-party price snapshot.

## [0.4.25] - 2026-11-17

### Changed

- OpenCode SDK upgraded to 2.3.0, OpenTUI to 0.8.4, and Solid and its compiler to 1.9.16; the project still supports a Node.js 22+ toolchain, and OpenTUI's standalone native runtime Node.js requirement is covered in the compatibility notes.
- The full packaged integration suite passed on OpenCode 2.0.28 and 2.3.0; smoke fixtures reconcile subagent totals against actual model requests, and PTY output spanning multiple chunks is now UTF-8 decoded correctly.
- CI adds full smoke matrices and diagnostic artifacts for both pinned hosts.

## [0.4.24] - 2026-11-15

### Changed

- The plugin's details command is now consistently `/token-usage`, and the `/usage` alias is no longer registered, avoiding a conflict with OpenCode's built-in command; sidebar title clicks and the command-palette entry still work.
- TTFT prefers native first-token events and historical timestamps to avoid delta buffering delay; historical TPS excludes the pre-first-token wait, with fallbacks retained for older hosts. Retries that reuse a message ID isolate the previous attempt's sample.
- Upgrade and compatibility notes were synced across English and Chinese, and changelog entries for 0.4.12–0.4.23 were filled in. The OpenCode 2.0.28 full packaged regression and the 2.3.0 details/native-performance targeted checks had already passed in existing verification; the 2.3.0 full smoke still had a subagent-total fixture mismatch and could not be considered fully compatible.

## [0.4.23] - 2026-11-13

- Synced the models.dev first-party price snapshot.

## [0.4.22] - 2026-11-13

- Synced the models.dev first-party price snapshot.
- Pricing regression tests no longer depend on a fixed model count from the dynamic catalog.

## [0.4.21] - 2026-11-10

- Synced the models.dev first-party price snapshot.

## [0.4.20] - 2026-11-10

- Synced the models.dev first-party price snapshot.

## [0.4.19] - 2026-10-30

- Synced the models.dev first-party price snapshot.
- The price snapshot check frequency changed from daily to every 4 hours.

## [0.4.18] - 2026-10-27

- Synced the models.dev first-party price snapshot.

## [0.4.17] - 2026-10-24

- Synced the models.dev first-party price snapshot.

## [0.4.16] - 2026-10-23

- Synced the models.dev first-party price snapshot.
- Updated the English and Chinese feature and development documentation.

## [0.4.15] - 2026-10-22

- Synced the models.dev first-party price snapshot.
- Live TPS is shown only when a single response has accumulated at least 20 estimated tokens and the current window has at least three batches spanning at least 500 ms.

## [0.4.14] - 2026-10-21

- Synced the models.dev first-party price snapshot.
- Fixed the multi-tier rate test for automated price updates, using fixed fixtures to cover tier selection.

## [0.4.13] - 2026-10-20

- Synced the models.dev first-party price snapshot.

## [0.4.12] - 2026-10-18

- Synced the models.dev first-party price snapshot.

## [0.4.11] - 2026-10-15

### Changed

- Synced the models.dev first-party price snapshot: added the NVIDIA `nvidia/nemotron-3.5-super-vl-120b-a12b` entry and removed the `nvidia/nemotron-3-super-120b-a12b` entry.

## [0.4.10] - 2026-10-14

### Changed

- Updated the models.dev first-party price snapshot.
- Added packaged integration verification on a real OpenCode 2.0.28.

### Fixed

- Full first-turn duration is preserved: in a new session with no first idle yet, synthetic deliveries, steers, and tool continuations no longer reset the `Run Time` start.
- While waiting for a reconnection clock sync, a trusted duration display for the same open turn is retained instead of being reset to zero by a history refresh; completion, revert deletion, and history replacement still follow native history.
- Offscreen and quiet streams are reconciled against the server's active-session set, reclaiming streams that lost their ending event along with event de-duplication state and TTFT observations; running tools, retries, and pre-first-token waits are not wrongly reclaimed based on silence duration, and state is retained and retried when an activity query fails.
- `dist` is cleaned before building so deleted modules and other stale artifacts cannot enter the package.

## [0.4.9] - 2026-10-10

### Added

- While running, the session's cumulative elapsed-time estimate, including elapsed time in the current turn, is shown with `~`; a non-zero first-turn estimate is also visible. Completion or interruption restores the native completed duration, and final or remaining time is never predicted.
- Elapsed time advances using a server-time anchor and a shared 500 ms monotonic clock; clock ticks only update memory and never read message history on a timer.
- Left-clicking the sidebar `Token Usage` title opens the same details dialog as `/usage` without sending a model message; dragging to select text or non-left clicks never trigger it.

### Changed

- Live TPS merges deltas within 100 ms; the first batch only sets the baseline, an estimate appears only after at least 500 ms of observation, and smoothing advances by elapsed time.
- After 2s of silence in streaming deltas, live TPS expires in memory and falls back to the historical value; it is hidden without history, and a new baseline is established when output resumes.
- All entry points hide a confirmed-zero `Run Time`/`Time` without leaving an empty row; non-zero live estimates, unavailable values, and stale markers remain visible.

## [0.4.8] - 2026-10-10

### Added

- The sidebar, subagent summary/dialog, and `/usage` show the viewed session's cumulative native conversation duration. Each turn counts only its final completed response, without adding subagent durations; `Run Time` is the last row in the sidebar and full panel.
- Durations are restored from retained full message history, handling same-turn response replacement, compaction, forks, and reverts; missing timing displays as unavailable, and read failures keep the previous value marked as not updated.

### Changed

- Improved display precision for small costs: positive values below `$0.001` display `<$0.001`, values up to and including `$0.01` use three decimals, and larger amounts use two; confirmed zero prices still display `$0.00`.

## [0.4.7] - 2026-10-09

### Added

- `Last Request` shows the selected assistant message's measured request timestamp, separate from `Context Breakdown`'s estimate capture time.

### Fixed

- Decoupled `Last Request` from the model context limit; an unknown or invalid limit no longer hides reported token details or the cache rate.
- Live TPS smoothing is advanced by deltas rather than by reads, so concurrent reads from the sidebar, subagents, and the details dialog cannot affect the result.
- MCP metadata reads now wait at most 100 ms by default; on timeout or failure the previous cache is reused, source estimation is skipped when no cache exists, and a late response never overwrites a newer cache.
- npm publication visibility verification now shares a default 10-minute total budget, supports configurable timeouts and polling intervals, reports progress, and preserves real errors, reducing false failures caused by registry delay.

## [0.4.6] - 2026-10-08

### Changed

- OpenCode SDK upgraded from 2.0.11 to 2.0.24, with OpenTUI synced to 0.5.14.
- Source estimation supports both the newer `part.media.mediaType` and the older `part.mediaType`, and still does not count media payloads as text tokens.
- Updated the models.dev first-party price snapshot.
- Clarified that OpenTUI's native Node runtime requires Node >=26.4; the project's Node.js 22+ toolchain requirement is unchanged, the plugin TUI runs inside the OpenCode host, and `engine-strict` installations must satisfy the dependency's engine requirement.

## [0.4.5] - 2026-10-07

### Changed

- The price update job now, after validation, automatically bumps the patch version, atomically pushes the commit and tag, and triggers an npm OIDC publish, instead of creating a review PR; no snapshot change means no release.
- An unfinished automated price release retries its original tag; registry outages are no longer treated as a missing version, and `latest` is prevented from moving backwards.
- Generated files remain unchanged when upstream has no relevant changes, preventing a timestamp-only update from triggering a release.
- Updated the models.dev first-party price snapshot.

## [0.4.4] - 2026-10-02

### Changed

- Live TPS now uses a roughly 2-second recent rolling window and a smoothed value, and the pre-first-token wait is no longer counted in live delivery speed; after completion, reported usage still drives historical TPS.
- The smoke check now runs for real against stable OpenCode 2.x hosts from 2.0.9 onward; unverified versions print a warning and continue the actual checks, and passing the version check is not treated as compatibility verification.
- `OPENCODE_BIN` now selects the same binary for version probing, the server, and the TUI, with added checks for real forks, compaction, and message ordering.
- Updated the models.dev first-party price snapshot.

## [0.4.3] - 2026-09-29

### Added

- The By Model detailed mode in `/usage` shows the five token rates actually applied, the OpenCode/built-in snapshot source, the incoming-token tier, and the call count.

### Changed

- Full message history is cached for unchanged sessions and cross-session read concurrency is limited, reducing repeated reads after a single session changes in a large session tree.
- Streaming performance updates reuse a precomputed historical baseline instead of traversing all history for every delta; unrelated session events no longer trigger a refresh of the current tree.
- Source estimation caches MCP metadata and persists it asynchronously per session, reducing waits on model requests; saved estimates are cleaned up when a session is deleted.
- Updated the models.dev first-party price snapshot.

### Fixed

- The viewed session's context is truncated at revert messages before the completed-compaction boundary is applied.
- Fixed TTFT retention and cleanup across historical snapshots, ending-event arrival order, and missing ending events.

## [0.4.2] - 2026-09-25

### Added

- `npm run prices:update` extracts reviewed first-party text-model prices from models.dev and generates the offline snapshot.
- A daily price-check workflow creates or updates the same review PR after validation; this version still does not merge or publish automatically.
- Independent Reasoning rates are supported; when not listed separately, the Output rate applies.

### Changed

- Generated prices, exact aliases, the first-party source allowlist, and manual price exceptions are maintained separately; neither plugin runtime nor builds download prices online.

## [0.4.1] - 2026-09-24

### Added

- The subagent view now uses a single-line live summary of Context, Total, Cost, and TPS; clicking it opens the centered full statistics dialog, and the summary keeps refreshing after Escape closes it without interrupting the subagent.

### Changed

- `Cost` in the full panel is renamed to `Est. Cost` to emphasize that costs are estimates, not provider bills.

### Fixed

- Fixed unexpected text wrapping in the usage panel.

## [0.4.0] - 2026-09-23

### Added

- `/usage` opens a native centered details dialog without sending a message to the model, supporting scrolling and Escape to close.
- Five independent sections — Context Window, Last Request, Context Breakdown, Session, and By Model — show context, request details, source estimates, tree-wide totals, and per-model cost.
- Compact mode by default uses K/M numbers, hides zero values, and merges tool categories; `d` toggles exact numbers, zero rows, and full categories, and the layout adapts to narrow terminals.
- A server `context` hook records six-category source estimates for the most recently assembled request, storing only category values and never prompt text; measured statistics still appear when the RPC is unavailable.

## [0.3.4] - 2026-09-23

### Added

- Added separate price entries for OpenAI GPT and Anthropic Claude Opus Fast modes, restricted to the corresponding first-party provider so standard-model or gateway rates are never mixed in.
- Undisclosed Fast long-context prices remain unpriced instead of guessing missing rates.

## [0.3.3] - 2026-09-23

### Added

- Added the conditional Meta Muse Spark Contributor price, stating that it applies when Meta is allowed to use prompts and responses for training.

### Fixed

- Refined the selection between OpenCode zero prices and the built-in snapshot: complete non-zero OpenCode prices take precedence; a complete zero price is replaced only when the snapshot covers the token categories actually used, and is otherwise kept.
- Gateway model matching now performs an exact base-ID lookup for trailing `-free`/`:free`, without stripping other suffixes or guessing prices from similar names.

## [0.3.2] - 2026-09-23

### Added

- Added official short- and long-context prices for GPT-6 Sol and GPT-6 Luna.

### Fixed

- Corrected the long-context switch boundary for the affected OpenAI models to incoming tokens above 272,000.

## [0.3.1] - 2026-09-23

### Added

- Added official prices, cache rates, and the exact OpenRouter alias for Claude Opus 5.5.

## [0.3.0] - 2026-09-23

### Added

- Added a traceable built-in official vendor price snapshot with support for price tiers, caching, reasoning, gateway exact IDs, explicit aliases, and known wrapper formats.
- Confirmed-free, unavailable, and `partial` states for messages that are only partly priceable are now distinguished.

### Changed

- Cost is now estimated separately using the actual model recorded on each assistant/compaction message, instead of recalculating history with the current active model.
- Complete applicable OpenCode prices take precedence; when prices are missing, the whole message falls back to the built-in snapshot without combining two schedules.

## [0.2.5] - 2026-09-22

### Added

- Added `Steps` for the whole session tree: each assistant message counts as one step whether or not it reported tokens, user and compaction messages do not count, and inherited fork copies are not counted twice.

## [0.2.4] - 2026-09-22

### Fixed

- A shared performance monitor captures each session's stream for the plugin's lifetime, so live TPS/TTFT is restored when switching to an already-generating session, returning after switching away, or rebuilding the view.
- Performance samples are isolated per session tree, and a session's runtime state is cleaned up when it is deleted.

## [0.2.3] - 2026-09-20

### Changed

- The OpenCode SDK dependency was upgraded and pinned to 2.0.11.
- Added a Simplified Chinese README and a plugin preview image, and refined version commit, tag push, and release instructions.

## [0.2.2] - 2026-09-20

### Changed

- Only the version in `package.json` and the lock file was synced; no runtime behavior changed.

## Early untagged versions

The versions below are confirmed by the package version, diffs, and verification records in the commits; links point to commit ranges or source instead of invented version tags. Dates are commit dates and do not imply npm publication times.

### [0.2.1] - 2026-09-20

- Added TPS and TTFT; live TPS is estimated from observable streaming deltas and marked with `~`, and after completion it returns to the historical value computed from reported tokens and durations.
- Supports text, reasoning, and tool-input deltas, merges concurrent streams, de-duplicates events, and keeps streaming performance updates from reading full history.
- First npm release under the `@chenlongapps/opencode-token-usage` package name, plus CI and an npm Trusted Publishing/OIDC release workflow.

### [0.2.0] - 2026-09-20

- Added `Context` for the viewed session: context usage after the most recent completed compaction over the active model's limit, with one decimal percentage, not accumulated across the subtree.
- The limit updates when the model changes; the row is hidden without reliable usage or a valid limit, and percentages may exceed 100%.

### [0.1.0] - 2026-09-19

- Introduced the OpenCode 2 main plugin and TUI entry point, showing usage in the sidebar and subagent views.
- Reads the full session tree with pagination, accumulating the five token categories, cache hit rate, and Total, while de-duplicating inherited fork messages.
- Provided an initial cost estimate based on the active model and price tier, with thousands grouping and zero-value hiding.
- Supports event-driven refresh, session-switch isolation, and unavailable/not-updated indicators with automatic recovery after read failures.

[Unreleased]: https://github.com/chenlongapps/opencode-token-usage/compare/v0.5.86...HEAD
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
