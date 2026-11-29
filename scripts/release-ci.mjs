import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertNewer, commitVersion, git, github, isNewer, isPriceReleaseCommit, output, packageInfo, registryPackage, registryVersion, remoteTagCommit, verifyPublished } from "./release.mjs";

const workflow = ".github/workflows/ci.yml";
const packageName = "@chenlongapps/opencode-token-usage";
const tarballName = "package.tgz";
const manifestName = "release.json";
const shaPattern = /^[0-9a-f]{40}$/;
const idPattern = /^[1-9]\d*$/;
const integrityPattern = /^sha512-[A-Za-z0-9+/]{86}==$/;
const requiredJobs = ["verify", "smoke (2.0.28)", "smoke (2.3.0)"];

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

const artifactName = (attempt, kind) => `npm-package-${attempt}-${kind}`;
const tarballIntegrity = async file => `sha512-${createHash("sha512").update(await readFile(file)).digest("base64")}`;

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
  const sha = /^CI \/ ([0-9a-f]{40})$/.exec(run?.display_title)?.[1];
  if (String(run?.id) !== runId || run?.path !== workflow || run.head_branch !== "main" ||
      !["push", "workflow_dispatch"].includes(run.event) || run.status !== "completed" || run.conclusion !== "success" ||
      run.repository?.full_name !== repository || run.head_repository?.full_name !== repository ||
      String(run.repository?.id) !== repositoryId || String(run.head_repository?.id) !== repositoryId ||
      !idPattern.test(String(run.run_attempt)) || (attempt && String(run.run_attempt) !== attempt) ||
      !sha || !shaPattern.test(run.head_sha ?? "") || (run.event === "push" && sha !== run.head_sha)) {
    throw new Error(`CI run ${runId} is not a successful trusted main run for the requested attempt`);
  }
  return sha;
}

export async function ciEvidence(api, run, context) {
  const { runId, repositoryId } = context;
  const sha = trustedCI(run, context);
  const { jobs } = await api(`actions/runs/${runId}/jobs?filter=latest&per_page=100`);
  const completed = requiredJobs.map(name => {
    const matches = jobs.filter(job => job.name === name);
    if (matches.length !== 1 || matches[0].conclusion !== "success" || matches[0].head_sha !== run.head_sha) {
      throw new Error(`CI run ${runId} is missing a successful ${name} job`);
    }
    return matches[0];
  });
  // "Re-run failed jobs" can reuse verify from an earlier attempt of the same run.
  const builtAttempt = requireId(completed[0].run_attempt, "CI build attempt");
  if (Number(builtAttempt) > run.run_attempt) throw new Error(`CI run ${runId} changed while reading its jobs`);

  for (const kind of ["release", "check"]) {
    const name = artifactName(builtAttempt, kind);
    const { artifacts } = await api(`actions/runs/${runId}/artifacts?name=${name}`);
    if (!artifacts.length || (artifacts.length === 1 && artifacts[0].expired)) continue;
    const [artifact] = artifacts;
    const owner = artifact.workflow_run;
    if (artifacts.length !== 1 || artifact.name !== name || artifact.expired !== false ||
        !/^sha256:[a-f0-9]{64}$/.test(artifact.digest ?? "") ||
        String(owner?.id) !== runId || String(owner?.repository_id) !== repositoryId ||
        String(owner?.head_repository_id) !== repositoryId || owner.head_branch !== "main" || owner.head_sha !== run.head_sha) {
      throw new Error(`Invalid npm artifact source for CI run ${runId}`);
    }
    return { sha, headSha: run.head_sha, runId, attempt: String(run.run_attempt), builtAttempt, artifactId: requireId(artifact.id, "artifact ID"), kind };
  }
  return { sha, runId, attempt: String(run.run_attempt) };
}

function context(runId, attempt) {
  return {
    runId: requireId(runId, "CI run ID"),
    attempt: attempt === undefined ? undefined : requireId(attempt, "CI attempt"),
    repository: process.env.GITHUB_REPOSITORY,
    repositoryId: process.env.GITHUB_REPOSITORY_ID,
  };
}

async function evidenceForRun(runId, attempt, upstream) {
  const expected = context(runId, attempt);
  const run = await github(`actions/runs/${expected.runId}`);
  if (upstream && (run.head_sha !== upstream.head_sha || run.event !== upstream.event || run.workflow_id !== upstream.workflow_id)) {
    throw new Error("workflow_run payload does not match the current CI run");
  }
  return ciEvidence(github, run, expected);
}

async function findEvidence(sha) {
  const route = "actions/workflows/ci.yml/runs?branch=main&status=success&per_page=100";
  const sameHead = await github(`${route}&head_sha=${sha}`);
  for (const run of sameHead.workflow_runs) {
    if (run.display_title !== `CI / ${sha}` || !["push", "workflow_dispatch"].includes(run.event)) continue;
    const evidence = await evidenceForRun(run.id, run.run_attempt);
    if (evidence.artifactId) return evidence;
  }
  // An explicit CI dispatch may have built a historical SHA under a newer workflow revision.
  for (let page = 1; page <= 10; page++) {
    const dispatched = await github(`${route}&event=workflow_dispatch&page=${page}`);
    for (const run of dispatched.workflow_runs) {
      if (run.head_sha === sha || run.display_title !== `CI / ${sha}`) continue;
      const evidence = await evidenceForRun(run.id, run.run_attempt);
      if (evidence.artifactId) return evidence;
    }
    if (dispatched.workflow_runs.length < 100) break;
  }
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
    evidence = await evidenceForRun(upstream.id, upstream.run_attempt, upstream);
    if (evidence.kind === "check") return note("The main push did not change the package version.");
    if (!evidence.artifactId) throw new Error("No live CI package artifact. Run Auto release manually with the exact SHA.");
    sha = evidence.sha;
  } else if (CI_RUN_ID) {
    if (RELEASE_SHA) throw new Error("Select a CI run ID or a commit SHA, not both");
    evidence = await evidenceForRun(CI_RUN_ID);
    sha = evidence.sha;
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
  evidence ??= await findEvidence(sha);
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
      const evidence = await evidenceForRun(CI_RUN_ID, CI_ATTEMPT);
      if (evidence.artifactId !== requireId(ARTIFACT_ID, "artifact ID") || evidence.sha !== requireSha(RELEASE_SHA)) {
        throw new Error("Dispatch does not match a live artifact and commit from the successful CI attempt");
      }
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
          ? ["--notes", "Automatic model price snapshot update. The published package passed CI, including both OpenCode smoke jobs."]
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
