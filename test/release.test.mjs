import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { assertNewer, git, nextPatch, packageInfo, PRICE_RELEASE_FILES, preparePriceRelease, priceReleaseState, registryVersion, verifyPublished } from "../scripts/release.mjs";
import { ensureTag, finalize, packForCI, publicationState, releaseKind, tagCommit, verifyTarball } from "../scripts/release-ci.mjs";

const name = "@test/prices";
const json = async file => JSON.parse(await readFile(file, "utf8"));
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
  const directory = path.join(root, "artifact"), repository = "test/project";
  const args = { cwd, directory, repository, event: "workflow_dispatch" };
  const sha = git(cwd, "rev-parse", "HEAD"), pkg = await json(path.join(cwd, "package.json"));
  const verification = { directory, repository, pkg, sha };
  assert.deepEqual(await packForCI(args), { kind: "release", sha });
  assert.equal(git(cwd, "status", "--porcelain"), "");
  const integrity = await verifyTarball(verification);
  assert.match(integrity, /^sha512-/);
  const manifest = await json(path.join(directory, "release.json"));
  assert.deepEqual(Object.keys(manifest).sort(), ["integrity", "name", "repository", "sha", "version"]);
  await packForCI(args);
  assert.equal(await verifyTarball(verification), integrity);
  for (const overrides of [
    { repository: "other/project" },
    { pkg: { ...pkg, version: "0.4.5" } },
    { sha: "a".repeat(40) },
  ]) {
    await assert.rejects(verifyTarball({ ...verification, ...overrides }), /does not match/);
  }
  await writeFile(path.join(directory, "package.tgz"), "tampered");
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
  assert.deepEqual(await packForCI({ cwd, directory, repository: "test/project", event: "workflow_dispatch" }), {
    kind: "release", sha,
  });
  assert.equal(git(cwd, "status", "--porcelain"), "");
  const manifest = await json(path.join(directory, "release.json"));
  assert.equal(manifest.sha, sha);
  const packed = JSON.parse(execFileSync("tar", ["-xOzf", path.join(directory, "package.tgz"), "package/package.json"], { encoding: "utf8" }));
  assert.equal(packed.version, "0.4.6");
  assert.equal(packed.gitHead, sha);
  assert.notEqual((await json(path.resolve("package.json"))).version, packed.version, "the controller must pack the target source, not itself");
  await assert.doesNotReject(verifyTarball({ directory, repository: "test/project", pkg: await packageInfo(cwd), sha }));
});

test("publication reuses identical npm bytes, rejects foreign sources, and never rolls latest back", async () => {
  const sha = "a".repeat(40), integrity = `sha512-${Buffer.alloc(64).toString("base64")}`;
  const pkg = { name, version: "0.4.4" };
  assert.deepEqual(await publicationState({ pkg, integrity, sha, fetcher: catalog(["0.4.4"], "0.5.0", { gitHead: sha, dist: { integrity } }) }),
    { publish: false, superseded: false, integrityMatch: true });
  assert.deepEqual(await publicationState({ pkg, integrity, sha, fetcher: catalog(["0.4.4"], "0.4.4", { gitHead: sha, dist: { integrity: "sha512-other" } }) }),
    { publish: false, superseded: false, integrityMatch: false });
  await assert.rejects(publicationState({ pkg, integrity, sha, fetcher: catalog(["0.4.4"], "0.4.4", { gitHead: "b".repeat(40), dist: { integrity } }) }),
    /was built from/);
  assert.deepEqual(await publicationState({ pkg, integrity, sha, fetcher: catalog([], "0.4.3") }),
    { publish: true, superseded: false, integrityMatch: true });
  assert.deepEqual(await publicationState({ pkg, integrity, sha, fetcher: catalog([], "0.5.0") }),
    { publish: false, superseded: true, integrityMatch: true });
  await assert.rejects(publicationState({ pkg, integrity, sha, fetcher: async () => new Response(null, { status: 503 }) }), /lookup failed/);
});

function tagStore(initial = {}) {
  const tags = new Map(Object.entries(initial)), releases = new Set();
  const api = async (endpoint, { method = "GET", body, allowMissing = false } = {}) => {
    const ref = /^git\/ref\/tags\/(.+)$/.exec(endpoint);
    if (ref) {
      const tag = decodeURIComponent(ref[1]);
      const value = tags.get(tag);
      if (value === undefined) {
        if (allowMissing) return undefined;
        throw new Error(`GitHub API GET ${endpoint}: HTTP 404`);
      }
      return typeof value === "object"
        ? { ref: `refs/tags/${tag}`, object: value }
        : { ref: `refs/tags/${tag}`, object: { type: "commit", sha: value } };
    }
    const annotated = /^git\/tags\/(.+)$/.exec(endpoint);
    if (annotated) {
      const object = tags.get(`tag:${annotated[1]}`);
      if (!object) throw new Error(`GitHub API GET ${endpoint}: HTTP 404`);
      return { object: { type: "commit", sha: object } };
    }
    if (endpoint === "git/refs" && method === "POST") {
      const tag = body.ref.replace("refs/tags/", "");
      if (tags.has(tag)) throw new Error("GitHub API POST git/refs: HTTP 422");
      tags.set(tag, body.sha);
      return { ref: body.ref, object: { type: "commit", sha: body.sha } };
    }
    const release = /^releases\/tags\/(.+)$/.exec(endpoint);
    if (release) {
      const tag = decodeURIComponent(release[1]);
      if (releases.has(tag)) return { tag_name: tag };
      if (allowMissing) return undefined;
      return new Response(null, { status: 404 });
    }
    throw new Error(`Unexpected GitHub API route: ${method} ${endpoint}`);
  };
  return { tags, releases, api };
}

test("tag state resolves lightweight and annotated tags and never moves a conflicting tag", async () => {
  const sha = "a".repeat(40);
  assert.equal(await tagCommit("v1.0.0", tagStore({ "v1.0.0": sha }).api), sha);
  assert.equal(await tagCommit("v1.0.0", tagStore({
    "v1.0.0": { type: "tag", sha: "object-1" }, "tag:object-1": sha,
  }).api), sha);
  const store = tagStore();
  assert.equal(await ensureTag("v1.0.0", sha, { api: store.api }), "created");
  assert.equal(store.tags.get("v1.0.0"), sha);
  assert.equal(await ensureTag("v1.0.0", sha, { api: store.api }), "reused");
  await assert.rejects(ensureTag("v1.0.0", "b".repeat(40), { api: store.api }), /refusing to move it/);
});

test("tag creation explains the one-time permission recovery", async () => {
  const saved = process.env.GITHUB_REPOSITORY;
  process.env.GITHUB_REPOSITORY = "chenlongapps/opencode-token-usage";
  try {
    const api = async (endpoint, { method, allowMissing } = {}) => {
      if (endpoint.startsWith("git/ref/tags/")) {
        if (allowMissing) return undefined;
        throw new Error(`GitHub API GET ${endpoint}: HTTP 404`);
      }
      if (endpoint === "git/refs" && method === "POST") throw new Error("GitHub API POST git/refs: HTTP 403");
      throw new Error(`Unexpected GitHub API route: ${method} ${endpoint}`);
    };
    await assert.rejects(ensureTag("v1.0.0", "a".repeat(40), { api }), error => {
      assert.match(error.message, /gh api repos\/chenlongapps\/opencode-token-usage\/git\/refs -f ref=refs\/tags\/v1\.0\.0 -f sha=a{40}/);
      return true;
    });
  } finally {
    if (saved === undefined) delete process.env.GITHUB_REPOSITORY; else process.env.GITHUB_REPOSITORY = saved;
  }
});

test("finalize creates or reuses the tag and GitHub Release only for the published source commit", async t => {
  const { cwd } = await repo(t, "@chenlongapps/opencode-token-usage");
  const sha = await bumpVersion(cwd, "0.4.5");
  git(cwd, "push", "origin", "main");
  const integrity = `sha512-${Buffer.alloc(64).toString("base64")}`;
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async url => {
    const requested = new URL(url).pathname.split("/").at(-1);
    if (requested === "latest") return Response.json({ version: "0.4.5" });
    if (requested === "0.4.5") return Response.json({ version: "0.4.5", gitHead: sha, dist: { integrity } });
    return new Response(null, { status: 404 });
  };
  const store = tagStore();
  const created = [];
  const createRelease = async ({ tag }) => { created.push(tag); store.releases.add(tag); };
  const log = [];
  const args = { cwd, sha, integrity, api: store.api, createRelease, log: async message => log.push(message) };
  assert.deepEqual(await finalize(args), { tag: "v0.4.5", version: "0.4.5" });
  assert.equal(store.tags.get("v0.4.5"), sha);
  assert.deepEqual(created, ["v0.4.5"]);
  assert.match(log.join("\n"), /Created GitHub Release/);
  assert.deepEqual(await finalize(args), { tag: "v0.4.5", version: "0.4.5" });
  assert.deepEqual(created, ["v0.4.5"]);
  assert.match(log.join("\n"), /already exists/);

  const other = tagStore({ "v0.4.5": "b".repeat(40) });
  await assert.rejects(finalize({ ...args, api: other.api }), /refusing to move it/);

  globalThis.fetch = async url => new URL(url).pathname.endsWith("/0.4.5")
    ? Response.json({ version: "0.4.5", gitHead: "b".repeat(40), dist: { integrity } })
    : Response.json({ version: "0.4.5" });
  await assert.rejects(finalize({ ...args, api: tagStore().api }), /was built from/);

  globalThis.fetch = async () => new Response(null, { status: 404 });
  await assert.rejects(finalize({ ...args, api: tagStore().api }), /is not published/);
});

test("post-publication recovery tolerates rebuilt bytes but still requires the same source commit", async t => {
  const { cwd } = await repo(t, "@chenlongapps/opencode-token-usage");
  const sha = await bumpVersion(cwd, "0.4.5");
  git(cwd, "push", "origin", "main");
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async url => {
    const requested = new URL(url).pathname.split("/").at(-1);
    if (requested === "latest") return Response.json({ version: "0.4.5" });
    if (requested === "0.4.5") return Response.json({ version: "0.4.5", gitHead: sha, dist: { integrity: "sha512-published" } });
    return new Response(null, { status: 404 });
  };
  const store = tagStore();
  const log = [];
  await finalize({
    cwd, sha, integrity: `sha512-${Buffer.alloc(64).toString("base64")}`, api: store.api,
    createRelease: async ({ tag }) => store.releases.add(tag), log: async message => log.push(message),
  });
  assert.match(log.join("\n"), /bytes differ/);
  assert.equal(store.tags.get("v0.4.5"), sha);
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

test("publish-state CLI uses the same-run artifact and reports npm state", async t => {
  const repository = "chenlongapps/opencode-token-usage";
  const { cwd, root } = await repo(t, `@${repository}`);
  const sha = await bumpVersion(cwd, "0.4.5");
  git(cwd, "push", "origin", "main");
  const directory = path.join(root, "artifact");
  await packForCI({ cwd, directory, repository, event: "workflow_dispatch" });
  const mock = path.join(root, "mock.mjs"), output = path.join(root, "output");
  await writeFile(mock, `
globalThis.fetch = async url => {
  const route = new URL(url);
  if (route.hostname === "api.example") return new Response(null, { status: 404 });
  if (route.hostname === "registry.npmjs.org") {
    return route.pathname.endsWith("/latest")
      ? Response.json({ version: "0.4.4" })
      : new Response(null, { status: 404 });
  }
  throw new Error("Unexpected request: " + url);
};
`);
  execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release-ci.mjs"), "publish-state"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env, GITHUB_REPOSITORY: repository, GITHUB_API_URL: "https://api.example",
      PACKAGE_DIR: directory, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: "", GH_TOKEN: "test",
    },
  });
  const lines = await readFile(output, "utf8");
  assert.match(lines, /^publish=true$/m);
  assert.match(lines, /^superseded=false$/m);
  assert.match(lines, /^integrity_match=true$/m);
  assert.match(lines, /^integrity=sha512-/m);
  assert.match(lines, new RegExp(`^sha=${sha}$`, "m"));
});

test("the release pipeline is one workflow with no cross-workflow evidence lookup", async () => {
  const workflowDir = path.resolve(".github/workflows");
  assert.deepEqual((await readdir(workflowDir)).sort(), ["compatibility-latest.yml", "publish.yml", "update-prices.yml"]);
  const publish = await readFile(path.join(workflowDir, "publish.yml"), "utf8");
  assert.match(publish, /^on:\n {2}pull_request:\n {2}push:\n {4}branches: \[main\]\n {2}workflow_dispatch:/m);
  assert.match(publish, /artifact-name: npm-package-\$\{\{ github\.run_attempt \}\}-\$\{\{ steps\.pack\.outputs\.kind \}\}-\$\{\{ steps\.pack\.outputs\.sha \}\}/);
  assert.match(publish, /name: \$\{\{ needs\.verify\.outputs\.artifact-name \}\}/);
  assert.doesNotMatch(publish, /ci_run_id|ci_attempt|artifact-ids|workflow_run|auto-release/);
  assert.match(publish, /node scripts\/release-ci\.mjs publish-state/);
  assert.match(publish, /node scripts\/release-ci\.mjs finalize/);
  assert.ok(!publish.includes("git push"));

  const releaseScript = await readFile(path.resolve("scripts/release-ci.mjs"), "utf8");
  assert.doesNotMatch(releaseScript, /trustedCI|ciEvidence|EvidenceGap|findEvidence|git", "push"/);
  assert.match(releaseScript, /git\/refs/);

  const action = await readFile(path.resolve(".github/actions/opencode-smoke/action.yml"), "utf8");
  assert.match(action, /package_artifact_name:/);
  assert.match(action, /name: \$\{\{ inputs\.package_artifact_name \}\}/);
  assert.doesNotMatch(action, /package_artifact_id|artifact-ids/);

  const prices = await readFile(path.join(workflowDir, "update-prices.yml"), "utf8");
  assert.match(prices, /gh workflow run publish\.yml .* -f sha="\$SHA"/);
  assert.doesNotMatch(prices, /ci\.yml|auto-release/);

  const verify = publish.slice(publish.indexOf("  verify:"), publish.indexOf("  smoke:"));
  assert.ok(verify?.includes("ref: ${{ steps.source.outputs.sha }}"));
  assert.ok(verify?.includes('node "$GITHUB_WORKSPACE/scripts/release-ci.mjs" pack'));
  assert.ok(verify?.includes("working-directory: source"));
});