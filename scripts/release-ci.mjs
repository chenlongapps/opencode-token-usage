import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { requiredSmokeJobNames } from "./compatibility.mjs";
import { assertNewer, commitVersion, git, github, isNewer, isPriceReleaseCommit, output, packageInfo, registryPackage, registryVersion, remoteTagCommit, verifyPublished } from "./release.mjs";

const workflow = ".github/workflows/ci.yml";
const packageName = "@chenlongapps/opencode-token-usage";
const tarballName = "package.tgz";
const manifestName = "release.json";
const shaPattern = /^[0-9a-f]{40}$/;
const idPattern = /^[1-9]\d*$/;
const integrityPattern = /^sha512-[A-Za-z0-9+/]{86}==$/;
// Only pinned hosts gate npm publication. Dynamic latest-stable hosts are
// reported separately and never appear here.
const requiredJobs = ["verify", ...requiredSmokeJobNames()];

/**
 * A real CI run that cannot authorize a release: a newer required job is absent,
 * its package artifact is gone, or it was built from another commit. Historical
 * records may legitimately fail these checks, so callers that search history
 * skip them. Everything else (API failures, artifact tampering, untrusted
 * repositories) is a plain Error and must abort the release.
 */
export class EvidenceGap extends Error {
  constructor(message) {
    super(message);
    this.name = "EvidenceGap";
  }
}

function requireSha(sha) {
  if (!shaPattern.test(sha ?? "")) throw new Error("Expected a full, lowercase commit SHA");
  return sha;
}

function requireId(value, label) {
  if (!idPattern.test(String(value))) throw new Error(`Invalid ${label}`);
  return String(value);
}

async function note(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
}

function assertMainCommits(cwd, ...shas) {
  git(cwd, "fetch", "--quiet", "--no-tags", "origin", "refs/heads/main");
  const main = new Set(git(cwd, "rev-list", "--first-parent", "FETCH_HEAD").split("\n"));
  for (const sha of shas) {
    if (!main.has(requireSha(sha))) throw new Error(`${sha} is not in current origin/main first-parent history`);
  }
}

export function releaseKind(cwd, event, before, version) {
  if (event === "workflow_dispatch") return "release";
  if (event !== "push") return "check";
  const previous = commitVersion(cwd, requireSha(before));
  if (previous === undefined || previous === version) return "check";
  assertNewer(version, previous);
  return "release";
}

const tarballIntegrity = async file => `sha512-${createHash("sha512").update(await readFile(file)).digest("base64")}`;

async function listRunArtifacts(api, runId) {
  const artifacts = [];
  for (let page = 1; page <= 10; page++) {
    const result = await api(`actions/runs/${runId}/artifacts?per_page=100&page=${page}`);
    artifacts.push(...result.artifacts);
    if (result.artifacts.length < 100) return artifacts;
  }
  throw new Error(`Too many artifacts to verify for CI run ${runId}`);
}

export async function packForCI({ cwd, directory, repository, runId, attempt, event, before }) {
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
    repository, sha, runId, attempt, name: pkg.name, version: pkg.version, integrity,
  }));
  return { kind };
}

export function trustedCI(run, { repository, repositoryId, runId, attempt } = {}) {
  const headSha = run?.head_sha;
  if (String(run?.id) !== runId || run?.path !== workflow || run.head_branch !== "main" ||
      !["push", "workflow_dispatch"].includes(run.event) || run.status !== "completed" || run.conclusion !== "success" ||
      run.repository?.full_name !== repository || run.head_repository?.full_name !== repository ||
      String(run.repository?.id) !== repositoryId || String(run.head_repository?.id) !== repositoryId ||
      !idPattern.test(String(run.run_attempt)) || (attempt && String(run.run_attempt) !== attempt) ||
      !shaPattern.test(headSha ?? "")) {
    throw new Error(`CI run ${runId} is not a successful trusted main run for the requested attempt`);
  }
  return headSha;
}

export async function ciEvidence(api, run, context) {
  const { runId, repositoryId } = context;
  const headSha = trustedCI(run, context);
  const { jobs } = await api(`actions/runs/${runId}/jobs?filter=latest&per_page=100`);
  const completed = requiredJobs.map(name => {
    const matches = jobs.filter(job => job.name === name);
    // Runs created before a fixed host was added cannot provide this evidence.
    if (!matches.length) throw new EvidenceGap(`CI run ${runId} is missing a successful ${name} job`);
    if (matches.length !== 1) throw new Error(`CI run ${runId} has ${matches.length} ${name} jobs`);
    const [job] = matches;
    if (job.head_sha !== headSha) throw new Error(`CI run ${runId} ran ${name} against ${job.head_sha}, not ${headSha}`);
    // A fixed host that ran and failed is a release-gate failure, not missing evidence.
    if (job.conclusion !== "success") throw new Error(`CI run ${runId} did not pass ${name} (${job.conclusion})`);
    return job;
  });
  // "Re-run failed jobs" can reuse verify from an earlier attempt of the same run.
  const builtAttempt = requireId(completed[0].run_attempt, "CI build attempt");
  if (Number(builtAttempt) > run.run_attempt) throw new Error(`CI run ${runId} changed while reading its jobs`);

  const artifacts = await listRunArtifacts(api, runId);
  const prefix = `npm-package-${builtAttempt}-`;
  const candidates = artifacts.filter(artifact => artifact.name?.startsWith(prefix));
  if (!candidates.length) {
    // A push's package source is the trusted workflow head. A dispatch's
    // head_sha identifies the workflow ref, not a historical input SHA.
    return { sha: run.event === "push" ? headSha : undefined, headSha, runId, attempt: String(run.run_attempt), builtAttempt };
  }
  if (candidates.length !== 1) throw new Error(`Invalid npm artifact source for CI run ${runId}`);
  const [artifact] = candidates;
  const namedSource = /^npm-package-(\d+)-(release|check)-([0-9a-f]{40})$/.exec(artifact.name);
  const legacyName = /^npm-package-(\d+)-(release|check)$/.exec(artifact.name);
  if (!namedSource && !legacyName) throw new Error(`Invalid npm artifact source for CI run ${runId}`);
  if ((namedSource?.[1] ?? legacyName?.[1]) !== builtAttempt) throw new Error(`Invalid npm artifact source for CI run ${runId}`);
  if (!namedSource && run.event !== "push") {
    // A dispatch's head_sha is its workflow ref; only the artifact name can
    // identify the source. A legacy name cannot be attributed to any commit.
    throw new EvidenceGap(`CI run ${runId} has an npm package artifact that does not identify its source commit`);
  }
  const kind = namedSource?.[2] ?? legacyName?.[2];
  const sha = namedSource?.[3] ?? headSha;
  const owner = artifact.workflow_run;
  if ((run.event === "push" && sha !== headSha) || typeof artifact.expired !== "boolean" ||
      String(owner?.id) !== runId || String(owner?.repository_id) !== repositoryId ||
      String(owner?.head_repository_id) !== repositoryId || owner.head_branch !== "main" || owner.head_sha !== headSha ||
      (!artifact.expired && !/^sha256:[a-f0-9]{64}$/.test(artifact.digest ?? ""))) {
    throw new Error(`Invalid npm artifact source for CI run ${runId}`);
  }
  if (artifact.expired) return { sha, headSha, runId, attempt: String(run.run_attempt), builtAttempt, kind, expired: true };
  return {
    sha, headSha, runId, attempt: String(run.run_attempt), builtAttempt,
    artifactId: requireId(artifact.id, "artifact ID"), kind,
  };
}

function context(runId, attempt) {
  return {
    runId: requireId(runId, "CI run ID"),
    attempt: attempt === undefined ? undefined : requireId(attempt, "CI attempt"),
    repository: process.env.GITHUB_REPOSITORY,
    repositoryId: process.env.GITHUB_REPOSITORY_ID,
  };
}

async function evidenceForRun(api, runId, attempt, upstream) {
  const expected = context(runId, attempt);
  const run = await api(`actions/runs/${expected.runId}`);
  if (upstream && (run.head_sha !== upstream.head_sha || run.event !== upstream.event || run.workflow_id !== upstream.workflow_id)) {
    throw new Error("workflow_run payload does not match the current CI run");
  }
  return ciEvidence(api, run, expected);
}

/**
 * Find a successful main CI run that can authorize a release for this commit.
 * Runs predating the current compatibility matrix or whose artifact is gone are
 * reported and skipped; API, integrity and trust failures abort immediately.
 */
export async function findEvidence(api, sha, { log = note } = {}) {
  const requested = requireSha(sha);
  const route = "actions/workflows/ci.yml/runs?branch=main&status=success&per_page=100";
  const candidates = [];
  const sameHead = await api(`${route}&head_sha=${requested}`);
  candidates.push(...sameHead.workflow_runs);
  // A dispatch's head_sha is its workflow ref, so inspect its source-bound artifact name.
  for (let page = 1; page <= 10; page++) {
    const dispatched = await api(`${route}&event=workflow_dispatch&page=${page}`);
    candidates.push(...dispatched.workflow_runs);
    if (dispatched.workflow_runs.length < 100) break;
  }
  const seen = new Set();
  let skipped = 0;
  for (const run of candidates) {
    const id = String(run.id);
    if (seen.has(id) || !["push", "workflow_dispatch"].includes(run.event)) continue;
    seen.add(id);
    let evidence;
    try {
      evidence = await evidenceForRun(api, run.id, run.run_attempt);
    } catch (error) {
      // Only insufficient or unusable evidence may be skipped. API outages,
      // untrusted runs and tampered artifacts stay fatal.
      if (!(error instanceof EvidenceGap)) throw error;
      skipped += 1;
      await log(`Skipping CI run ${id} (attempt ${run.run_attempt}): ${error.message}`);
      continue;
    }
    if (!evidence.sha) {
      await log(`Skipping CI run ${id}: it does not identify its source commit`);
      continue;
    }
    if (evidence.sha !== requested) {
      await log(`Skipping CI run ${id}: its npm package was built from ${evidence.sha}`);
      continue;
    }
    if (!evidence.artifactId) {
      await log(`Skipping CI run ${id}: ${evidence.expired ? "its npm package artifact has expired" : "it has no npm package artifact"}`);
      continue;
    }
    await log(`Using CI run ${id} (attempt ${evidence.attempt}) for ${requested}`);
    return evidence;
  }
  await log(`No CI run can authorize ${requested}${skipped ? ` (${skipped} unusable record(s) skipped)` : ""}.`);
  return undefined;
}

async function detect(cwd) {
  const { CI_RUN_ID, RELEASE_SHA, GITHUB_SHA, GITHUB_EVENT_NAME, GITHUB_EVENT_PATH } = process.env;
  const automatic = GITHUB_EVENT_NAME === "workflow_run";
  let evidence;
  let sha;
  if (automatic) {
    const { action, workflow_run: upstream } = JSON.parse(await readFile(GITHUB_EVENT_PATH, "utf8"));
    if (action !== "completed") throw new Error("Expected a completed workflow_run event");
    trustedCI(upstream, context(upstream.id, upstream.run_attempt));
    try {
      evidence = await evidenceForRun(github, upstream.id, upstream.run_attempt, upstream);
    } catch (error) {
      // A re-run of a CI definition older than the current matrix cannot
      // authorize a release, but other evidence for the same commit may.
      if (!(error instanceof EvidenceGap)) throw error;
      await note(`CI run ${upstream.id} cannot authorize a release: ${error.message}`);
      if (upstream.event !== "push") throw new Error(`${error.message}. Recover with the exact source SHA.`, { cause: error });
      sha = requireSha(upstream.head_sha);
    }
    if (evidence) {
      if (!evidence.sha) throw new Error("The CI run does not identify its source commit; recover using the exact SHA.");
      if (evidence.kind === "check") return note("The main push did not change the package version.");
      sha = evidence.sha;
    }
  } else if (CI_RUN_ID) {
    if (RELEASE_SHA) throw new Error("Select a CI run ID or a commit SHA, not both");
    try {
      evidence = await evidenceForRun(github, CI_RUN_ID);
      if (!evidence.sha) throw new Error("The CI run does not identify its source commit; recover using the exact SHA.");
      sha = evidence.sha;
    } catch (error) {
      if (!(error instanceof EvidenceGap)) throw error;
      await note(`CI run ${CI_RUN_ID} cannot authorize a release: ${error.message}`);
      const run = await github(`actions/runs/${requireId(CI_RUN_ID, "CI run ID")}`);
      if (run.event !== "push" || !shaPattern.test(run.head_sha ?? "")) {
        throw new Error(`${error.message}. Recover with the exact source SHA.`, { cause: error });
      }
      sha = run.head_sha;
    }
  } else {
    sha = requireSha(RELEASE_SHA || GITHUB_SHA);
  }

  assertMainCommits(cwd, sha);
  const pkg = await sourcePackage(cwd, sha);
  const tag = `v${pkg.version}`;
  const tagged = remoteTagCommit(cwd, tag);
  const published = await registryPackage(pkg.name, pkg.version);
  if (published && tagged === sha && await github(`releases/tags/${tag}`, { allowMissing: true })) {
    return note(`${pkg.name}@${pkg.version} already has a matching tag and GitHub Release.`);
  }
  if (tagged && tagged !== sha) throw new Error(`Tag ${tag} points to ${tagged}. Recover using that exact CI commit.`);
  if (!published && !isNewer(pkg.version, await registryVersion(pkg.name, "latest"))) {
    return note(`${pkg.version} was superseded on npm; leaving latest unchanged.`);
  }
  if (evidence && !evidence.artifactId) {
    await note(`CI run ${evidence.runId} has no live npm package artifact.`);
    evidence = undefined;
  }
  evidence ??= await findEvidence(github, sha);
  // A fallback search may find a run that verified a non-release push; tagging
  // that commit would move the version tag off the commit that introduced it.
  if (evidence?.kind === "check") return note(`CI for ${sha} did not change the package version; nothing to release.`);
  if (!evidence?.artifactId) {
    await note(`No live CI package for ${sha}; requesting full CI for the same commit.`);
    return output({ recheck: true, sha });
  }
  await note(`${published ? "Reconciling" : "Queuing"} ${pkg.name}@${pkg.version} from ${sha} (CI ${evidence.runId}, attempt ${evidence.attempt}).`);
  return output({ ci_run_id: evidence.runId, ci_attempt: evidence.attempt, artifact_id: evidence.artifactId, sha });
}

async function sourcePackage(cwd, sha) {
  const pkg = await packageInfo(cwd, requireSha(sha));
  if (pkg.name !== packageName) throw new Error(`Unexpected release package: ${pkg.name}`);
  return pkg;
}

export async function verifyTarball({ directory, repository, pkg, evidence }) {
  const manifest = JSON.parse(await readFile(path.join(directory, manifestName), "utf8"));
  const { sha, runId, builtAttempt } = evidence;
  if (manifest.repository !== repository || manifest.sha !== sha || manifest.runId !== runId ||
      manifest.attempt !== builtAttempt || manifest.name !== pkg.name || manifest.version !== pkg.version) {
    throw new Error("Package manifest does not match the verified CI run and source");
  }
  const tarball = path.join(directory, tarballName);
  const integrity = await tarballIntegrity(tarball);
  if (integrity !== manifest.integrity) throw new Error("Tarball integrity does not match CI");
  const packed = JSON.parse(execFileSync("tar", ["-xOzf", tarball, "package/package.json"], { encoding: "utf8" }));
  if (packed.name !== pkg.name || packed.version !== pkg.version || packed.gitHead !== sha) {
    throw new Error("Packed package.json does not match the verified package name, version and SHA");
  }
  return integrity;
}

function assertRegistryIntegrity(published, pkg, integrity) {
  if (published.dist?.integrity !== integrity) {
    throw new Error(`npm ${pkg.name}@${pkg.version} has different bytes than the verified CI package`);
  }
}

export async function publicationState({ pkg, integrity, fetcher = fetch }) {
  const published = await registryPackage(pkg.name, pkg.version, fetcher);
  if (published) {
    assertRegistryIntegrity(published, pkg, integrity);
    return { publish: false };
  }
  const latest = await registryVersion(pkg.name, "latest", fetcher);
  if (!isNewer(pkg.version, latest)) return { publish: false, superseded: true };
  return { publish: true };
}

export async function ensureTag(cwd, sha, tag) {
  function checkRemote() {
    const tagged = remoteTagCommit(cwd, tag);
    if (tagged && tagged !== sha) throw new Error(`Tag ${tag} points to ${tagged}, expected ${sha}; refusing to move it`);
    return tagged;
  }
  if (checkRemote()) return;
  const ref = `refs/tags/${tag}`;
  if (!git(cwd, "tag", "--list", tag)) git(cwd, "tag", "-a", tag, sha, "-m", `auto-release ${tag}`);
  if (git(cwd, "rev-parse", `${ref}^{commit}`) !== sha) throw new Error(`Local tag ${tag} does not point to ${sha}`);
  try {
    git(cwd, "push", "origin", ref);
  } catch (error) {
    if (!checkRemote()) throw error;
  }
  if (!checkRemote()) throw new Error(`Tag ${tag} is missing after push`);
}

async function main() {
  const cwd = process.cwd();
  const { GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_EVENT_NAME, BEFORE_SHA,
    CI_RUN_ID, CI_ATTEMPT, ARTIFACT_ID, RELEASE_SHA, RUNNER_TEMP, INTEGRITY } = process.env;
  const directory = process.env.PACKAGE_DIR ?? (RUNNER_TEMP && path.join(RUNNER_TEMP, "npm-package"));
  const command = process.argv[2];
  switch (command) {
    case "pack":
      return output(await packForCI({
        cwd, directory, repository: GITHUB_REPOSITORY, runId: GITHUB_RUN_ID, attempt: GITHUB_RUN_ATTEMPT,
        event: GITHUB_EVENT_NAME, before: BEFORE_SHA,
      }));
    case "detect": return detect(cwd);
    case "authorize": {
      const evidence = await evidenceForRun(github, CI_RUN_ID, CI_ATTEMPT);
      if (evidence.artifactId !== requireId(ARTIFACT_ID, "artifact ID") || evidence.sha !== requireSha(RELEASE_SHA)) {
        throw new Error("Dispatch does not match a live artifact and commit from the successful CI attempt");
      }
      if (evidence.kind !== "release") throw new Error(`CI run ${evidence.runId} did not produce a release artifact`);
      assertMainCommits(cwd, process.env.GITHUB_SHA, evidence.sha, evidence.headSha);
      return writeFile(`${directory}-evidence.json`, JSON.stringify(evidence));
    }
    case "publish-state": {
      const evidence = JSON.parse(await readFile(`${directory}-evidence.json`, "utf8"));
      const pkg = await sourcePackage(cwd, evidence.sha);
      const integrity = await verifyTarball({ directory, repository: GITHUB_REPOSITORY, pkg, evidence });
      const tag = `v${pkg.version}`, tagged = remoteTagCommit(cwd, tag);
      if (tagged && tagged !== evidence.sha) throw new Error(`Tag ${tag} does not point to ${evidence.sha}`);
      const state = await publicationState({ pkg, integrity });
      if (state.superseded) await note(`${pkg.version} was superseded on npm; leaving latest unchanged.`);
      return output({ ...state, integrity });
    }
    case "verify-published": {
      const pkg = await sourcePackage(cwd, RELEASE_SHA);
      if (!integrityPattern.test(INTEGRITY ?? "")) throw new Error("Missing verified CI tarball integrity");
      await verifyPublished({
        pkg, expectLatest: process.env.EXPECT_LATEST === "true",
        verifyPackage: published => assertRegistryIntegrity(published, pkg, INTEGRITY),
      });
      await note(`Verified ${pkg.name}@${pkg.version} from ${RELEASE_SHA}, CI ${CI_RUN_ID}, artifact ${ARTIFACT_ID} (${INTEGRITY}).`);
      return output({ verified: true });
    }
    case "finalize": {
      assertMainCommits(cwd, process.env.GITHUB_SHA, RELEASE_SHA);
      const pkg = await sourcePackage(cwd, RELEASE_SHA);
      const published = await registryPackage(pkg.name, pkg.version);
      if (!published || !integrityPattern.test(INTEGRITY ?? "")) throw new Error("Missing verified npm publication");
      assertRegistryIntegrity(published, pkg, INTEGRITY);
      const tag = `v${pkg.version}`;
      git(cwd, "config", "user.name", "github-actions[bot]");
      git(cwd, "config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com");
      await ensureTag(cwd, RELEASE_SHA, tag);
      if (!await github(`releases/tags/${tag}`, { allowMissing: true })) {
        const notes = isPriceReleaseCommit(cwd, RELEASE_SHA, pkg.version)
          ? ["--notes", "Automatic model price snapshot update. The published package passed CI, including every pinned OpenCode compatibility job."]
          : ["--generate-notes"];
        const latest = await registryVersion(pkg.name, "latest");
        const flags = isNewer(latest, pkg.version) ? ["--latest=false"] : [];
        execFileSync("gh", ["release", "create", tag, "--repo", GITHUB_REPOSITORY, "--verify-tag", "--title", tag, ...notes, ...flags], { stdio: "inherit" });
      }
      if (remoteTagCommit(cwd, tag) !== RELEASE_SHA) throw new Error(`Remote ${tag} changed during finalization`);
      return note(`Confirmed GitHub Release ${tag} and tag at ${RELEASE_SHA}.`);
    }
    default: throw new Error("Expected pack, detect, authorize, publish-state, verify-published, or finalize");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
