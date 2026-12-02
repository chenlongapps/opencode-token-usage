import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFile, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { assertNewer, git, nextPatch, packageInfo, PRICE_RELEASE_FILES, preparePriceRelease, priceReleaseState, registryVersion, verifyPublished } from "../scripts/release.mjs";
import { requiredSmokeJobNames } from "../scripts/compatibility.mjs";
import { ciEvidence, ensureTag, findEvidence, packForCI, publicationState, releaseKind, trustedCI, verifyTarball } from "../scripts/release-ci.mjs";

const name = "@test/prices";
const json = async file => JSON.parse(await readFile(file, "utf8"));
async function filesBelow(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? filesBelow(file) : [file];
  }));
  return nested.flat();
}
const catalog = (versions = ["0.4.4"], latest = "0.4.4", metadata = {}) => async url => {
  const requested = decodeURIComponent(new URL(url).pathname.split("/").at(-1));
  return requested === "latest" || versions.includes(requested)
    ? Response.json({ version: requested === "latest" ? latest : requested, ...metadata }) : new Response(null, { status: 404 });
};

async function repo(t, packageName = name) {
  const root = await mkdtemp(path.join(tmpdir(), "token-usage-release-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = path.join(root, "repo"), remote = path.join(root, "remote.git");
  await mkdir(path.join(cwd, "src/core/pricing"), { recursive: true });
  git(root, "init", "--bare", "--initial-branch=main", remote);
  git(cwd, "init", "--initial-branch=main");
  git(cwd, "config", "user.name", "Release test");
  git(cwd, "config", "user.email", "test@example.invalid");
  git(cwd, "config", "commit.gpgsign", "false");
  git(cwd, "config", "tag.gpgsign", "false");
  git(cwd, "config", "core.hooksPath", path.join(root, "no-hooks"));
  git(cwd, "remote", "add", "origin", remote);
  const unexpected = "node -e \"require('fs').writeFileSync('lifecycle-hook', 'unexpected')\"";
  const pkg = { name: packageName, version: "0.4.4", scripts: { preversion: unexpected, prepack: unexpected } };
  await writeFile(path.join(cwd, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  await writeFile(path.join(cwd, "package-lock.json"), `${JSON.stringify({
    name: packageName, version: pkg.version, lockfileVersion: 3, packages: { "": { name: packageName, version: pkg.version } },
  }, null, 2)}\n`);
  await writeFile(path.join(cwd, "src/core/pricing/prices.generated.ts"), "// prices before\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "initial");
  git(cwd, "push", "origin", "main");
  return { root, cwd, remote };
}

const changePrices = cwd => writeFile(path.join(cwd, "src/core/pricing/prices.generated.ts"), "// prices after\n");

async function bumpVersion(cwd, version) {
  for (const file of ["package.json", "package-lock.json"]) {
    const pkg = await json(path.join(cwd, file));
    pkg.version = version;
    if (pkg.packages?.[""]) pkg.packages[""].version = version;
    await writeFile(path.join(cwd, file), JSON.stringify(pkg));
  }
  git(cwd, "add", "package.json", "package-lock.json");
  git(cwd, "commit", "-m", `release ${version}`);
  return git(cwd, "rev-parse", "HEAD");
}

function pollingClock() {
  const clock = { elapsed: 0, delays: [], messages: [] };
  return Object.assign(clock, {
    now: () => clock.elapsed,
    wait: async delay => { clock.delays.push(delay); clock.elapsed += delay; },
    log: message => clock.messages.push(message),
  });
}

test("stable, numeric versions and explicit npm 404s determine publication state", async () => {
  assert.equal(nextPatch("1.2.99"), "1.2.100");
  for (const version of ["v0.4.4", "0.04.4", "0.4.4-beta.1", "0.4", "0.4.9007199254740991", null]) {
    assert.throws(() => nextPatch(version), /version|patch/);
  }
  assert.doesNotThrow(() => assertNewer("0.4.10", "0.4.9"));
  assert.doesNotThrow(() => assertNewer("1.0.0", "0.99.99"));
  for (const version of ["0.4.4", "0.4.3", "0.3.99"]) assert.throws(() => assertNewer(version, "0.4.4"), /must be newer/);
  assert.equal(await registryVersion(name, "0.4.4", catalog()), "0.4.4");
  assert.equal(await registryVersion(name, "0.4.5", catalog()), undefined);
  for (const status of [401, 403, 429, 500, 503]) {
    await assert.rejects(registryVersion(name, "0.4.5", async () => new Response(null, { status })), /lookup failed/);
  }
  await assert.rejects(registryVersion(name, "latest", async () => new Response(null, { status: 404 })), /lookup failed/);
  await assert.rejects(registryVersion(name, "0.4.4", async () => Response.json({ version: "0.4.5" })), /Unexpected npm version/);
  await assert.rejects(registryVersion(name, "0.4.4", async () => Response.json({})), /stable npm version/);
  await assert.rejects(registryVersion(name, "0.4.4", async () => { throw new Error("offline"); }), /offline/);
});

test("only a version increase over the entire push or explicit recovery is a release candidate", async t => {
  const { cwd } = await repo(t);
  const before = git(cwd, "rev-parse", "HEAD");
  git(cwd, "commit", "--allow-empty", "-m", "unrelated");
  assert.equal(releaseKind(cwd, "push", before, "0.4.4"), "check");
  assert.equal(releaseKind(cwd, "push", "0".repeat(40), "0.4.4"), "check");
  assert.equal(releaseKind(cwd, "pull_request", undefined, "0.4.5"), "check");
  assert.equal(releaseKind(cwd, "workflow_dispatch", undefined, "0.4.4"), "release");
  await bumpVersion(cwd, "0.4.5");
  assert.equal(releaseKind(cwd, "push", before, "0.4.5"), "release");
  assert.throws(() => releaseKind(cwd, "push", before, "0.4.3"), /must be newer/);
  assert.throws(() => releaseKind(cwd, "push", "f".repeat(40), "0.4.5"), /previous commit/);
});

test("the real CI pack emits source-bound bytes, restores the manifest, and refuses tampering", async t => {
  const { cwd, root } = await repo(t);
  const directory = path.join(root, "artifact"), repository = "test/project", runId = "1", attempt = "2";
  const args = { cwd, directory, repository, runId, attempt, event: "workflow_dispatch" };
  const sha = git(cwd, "rev-parse", "HEAD"), pkg = await json(path.join(cwd, "package.json"));
  const evidence = { sha, runId, builtAttempt: attempt };
  const verification = { directory, repository, evidence, pkg };
  assert.deepEqual(await packForCI(args), { kind: "release" });
  assert.equal(git(cwd, "status", "--porcelain"), "");
  const integrity = await verifyTarball(verification);
  assert.match(integrity, /^sha512-/);
  await packForCI(args);
  assert.equal(await verifyTarball(verification), integrity);
  for (const overrides of [
    { repository: "other/project" },
    { pkg: { ...pkg, version: "0.4.5" } },
    { evidence: { ...evidence, runId: "2" } },
    { evidence: { ...evidence, builtAttempt: "1" } },
    { evidence: { ...evidence, sha: "a".repeat(40) } },
  ]) {
    await assert.rejects(verifyTarball({ ...verification, ...overrides }), /does not match the verified CI run/);
  }
  await appendFile(path.join(directory, "package.tgz"), "tampered");
  await assert.rejects(verifyTarball(verification), /Tarball integrity/);
  const lock = await json(path.join(cwd, "package-lock.json"));
  lock.packages[""].version = "0.4.3";
  await writeFile(path.join(cwd, "package-lock.json"), JSON.stringify(lock));
  await assert.rejects(packForCI(args), /matching names and versions/);
});

test("a historical source without the current CI tooling is packed by the trusted controller", async t => {
  const { cwd, root } = await repo(t, "@test/historical");
  const sha = await bumpVersion(cwd, "0.4.6");
  for (const file of [".github/actions/opencode-smoke/action.yml", "scripts/compatibility.mjs", "scripts/release-ci.mjs"]) {
    await assert.rejects(readFile(path.join(cwd, file)), { code: "ENOENT" });
  }
  const directory = path.join(root, "artifact");
  assert.deepEqual(await packForCI({
    cwd, directory, repository: "test/project", runId: "42", attempt: "1", event: "workflow_dispatch",
  }), { kind: "release" });
  assert.equal(git(cwd, "status", "--porcelain"), "");
  const manifest = await json(path.join(directory, "release.json"));
  assert.equal(manifest.sha, sha);
  assert.equal(manifest.runId, "42");
  const packed = JSON.parse(execFileSync("tar", ["-xOzf", path.join(directory, "package.tgz"), "package/package.json"], { encoding: "utf8" }));
  assert.equal(packed.version, "0.4.6");
  assert.equal(packed.gitHead, sha);
  assert.notEqual((await json(path.resolve("package.json"))).version, packed.version, "the controller must pack the target source, not itself");
  await assert.doesNotReject(verifyTarball({
    directory, repository: "test/project", pkg: await packageInfo(cwd), evidence: { sha, runId: "42", builtAttempt: "1" },
  }));
});

function ciFixture() {
  const repository = { id: 123, full_name: "test/project" };
  const sha = "a".repeat(40);
  const run = {
    id: 5, run_attempt: 2, repository, head_repository: repository, head_branch: "main", event: "push",
    path: ".github/workflows/ci.yml", head_sha: sha, status: "completed", conclusion: "success",
  };
  const context = { repository: repository.full_name, repositoryId: "123", runId: "5", attempt: "2" };
  const jobs = ["verify", ...requiredSmokeJobNames()].map((name, i) => ({
    name, conclusion: "success", head_sha: sha, run_attempt: i ? 2 : 1,
  }));
  const artifact = {
    id: 6, name: `npm-package-1-release-${sha}`, expired: false, digest: `sha256:${"b".repeat(64)}`,
    workflow_run: { id: 5, repository_id: 123, head_repository_id: 123, head_branch: "main", head_sha: sha },
  };
  return { sha, run, context, jobs, artifact };
}

test("CI trust uses run identity and head_sha, not the display title", () => {
  const { sha, run, context } = ciFixture();
  assert.equal(trustedCI(run, context), sha);
  const dispatchHead = "b".repeat(40);
  assert.equal(trustedCI({ ...run, event: "workflow_dispatch", head_sha: dispatchHead }, context), dispatchHead);
  assert.equal(trustedCI({ ...run, head_sha: dispatchHead }, context), dispatchHead);
  for (const changes of [
    { path: ".github/workflows/other.yml" }, { event: "pull_request" }, { head_branch: "Main" },
    { head_repository: { ...run.repository, id: 999 } }, { repository: { ...run.repository, full_name: "test/fork" } },
    { status: "in_progress" }, { conclusion: "failure" }, { conclusion: "cancelled" }, { run_attempt: 3 },
    { head_sha: "not-a-full-sha" }, { id: 7 },
  ]) assert.throws(() => trustedCI({ ...run, ...changes }, context), /not a successful trusted main run/);
});

test("CI evidence binds push artifacts to head_sha and dispatch artifacts to their source SHA", async () => {
  const { sha, run, context, jobs, artifact } = ciFixture();
  const api = (jobs, artifacts) => async route => {
    if (route.includes("/jobs?filter=latest")) return { jobs };
    assert.match(route, /\/artifacts\?per_page=100/);
    return { artifacts };
  };
  assert.deepEqual(await ciEvidence(api(jobs, [artifact]), run, context), {
    sha, headSha: sha, runId: "5", attempt: "2", builtAttempt: "1", artifactId: "6", kind: "release",
  });
  const toleratedLatestFailure = [...jobs, { name: "smoke (2.4.3)", conclusion: "failure", head_sha: sha, run_attempt: 2 }];
  assert.equal((await ciEvidence(api(toleratedLatestFailure, [artifact]), run, context)).artifactId, "6");
  assert.equal((await ciEvidence(api(jobs, [{ ...artifact, name: `npm-package-1-check-${sha}` }]), run, context)).kind, "check");
  assert.equal((await ciEvidence(api(jobs, [{ ...artifact, name: "npm-package-1-release" }]), run, context)).sha, sha);
  for (const artifacts of [[], [{ ...artifact, expired: true }], [{ ...artifact, name: `npm-package-2-release-${sha}` }]]) {
    assert.equal((await ciEvidence(api(jobs, artifacts), run, context)).artifactId, undefined);
  }
  await assert.rejects(ciEvidence(api(jobs.slice(0, 2), [artifact]), run, context), /missing a successful smoke/);
  await assert.rejects(ciEvidence(api(jobs, [artifact, artifact]), run, context), /Invalid npm artifact source/);
  await assert.rejects(ciEvidence(api(jobs, [{ ...artifact, digest: undefined }]), run, context), /Invalid npm artifact source/);
  await assert.rejects(ciEvidence(api(jobs, [{ ...artifact, workflow_run: { ...artifact.workflow_run, id: 99 } }]), run, context), /Invalid npm artifact source/);

  const sourceSha = "c".repeat(40), dispatchHead = "d".repeat(40);
  const dispatch = { ...run, event: "workflow_dispatch", head_sha: dispatchHead };
  const dispatchJobs = jobs.map(job => ({ ...job, head_sha: dispatchHead }));
  const dispatchArtifact = {
    ...artifact, name: `npm-package-1-release-${sourceSha}`,
    workflow_run: { ...artifact.workflow_run, head_sha: dispatchHead },
  };
  const dispatchEvidence = await ciEvidence(api(dispatchJobs, [dispatchArtifact]), dispatch, context);
  assert.equal(dispatchEvidence.sha, sourceSha);
  assert.equal(dispatchEvidence.headSha, dispatchHead);
  await assert.rejects(ciEvidence(api(jobs, [{ ...artifact, name: `npm-package-1-release-${"c".repeat(39)}g` }]), run, context), /Invalid npm artifact source/);
});

const digest = `sha256:${"b".repeat(64)}`;

function ciRecord({ id, sha = "a".repeat(40), event = "push", attempt = 2, artifactSha = sha, kind = "release",
  expired = false, artifactDigest = digest, jobs, artifacts = true, repositoryName = "test/project" }) {
  const repository = { id: 123, full_name: repositoryName };
  const dispatchHead = "d".repeat(40);
  const headSha = event === "workflow_dispatch" ? dispatchHead : sha;
  const run = {
    id, run_attempt: attempt, repository, head_repository: repository, head_branch: "main", event,
    path: ".github/workflows/ci.yml", head_sha: headSha, workflow_id: 11, status: "completed", conclusion: "success",
  };
  const jobList = jobs ?? ["verify", ...requiredSmokeJobNames()].map(name => ({
    name, conclusion: "success", head_sha: headSha, run_attempt: attempt,
  }));
  const artifactList = artifacts ? [{
    id: id + 1, name: `npm-package-${attempt}-${kind}-${artifactSha}`, expired, digest: artifactDigest,
    workflow_run: { id, repository_id: 123, head_repository_id: 123, head_branch: "main", head_sha: headSha },
  }] : [];
  return { run, jobs: jobList, artifacts: artifactList };
}

function workflowApi(records) {
  return async route => {
    if (route.startsWith("actions/workflows/ci.yml/runs")) {
      const dispatched = route.includes("event=workflow_dispatch");
      return { workflow_runs: records.map(record => record.run).filter(run => run.event === (dispatched ? "workflow_dispatch" : "push")) };
    }
    const runId = /^actions\/runs\/(\d+)$/.exec(route)?.[1];
    if (runId) return records.find(record => String(record.run.id) === runId)?.run;
    const jobsId = /^actions\/runs\/(\d+)\/jobs/.exec(route)?.[1];
    if (jobsId) return { jobs: records.find(record => String(record.run.id) === jobsId)?.jobs ?? [] };
    const artifactsId = /^actions\/runs\/(\d+)\/artifacts/.exec(route)?.[1];
    if (artifactsId) return { artifacts: records.find(record => String(record.run.id) === artifactsId)?.artifacts ?? [] };
    throw new Error(`Unexpected API route: ${route}`);
  };
}

function evidenceEnvironment(t) {
  const saved = { repository: process.env.GITHUB_REPOSITORY, id: process.env.GITHUB_REPOSITORY_ID };
  process.env.GITHUB_REPOSITORY = "test/project";
  process.env.GITHUB_REPOSITORY_ID = "123";
  t.after(() => {
    for (const [key, value] of [["GITHUB_REPOSITORY", saved.repository], ["GITHUB_REPOSITORY_ID", saved.id]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
}

test("a historical CI record missing newly required smoke jobs is skipped, not fatal", async t => {
  evidenceEnvironment(t);
  const sha = "a".repeat(40), logs = [];
  const old = ciRecord({
    id: 46511126096, sha,
    jobs: ["verify", "smoke (2.0.28)", "smoke (2.3.0)"].map(name => ({ name, conclusion: "success", head_sha: sha, run_attempt: 2 })),
  });
  const valid = ciRecord({ id: 7, sha });
  const evidence = await findEvidence(workflowApi([old, valid]), sha, { log: async message => logs.push(message) });
  assert.equal(evidence.runId, "7");
  assert.equal(evidence.artifactId, "8");
  assert.ok(logs.some(message => /Skipping CI run 46511126096/.test(message) && /smoke \(2\.1\.4\)/.test(message)),
    `expected a diagnostic skip, got ${logs.join(" | ")}`);
});

test("only the CI records that match the current gate can authorize a release", async t => {
  evidenceEnvironment(t);
  const sha = "a".repeat(40), other = "b".repeat(40), logs = [];
  const expired = ciRecord({ id: 9, sha, expired: true });
  const valid = ciRecord({ id: 11, sha });
  const evidence = await findEvidence(workflowApi([expired, valid]), sha, { log: async message => logs.push(message) });
  assert.equal(evidence.runId, "11");
  assert.ok(logs.some(message => /Skipping CI run 9: its npm package artifact has expired/.test(message)));

  // Dispatch artifacts carry their source SHA in the artifact name, not head_sha.
  const dispatchLogs = [];
  assert.equal(await findEvidence(workflowApi([ciRecord({ id: 12, sha, event: "workflow_dispatch", artifactSha: other })],),
    sha, { log: async message => dispatchLogs.push(message) }), undefined);
  assert.ok(dispatchLogs.some(message => /Skipping CI run 12: its npm package was built from/.test(message)));
  assert.equal((await findEvidence(workflowApi([ciRecord({ id: 13, sha, event: "workflow_dispatch" })]),
    sha, { log: async () => {} })).runId, "13");
});

test("a dispatch artifact that does not name its source commit is unattributable, not tampered", async t => {
  evidenceEnvironment(t);
  const sha = "a".repeat(40), logs = [];
  const legacy = ciRecord({ id: 30, sha, event: "workflow_dispatch" });
  legacy.artifacts[0].name = "npm-package-2-release";
  assert.equal(await findEvidence(workflowApi([legacy]), sha, { log: async message => logs.push(message) }), undefined);
  assert.match(logs.join("\n"), /Skipping CI run 30 .*does not identify its source commit/);
  await assert.rejects(ciEvidence(workflowApi([legacy]), legacy.run, { repository: "test/project", repositoryId: "123", runId: "30", attempt: "2" }),
    /does not identify its source commit/);
});

test("a named CI run that cannot authorize falls back to fresh CI for its commit", async t => {
  const repository = "chenlongapps/opencode-token-usage";
  const { cwd, root } = await repo(t, `@${repository}`);
  const sha = await bumpVersion(cwd, "0.4.5");
  git(cwd, "push", "origin", "main");
  const stale = ciRecord({
    id: 40, sha, repositoryName: repository,
    jobs: ["verify", "smoke (2.0.28)", "smoke (2.3.0)"].map(name => ({ name, conclusion: "success", head_sha: sha, run_attempt: 2 })),
  });
  const mock = path.join(root, "mock.mjs"), output = path.join(root, "outputs");
  await writeFile(mock, mockFetchSource({ records: [stale] }));
  const stdout = execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release-ci.mjs"), "detect"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env, GITHUB_REPOSITORY: repository, GITHUB_REPOSITORY_ID: "123", GITHUB_SHA: sha,
      GITHUB_API_URL: "https://api.example", GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: "",
      GITHUB_EVENT_NAME: "workflow_dispatch", CI_RUN_ID: "40", RELEASE_SHA: "",
    },
  });
  assert.match(stdout, /CI run 40 cannot authorize a release: .*missing a successful smoke \(2\.1\.4\)/);
  assert.equal(await readFile(output, "utf8"), `recheck=true\nsha=${sha}\n`);
});

test("without a usable CI record the release requests fresh CI for the same commit", async t => {
  evidenceEnvironment(t);
  const sha = "a".repeat(40), logs = [];
  const old = ciRecord({
    id: 46511126096, sha,
    jobs: ["verify", "smoke (2.0.28)", "smoke (2.3.0)"].map(name => ({ name, conclusion: "success", head_sha: sha, run_attempt: 2 })),
  });
  assert.equal(await findEvidence(workflowApi([old]), sha, { log: async message => logs.push(message) }), undefined);
  assert.match(logs.join("\n"), /Skipping CI run 46511126096 .*missing a successful smoke \(2\.1\.4\)/);
  assert.match(logs.join("\n"), /No CI run can authorize .*1 unusable record\(s\) skipped/);
});

test("API failures and artifact integrity anomalies abort instead of being skipped", async t => {
  evidenceEnvironment(t);
  const sha = "a".repeat(40);
  // A registry lookup failure is not missing test evidence.
  await assert.rejects(
    findEvidence(async () => { throw new Error("GitHub API actions/workflows/ci.yml/runs: HTTP 502"); }, sha, { log: async () => {} }),
    /HTTP 502/,
  );
  // A tampered or unbound artifact must stop the release even when a later run looks usable.
  const tampered = ciRecord({ id: 14, sha, artifactDigest: "" });
  const valid = ciRecord({ id: 16, sha });
  await assert.rejects(findEvidence(workflowApi([tampered, valid]), sha, { log: async () => {} }), /Invalid npm artifact source/);
  const foreignName = ciRecord({ id: 15, sha, artifactSha: "c".repeat(40) });
  await assert.rejects(findEvidence(workflowApi([foreignName, valid]), sha, { log: async () => {} }), /Invalid npm artifact source/);
});

test("a fixed compatibility failure blocks the release while latest-stable failures do not", async t => {
  evidenceEnvironment(t);
  const sha = "a".repeat(40), { run, context } = ciFixture();
  const api = (jobs, artifacts = []) => async route => route.includes("/jobs?filter=latest") ? { jobs } : { artifacts };
  const failed = name => ciFixture().jobs.map(job => job.name === name ? { ...job, conclusion: "failure" } : job);
  await assert.rejects(ciEvidence(api(failed("smoke (2.1.4)")), run, context), /did not pass smoke \(2\.1\.4\)/);
  await assert.rejects(findEvidence(workflowApi([
    ciRecord({ id: 15, sha, jobs: failed("smoke (2.2.7)") }),
    ciRecord({ id: 16, sha }),
  ]), sha, { log: async () => {} }), /did not pass smoke \(2\.2\.7\)/);
  const latestOnly = [...ciFixture().jobs, { name: "smoke (2.4.3)", conclusion: "failure", head_sha: sha, run_attempt: 2 }];
  assert.equal((await ciEvidence(api(latestOnly, [ciFixture().artifact]), run, context)).artifactId, "6");
});

test("CI/CD behavior does not depend on Actions display metadata", async () => {
  const workflowFiles = (await filesBelow(path.resolve(".github/workflows")))
    .filter(file => /\.(?:yml|yaml)$/.test(file));
  const scriptFiles = (await filesBelow(path.resolve("scripts")))
    .filter(file => /\.(?:mjs|js|ts|py|sh)$/.test(file));
  const presentationField = new RegExp(`${["display", "title"].join("_")}|run-name\\s*:`, "i");
  for (const file of [...workflowFiles, ...scriptFiles]) {
    assert.doesNotMatch(await readFile(file, "utf8"), presentationField, `${path.relative(process.cwd(), file)} must not use display metadata as business data`);
  }
  const ciWorkflow = await readFile(path.resolve(".github/workflows/ci.yml"), "utf8");
  assert.match(ciWorkflow, /name: npm-package-\$\{\{ github\.run_attempt \}\}-\$\{\{ steps\.pack\.outputs\.kind \}\}-\$\{\{ steps\.source\.outputs\.sha \}\}/);
});

test("fresh CI source checkouts pack PRs and detect release intent on main pushes", async t => {
  const repository = "chenlongapps/opencode-token-usage";
  const { cwd, root, remote } = await repo(t, `@${repository}`);
  const initial = git(cwd, "rev-parse", "HEAD");
  git(cwd, "commit", "--allow-empty", "-m", "ordinary change");
  const unchanged = git(cwd, "rev-parse", "HEAD");
  git(cwd, "push", "origin", "main");
  await bumpVersion(cwd, "0.4.5");
  git(cwd, "commit", "--allow-empty", "-m", "follow-up in the same push");
  const bumped = git(cwd, "rev-parse", "HEAD");
  git(cwd, "push", "origin", "main");

  const workflow = await readFile(path.resolve(".github/workflows/ci.yml"), "utf8");
  const steps = jobSection(workflow, "verify").split(/^ {6}- /m);
  const sourceCheckout = steps.find(step => /^ {10}path: source$/m.test(step));
  assert.match(sourceCheckout ?? "", /^ {10}fetch-depth: 0$/m, "CI must fetch the complete source history");
  const packStep = steps.find(step => /^ {8}id: pack$/m.test(step));
  assert.match(packStep ?? "", /^ {10}BEFORE_SHA: \$\{\{ github\.event\.before \}\}$/m);

  for (const [label, event, before, sha, expected] of [
    ["pull request with a version bump", "pull_request", "", bumped, "check"],
    ["unchanged-version main push", "push", initial, unchanged, "check"],
    ["multi-commit main push with a version bump", "push", unchanged, bumped, "release"],
  ]) await t.test(label, async () => {
    const work = await mkdtemp(path.join(root, "ci-"));
    const checkout = path.join(work, "source"), directory = path.join(work, "artifact");
    // Use Git's transport so objects excluded by a shallow fetch cannot be shared locally.
    git(work, "clone", "--no-local", "--branch", "main", remote, checkout);
    git(checkout, "checkout", "--detach", sha);
    const packOutput = path.join(work, "pack-output");
    const env = {
      ...process.env, GITHUB_REPOSITORY: repository, GITHUB_REPOSITORY_ID: "123", GITHUB_SHA: sha,
      GITHUB_RUN_ID: "5", GITHUB_RUN_ATTEMPT: "1", GITHUB_STEP_SUMMARY: "", PACKAGE_DIR: directory,
    };
    const cli = (command, vars, imports = []) => execFileSync(process.execPath, [
      ...imports, path.resolve("scripts/release-ci.mjs"), command,
    ], { cwd: checkout, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...env, ...vars } });
    cli("pack", { GITHUB_EVENT_NAME: event, BEFORE_SHA: before, GITHUB_OUTPUT: packOutput });
    assert.equal(await readFile(packOutput, "utf8"), `kind=${expected}\n`);
    await verifyTarball({ directory, repository, pkg: await packageInfo(checkout), evidence: { sha, runId: "5", builtAttempt: "1" } });
    if (event === "pull_request") return;

    const record = ciRecord({ id: 5, attempt: 1, sha, repositoryName: repository, kind: expected });
    const eventFile = path.join(work, "event.json"), mock = path.join(work, "mock.mjs");
    const output = path.join(work, "detect-output");
    await writeFile(eventFile, JSON.stringify({ action: "completed", workflow_run: record.run }));
    await writeFile(mock, mockFetchSource({ records: [record], latest: expected === "check" ? null : "0.4.4" }));
    const apiEnv = { GITHUB_API_URL: "https://api.example", GITHUB_EVENT_PATH: eventFile, GITHUB_OUTPUT: output };
    const stdout = cli("detect", { ...apiEnv, GITHUB_EVENT_NAME: "workflow_run" }, ["--import", mock]);
    if (expected === "check") {
      assert.match(stdout, /did not change the package version/);
      await assert.rejects(readFile(output), { code: "ENOENT" });
    } else {
      assert.equal(await readFile(output, "utf8"), `ci_run_id=5\nci_attempt=1\nartifact_id=6\nsha=${sha}\n`);
    }

    const authorize = () => cli("authorize", {
      ...apiEnv, CI_RUN_ID: "5", CI_ATTEMPT: "1", ARTIFACT_ID: "6", RELEASE_SHA: sha,
    }, ["--import", mock]);
    if (expected === "check") {
      assert.throws(authorize, error => /did not produce a release artifact/.test(error.stderr));
    } else {
      authorize();
      assert.equal((await json(`${directory}-evidence.json`)).sha, sha);
    }
  });
});

test("historical dispatch recovery gets its source SHA from its bound artifact name", async t => {
  const repository = "chenlongapps/opencode-token-usage";
  const { cwd, root } = await repo(t, `@${repository}`);
  const sourceSha = await bumpVersion(cwd, "0.4.5");
  git(cwd, "commit", "--allow-empty", "-m", "main advanced");
  git(cwd, "push", "origin", "main");
  const dispatchHead = git(cwd, "rev-parse", "HEAD");
  const { run, jobs, artifact } = ciFixture();
  const source = { full_name: repository, id: 123 };
  const workflowRun = {
    ...run, event: "workflow_dispatch", head_sha: dispatchHead,
    repository: source, head_repository: source,
  };
  const ciJobs = jobs.map(job => ({ ...job, head_sha: dispatchHead }));
  const ciArtifact = {
    ...artifact, name: `npm-package-1-release-${sourceSha}`,
    workflow_run: { ...artifact.workflow_run, head_sha: dispatchHead },
  };
  const event = path.join(root, "event.json"), mock = path.join(root, "mock.mjs"), output = path.join(root, "outputs");
  await writeFile(event, JSON.stringify({ action: "completed", workflow_run: workflowRun }));
  await writeFile(mock, `
const run = ${JSON.stringify(workflowRun)};
const jobs = ${JSON.stringify(ciJobs)};
const artifacts = [${JSON.stringify(ciArtifact)}];
globalThis.fetch = async url => {
  const route = new URL(url);
  if (route.hostname === "api.example") {
    if (route.pathname.endsWith("/jobs")) return Response.json({ jobs });
    if (route.pathname.endsWith("/artifacts")) return Response.json({ artifacts });
    if (route.pathname.endsWith("/actions/runs/5")) return Response.json(run);
  }
  if (route.hostname === "registry.npmjs.org") {
    return route.pathname.endsWith("/latest") ? Response.json({ version: "0.4.4" }) : new Response(null, { status: 404 });
  }
  throw new Error("Unexpected request: " + url);
};
`);
  const detect = () => execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release-ci.mjs"), "detect"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env, GITHUB_REPOSITORY: repository, GITHUB_REPOSITORY_ID: "123", GITHUB_SHA: dispatchHead,
      GITHUB_API_URL: "https://api.example", GITHUB_EVENT_PATH: event, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: "",
      GITHUB_EVENT_NAME: "workflow_run", CI_RUN_ID: "", RELEASE_SHA: "",
    },
  });
  detect();
  assert.equal(await readFile(output, "utf8"), `ci_run_id=5\nci_attempt=2\nartifact_id=6\nsha=${sourceSha}\n`);
});

test("an exact historical SHA requests fresh CI when no reusable artifact exists", async t => {
  const repository = "chenlongapps/opencode-token-usage";
  const { cwd, root } = await repo(t, `@${repository}`);
  const sha = await bumpVersion(cwd, "0.4.5");
  git(cwd, "push", "origin", "main");
  const mock = path.join(root, "mock.mjs"), output = path.join(root, "outputs");
  await writeFile(mock, `
globalThis.fetch = async url => {
  const route = new URL(url);
  if (route.hostname === "api.example") return Response.json({ workflow_runs: [] });
  if (route.hostname === "registry.npmjs.org") {
    return route.pathname.endsWith("/latest") ? Response.json({ version: "0.4.4" }) : new Response(null, { status: 404 });
  }
  throw new Error("Unexpected request: " + url);
};
`);
  execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release-ci.mjs"), "detect"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env, GITHUB_REPOSITORY: repository, GITHUB_REPOSITORY_ID: "123", GITHUB_SHA: sha,
      GITHUB_API_URL: "https://api.example", GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: "",
      GITHUB_EVENT_NAME: "workflow_dispatch", CI_RUN_ID: "", RELEASE_SHA: sha,
    },
  });
  assert.equal(await readFile(output, "utf8"), `recheck=true\nsha=${sha}\n`);
});

function mockFetchSource({ records = [], versions = [], latest = "0.4.4", releases = [] } = {}) {
  return `
const records = ${JSON.stringify(records)};
const versions = ${JSON.stringify(versions)};
const latest = ${JSON.stringify(latest)};
const releases = ${JSON.stringify(releases)};
globalThis.fetch = async url => {
  const route = new URL(url), pathname = route.pathname;
  if (route.hostname === "api.example") {
    if (pathname.endsWith("/actions/workflows/ci.yml/runs")) {
      const event = route.searchParams.get("event") ?? "push";
      return Response.json({ workflow_runs: records.map(record => record.run).filter(run => run.event === event) });
    }
    const jobs = /^\\/repos\\/[^/]+\\/[^/]+\\/actions\\/runs\\/(\\d+)\\/jobs$/.exec(pathname);
    if (jobs) return Response.json({ jobs: records.find(record => String(record.run.id) === jobs[1])?.jobs ?? [] });
    const artifacts = /^\\/repos\\/[^/]+\\/[^/]+\\/actions\\/runs\\/(\\d+)\\/artifacts$/.exec(pathname);
    if (artifacts) return Response.json({ artifacts: records.find(record => String(record.run.id) === artifacts[1])?.artifacts ?? [] });
    const run = /^\\/repos\\/[^/]+\\/[^/]+\\/actions\\/runs\\/(\\d+)$/.exec(pathname);
    if (run) {
      const record = records.find(item => String(item.run.id) === run[1]);
      if (record) return Response.json(record.run);
    }
    if (pathname.includes("/releases/tags/")) {
      const tag = decodeURIComponent(pathname.split("/").at(-1));
      return releases.includes(tag) ? Response.json({ tag_name: tag }) : new Response(null, { status: 404 });
    }
  }
  if (route.hostname === "registry.npmjs.org" && latest !== null) {
    if (pathname.endsWith("/latest")) return Response.json({ version: latest });
    const requested = decodeURIComponent(pathname.split("/").at(-1));
    return versions.includes(requested) ? Response.json({ version: requested }) : new Response(null, { status: 404 });
  }
  throw new Error("Unexpected request: " + url);
};
`;
}

test("a historical CI record that predates the matrix requests fresh CI instead of aborting", async t => {
  const repository = "chenlongapps/opencode-token-usage";
  const { cwd, root } = await repo(t, `@${repository}`);
  const sha = await bumpVersion(cwd, "0.4.5");
  git(cwd, "push", "origin", "main");
  const stale = ciRecord({
    id: 46511126096, sha, repositoryName: repository,
    jobs: ["verify", "smoke (2.0.28)", "smoke (2.3.0)"].map(name => ({ name, conclusion: "success", head_sha: sha, run_attempt: 2 })),
  });
  const mock = path.join(root, "mock.mjs"), output = path.join(root, "outputs");
  await writeFile(mock, mockFetchSource({ records: [stale] }));
  const stdout = execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release-ci.mjs"), "detect"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env, GITHUB_REPOSITORY: repository, GITHUB_REPOSITORY_ID: "123", GITHUB_SHA: sha,
      GITHUB_API_URL: "https://api.example", GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: "",
      GITHUB_EVENT_NAME: "workflow_dispatch", CI_RUN_ID: "", RELEASE_SHA: sha,
    },
  });
  assert.match(stdout, /Skipping CI run 46511126096 .*missing a successful smoke \(2\.1\.4\)/);
  assert.equal(await readFile(output, "utf8"), `recheck=true\nsha=${sha}\n`);
});

test("a release reuses the first CI record that satisfies the current matrix", async t => {
  const repository = "chenlongapps/opencode-token-usage";
  const { cwd, root } = await repo(t, `@${repository}`);
  const sha = await bumpVersion(cwd, "0.4.5");
  git(cwd, "push", "origin", "main");
  const stale = ciRecord({
    id: 20, sha, repositoryName: repository,
    jobs: ["verify", "smoke (2.0.28)", "smoke (2.3.0)"].map(name => ({ name, conclusion: "success", head_sha: sha, run_attempt: 2 })),
  });
  const valid = ciRecord({ id: 21, sha, repositoryName: repository });
  const mock = path.join(root, "mock.mjs"), output = path.join(root, "outputs");
  await writeFile(mock, mockFetchSource({ records: [stale, valid] }));
  const stdout = execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release-ci.mjs"), "detect"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env, GITHUB_REPOSITORY: repository, GITHUB_REPOSITORY_ID: "123", GITHUB_SHA: sha,
      GITHUB_API_URL: "https://api.example", GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: "",
      GITHUB_EVENT_NAME: "workflow_dispatch", CI_RUN_ID: "", RELEASE_SHA: sha,
    },
  });
  assert.match(stdout, /Skipping CI run 20 .*missing a successful smoke \(2\.1\.4\)/);
  assert.equal(await readFile(output, "utf8"), `ci_run_id=21\nci_attempt=2\nartifact_id=22\nsha=${sha}\n`);
});

test("re-running an already published release is a no-op and never moves the tag", async t => {
  const repository = "chenlongapps/opencode-token-usage";
  const { cwd, root } = await repo(t, `@${repository}`);
  const sha = await bumpVersion(cwd, "0.4.5");
  git(cwd, "push", "origin", "main");
  await ensureTag(cwd, sha, "v0.4.5");
  const mock = path.join(root, "mock.mjs"), output = path.join(root, "outputs");
  await writeFile(mock, mockFetchSource({ versions: ["0.4.5"], latest: "0.4.5", releases: ["v0.4.5"] }));
  const detect = () => execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release-ci.mjs"), "detect"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env, GITHUB_REPOSITORY: repository, GITHUB_REPOSITORY_ID: "123", GITHUB_SHA: sha,
      GITHUB_API_URL: "https://api.example", GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: "",
      GITHUB_EVENT_NAME: "workflow_dispatch", CI_RUN_ID: "", RELEASE_SHA: sha,
    },
  });
  for (let attempt = 0; attempt < 2; attempt += 1) assert.match(detect(), /already has a matching tag and GitHub Release/);
  await assert.rejects(readFile(output), { code: "ENOENT" });
  assert.equal(git(cwd, "rev-parse", "v0.4.5^{commit}"), sha);
});

test("registry reconciliation skips identical publications, rejects foreign bytes, and cannot roll latest back", async () => {
  const pkg = { name, version: "0.4.4" }, integrity = "sha512-test";
  assert.deepEqual(await publicationState({ pkg, integrity, fetcher: catalog(["0.4.4"], "0.5.0", { dist: { integrity } }) }), { publish: false });
  await assert.rejects(publicationState({ pkg, integrity, fetcher: catalog() }), /different bytes/);
  assert.deepEqual(await publicationState({ pkg, integrity, fetcher: catalog([], "0.4.3") }), { publish: true });
  assert.deepEqual(await publicationState({ pkg, integrity, fetcher: catalog([], "0.5.0") }), { publish: false, superseded: true });
  await assert.rejects(publicationState({ pkg, integrity, fetcher: async () => new Response(null, { status: 503 }) }), /lookup failed/);
});

test("a tag is created once at the exact validated SHA, including when main advances; conflicts are never moved", async t => {
  const { cwd, remote } = await repo(t);
  const sha = await bumpVersion(cwd, "0.4.5");
  git(cwd, "commit", "--allow-empty", "-m", "later main");
  git(cwd, "push", "origin", "main");
  await ensureTag(cwd, sha, "v0.4.5");
  const first = git(remote, "rev-parse", "refs/tags/v0.4.5");
  assert.equal(git(remote, "cat-file", "-t", "v0.4.5"), "tag");
  assert.equal(git(remote, "rev-parse", "v0.4.5^{commit}"), sha);
  await ensureTag(cwd, sha, "v0.4.5");
  await assert.rejects(ensureTag(cwd, git(cwd, "rev-parse", "HEAD"), "v0.4.5"), /refusing to move it/);
  assert.equal(git(remote, "rev-parse", "refs/tags/v0.4.5"), first);
});

test("post-publication recovery checks npm before tagging and resumes after a GitHub Release write fails", async t => {
  const repository = "chenlongapps/opencode-token-usage";
  const { cwd, root, remote } = await repo(t, `@${repository}`);
  const sha = await bumpVersion(cwd, "0.4.5");
  git(cwd, "commit", "--allow-empty", "-m", "main advanced");
  git(cwd, "push", "origin", "main");
  const marker = path.join(root, "release-created");
  const gh = path.join(root, "gh"), mock = path.join(root, "mock.mjs");
  await writeFile(gh, `#!/bin/sh
set -eu
test "$1 $2 $3" = "release create v0.4.5"
test "$(git rev-parse 'v0.4.5^{commit}')" = "$RELEASE_SHA"
test "$MOCK_STATE" != fail-write
printf '%s\\n' "$@" > "$RELEASE_MARKER"
`, { mode: 0o755 });
  await writeFile(mock, `import { existsSync } from "node:fs";
globalThis.fetch = async url => {
  if (url.startsWith("https://api.example/")) {
    return existsSync(process.env.RELEASE_MARKER) ? Response.json({ tag_name: "v0.4.5" }) : new Response(null, { status: 404 });
  }
  const integrity = process.env.MOCK_STATE === "wrong-bytes" ? "bad" : process.env.INTEGRITY;
  return Response.json({ version: "0.4.5", dist: { integrity } });
};
`);
  const integrity = `sha512-${Buffer.alloc(64).toString("base64")}`;
  const finalize = state => execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release-ci.mjs"), "finalize"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env, PATH: `${root}:${process.env.PATH}`, GITHUB_SHA: git(cwd, "rev-parse", "HEAD"),
      GITHUB_API_URL: "https://api.example", GITHUB_REPOSITORY: repository, RELEASE_SHA: sha, INTEGRITY: integrity,
      MOCK_STATE: state, RELEASE_MARKER: marker, GITHUB_STEP_SUMMARY: "",
    },
  });
  assert.throws(() => finalize("wrong-bytes"), error => /different bytes/.test(error.stderr));
  assert.equal(git(remote, "tag", "--list"), "");
  assert.throws(() => finalize("fail-write"), error => /gh release create/.test(error.stderr));
  assert.equal(git(remote, "rev-parse", "v0.4.5^{commit}"), sha);
  const ref = git(remote, "rev-parse", "v0.4.5");
  assert.match(finalize("success"), /Confirmed GitHub Release/);
  assert.match(await readFile(marker, "utf8"), /--verify-tag\n/);
  assert.match(finalize("fail-write"), /Confirmed GitHub Release/);
  assert.equal(git(remote, "rev-parse", "v0.4.5"), ref);
});

test("a price-only patch fast-forwards main and retries the original SHA before or after npm publication", async t => {
  const { cwd, remote } = await repo(t);
  assert.deepEqual(await priceReleaseState({ cwd, fetcher: catalog() }), { retry: false });
  await changePrices(cwd);
  const { sha } = await preparePriceRelease({ cwd, fetcher: catalog() });
  const pkg = await json(path.join(cwd, "package.json"));
  const lock = await json(path.join(cwd, "package-lock.json"));
  assert.equal(pkg.version, "0.4.5");
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[""].version, pkg.version);
  assert.equal(git(cwd, "status", "--porcelain"), "");
  assert.deepEqual(git(cwd, "diff-tree", "--no-commit-id", "--name-only", "-r", sha).split("\n"), PRICE_RELEASE_FILES);
  assert.equal(git(remote, "rev-parse", "main"), sha);
  assert.equal(git(remote, "tag", "--list", "v0.4.5"), "");
  await writeFile(path.join(cwd, "README.md"), "later documentation\n");
  git(cwd, "add", "README.md");
  git(cwd, "commit", "-m", "later main");
  const pending = { retry: true, tag: "v0.4.5", sha };
  const published = catalog(["0.4.4", "0.4.5"], "0.4.5");
  assert.deepEqual(await priceReleaseState({ cwd, fetcher: catalog() }), pending);
  assert.deepEqual(await priceReleaseState({ cwd, fetcher: published }), pending);
  git(cwd, "tag", "v0.4.5", sha);
  assert.deepEqual(await priceReleaseState({ cwd, fetcher: catalog() }), pending);
  assert.deepEqual(await priceReleaseState({ cwd, fetcher: published, releaseExists: async () => false }), pending);
  assert.deepEqual(await priceReleaseState({ cwd, fetcher: published }), { retry: false });
});

test("price updates defer unpublished manual releases and reject invalid tags, changes or registry failures", async t => {
  const { cwd } = await repo(t);
  const unpublished = catalog([]);
  const deferred = await priceReleaseState({ cwd, fetcher: unpublished });
  assert.equal(deferred.deferred, true);
  assert.match(deferred.reason, /Skipping price updates/);
  git(cwd, "tag", "v0.4.4");
  assert.deepEqual(await priceReleaseState({ cwd, fetcher: unpublished }), deferred);
  await assert.rejects(priceReleaseState({ cwd, fetcher: async () => new Response(null, { status: 503 }) }), /lookup failed/);
  await assert.rejects(preparePriceRelease({ cwd, fetcher: catalog() }), /Expected only/);
  await changePrices(cwd);
  for (const [fetcher, expected] of [
    [catalog(["0.4.4", "0.4.5"], "0.4.5"), /already published/],
    [catalog([], "0.4.3"), /Current version.*unpublished/],
    [catalog(["0.4.4"], "0.5.0"), /must be newer/],
  ]) await assert.rejects(preparePriceRelease({ cwd, fetcher }), expected);
  git(cwd, "tag", "v0.4.5");
  await assert.rejects(preparePriceRelease({ cwd, fetcher: catalog() }), /Tag.*already exists/);
  await writeFile(path.join(cwd, "extra"), "unexpected");
  await assert.rejects(preparePriceRelease({ cwd, fetcher: catalog() }), /Expected only/);
  await bumpVersion(cwd, "0.4.5");
  await assert.rejects(priceReleaseState({ cwd, fetcher: catalog() }), error => /Tag version mismatch/.test(error.cause?.message));
});

test("a concurrent main push aborts the price update without pushing a tag or rewriting main", async t => {
  const { root, cwd, remote } = await repo(t);
  const other = path.join(root, "other");
  git(root, "clone", "--branch", "main", remote, other);
  git(other, "-c", "user.name=Concurrent", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "concurrent");
  git(other, "push", "origin", "main");
  const concurrent = git(remote, "rev-parse", "HEAD");
  await changePrices(cwd);
  await assert.rejects(preparePriceRelease({ cwd, fetcher: catalog() }), /rejected|fetch first/);
  assert.equal(git(remote, "rev-parse", "main"), concurrent);
  assert.equal(git(remote, "tag", "--list", "v0.4.5"), "");
});

test("price-state reports deferral to workflow outputs and summary", async t => {
  const { root, cwd } = await repo(t);
  const mock = path.join(root, "registry.mjs"), summary = path.join(root, "summary"), output = path.join(root, "output");
  await writeFile(mock, "globalThis.fetch = async () => new Response(null, { status: 404 });\n");
  const stdout = execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release.mjs"), "price-state"], {
    cwd, encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output },
  });
  assert.match(stdout, /^retry=false\ndeferred=true\nreason=/);
  assert.equal(await readFile(output, "utf8"), stdout);
  assert.match(await readFile(summary, "utf8"), /Skipping price updates until the manual release is published/);
});

test("registry verification waits for accepted bytes and latest beyond the old two-minute timeout", async () => {
  const pkg = { name, version: "0.4.4" }, clock = pollingClock();
  const expected = "sha512-expected", metadata = { dist: { integrity: expected } };
  const fetcher = url => clock.elapsed < 180_000 ? new Response(null, { status: 404 }) :
    catalog(["0.4.4"], clock.elapsed < 240_000 ? "0.4.3" : "0.4.4", metadata)(url);
  await verifyPublished({ pkg, fetcher, ...clock, verifyPackage: published => assert.equal(published.dist.integrity, expected) });
  assert.equal(clock.elapsed, 240_000);
  assert.deepEqual(clock.delays, Array(24).fill(10_000));
  assert.ok(clock.messages.some(message => /not visible on npm yet/.test(message)));
  assert.ok(clock.messages.some(message => /currently 0.4.3; target version is visible/.test(message)));
});

test("published reconciliation does not query latest and tolerates transient registry errors", async () => {
  const clock = pollingClock(), pkg = { name, version: "0.4.4" };
  const failures = [
    new Response(null, { status: 503 }), new Response(null, { status: 429 }), new Error("offline"),
    Response.json({}), Response.json({ version: "0.4.5" }),
  ];
  await verifyPublished({ pkg, expectLatest: false, ...clock, fetcher: async url => {
    assert.ok(!url.endsWith("/latest"));
    const failure = failures.shift();
    if (failure instanceof Error) throw failure;
    return failure ?? catalog()(url);
  } });
  assert.equal(clock.elapsed, 50_000);
  for (const reason of [/HTTP 503/, /HTTP 429/, /offline/, /stable npm version/, /Unexpected npm version/]) {
    assert.ok(clock.messages.some(message => reason.test(message)));
  }
});

test("registry verification times out with the last error and a same-commit recovery hint", async () => {
  const pkg = { name, version: "0.4.4" };
  for (const [fetcher, reason] of [
    [catalog([]), /not visible/], [catalog(["0.4.4"], "0.4.3"), /latest does not point.*currently 0.4.3/],
    ...[401, 403, 429, 500, 503].map(status => [async () => new Response(null, { status }), new RegExp(`HTTP ${status}`)]),
    [async () => { throw new Error("offline"); }, /offline/], [async () => new Response("not JSON"), /JSON/],
  ]) {
    const clock = pollingClock();
    await assert.rejects(verifyPublished({ pkg, fetcher, timeoutMs: 25_000, ...clock }), error => {
      assert.match(error.message, /timed out after 25s.*does not prove npm publish failed.*retry the same CI commit/);
      assert.match(error.cause.message, reason);
      return true;
    });
    assert.equal(clock.elapsed, 25_000);
    assert.deepEqual(clock.delays, [10_000, 10_000, 5_000]);
  }
});

test("version, latest, and waits share one deadline; a late response cannot be successful", async t => {
  const clock = pollingClock(), timeouts = [], versions = [], pkg = { name, version: "0.4.4" };
  t.mock.method(AbortSignal, "timeout", milliseconds => {
    timeouts.push(milliseconds);
    return new AbortController().signal;
  });
  const fetcher = async url => {
    versions.push(url.split("/").at(-1));
    clock.elapsed += [12_000, 5_000, 8_000][versions.length - 1];
    return versions.length === 1 ? new Response(null, { status: 404 }) : catalog(["0.4.4"], "0.4.3")(url);
  };
  await assert.rejects(verifyPublished({ pkg, fetcher, timeoutMs: 35_000, ...clock }), /verification timed out.*latest does not point/);
  assert.deepEqual(versions, ["0.4.4", "0.4.4", "latest"]);
  assert.deepEqual(timeouts, [30_000, 13_000, 8_000]);
  assert.deepEqual(clock.delays, [10_000]);
  for (const expectLatest of [true, false]) {
    const clock = pollingClock(), calls = [];
    await assert.rejects(verifyPublished({ pkg, expectLatest, timeoutMs: 10_000, ...clock, fetcher: url => {
      calls.push(url);
      clock.elapsed += 10_001;
      return catalog()(url);
    } }), /deadline reached (before|during)/);
    assert.equal(calls.length, 1);
  }
});

test("stalled registry requests abort within budget and bad durations are rejected before network calls", { timeout: 2_000 }, async t => {
  for (const field of ["timeoutMs", "intervalMs"]) {
    for (const value of [0, -1, 0.5, NaN, Infinity, 2_147_483_648, "10000", null]) {
      await assert.rejects(verifyPublished({ fetcher: () => assert.fail("unexpected request"), [field]: value }), new RegExp(`${field} must be an integer`));
    }
  }
  const keepAlive = setTimeout(() => {}, 2_000);
  t.after(() => clearTimeout(keepAlive));
  await assert.rejects(verifyPublished({
    pkg: { name, version: "0.4.4" }, timeoutMs: 30, log: () => {},
    fetcher: (_, { signal }) => new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })),
  }), error => error.cause?.name === "TimeoutError");
});

test("the registry verification CLI reports failed validation and visible publication", async t => {
  const { root, cwd } = await repo(t);
  const mock = path.join(root, "registry.mjs"), summary = path.join(root, "summary");
  await writeFile(mock, `globalThis.fetch = async () => process.env.MOCK_STATE === "visible"
  ? Response.json({ version: "0.4.4" }) : new Response(null, { status: 404 });
`);
  const verify = (state, timeout) => execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release.mjs"), "verify-published"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env, MOCK_STATE: state, EXPECT_LATEST: "true", NPM_VERIFY_TIMEOUT_MS: timeout,
      NPM_VERIFY_INTERVAL_MS: "10", GITHUB_STEP_SUMMARY: summary,
    },
  });
  assert.throws(() => verify("visible", "invalid"), error => /timeoutMs must be an integer/.test(error.stderr));
  assert.throws(() => verify("pending", "25"), error => /verification timed out/.test(error.stderr));
  assert.match(verify("visible", "1000"), /Verified @test\/prices@0.4.4 on npm \(latest\)/);
  const log = await readFile(summary, "utf8");
  assert.match(log, /verification failed: timeoutMs must be an integer/);
  assert.match(log, /verification failed: npm registry verification timed out/);
  assert.match(log, /Verified @test\/prices@0.4.4 on npm \(latest\)/);
});

function jobSection(workflow, name) {
  const lines = workflow.split("\n");
  const start = lines.findIndex(line => line === `  ${name}:`);
  assert.ok(start >= 0, `missing ${name} job`);
  const end = lines.findIndex((line, index) => index > start && /^ {2}[a-z][a-z-]*:$/.test(line));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

test("CI retests a historical commit with the trusted controller and its own source", async () => {
  const workflow = await readFile(path.resolve(".github/workflows/ci.yml"), "utf8");
  const verify = jobSection(workflow, "verify");
  const controller = verify.split(/^ {6}- /m).find(step => /^ {10}ref: \$\{\{ github\.sha \}\}$/m.test(step));
  assert.match(controller ?? "", /^ {10}fetch-depth: 0$/m, "Historical dispatch must see main's first-parent history");
  assert.ok(verify.includes("ref: ${{ steps.source.outputs.sha }}"));
  assert.ok(verify.includes("path: source"));
  assert.ok(verify.includes('node "$GITHUB_WORKSPACE/scripts/release-ci.mjs" pack'));
  assert.ok(!verify.includes("run: node scripts/release-ci.mjs pack"), "the controller must not be taken from the source commit");
  assert.ok(verify.includes("working-directory: source"));

  const smoke = jobSection(workflow, "smoke");
  assert.ok(smoke.includes("name: Check out the trusted CI controller"));
  assert.ok(smoke.includes("ref: ${{ needs.verify.outputs.sha }}"));
  assert.ok(smoke.includes("path: source"));
  assert.ok(smoke.includes("source_path: source"));

  const report = jobSection(workflow, "compatibility-report");
  assert.ok(!report.includes("needs.verify.outputs.sha"));
  assert.ok(report.includes("node scripts/compatibility.mjs report"));

  const action = await readFile(path.resolve(".github/actions/opencode-smoke/action.yml"), "utf8");
  assert.ok(action.includes("source_path:"));
  assert.ok(action.includes("SMOKE_SOURCE: ${{ github.workspace }}/${{ inputs.source_path }}"));
  const smokeScript = await readFile(path.resolve("scripts/smoke.mjs"), "utf8");
  assert.ok(smokeScript.includes("process.env.SMOKE_SOURCE"));
});
