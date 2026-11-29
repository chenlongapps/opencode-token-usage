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

export function isNewer(version, previous) {
  const left = versionParts(version), right = versionParts(previous);
  const index = left.findIndex((value, index) => value !== right[index]);
  return index >= 0 && left[index] > right[index];
}

export function assertNewer(version, previous) {
  if (!isNewer(version, previous)) throw new Error(`${version} must be newer than npm latest ${previous}`);
}

/** Only an explicit registry 404 means absent; outages must never authorize a release. */
export async function registryPackage(name, version, fetcher = fetch, { timeoutMs = 30_000 } = {}) {
  const response = await fetcher(`${registry}/${encodeURIComponent(name)}/${encodeURIComponent(version)}`, {
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-cache",
  });
  if (response.status === 404 && version !== "latest") return undefined;
  if (!response.ok) throw new Error(`npm registry lookup failed for ${name}@${version}: HTTP ${response.status}`);
  const data = await response.json();
  versionParts(data?.version);
  if (version !== "latest" && data.version !== version) throw new Error(`Unexpected npm version: ${data.version}`);
  return data;
}

export async function registryVersion(...args) {
  return (await registryPackage(...args))?.version;
}

export async function packageInfo(cwd, revision) {
  const read = async file => JSON.parse(revision ? git(cwd, "show", `${revision}:${file}`) : await readFile(path.join(cwd, file), "utf8"));
  const pkg = await read("package.json");
  const lock = await read("package-lock.json");
  versionParts(pkg.version);
  if (!pkg.name || lock.name !== pkg.name || lock.version !== pkg.version || lock.packages?.[""]?.version !== pkg.version) {
    throw new Error("package.json and package-lock.json must have matching names and versions");
  }
  return pkg;
}

export const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
const lines = value => value ? value.split("\n").sort() : [];
const sameFiles = (actual, expected) => JSON.stringify(actual) === JSON.stringify([...expected].sort());
const zeroSha = /^0{40}$/;

/** Read a version from a commit; the all-zero before SHA means a new branch. */
export function commitVersion(cwd, revision) {
  if (!revision || zeroSha.test(revision)) return undefined;
  try {
    const pkg = JSON.parse(git(cwd, "show", `${revision}:package.json`));
    versionParts(pkg.version);
    return pkg.version;
  } catch (error) {
    throw new Error(`Cannot read a stable package.json version at previous commit ${revision}; fetch full history and retry`, { cause: error });
  }
}

/** Annotated tags need the peeled ^{} line; lightweight tags already point at the commit. */
export function remoteTagCommit(cwd, tag) {
  const output = git(cwd, "ls-remote", "--tags", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`);
  const refs = new Map(output ? output.split("\n").map(line => line.split("\t").reverse()) : []);
  return refs.get(`refs/tags/${tag}^{}`) ?? refs.get(`refs/tags/${tag}`);
}

export function isPriceReleaseCommit(cwd, revision, version) {
  if (git(cwd, "log", "-1", "--format=%s", revision) !== commitMessage(`v${version}`)) return false;
  const files = lines(git(cwd, "diff-tree", "--no-commit-id", "--name-only", "-r", revision));
  if (!sameFiles(files, PRICE_RELEASE_FILES)) throw new Error("Not a price-only release");
  return true;
}

/** Retry the original price commit, even if main has since received unrelated changes. */
export async function priceReleaseState({ cwd = process.cwd(), fetcher = fetch, releaseExists = async () => true } = {}) {
  const pkg = await packageInfo(cwd);
  const published = await registryVersion(pkg.name, pkg.version, fetcher);
  const tag = `v${pkg.version}`;
  const deferred = {
    retry: false, deferred: true,
    reason: `${pkg.name}@${pkg.version} is not visible on npm yet. Skipping price updates until the manual release is published; the next scheduled run will check again.`,
  };
  const tagged = git(cwd, "tag", "--list", tag) ? git(cwd, "rev-parse", `refs/tags/${tag}^{commit}`) : undefined;
  if (tagged && !published) {
    try {
      git(cwd, "merge-base", "--is-ancestor", tagged, "HEAD");
      const taggedPackage = await packageInfo(cwd, tagged);
      if (taggedPackage.name !== pkg.name || taggedPackage.version !== pkg.version) throw new Error("Tag version mismatch");
    } catch (error) {
      throw new Error(`${pkg.name}@${pkg.version} is unpublished and ${tag} is invalid`, { cause: error });
    }
  }
  // The first change of version walking back from HEAD identifies this version's origin.
  if (published && tagged && await releaseExists(tag)) return { retry: false };
  const changes = git(cwd, "log", "--first-parent", "--format=%H %P", "--", "package.json").split("\n");
  const change = changes.find(line => commitVersion(cwd, line.split(" ")[1]) !== pkg.version);
  const origin = change?.split(" ")[0];
  if (!origin || !isPriceReleaseCommit(cwd, origin, pkg.version)) return published ? { retry: false } : deferred;
  if (tagged && tagged !== origin) throw new Error(`${tag} conflicts with the original price commit ${origin}`);
  return { retry: true, tag, sha: origin };
}

/** No force push or rebase: a concurrent main update aborts the price commit. */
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
  git(cwd, "push", "origin", "HEAD:refs/heads/main");
  return { sha: git(cwd, "rev-parse", "HEAD") };
}

function verifyDuration(value, name) {
  if (!Number.isInteger(value) || value < 1 || value > 2_147_483_647) {
    throw new Error(`${name} must be an integer between 1 and 2147483647 milliseconds`);
  }
}

/** npm can accept a publication minutes before its version and latest become visible. */
export async function verifyPublished({
  cwd = process.cwd(), pkg, fetcher = fetch, expectLatest = true, verifyPackage = () => {},
  timeoutMs = verificationTimeoutMs, intervalMs = verificationIntervalMs,
  wait = setTimeout, now = () => performance.now(), log = console.log,
} = {}) {
  verifyDuration(timeoutMs, "timeoutMs");
  verifyDuration(intervalMs, "intervalMs");
  pkg ??= await packageInfo(cwd);
  const started = now(), remaining = () => timeoutMs - (now() - started);
  const lookup = version => {
    const budget = remaining();
    if (budget <= 0) throw new Error(`Verification deadline reached before looking up ${pkg.name}@${version}`);
    return registryPackage(pkg.name, version, fetcher, { timeoutMs: Math.ceil(Math.min(30_000, budget)) });
  };
  log(`Waiting up to ${timeoutMs / 1000}s for ${pkg.name}@${pkg.version} on npm${expectLatest ? " and latest" : " (already published)"}; polling every ${intervalMs / 1000}s.`);
  let error;
  for (let attempt = 1; remaining() > 0; attempt++) {
    try {
      const published = await lookup(pkg.version);
      if (!published) throw new Error(`${pkg.name}@${pkg.version} is not visible on npm yet`);
      verifyPackage(published);
      if (expectLatest) {
        const latest = await lookup("latest");
        if (latest.version !== pkg.version) {
          throw new Error(`npm latest does not point to ${pkg.version} yet (currently ${latest.version}; target version is visible)`);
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
    "Check the registry and retry the same CI commit without bumping the version.",
    { cause: error },
  );
}

export async function output(values) {
  const text = Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join("");
  process.stdout.write(text);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, text);
}

export async function github(endpoint, { allowMissing = false } = {}) {
  const response = await fetch(`${process.env.GITHUB_API_URL}/repos/${process.env.GITHUB_REPOSITORY}/${endpoint}`, {
    headers: { Authorization: `Bearer ${process.env.GH_TOKEN}`, Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (allowMissing && response.status === 404) return undefined;
  if (!response.ok) throw new Error(`GitHub API ${endpoint}: HTTP ${response.status}`);
  return response.json();
}

async function main() {
  switch (process.argv[2]) {
    case "price-state": {
      const state = await priceReleaseState({
        releaseExists: async tag => !!await github(`releases/tags/${tag}`, { allowMissing: true }),
      });
      await output(state);
      if (state.deferred && process.env.GITHUB_STEP_SUMMARY) {
        await appendFile(process.env.GITHUB_STEP_SUMMARY, `${state.reason}\n`);
      }
      break;
    }
    case "prepare-price": await output(await preparePriceRelease()); break;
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
    default: throw new Error("Expected price-state, prepare-price, or verify-published");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
