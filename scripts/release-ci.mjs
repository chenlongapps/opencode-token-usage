import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertNewer, commitVersion, git, github, isNewer, isPriceReleaseCommit, output, packageInfo, registryPackage, registryVersion, verifyPublished } from "./release.mjs";

const packageName = "@chenlongapps/opencode-token-usage";
const tarballName = "package.tgz";
const manifestName = "release.json";
const shaPattern = /^[0-9a-f]{40}$/;
const integrityPattern = /^sha512-[A-Za-z0-9+/]{86}==$/;

function requireSha(sha) {
  if (!shaPattern.test(sha ?? "")) throw new Error("Expected a full, lowercase commit SHA");
  return sha;
}

function assertIntegrity(integrity) {
  if (!integrityPattern.test(integrity ?? "")) throw new Error("Expected a sha512 npm tarball integrity");
  return integrity;
}

async function note(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
}

function assertMainCommits(cwd, ...shas) {
  git(cwd, "fetch", "--quiet", "--no-tags", "origin", "refs/heads/main");
  const history = new Set(git(cwd, "rev-list", "--first-parent", "FETCH_HEAD").split("\n"));
  for (const sha of shas) {
    if (!history.has(requireSha(sha))) throw new Error(`${sha} is not in current origin/main first-parent history`);
  }
}

/**
 * A push releases only when package.json version increased across the whole
 * push. PR checks and ordinary main pushes produce a "check" tarball; explicit
 * recovery always starts the release path and lets npm/tag state make it a no-op.
 */
export function releaseKind(cwd, event, before, version) {
  if (event === "workflow_dispatch") return "release";
  if (event !== "push") return "check";
  const previous = commitVersion(cwd, requireSha(before));
  if (previous === undefined || previous === version) return "check";
  assertNewer(version, previous);
  return "release";
}

const tarballIntegrity = async file => `sha512-${createHash("sha512").update(await readFile(file)).digest("base64")}`;

export async function packForCI({ cwd, directory, repository, event, before }) {
  const sha = git(cwd, "rev-parse", "HEAD");
  const pkg = await packageInfo(cwd);
  const kind = releaseKind(cwd, event, before, pkg.version);
  await mkdir(directory, { recursive: true });
  const pkgPath = path.join(cwd, "package.json");
  const original = await readFile(pkgPath);
  let packed;
  try {
    // Embed the source identity so identical builds at different SHAs cannot be
    // mistaken for one another during registry reconciliation.
    await writeFile(pkgPath, JSON.stringify({ ...pkg, gitHead: sha }, null, 2));
    [packed] = JSON.parse(execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", directory], {
      cwd, encoding: "utf8",
    }));
  } finally {
    await writeFile(pkgPath, original);
  }
  const tarball = path.join(directory, tarballName);
  await rename(path.join(directory, packed.filename), tarball);
  const integrity = await tarballIntegrity(tarball);
  if (integrity !== packed.integrity) throw new Error("Packed tarball does not match npm's integrity");
  await writeFile(path.join(directory, manifestName), JSON.stringify({
    repository, sha, name: pkg.name, version: pkg.version, integrity,
  }));
  return { kind, sha };
}

export async function verifyTarball({ directory, repository, pkg, sha }) {
  const manifest = JSON.parse(await readFile(path.join(directory, manifestName), "utf8"));
  if (manifest.repository !== repository || manifest.sha !== requireSha(sha) ||
      manifest.name !== pkg.name || manifest.version !== pkg.version) {
    throw new Error("Package manifest does not match this workflow run and source commit");
  }
  const tarball = path.join(directory, tarballName);
  const integrity = await tarballIntegrity(tarball);
  if (integrity !== manifest.integrity) throw new Error("Tarball integrity does not match the CI package");
  const packed = JSON.parse(execFileSync("tar", ["-xOzf", tarball, "package/package.json"], { encoding: "utf8" }));
  if (packed.name !== pkg.name || packed.version !== pkg.version || packed.gitHead !== sha) {
    throw new Error("Packed package.json does not match the package name, version and source commit");
  }
  return integrity;
}

/**
 * A version already on npm must have been built from the same source commit.
 * New bytes are never accepted for an existing version. If the registry bytes
 * differ from this run's rebuild, recovery may still continue because npm
 * versions are immutable and gitHead identifies the source.
 */
export async function publicationState({ pkg, integrity, sha, fetcher = fetch, log = async () => {} }) {
  const published = await registryPackage(pkg.name, pkg.version, fetcher);
  if (published) {
    if (published.gitHead !== requireSha(sha)) {
      throw new Error(`npm ${pkg.name}@${pkg.version} was built from ${published.gitHead}, not ${sha}`);
    }
    const integrityMatch = published.dist?.integrity === integrity;
    if (!integrityMatch) {
      await log(`npm ${pkg.name}@${pkg.version} is already published from ${sha} with different bytes; reusing the immutable publication.`);
    }
    return { publish: false, superseded: false, integrityMatch };
  }
  const latest = await registryVersion(pkg.name, "latest", fetcher);
  if (!isNewer(pkg.version, latest)) return { publish: false, superseded: true, integrityMatch: true };
  return { publish: true, superseded: false, integrityMatch: true };
}

async function sourcePackage(cwd, sha) {
  const pkg = await packageInfo(cwd, requireSha(sha));
  if (pkg.name !== packageName) throw new Error(`Unexpected release package: ${pkg.name}`);
  return pkg;
}

export async function tagCommit(tag, api = github) {
  const ref = await api(`git/ref/tags/${encodeURIComponent(tag)}`, { allowMissing: true });
  if (!ref) return undefined;
  if (ref.object?.type === "tag") {
    const annotated = await api(`git/tags/${ref.object.sha}`);
    if (annotated?.object?.type !== "commit") throw new Error(`Tag ${tag} does not point to a commit`);
    return annotated.object.sha;
  }
  if (ref.object?.type !== "commit") throw new Error(`Tag ${tag} does not point to a commit`);
  return ref.object.sha;
}

/**
 * Tags are created through the GitHub API instead of `git push`. A workflow
 * token can create a ref without the App-only `workflows` permission that a git
 * push needs when the commit tree contains workflow files.
 */
export async function ensureTag(tag, sha, { api = github, log = async () => {} } = {}) {
  requireSha(sha);
  const existing = await tagCommit(tag, api);
  if (existing) {
    if (existing !== sha) {
      throw new Error(`Tag ${tag} points to ${existing}, expected ${sha}; refusing to move it. Recover with sha=${existing}.`);
    }
    await log(`Tag ${tag} already points to ${sha}; reusing it.`);
    return "reused";
  }
  try {
    await api("git/refs", { method: "POST", body: { ref: `refs/tags/${tag}`, sha } });
  } catch (error) {
    const current = await tagCommit(tag, api);
    if (current === sha) {
      await log(`Tag ${tag} was created concurrently and points to ${sha}; reusing it.`);
      return "reused";
    }
    if (current) {
      throw new Error(`Tag ${tag} points to ${current}, expected ${sha}; refusing to move it. Recover with sha=${current}.`, { cause: error });
    }
    if (/HTTP 403/.test(error.message)) {
      throw new Error(
        `Cannot create tag ${tag} with the workflow token (${error.message}). ` +
        `Create it once as a maintainer, then rerun the failed job:\n` +
        `  gh api repos/${process.env.GITHUB_REPOSITORY}/git/refs -f ref=refs/tags/${tag} -f sha=${sha}`,
        { cause: error },
      );
    }
    throw error;
  }
  await log(`Created tag ${tag} at ${sha}.`);
  return "created";
}

function defaultReleaseNotes(cwd, sha, pkg) {
  return isPriceReleaseCommit(cwd, sha, pkg.version)
    ? ["--notes", "Automatic model price snapshot update. The published package passed CI, including every pinned OpenCode compatibility job."]
    : ["--generate-notes"];
}

async function defaultCreateRelease({ cwd, sha, pkg, tag }) {
  const latest = await registryVersion(pkg.name, "latest");
  const flags = isNewer(latest, pkg.version) ? ["--latest=false"] : [];
  execFileSync("gh", [
    "release", "create", tag, "--repo", process.env.GITHUB_REPOSITORY, "--verify-tag", "--title", tag,
    ...defaultReleaseNotes(cwd, sha, pkg), ...flags,
  ], { stdio: "inherit" });
}

export async function finalize({
  cwd = process.cwd(), sha, integrity, api = github, releaseExists, createRelease = defaultCreateRelease, log = note,
}) {
  sha = requireSha(sha);
  assertMainCommits(cwd, sha);
  const pkg = await sourcePackage(cwd, sha);
  const published = await registryPackage(pkg.name, pkg.version);
  if (!published) throw new Error(`npm ${pkg.name}@${pkg.version} is not published`);
  if (published.gitHead !== sha) throw new Error(`npm ${pkg.name}@${pkg.version} was built from ${published.gitHead}, not ${sha}`);
  if (integrity && published.dist?.integrity !== integrity) {
    await log(`npm bytes differ from this run's tarball, but both identify ${sha}; continuing tag/release recovery.`);
  }
  const tag = `v${pkg.version}`;
  await ensureTag(tag, sha, { api, log });
  const exists = releaseExists ? await releaseExists(tag) : await api(`releases/tags/${tag}`, { allowMissing: true });
  if (!exists) {
    try {
      await createRelease({ cwd, sha, pkg, tag });
      await log(`Created GitHub Release ${tag}.`);
    } catch (error) {
      const current = releaseExists ? await releaseExists(tag) : await api(`releases/tags/${tag}`, { allowMissing: true });
      if (!current) throw error;
      await log(`GitHub Release ${tag} was created concurrently; reusing it.`);
    }
  } else {
    await log(`GitHub Release ${tag} already exists; reusing it.`);
  }
  if (await tagCommit(tag, api) !== sha) throw new Error(`Tag ${tag} changed during finalization`);
  await log(`Confirmed ${pkg.name}@${pkg.version}: npm, ${tag}, and the GitHub Release identify ${sha}.`);
  return { tag, version: pkg.version };
}

async function main() {
  const cwd = process.cwd();
  const { GITHUB_REPOSITORY, GITHUB_EVENT_NAME, BEFORE_SHA, RELEASE_SHA, RUNNER_TEMP, INTEGRITY } = process.env;
  const directory = process.env.PACKAGE_DIR ?? (RUNNER_TEMP && path.join(RUNNER_TEMP, "npm-package"));
  const command = process.argv[2];
  switch (command) {
    case "pack": {
      const result = await packForCI({
        cwd, directory, repository: GITHUB_REPOSITORY,
        event: GITHUB_EVENT_NAME, before: BEFORE_SHA,
      });
      await note(result.kind === "release"
        ? `Release intent: publish or reconcile the exact version built from this source commit.`
        : `No version increase; this run builds and tests only and will not publish.`);
      return output(result);
    }
    case "publish-state": {
      const manifest = JSON.parse(await readFile(path.join(directory, manifestName), "utf8"));
      const sha = requireSha(manifest.sha);
      const pkg = await sourcePackage(cwd, sha);
      const integrity = await verifyTarball({ directory, repository: GITHUB_REPOSITORY, pkg, sha });
      const tag = `v${pkg.version}`;
      const tagged = await tagCommit(tag);
      if (tagged && tagged !== sha) {
        throw new Error(`Tag ${tag} points to ${tagged}, expected ${sha}; refusing to move it. Recover with sha=${tagged}.`);
      }
      const state = await publicationState({ pkg, integrity, sha, log: note });
      if (state.superseded) await note(`${pkg.name}@${pkg.version} was superseded on npm; leaving latest unchanged.`);
      else if (!state.publish) await note(`${pkg.name}@${pkg.version} is already on npm from ${sha}; skipping npm publish.`);
      else await note(`Publishing ${pkg.name}@${pkg.version} from ${sha}.`);
      return output({
        publish: state.publish, superseded: state.superseded,
        integrity, sha, version: pkg.version, integrity_match: state.integrityMatch,
      });
    }
    case "verify-published": {
      const sha = requireSha(RELEASE_SHA);
      const pkg = await sourcePackage(cwd, sha);
      const integrity = assertIntegrity(INTEGRITY);
      const expectIntegrity = process.env.EXPECT_INTEGRITY === "true";
      await verifyPublished({
        pkg,
        expectLatest: process.env.EXPECT_LATEST === "true",
        verifyPackage: published => {
          if (published.gitHead !== sha) throw new Error(`npm ${pkg.name}@${pkg.version} was built from ${published.gitHead}, not ${sha}`);
          if (expectIntegrity && published.dist?.integrity !== integrity) {
            throw new Error(`npm ${pkg.name}@${pkg.version} has different bytes than the verified CI package`);
          }
        },
      });
      await note(`Verified ${pkg.name}@${pkg.version} from ${sha} (${integrity}).`);
      return output({ verified: true });
    }
    case "finalize": return finalize({ cwd, sha: RELEASE_SHA, integrity: INTEGRITY, log: note });
    default: throw new Error("Expected pack, publish-state, verify-published, or finalize");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}