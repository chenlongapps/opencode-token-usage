import { execFileSync } from "node:child_process";
import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export const PRICE_RELEASE_FILES = ["package-lock.json", "package.json", "src/core/pricing/prices.generated.ts"];
const registry = "https://registry.npmjs.org";
const commitMessage = tag => `chore: update first-party model prices (${tag})`;
const verificationTimeoutMs = 600_000, verificationIntervalMs = 10_000;

function versionParts(version) {
  if (typeof version !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error(`Expected a stable npm version, got ${version}`);
  }
  const parts = version.split(".").map(Number);
  if (!parts.every(Number.isSafeInteger)) throw new Error(`Unsafe npm version: ${version}`);
  return parts;
}

export function nextPatch(version) {
  const [major, minor, patch] = versionParts(version);
  if (!Number.isSafeInteger(patch + 1)) throw new Error(`Unsafe next patch: ${version}`);
  return `${major}.${minor}.${patch + 1}`;
}

export function assertNewer(version, previous) {
  const left = versionParts(version), right = versionParts(previous);
  const index = left.findIndex((value, index) => value !== right[index]);
  if (index < 0 || left[index] < right[index]) throw new Error(`${version} must be newer than npm latest ${previous}`);
}

export function verifyReleaseTag(tag, version, refType) {
  versionParts(version);
  if (refType !== "tag" || tag !== `v${version}`) {
    throw new Error(`Release must run on tag v${version}, got ${refType} ${tag}`);
  }
}

/** Only an explicit registry 404 means absent; outages must never authorize a release. */
export async function registryVersion(name, version, fetcher = fetch, { timeoutMs = 30_000 } = {}) {
  const response = await fetcher(`${registry}/${encodeURIComponent(name)}/${encodeURIComponent(version)}`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status === 404 && version !== "latest") return undefined;
  if (!response.ok) throw new Error(`npm registry lookup failed for ${name}@${version}: HTTP ${response.status}`);
  const data = await response.json();
  versionParts(data?.version);
  if (version !== "latest" && data.version !== version) throw new Error(`Unexpected npm version: ${data.version}`);
  return data.version;
}

async function packageInfo(cwd) {
  const pkg = JSON.parse(await readFile(path.join(cwd, "package.json"), "utf8"));
  const lock = JSON.parse(await readFile(path.join(cwd, "package-lock.json"), "utf8"));
  versionParts(pkg.version);
  if (!pkg.name || lock.name !== pkg.name || lock.version !== pkg.version || lock.packages?.[""]?.version !== pkg.version) {
    throw new Error("package.json and package-lock.json must have matching names and versions");
  }
  return pkg;
}

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
const lines = value => value ? value.split("\n").sort() : [];
const sameFiles = (actual, expected) => JSON.stringify(actual) === JSON.stringify([...expected].sort());
const zeroSha = /^0{40}$/;

/** Read a version from a commit; the all-zero before SHA means a new branch. */
function commitVersion(cwd, revision, label = "previous commit") {
  if (!revision || zeroSha.test(revision)) return undefined;
  try {
    const pkg = JSON.parse(git(cwd, "show", `${revision}:package.json`));
    versionParts(pkg.version);
    return pkg.version;
  } catch (error) {
    throw new Error(`Cannot read a stable package.json version at ${label} ${revision}; fetch full history and retry`, { cause: error });
  }
}

function assertCheckedOut(cwd, revision) {
  if (!revision) return;
  const head = git(cwd, "rev-parse", "HEAD");
  if (head !== revision) throw new Error(`Checked-out commit ${head} does not match pushed commit ${revision}`);
}

function localTagCommit(cwd, tag) {
  if (!git(cwd, "tag", "--list", tag)) return undefined;
  return git(cwd, "rev-parse", `refs/tags/${tag}^{commit}`);
}

function isAncestor(cwd, ancestor, descendant) {
  try {
    git(cwd, "merge-base", "--is-ancestor", ancestor, descendant);
    return true;
  } catch {
    return false;
  }
}

/** A tag may be reused when it is the same version on an ancestor of the pushed commit. */
function tagMatches(cwd, tag, commit, target, version) {
  if (commit === target) return true;
  if (!isAncestor(cwd, commit, target)) return false;
  try {
    return commitVersion(cwd, commit, `tag ${tag}`) === version;
  } catch {
    return false;
  }
}

/** Annotated tags need the peeled ^{} line; lightweight tags already point at the commit. */
function remoteTagCommit(cwd, tag) {
  const output = git(cwd, "ls-remote", "--tags", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`);
  const refs = new Map(output ? output.split("\n").map(line => line.split("\t").reverse()) : []);
  return refs.get(`refs/tags/${tag}^{}`) ?? refs.get(`refs/tags/${tag}`);
}

/** A newer version on main supersedes this run; unrelated commits do not. */
function assertCurrentMain(cwd, target, version) {
  git(cwd, "fetch", "--quiet", "origin", "main");
  const main = git(cwd, "rev-parse", "FETCH_HEAD");
  if (main === target) return;
  const mainVersion = commitVersion(cwd, main, "origin/main");
  if (mainVersion !== version) {
    throw new Error(`origin/main advanced to ${main} with version ${mainVersion}; ${version} is no longer current. Rerun the workflow on the latest push`);
  }
}

/** Only a tag created by this workflow may skip repeated validation on rerun. */
function isAutoReleaseTag(cwd, tag) {
  try {
    return git(cwd, "for-each-ref", "--format=%(contents)", `refs/tags/${tag}`).startsWith(`auto-release ${tag}`);
  } catch {
    return false;
  }
}

/** Price automation owns its own tag, Release and publication retries. */
function isPriceReleaseCommit(cwd, revision, version) {
  try {
    if (git(cwd, "log", "-1", "--format=%s", revision) !== commitMessage(`v${version}`)) return false;
    const files = lines(git(cwd, "diff-tree", "--no-commit-id", "--name-only", "-r", revision));
    return sameFiles(files, PRICE_RELEASE_FILES);
  } catch {
    return false;
  }
}

/**
 * Detect an intentional version bump between the pushed commits.
 * An unchanged version can still resume a pending release after an earlier
 * failure, but never republishes a version already visible on npm.
 */
export async function autoReleaseState({ cwd = process.cwd(), before, after, recover = false, fetcher = fetch } = {}) {
  assertCheckedOut(cwd, after);
  const pkg = await packageInfo(cwd);
  const previous = recover ? pkg.version : commitVersion(cwd, before);
  if (previous === undefined) {
    return { release: false, version: pkg.version, reason: "The previous push has no package.json version (new branch); nothing to release." };
  }

  const tag = `v${pkg.version}`, target = after ?? git(cwd, "rev-parse", "HEAD");
  const localTag = localTagCommit(cwd, tag);
  if (localTag && !tagMatches(cwd, tag, localTag, target, pkg.version)) {
    throw new Error(`Tag ${tag} already points to ${localTag}, not ${target}; refusing to move it`);
  }
  if (isPriceReleaseCommit(cwd, target, pkg.version)) {
    return {
      release: false, version: pkg.version, previous, tag, tagged: localTag !== undefined, automation: "price",
      reason: `${tag} is an automatic price release owned by update-prices.yml; skipping duplicate validation and publication.`,
    };
  }

  const published = !!await registryVersion(pkg.name, pkg.version, fetcher);
  const tagged = localTag !== undefined && isAutoReleaseTag(cwd, tag);
  if (previous === pkg.version) {
    if (published) {
      return {
        release: false, version: pkg.version, previous, tag, tagged, published: true,
        reason: `package.json version ${pkg.version} is unchanged and already published; skipping release.`,
      };
    }
    assertNewer(pkg.version, await registryVersion(pkg.name, "latest", fetcher));
    return {
      release: true, version: pkg.version, previous, tag, tagged, published: false, resumed: true,
      reason: tagged
        ? `Resuming the existing tag ${tag} after validation.`
        : localTag
          ? `Version ${pkg.version} is unchanged; existing tag ${tag} will be reused after validation.`
          : `Version ${pkg.version} is unchanged but not published on npm; resuming the pending release.`,
    };
  }

  assertNewer(pkg.version, previous);
  if (published) {
    return {
      release: false, version: pkg.version, previous, tag, tagged, published: true,
      reason: `${pkg.name}@${pkg.version} is already published on npm; skipping release.`,
    };
  }
  assertNewer(pkg.version, await registryVersion(pkg.name, "latest", fetcher));
  return {
    release: true, version: pkg.version, previous, tag, tagged, published: false,
    reason: tagged
      ? `Resuming the existing tag ${tag} after validation.`
      : localTag
        ? `Detected ${previous} -> ${pkg.version}; existing tag ${tag} will be reused after validation.`
        : `Detected ${previous} -> ${pkg.version}; validating before tagging.`,
  };
}

/** Push the tag only after validation and confirm main has not moved to a newer version. */
export async function prepareAutoRelease({ cwd = process.cwd(), before, after, recover = false, fetcher = fetch } = {}) {
  const state = await autoReleaseState({ cwd, before, after, recover, fetcher });
  if (!state.release) return state;
  const target = after ?? git(cwd, "rev-parse", "HEAD");
  const localTag = localTagCommit(cwd, state.tag), remoteTag = remoteTagCommit(cwd, state.tag);
  if (localTag && !tagMatches(cwd, state.tag, localTag, target, state.version)) {
    throw new Error(`Tag ${state.tag} already points to ${localTag}, not ${target}; refusing to move it`);
  }
  if (remoteTag && !tagMatches(cwd, state.tag, remoteTag, target, state.version)) {
    throw new Error(`Remote tag ${state.tag} already points to ${remoteTag}, not ${target}; refusing to move it`);
  }
  // A remote tag was already validated before main could advance. Otherwise tolerate
  // unrelated later commits but never push a version superseded on main.
  if (!remoteTag) assertCurrentMain(cwd, target, state.version);

  const releaseCommit = remoteTag ?? localTag ?? target;
  if (!localTag) git(cwd, "tag", "-a", state.tag, "-m", `auto-release ${state.tag}`);
  const created = remoteTag === undefined;
  if (created) git(cwd, "push", "origin", `refs/tags/${state.tag}`);
  return {
    release: true, version: state.version, previous: state.previous, tag: state.tag, created,
    reason: created
      ? `Created and pushed annotated tag ${state.tag} at ${releaseCommit}.`
      : `Tag ${state.tag} already exists at ${releaseCommit}; reusing it without moving it.`,
  };
}

/** Defer manual publication; retry only a tagged, price-only automation commit. */
export async function priceReleaseState({ cwd = process.cwd(), fetcher = fetch } = {}) {
  const pkg = await packageInfo(cwd);
  if (await registryVersion(pkg.name, pkg.version, fetcher)) return { retry: false };
  const tag = `v${pkg.version}`;
  const deferred = {
    retry: false, deferred: true,
    reason: `${pkg.name}@${pkg.version} is not visible on npm yet. Skipping price updates until the manual release is published; the next scheduled run will check again.`,
  };
  if (!git(cwd, "tag", "--list", tag)) return deferred;
  try {
    git(cwd, "rev-parse", "--verify", `refs/tags/${tag}^{commit}`);
    git(cwd, "merge-base", "--is-ancestor", tag, "HEAD");
    const tagged = JSON.parse(git(cwd, "show", `${tag}:package.json`));
    if (tagged.name !== pkg.name || tagged.version !== pkg.version) throw new Error("Tag version mismatch");
    if (git(cwd, "log", "-1", "--format=%s", tag) !== commitMessage(tag)) return deferred;
    const files = lines(git(cwd, "diff-tree", "--no-commit-id", "--name-only", "-r", tag));
    if (!sameFiles(files, PRICE_RELEASE_FILES)) throw new Error("Not a price-only release");
  } catch (error) {
    throw new Error(`${pkg.name}@${pkg.version} is unpublished and its release tag is invalid. Inspect ${tag} before another price patch.`, { cause: error });
  }
  return { retry: true, tag };
}

/** Called only after validation. No force push or rebase: a concurrent main update aborts the release. */
export async function preparePriceRelease({ cwd = process.cwd(), fetcher = fetch } = {}) {
  const pkg = await packageInfo(cwd);
  const status = lines(git(cwd, "status", "--porcelain=v1", "--untracked-files=all").split("\n").map(line => line.slice(3)).join("\n"));
  if (!sameFiles(status, ["src/core/pricing/prices.generated.ts"])) throw new Error("Expected only src/core/pricing/prices.generated.ts to be modified");
  const version = nextPatch(pkg.version), tag = `v${version}`;
  if (!await registryVersion(pkg.name, pkg.version, fetcher)) throw new Error(`Current version ${pkg.version} is unpublished`);
  if (await registryVersion(pkg.name, version, fetcher)) throw new Error(`${pkg.name}@${version} is already published`);
  assertNewer(version, await registryVersion(pkg.name, "latest", fetcher));
  if (git(cwd, "tag", "--list", tag)) throw new Error(`Tag ${tag} already exists`);

  execFileSync("npm", ["version", "patch", "--no-git-tag-version", "--ignore-scripts"], { cwd, stdio: ["ignore", "pipe", "pipe"] });
  const updated = await packageInfo(cwd);
  if (updated.version !== version) throw new Error(`Unexpected patch version: ${updated.version}`);
  git(cwd, "add", "--", ...PRICE_RELEASE_FILES);
  if (!sameFiles(lines(git(cwd, "diff", "--cached", "--name-only")), PRICE_RELEASE_FILES)) {
    throw new Error("Unexpected release files; refusing to commit");
  }
  git(cwd, "diff", "--cached", "--check");
  git(cwd, "commit", "-m", commitMessage(tag));
  git(cwd, "tag", "-a", tag, "-m", tag);
  git(cwd, "push", "--atomic", "origin", "HEAD:refs/heads/main", `refs/tags/${tag}`);
  return { tag };
}

export async function publishState({ cwd = process.cwd(), fetcher = fetch } = {}) {
  const pkg = await packageInfo(cwd);
  const published = !!await registryVersion(pkg.name, pkg.version, fetcher);
  if (!published) assertNewer(pkg.version, await registryVersion(pkg.name, "latest", fetcher));
  return { published };
}

function verifyDuration(value, name) {
  if (!Number.isInteger(value) || value < 1 || value > 2_147_483_647) {
    throw new Error(`${name} must be an integer between 1 and 2147483647 milliseconds`);
  }
}

/** npm can accept a publication minutes before its version and latest become visible. */
export async function verifyPublished({
  cwd = process.cwd(), fetcher = fetch, expectLatest = true,
  timeoutMs = verificationTimeoutMs, intervalMs = verificationIntervalMs,
  wait = setTimeout, now = () => performance.now(), log = console.log,
} = {}) {
  verifyDuration(timeoutMs, "timeoutMs");
  verifyDuration(intervalMs, "intervalMs");
  const pkg = await packageInfo(cwd);
  const started = now(), remaining = () => timeoutMs - (now() - started);
  const lookup = version => {
    const budget = remaining();
    if (budget <= 0) throw new Error(`Verification deadline reached before looking up ${pkg.name}@${version}`);
    return registryVersion(pkg.name, version, fetcher, { timeoutMs: Math.ceil(Math.min(30_000, budget)) });
  };
  log(`Waiting up to ${timeoutMs / 1000}s for ${pkg.name}@${pkg.version} on npm${expectLatest ? " and latest" : " (already published)"}; polling every ${intervalMs / 1000}s.`);
  let error;
  for (let attempt = 1; remaining() > 0; attempt++) {
    try {
      if (!await lookup(pkg.version)) throw new Error(`${pkg.name}@${pkg.version} is not visible on npm yet`);
      if (expectLatest) {
        const latest = await lookup("latest");
        if (latest !== pkg.version) {
          throw new Error(`npm latest does not point to ${pkg.version} yet (currently ${latest}; target version is visible)`);
        }
      }
      if (remaining() <= 0) throw new Error("Verification deadline reached during the registry lookup");
      return;
    } catch (cause) {
      error = cause;
      log(`[npm verification ${attempt}; ${Math.round((now() - started) / 1000)}/${timeoutMs / 1000}s] ${cause.message}`);
    }
    const delay = Math.min(intervalMs, remaining());
    if (delay > 0) await wait(delay);
  }
  throw new Error(
    `npm registry verification timed out after ${timeoutMs / 1000}s for ${pkg.name}@${pkg.version}${expectLatest ? " and latest" : ""}. ` +
    `Last observation: ${error?.message ?? "verification deadline reached"}. ` +
    "A publication may have been accepted and still be processing; this timeout does not prove npm publish failed. " +
    "Check the registry and rerun the same tag without bumping the version.",
    { cause: error },
  );
}

async function output(values) {
  const text = Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join("");
  process.stdout.write(text);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, text);
}

async function main() {
  switch (process.argv[2]) {
    case "auto-release-state": {
      try {
        const recover = process.env.RELEASE_MODE === "recover";
        const state = await autoReleaseState({ before: process.env.BEFORE_SHA, after: process.env.AFTER_SHA, recover });
        await output(state);
        if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${state.reason}\n`);
      } catch (error) {
        if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `Auto release detection failed: ${error.message}\n`);
        throw error;
      }
      break;
    }
    case "prepare-auto-release": {
      try {
        const recover = process.env.RELEASE_MODE === "recover";
        const state = await prepareAutoRelease({ before: process.env.BEFORE_SHA, after: process.env.AFTER_SHA, recover });
        await output(state);
        if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${state.reason}\n`);
      } catch (error) {
        if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `Auto release preparation failed: ${error.message}\n`);
        throw error;
      }
      break;
    }
    case "price-state": {
      const state = await priceReleaseState();
      await output(state);
      if (state.deferred && process.env.GITHUB_STEP_SUMMARY) {
        await appendFile(process.env.GITHUB_STEP_SUMMARY, `${state.reason}\n`);
      }
      break;
    }
    case "prepare-price": await output(await preparePriceRelease()); break;
    case "verify-tag": {
      const pkg = await packageInfo(process.cwd());
      verifyReleaseTag(process.env.GITHUB_REF_NAME, pkg.version, process.env.GITHUB_REF_TYPE);
      break;
    }
    case "publish-state": await output(await publishState()); break;
    case "verify-published": {
      try {
        await verifyPublished({
          expectLatest: process.env.EXPECT_LATEST !== "false",
          timeoutMs: Number(process.env.NPM_VERIFY_TIMEOUT_MS ?? verificationTimeoutMs),
          intervalMs: Number(process.env.NPM_VERIFY_INTERVAL_MS ?? verificationIntervalMs),
        });
      } catch (error) {
        if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `npm registry verification failed: ${error.message}\n`);
        throw error;
      }
      const pkg = await packageInfo(process.cwd());
      const message = `Verified ${pkg.name}@${pkg.version} on npm${process.env.EXPECT_LATEST !== "false" ? " (latest)" : " (already published)"}.`;
      console.log(message);
      if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
      break;
    }
    default: throw new Error("Expected price-state, prepare-price, auto-release-state, prepare-auto-release, verify-tag, publish-state, or verify-published");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
