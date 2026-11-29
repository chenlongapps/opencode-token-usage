import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { assertNewer, autoReleaseState, nextPatch, PRICE_RELEASE_FILES, prepareAutoRelease, preparePriceRelease, priceReleaseState, publishState, registryVersion, verifyPublished, verifyReleaseTag } from "../scripts/release.mjs";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const json = async file => JSON.parse(await readFile(file, "utf8"));
const catalog = (versions = ["0.4.4"], latest = "0.4.4") => async url => {
  const requested = decodeURIComponent(new URL(url).pathname.split("/").at(-1));
  return requested === "latest" || versions.includes(requested)
    ? Response.json({ version: requested === "latest" ? latest : requested }) : new Response(null, { status: 404 });
};

async function repo(t) {
  const root = await mkdtemp(path.join(tmpdir(), "token-usage-release-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = path.join(root, "repo"), remote = path.join(root, "remote.git");
  await mkdir(path.join(cwd, "src/core/pricing"), { recursive: true });
  git(root, "init", "--bare", "--initial-branch=main", remote);
  git(cwd, "init", "--initial-branch=main");
  git(cwd, "config", "user.name", "Price release test");
  git(cwd, "config", "user.email", "test@example.invalid");
  git(cwd, "config", "commit.gpgsign", "false");
  git(cwd, "config", "tag.gpgsign", "false");
  git(cwd, "config", "core.hooksPath", path.join(root, "no-hooks"));
  git(cwd, "remote", "add", "origin", remote);
  const pkg = { name: "@test/prices", version: "0.4.4", scripts: { preversion: "node -e \"require('fs').writeFileSync('version-hook', 'unexpected')\"" } };
  await writeFile(path.join(cwd, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  await writeFile(path.join(cwd, "package-lock.json"), `${JSON.stringify({
    name: pkg.name, version: pkg.version, lockfileVersion: 3, packages: { "": { name: pkg.name, version: pkg.version } },
  }, null, 2)}\n`);
  await writeFile(path.join(cwd, "src/core/pricing/prices.generated.ts"), "// prices before\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "initial");
  git(cwd, "push", "origin", "main");
  return { root, cwd, remote };
}

const changePrices = cwd => writeFile(path.join(cwd, "src/core/pricing/prices.generated.ts"), "// prices after\n");

async function bumpVersion(cwd, version, message = `release ${version}`) {
  for (const file of ["package.json", "package-lock.json"]) {
    const data = await json(path.join(cwd, file));
    data.version = version;
    if (data.packages?.[""]) data.packages[""].version = version;
    await writeFile(path.join(cwd, file), `${JSON.stringify(data, null, 2)}\n`);
  }
  git(cwd, "add", "package.json", "package-lock.json");
  git(cwd, "commit", "-m", message);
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

test("patch versions and latest comparisons use stable numeric semver", () => {
  assert.equal(nextPatch("0.4.4"), "0.4.5");
  assert.equal(nextPatch("1.2.99"), "1.2.100");
  for (const version of ["v0.4.4", "0.04.4", "0.4.4-beta.1", "0.4", "0.4.9007199254740991", null]) {
    assert.throws(() => nextPatch(version), /version|patch/);
  }
  assert.doesNotThrow(() => assertNewer("0.4.10", "0.4.9"));
  assert.doesNotThrow(() => assertNewer("1.0.0", "0.99.99"));
  for (const version of ["0.4.4", "0.4.3", "0.3.99"]) assert.throws(() => assertNewer(version, "0.4.4"), /must be newer/);
});

test("publication requires an actual matching tag, not a version-named branch", () => {
  assert.doesNotThrow(() => verifyReleaseTag("v0.4.4", "0.4.4", "tag"));
  assert.throws(() => verifyReleaseTag("v0.4.4", "0.4.4", "branch"), /must run on tag/);
  assert.throws(() => verifyReleaseTag("v0.4.5", "0.4.4", "tag"), /must run on tag/);
});

test("registry lookup distinguishes missing versions from outages and invalid responses", async () => {
  assert.equal(await registryVersion("@test/prices", "0.4.4", catalog()), "0.4.4");
  assert.equal(await registryVersion("@test/prices", "0.4.5", catalog()), undefined);
  for (const status of [401, 403, 429, 500, 503]) {
    await assert.rejects(registryVersion("@test/prices", "0.4.5", async () => new Response(null, { status })), /lookup failed/);
  }
  await assert.rejects(registryVersion("@test/prices", "latest", async () => new Response(null, { status: 404 })), /lookup failed/);
  await assert.rejects(registryVersion("@test/prices", "0.4.4", async () => Response.json({ version: "0.4.5" })), /Unexpected npm version/);
  await assert.rejects(registryVersion("@test/prices", "0.4.4", async () => Response.json({})), /stable npm version/);
  await assert.rejects(registryVersion("@test/prices", "0.4.4", async () => { throw new Error("offline"); }), /offline/);
});

test("an already published base version needs no recovery", async t => {
  const { cwd } = await repo(t);
  assert.deepEqual(await priceReleaseState({ cwd, fetcher: catalog() }), { retry: false });
});

test("price release atomically pushes only the snapshot, synchronized patch and annotated tag", async t => {
  const { cwd, remote } = await repo(t);
  await changePrices(cwd);
  assert.deepEqual(await preparePriceRelease({ cwd, fetcher: catalog() }), { tag: "v0.4.5" });
  const pkg = await json(path.join(cwd, "package.json"));
  const lock = await json(path.join(cwd, "package-lock.json"));
  assert.equal(pkg.version, "0.4.5");
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[""].version, pkg.version);
  assert.ok(pkg.scripts.preversion);
  assert.equal(git(cwd, "status", "--porcelain"), ""); // The version hook was not executed.
  assert.deepEqual(git(cwd, "diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD").split("\n"), PRICE_RELEASE_FILES);
  assert.equal(git(cwd, "cat-file", "-t", "v0.4.5"), "tag");
  assert.equal(git(remote, "rev-parse", "main"), git(cwd, "rev-parse", "HEAD"));
  assert.equal(git(remote, "rev-parse", "v0.4.5^{commit}"), git(cwd, "rev-parse", "HEAD"));
});

test("unexpected files or unchanged prices cannot cause a version bump", async t => {
  const { cwd } = await repo(t);
  await assert.rejects(preparePriceRelease({ cwd, fetcher: catalog() }), /Expected only/);
  await changePrices(cwd);
  await writeFile(path.join(cwd, "unexpected"), "not a price\n");
  await assert.rejects(preparePriceRelease({ cwd, fetcher: catalog() }), /Expected only/);
  assert.equal((await json(path.join(cwd, "package.json"))).version, "0.4.4");
});

test("occupied versions, unpublished bases, existing tags and latest downgrades abort before bumping", async t => {
  for (const [fetcher, expected] of [
    [catalog(["0.4.4", "0.4.5"], "0.4.5"), /already published/],
    [catalog([], "0.4.3"), /Current version.*unpublished/],
    [catalog(["0.4.4"], "0.5.0"), /must be newer/],
  ]) {
    const { cwd } = await repo(t);
    await changePrices(cwd);
    await assert.rejects(preparePriceRelease({ cwd, fetcher }), expected);
    assert.equal((await json(path.join(cwd, "package.json"))).version, "0.4.4");
  }
  const { cwd } = await repo(t);
  await changePrices(cwd);
  git(cwd, "tag", "v0.4.5");
  await assert.rejects(preparePriceRelease({ cwd, fetcher: catalog() }), /Tag.*already exists/);
  assert.equal((await json(path.join(cwd, "package.json"))).version, "0.4.4");
});

test("an unfinished automation release retries its original tag without another patch", async t => {
  const { cwd } = await repo(t);
  await changePrices(cwd);
  await preparePriceRelease({ cwd, fetcher: catalog() });
  await writeFile(path.join(cwd, "README.md"), "later documentation\n");
  git(cwd, "add", "README.md");
  git(cwd, "commit", "-m", "later unrelated commit");
  assert.deepEqual(await priceReleaseState({ cwd, fetcher: catalog() }), { retry: true, tag: "v0.4.5" });
  assert.equal((await json(path.join(cwd, "package.json"))).version, "0.4.5");
  assert.deepEqual(await priceReleaseState({ cwd, fetcher: catalog(["0.4.4", "0.4.5"], "0.4.5") }), { retry: false });
});

test("a pending manual release defers price updates before and after tagging, then resumes once published", async t => {
  const { cwd } = await repo(t);
  const deferred = await priceReleaseState({ cwd, fetcher: catalog([]) });
  assert.equal(deferred.retry, false);
  assert.equal(deferred.deferred, true);
  assert.equal(deferred.tag, undefined);
  assert.match(deferred.reason, /@test\/prices@0.4.4.*Skipping price updates.*next scheduled run/);
  git(cwd, "tag", "v0.4.4");
  await writeFile(path.join(cwd, "README.md"), "later documentation\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "later unrelated commit");
  const head = git(cwd, "rev-parse", "HEAD");
  assert.deepEqual(await priceReleaseState({ cwd, fetcher: catalog([]) }), deferred);
  assert.deepEqual(await priceReleaseState({ cwd, fetcher: catalog() }), { retry: false });
  assert.equal(git(cwd, "rev-parse", "HEAD"), head);
  assert.equal(git(cwd, "status", "--porcelain"), "");
  assert.equal((await json(path.join(cwd, "package.json"))).version, "0.4.4");
});

test("invalid automation releases still fail rather than deferring or publishing", async t => {
  const other = await repo(t);
  await changePrices(other.cwd);
  await writeFile(path.join(other.cwd, "README.md"), "not price-only\n");
  git(other.cwd, "add", ".");
  git(other.cwd, "commit", "-m", "chore: update first-party model prices (v0.4.4)");
  git(other.cwd, "tag", "v0.4.4");
  await assert.rejects(priceReleaseState({ cwd: other.cwd, fetcher: catalog([]) }), error => {
    assert.match(error.message, /release tag is invalid/);
    assert.match(error.cause.message, /Not a price-only release/);
    return true;
  });
});

test("mismatched manual release tags still fail instead of deferring", async t => {
  const { cwd } = await repo(t);
  git(cwd, "tag", "v0.4.5");
  const pkg = await json(path.join(cwd, "package.json"));
  const lock = await json(path.join(cwd, "package-lock.json"));
  pkg.version = lock.version = lock.packages[""].version = "0.4.5";
  await writeFile(path.join(cwd, "package.json"), JSON.stringify(pkg));
  await writeFile(path.join(cwd, "package-lock.json"), JSON.stringify(lock));
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "manual release");
  await assert.rejects(priceReleaseState({ cwd, fetcher: catalog() }), error => {
    assert.match(error.cause.message, /Tag version mismatch/);
    return true;
  });
});

test("registry faults never become a deferred manual release", async t => {
  const { cwd } = await repo(t);
  for (const status of [401, 403, 429, 500, 503]) {
    await assert.rejects(priceReleaseState({ cwd, fetcher: async () => new Response(null, { status }) }), /lookup failed/);
  }
  await assert.rejects(priceReleaseState({ cwd, fetcher: async () => { throw new Error("offline"); } }), /offline/);
  await assert.rejects(priceReleaseState({ cwd, fetcher: async () => Response.json({}) }), /stable npm version/);
});

test("the price-state CLI reports deferral to workflow outputs and the job summary", async t => {
  const { root, cwd } = await repo(t);
  const mock = path.join(root, "registry.mjs"), summary = path.join(root, "summary.md"), output = path.join(root, "output");
  await writeFile(mock, "globalThis.fetch = async () => new Response(null, { status: 404 });\n");
  const stdout = execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release.mjs"), "price-state"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output },
  });
  assert.match(stdout, /^retry=false\ndeferred=true\nreason=/);
  assert.equal(await readFile(output, "utf8"), stdout);
  assert.match(await readFile(summary, "utf8"), /Skipping price updates until the manual release is published/);
  assert.doesNotMatch(stdout, /^tag=/m);
});

test("a concurrent main push cannot leave an orphan release tag on the remote", async t => {
  const { root, cwd, remote } = await repo(t);
  const other = path.join(root, "other");
  git(root, "clone", "--branch", "main", remote, other);
  git(other, "config", "user.name", "Concurrent test");
  git(other, "config", "user.email", "other@example.invalid");
  git(other, "config", "commit.gpgsign", "false");
  git(other, "config", "core.hooksPath", path.join(root, "no-hooks"));
  await writeFile(path.join(other, "README.md"), "concurrent edit\n");
  git(other, "add", ".");
  git(other, "commit", "-m", "concurrent edit");
  git(other, "push", "origin", "main");
  const concurrent = git(remote, "rev-parse", "main");
  await changePrices(cwd);
  await assert.rejects(preparePriceRelease({ cwd, fetcher: catalog() }), /atomic|rejected|fetch first/);
  assert.equal(git(remote, "rev-parse", "main"), concurrent);
  assert.equal(git(remote, "tag", "--list", "v0.4.5"), "");
});

test("publication is idempotent and cannot move latest backwards", async t => {
  const { cwd } = await repo(t);
  assert.deepEqual(await publishState({ cwd, fetcher: catalog(["0.4.4"], "0.5.0") }), { published: true });
  assert.deepEqual(await publishState({ cwd, fetcher: catalog([], "0.4.3") }), { published: false });
  await assert.rejects(publishState({ cwd, fetcher: catalog([], "0.5.0") }), /must be newer/);
});

test("mismatched lockfile versions stop both price and publishing jobs", async t => {
  const { cwd } = await repo(t);
  const lock = await json(path.join(cwd, "package-lock.json"));
  lock.packages[""].version = "0.4.3";
  await writeFile(path.join(cwd, "package-lock.json"), JSON.stringify(lock));
  await assert.rejects(priceReleaseState({ cwd, fetcher: catalog() }), /matching names and versions/);
  await assert.rejects(publishState({ cwd, fetcher: catalog() }), /matching names and versions/);
});

test("auto release compares versions across a multi-commit push and requires synchronized package files", async t => {
  const { cwd } = await repo(t);
  const before = git(cwd, "rev-parse", "HEAD");
  await writeFile(path.join(cwd, "README.md"), "unrelated\n");
  git(cwd, "add", "README.md");
  git(cwd, "commit", "-m", "unrelated change");
  const after = await bumpVersion(cwd, "0.4.5");
  assert.deepEqual(await autoReleaseState({ cwd, before, after, fetcher: catalog() }), {
    release: true, version: "0.4.5", previous: "0.4.4", tag: "v0.4.5", tagged: false, published: false,
    reason: "Detected 0.4.4 -> 0.4.5; validating before tagging.",
  });

  const lock = await json(path.join(cwd, "package-lock.json"));
  lock.packages[""].version = "0.4.4";
  await writeFile(path.join(cwd, "package-lock.json"), JSON.stringify(lock));
  await assert.rejects(autoReleaseState({ cwd, before, after, fetcher: catalog() }), /matching names and versions/);
});

test("unchanged published, downgraded, invalid and missing previous versions never release", async t => {
  const { cwd } = await repo(t);
  const before = git(cwd, "rev-parse", "HEAD");
  const metadata = await json(path.join(cwd, "package.json"));
  metadata.description = "changed without a version bump";
  await writeFile(path.join(cwd, "package.json"), `${JSON.stringify(metadata, null, 2)}\n`);
  git(cwd, "add", "package.json");
  git(cwd, "commit", "-m", "metadata only");
  const changed = git(cwd, "rev-parse", "HEAD");
  assert.deepEqual(await autoReleaseState({ cwd, before, after: changed, fetcher: catalog() }), {
    release: false, version: "0.4.4", previous: "0.4.4", tag: "v0.4.4", tagged: false, published: true,
    reason: "package.json version 0.4.4 is unchanged and already published; skipping release.",
  });
  assert.deepEqual(await autoReleaseState({ cwd, before: "0".repeat(40), after: changed, fetcher: catalog() }), {
    release: false, version: "0.4.4", reason: "The previous push has no package.json version (new branch); nothing to release.",
  });

  const lower = await bumpVersion(cwd, "0.4.3");
  await assert.rejects(autoReleaseState({ cwd, before, after: lower, fetcher: catalog() }), /must be newer/);

  await assert.rejects(autoReleaseState({ cwd, before: "f".repeat(40), after: lower, fetcher: catalog() }), /previous commit/);
  const pkg = await json(path.join(cwd, "package.json"));
  pkg.version = "0.4.6-beta.1";
  await writeFile(path.join(cwd, "package.json"), JSON.stringify(pkg));
  await assert.rejects(autoReleaseState({ cwd, before, after: lower, fetcher: catalog() }), /stable npm version/);
  pkg.version = "0.4.3";
  await writeFile(path.join(cwd, "package.json"), JSON.stringify(pkg));
  await assert.rejects(autoReleaseState({ cwd, before, after: "f".repeat(40), fetcher: catalog() }), /does not match pushed commit/);
});

test("an unchanged unpublished version resumes after a failed release or manual recovery", async t => {
  const { cwd } = await repo(t);
  const after = await bumpVersion(cwd, "0.4.5");
  git(cwd, "push", "origin", "main");
  const expected = {
    release: true, version: "0.4.5", previous: "0.4.5", tag: "v0.4.5", tagged: false, published: false, resumed: true,
    reason: "Version 0.4.5 is unchanged but not published on npm; resuming the pending release.",
  };
  assert.deepEqual(await autoReleaseState({ cwd, before: after, after, fetcher: catalog() }), expected);
  assert.deepEqual(await autoReleaseState({ cwd, before: undefined, after, recover: true, fetcher: catalog() }), expected);
  assert.deepEqual(await prepareAutoRelease({ cwd, before: after, after, fetcher: catalog() }), {
    release: true, version: "0.4.5", previous: "0.4.5", tag: "v0.4.5", created: true,
    reason: `Created and pushed annotated tag v0.4.5 at ${after}.`,
  });
  assert.deepEqual(await autoReleaseState({ cwd, before: after, after, fetcher: catalog() }), {
    release: true, version: "0.4.5", previous: "0.4.5", tag: "v0.4.5", tagged: true, published: false, resumed: true,
    reason: "Resuming the existing tag v0.4.5 after validation.",
  });
  assert.deepEqual(await autoReleaseState({ cwd, before: after, after, fetcher: catalog(["0.4.4", "0.4.5"], "0.4.5") }), {
    release: false, version: "0.4.5", previous: "0.4.5", tag: "v0.4.5", tagged: true, published: true,
    reason: "package.json version 0.4.5 is unchanged and already published; skipping release.",
  });
  assert.equal((await json(path.join(cwd, "package.json"))).version, "0.4.5");
});

test("a release fix reuses an existing same-version tag on an ancestor without moving it", async t => {
  const { cwd, remote } = await repo(t);
  const versionCommit = await bumpVersion(cwd, "0.4.5");
  git(cwd, "tag", "-a", "v0.4.5", "-m", "v0.4.5");
  git(cwd, "push", "origin", "main");
  await writeFile(path.join(cwd, "README.md"), "release workflow fix\n");
  git(cwd, "add", "README.md");
  git(cwd, "commit", "-m", "fix: release workflow");
  const fixCommit = git(cwd, "rev-parse", "HEAD");

  assert.deepEqual(await autoReleaseState({ cwd, before: versionCommit, after: fixCommit, fetcher: catalog() }), {
    release: true, version: "0.4.5", previous: "0.4.5", tag: "v0.4.5", tagged: false, published: false, resumed: true,
    reason: "Version 0.4.5 is unchanged; existing tag v0.4.5 will be reused after validation.",
  });
  assert.deepEqual(await prepareAutoRelease({ cwd, before: versionCommit, after: fixCommit, fetcher: catalog() }), {
    release: true, version: "0.4.5", previous: "0.4.5", tag: "v0.4.5", created: true,
    reason: `Created and pushed annotated tag v0.4.5 at ${versionCommit}.`,
  });
  assert.equal(git(cwd, "rev-parse", "v0.4.5^{commit}"), versionCommit);
  assert.equal(git(remote, "rev-parse", "v0.4.5^{commit}"), versionCommit);
  assert.notEqual(fixCommit, versionCommit);
});

test("published targets, newer npm latest and registry faults stop auto release", async t => {
  const { cwd } = await repo(t);
  const before = git(cwd, "rev-parse", "HEAD");
  const after = await bumpVersion(cwd, "0.4.5");
  assert.deepEqual(await autoReleaseState({ cwd, before, after, fetcher: catalog(["0.4.4", "0.4.5"], "0.4.5") }), {
    release: false, version: "0.4.5", previous: "0.4.4", tag: "v0.4.5", tagged: false, published: true,
    reason: "@test/prices@0.4.5 is already published on npm; skipping release.",
  });
  await assert.rejects(autoReleaseState({ cwd, before, after, fetcher: catalog([], "0.4.6") }), /must be newer/);
  for (const status of [401, 403, 429, 500, 503]) {
    await assert.rejects(autoReleaseState({ cwd, before, after, fetcher: async () => new Response(null, { status }) }), /lookup failed/);
  }
  await assert.rejects(autoReleaseState({ cwd, before, after, fetcher: async () => { throw new Error("offline"); } }), /offline/);
});

test("existing tags are reused only at the pushed commit and price releases are left to their workflow", async t => {
  const { cwd } = await repo(t);
  const before = git(cwd, "rev-parse", "HEAD");
  const after = await bumpVersion(cwd, "0.4.5");
  git(cwd, "tag", "-a", "v0.4.5", "-m", "auto-release v0.4.5");
  assert.deepEqual(await autoReleaseState({ cwd, before, after, fetcher: catalog() }), {
    release: true, version: "0.4.5", previous: "0.4.4", tag: "v0.4.5", tagged: true, published: false,
    reason: "Resuming the existing tag v0.4.5 after validation.",
  });

  git(cwd, "tag", "-d", "v0.4.5");
  git(cwd, "tag", "-a", "v0.4.5", "-m", "v0.4.5");
  assert.deepEqual(await autoReleaseState({ cwd, before, after, fetcher: catalog() }), {
    release: true, version: "0.4.5", previous: "0.4.4", tag: "v0.4.5", tagged: false, published: false,
    reason: "Detected 0.4.4 -> 0.4.5; existing tag v0.4.5 will be reused after validation.",
  });

  git(cwd, "tag", "-d", "v0.4.5");
  git(cwd, "tag", "v0.4.5", before);
  await assert.rejects(autoReleaseState({ cwd, before, after, fetcher: catalog() }), /refusing to move it/);

  const price = await repo(t);
  const priceBefore = git(price.cwd, "rev-parse", "HEAD");
  await changePrices(price.cwd);
  git(price.cwd, "add", "src/core/pricing/prices.generated.ts");
  const priceAfter = await bumpVersion(price.cwd, "0.4.5", "chore: update first-party model prices (v0.4.5)");
  git(price.cwd, "tag", "-a", "v0.4.5", "-m", "v0.4.5");
  const never = () => assert.fail("A price release must not query npm");
  assert.deepEqual(await autoReleaseState({ cwd: price.cwd, before: priceBefore, after: priceAfter, fetcher: never }), {
    release: false, version: "0.4.5", previous: "0.4.4", tag: "v0.4.5", tagged: true, automation: "price",
    reason: "v0.4.5 is an automatic price release owned by update-prices.yml; skipping duplicate validation and publication.",
  });
  git(price.cwd, "tag", "-d", "v0.4.5");
  assert.deepEqual(await autoReleaseState({ cwd: price.cwd, before: priceBefore, after: priceAfter, fetcher: never }), {
    release: false, version: "0.4.5", previous: "0.4.4", tag: "v0.4.5", tagged: false, automation: "price",
    reason: "v0.4.5 is an automatic price release owned by update-prices.yml; skipping duplicate validation and publication.",
  });
});

test("auto release pushes one annotated tag and reuses it on reruns", async t => {
  const { cwd, remote } = await repo(t);
  const before = git(cwd, "rev-parse", "HEAD");
  const after = await bumpVersion(cwd, "0.4.5");
  git(cwd, "push", "origin", "main");
  assert.deepEqual(await prepareAutoRelease({ cwd, before, after, fetcher: catalog() }), {
    release: true, version: "0.4.5", previous: "0.4.4", tag: "v0.4.5", created: true,
    reason: `Created and pushed annotated tag v0.4.5 at ${after}.`,
  });
  assert.equal(git(cwd, "cat-file", "-t", "v0.4.5"), "tag");
  assert.equal(git(remote, "rev-parse", "v0.4.5^{commit}"), after);
  assert.deepEqual(await prepareAutoRelease({ cwd, before, after, fetcher: catalog() }), {
    release: true, version: "0.4.5", previous: "0.4.4", tag: "v0.4.5", created: false,
    reason: `Tag v0.4.5 already exists at ${after}; reusing it without moving it.`,
  });
  assert.equal(git(remote, "tag", "--list", "v0.4.5"), "v0.4.5");
});

test("unrelated main commits still release the validated version, but a newer version aborts", async t => {
  const { root, cwd, remote } = await repo(t);
  const before = git(cwd, "rev-parse", "HEAD");
  const after = await bumpVersion(cwd, "0.4.5");
  git(cwd, "push", "origin", "main");
  const other = path.join(root, "other");
  git(root, "clone", "--branch", "main", remote, other);
  git(other, "config", "user.name", "Concurrent test");
  git(other, "config", "user.email", "other@example.invalid");
  git(other, "config", "commit.gpgsign", "false");
  git(other, "config", "core.hooksPath", path.join(root, "no-hooks"));
  await writeFile(path.join(other, "README.md"), "concurrent edit\n");
  git(other, "add", ".");
  git(other, "commit", "-m", "concurrent edit");
  git(other, "push", "origin", "main");
  assert.notEqual(git(remote, "rev-parse", "main"), after);
  assert.deepEqual(await prepareAutoRelease({ cwd, before, after, fetcher: catalog() }), {
    release: true, version: "0.4.5", previous: "0.4.4", tag: "v0.4.5", created: true,
    reason: `Created and pushed annotated tag v0.4.5 at ${after}.`,
  });
  assert.equal(git(remote, "rev-parse", "v0.4.5^{commit}"), after);

  const superseded = await repo(t);
  const supersededBefore = git(superseded.cwd, "rev-parse", "HEAD");
  const supersededAfter = await bumpVersion(superseded.cwd, "0.4.5");
  git(superseded.cwd, "push", "origin", "main");
  const newer = path.join(superseded.root, "newer");
  git(superseded.root, "clone", "--branch", "main", superseded.remote, newer);
  git(newer, "config", "user.name", "Newer version test");
  git(newer, "config", "user.email", "newer@example.invalid");
  git(newer, "config", "commit.gpgsign", "false");
  git(newer, "config", "core.hooksPath", path.join(superseded.root, "no-hooks"));
  await bumpVersion(newer, "0.4.6");
  git(newer, "push", "origin", "main");
  await assert.rejects(prepareAutoRelease({
    cwd: superseded.cwd, before: supersededBefore, after: supersededAfter, fetcher: catalog(),
  }), /origin\/main advanced.*version 0\.4\.6/);
  assert.equal(git(superseded.remote, "tag", "--list", "v0.4.5"), "");

  const second = await repo(t);
  const secondBefore = git(second.cwd, "rev-parse", "HEAD");
  const secondAfter = await bumpVersion(second.cwd, "0.4.5");
  git(second.cwd, "push", "origin", "main");
  git(second.cwd, "tag", "-a", "v0.4.5", "-m", "v0.4.5");
  git(second.cwd, "push", "origin", "refs/tags/v0.4.5");
  git(second.cwd, "tag", "-d", "v0.4.5");
  git(second.cwd, "tag", "-a", "v0.4.5", "-m", "v0.4.5", secondBefore);
  await assert.rejects(prepareAutoRelease({ cwd: second.cwd, before: secondBefore, after: secondAfter, fetcher: catalog() }), /refusing to move it/);

  const recovery = await repo(t);
  const recoveryBefore = git(recovery.cwd, "rev-parse", "HEAD");
  const recoveryAfter = await bumpVersion(recovery.cwd, "0.4.5");
  git(recovery.cwd, "push", "origin", "main");
  await prepareAutoRelease({ cwd: recovery.cwd, before: recoveryBefore, after: recoveryAfter, fetcher: catalog() });
  const later = path.join(recovery.root, "later");
  git(recovery.root, "clone", "--branch", "main", recovery.remote, later);
  git(later, "config", "user.name", "Later test");
  git(later, "config", "user.email", "later@example.invalid");
  git(later, "config", "commit.gpgsign", "false");
  git(later, "config", "core.hooksPath", path.join(recovery.root, "no-hooks"));
  await writeFile(path.join(later, "README.md"), "later main\n");
  git(later, "add", ".");
  git(later, "commit", "-m", "later main");
  git(later, "push", "origin", "main");
  assert.deepEqual(await prepareAutoRelease({ cwd: recovery.cwd, before: recoveryBefore, after: recoveryAfter, fetcher: catalog() }), {
    release: true, version: "0.4.5", previous: "0.4.4", tag: "v0.4.5", created: false,
    reason: `Tag v0.4.5 already exists at ${recoveryAfter}; reusing it without moving it.`,
  });
});

test("the auto-release CLI reports its decision to workflow outputs and the job summary", async t => {
  const { root, cwd } = await repo(t);
  const before = git(cwd, "rev-parse", "HEAD");
  const after = await bumpVersion(cwd, "0.4.5");
  const mock = path.join(root, "registry.mjs"), summary = path.join(root, "summary.md"), output = path.join(root, "output");
  await writeFile(mock, `globalThis.fetch = async url => {
  const requested = decodeURIComponent(new URL(url).pathname.split("/").at(-1));
  return requested === "latest" ? Response.json({ version: "0.4.4" }) : new Response(null, { status: 404 });
};\n`);
  const stdout = execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release.mjs"), "auto-release-state"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, BEFORE_SHA: before, AFTER_SHA: after, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output },
  });
  assert.match(stdout, /^release=true\nversion=0\.4\.5\nprevious=0\.4\.4\ntag=v0\.4\.5\ntagged=false\npublished=false\nreason=/);
  assert.equal(await readFile(output, "utf8"), stdout);
  assert.match(await readFile(summary, "utf8"), /Detected 0\.4\.4 -> 0\.4\.5/);

  const recovered = execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release.mjs"), "auto-release-state"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, RELEASE_MODE: "recover", AFTER_SHA: after, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: path.join(root, "recover-output") },
  });
  assert.match(recovered, /^release=true\nversion=0\.4\.5\nprevious=0\.4\.5\ntag=v0\.4\.5\ntagged=false\npublished=false\nresumed=true\nreason=Version 0\.4\.5 is unchanged/);

  assert.throws(() => execFileSync(process.execPath, ["--import", mock, path.resolve("scripts/release.mjs"), "auto-release-state"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, BEFORE_SHA: "f".repeat(40), AFTER_SHA: after, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output },
  }), error => {
    assert.equal(error.status, 1);
    assert.match(error.stderr, /previous commit/);
    return true;
  });
  assert.match(await readFile(summary, "utf8"), /Auto release detection failed: Cannot read a stable package\.json version at previous commit/);
});

test("release workflows configure bot Git identity before creating tags or commits", async () => {
  const identity = [
    "git config user.name 'github-actions[bot]'",
    "git config user.email '41898282+github-actions[bot]@users.noreply.github.com'",
  ];
  const workflow = await readFile(path.resolve(".github/workflows/auto-release.yml"), "utf8");
  const tagStep = workflow.indexOf("prepare-auto-release");
  assert.ok(tagStep > 0);
  for (const line of identity) {
    const configured = workflow.indexOf(line);
    assert.ok(configured >= 0 && configured < tagStep, `${line} must run before prepare-auto-release`);
  }
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /RELEASE_MODE: \$\{\{ github\.event_name == 'workflow_dispatch' && 'recover' \|\| 'push' \}\}/);

  const prices = await readFile(path.resolve(".github/workflows/update-prices.yml"), "utf8");
  const priceStep = prices.indexOf("prepare-price");
  assert.ok(priceStep > 0);
  for (const line of identity) {
    const configured = prices.indexOf(line);
    assert.ok(configured >= 0 && configured < priceStep, `${line} must run before prepare-price`);
  }
});

test("publication verification waits beyond the old two-minute window for registry visibility", async t => {
  const { cwd } = await repo(t);
  const clock = pollingClock();
  let requests = 0;
  const fetcher = async url => {
    requests++;
    return clock.elapsed < 180_000 ? new Response(null, { status: 404 }) : catalog()(url);
  };
  await verifyPublished({ cwd, fetcher, ...clock });
  assert.equal(clock.elapsed, 180_000);
  assert.deepEqual(clock.delays, Array(18).fill(10_000));
  assert.equal(requests, 20); // Nineteen version lookups, then latest.
  assert.match(clock.messages[0], /Waiting up to 600s/);
  assert.ok(clock.messages.some(message => /not visible on npm yet/.test(message)));
});

test("publication verification separately waits for latest and reports its current version", async t => {
  const { cwd } = await repo(t);
  const clock = pollingClock();
  const fetcher = url => catalog(["0.4.4"], clock.elapsed < 240_000 ? "0.4.3" : "0.4.4")(url);
  await verifyPublished({ cwd, fetcher, ...clock });
  assert.equal(clock.elapsed, 240_000);
  assert.deepEqual(clock.delays, Array(24).fill(10_000));
  assert.ok(clock.messages.some(message => /currently 0.4.3; target version is visible/.test(message)));
  assert.ok(clock.messages.some(message => /230\/600s/.test(message)));
});

test("already published verification does not query or modify a newer latest", async t => {
  const { cwd } = await repo(t);
  const clock = pollingClock();
  const fetcher = url => {
    assert.notEqual(decodeURIComponent(new URL(url).pathname.split("/").at(-1)), "latest");
    return catalog(["0.4.4"], "0.5.0")(url);
  };
  await verifyPublished({ cwd, fetcher, expectLatest: false, ...clock });
  assert.equal(clock.elapsed, 0);
  assert.deepEqual(clock.delays, []);
});

test("publication verification recovers from transient registry errors without calling them missing", async t => {
  const { cwd } = await repo(t);
  const clock = pollingClock();
  const failures = [
    new Response(null, { status: 503 }),
    new Response(null, { status: 429 }),
    new Error("offline"),
    Response.json({}),
    Response.json({ version: "0.4.5" }),
  ];
  const fetcher = url => {
    const failure = failures.shift();
    if (failure instanceof Error) throw failure;
    return failure ?? catalog()(url);
  };
  await verifyPublished({ cwd, fetcher, ...clock });
  assert.equal(clock.elapsed, 50_000);
  for (const reason of [/HTTP 503/, /HTTP 429/, /offline/, /stable npm version/, /Unexpected npm version/]) {
    assert.ok(clock.messages.some(message => reason.test(message)));
  }
  assert.ok(clock.messages.every(message => !/not visible/.test(message)));
});

test("verification timeout preserves the last observation and never turns registry faults into success", async t => {
  const { cwd } = await repo(t);
  const failures = [
    [catalog([]), /not visible/],
    [catalog(["0.4.4"], "0.4.3"), /latest does not point.*currently 0.4.3/],
    ...[401, 403, 429, 500, 503].map(status => [async () => new Response(null, { status }), new RegExp(`HTTP ${status}`)]),
    [async () => { throw new Error("offline"); }, /offline/],
    [async () => Response.json({}), /stable npm version/],
    [async () => Response.json({ version: "0.4.5" }), /Unexpected npm version/],
    [async () => new Response("not JSON"), /JSON/],
  ];
  for (const [fetcher, reason] of failures) {
    const clock = pollingClock();
    await assert.rejects(verifyPublished({ cwd, fetcher, timeoutMs: 25_000, ...clock }), error => {
      assert.match(error.message, /npm registry verification timed out after 25s/);
      assert.match(error.message, /does not prove npm publish failed/);
      assert.match(error.message, /rerun the same tag without bumping the version/);
      assert.match(error.message, reason);
      assert.match(error.cause.message, reason);
      return true;
    });
    assert.equal(clock.elapsed, 25_000);
    assert.deepEqual(clock.delays, [10_000, 10_000, 5_000]);
    assert.equal(clock.messages.length, 4); // Initial budget and three failed polls.
  }
});

test("version lookups, latest lookups and sleeps share a single total deadline", async t => {
  const { cwd } = await repo(t);
  const clock = pollingClock(), timeouts = [], versions = [];
  t.mock.method(AbortSignal, "timeout", milliseconds => {
    timeouts.push(milliseconds);
    return new AbortController().signal;
  });
  const fetcher = async url => {
    versions.push(decodeURIComponent(new URL(url).pathname.split("/").at(-1)));
    clock.elapsed += [12_000, 5_000, 8_000][versions.length - 1];
    return versions.length === 1 ? new Response(null, { status: 404 }) : catalog(["0.4.4"], "0.4.3")(url);
  };
  await assert.rejects(verifyPublished({ cwd, fetcher, timeoutMs: 35_000, ...clock }), /verification timed out.*latest does not point/);
  assert.deepEqual(versions, ["0.4.4", "0.4.4", "latest"]);
  assert.deepEqual(timeouts, [30_000, 13_000, 8_000]);
  assert.deepEqual(clock.delays, [10_000]);
  assert.equal(clock.elapsed, 35_000);
});

test("verification never starts a latest lookup after the total deadline", async t => {
  const { cwd } = await repo(t);
  const clock = pollingClock(), versions = [];
  const fetcher = async url => {
    versions.push(decodeURIComponent(new URL(url).pathname.split("/").at(-1)));
    clock.elapsed += 10_000;
    return catalog()(url);
  };
  await assert.rejects(verifyPublished({ cwd, fetcher, timeoutMs: 10_000, ...clock }), /deadline reached before looking up @test\/prices@latest/i);
  assert.deepEqual(versions, ["0.4.4"]);
  assert.deepEqual(clock.delays, []);
});

test("a lookup completing after the deadline cannot produce a verification success", async t => {
  const { cwd } = await repo(t);
  const clock = pollingClock();
  const fetcher = async url => {
    clock.elapsed += 10_001;
    return catalog()(url);
  };
  await assert.rejects(verifyPublished({ cwd, fetcher, expectLatest: false, timeoutMs: 10_000, ...clock }), /deadline reached during the registry lookup/i);
  assert.deepEqual(clock.delays, []);
});

test("a stalled registry request is aborted within the remaining verification budget", { timeout: 2_000 }, async t => {
  const { cwd } = await repo(t);
  let signal;
  // AbortSignal.timeout uses an unref'ed timer; keep the mocked request alive until it aborts.
  const keepAlive = setTimeout(() => {}, 2_000);
  t.after(() => clearTimeout(keepAlive));
  const fetcher = (_, options) => new Promise((resolve, reject) => {
    signal = options.signal;
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  await assert.rejects(verifyPublished({ cwd, fetcher, timeoutMs: 30, log: () => {} }), error => {
    assert.match(error.message, /verification timed out/);
    assert.equal(error.cause.name, "TimeoutError");
    return true;
  });
  assert.equal(signal.aborted, true);
});

test("verification rejects invalid duration configuration before contacting npm", async () => {
  const fetcher = () => assert.fail("Invalid configuration must never query npm");
  for (const field of ["timeoutMs", "intervalMs"]) {
    for (const value of [0, -1, 0.5, NaN, Infinity, 2_147_483_648, "10000", null]) {
      await assert.rejects(verifyPublished({ fetcher, [field]: value }), new RegExp(`${field} must be an integer`));
    }
  }
});

test("the verification CLI validates settings and summarizes visibility timeouts and successes", async t => {
  const { root, cwd } = await repo(t);
  const script = path.resolve("scripts/release.mjs"), summary = path.join(root, "summary.md");
  for (const field of ["NPM_VERIFY_TIMEOUT_MS", "NPM_VERIFY_INTERVAL_MS"]) {
    assert.throws(() => execFileSync(process.execPath, [script, "verify-published"], {
      cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NPM_VERIFY_TIMEOUT_MS: "600000", NPM_VERIFY_INTERVAL_MS: "10000", [field]: "invalid", GITHUB_STEP_SUMMARY: summary },
    }), error => {
      assert.equal(error.status, 1);
      assert.match(error.stderr, /must be an integer/);
      return true;
    });
  }
  const text = await readFile(summary, "utf8");
  assert.match(text, /npm registry verification failed: timeoutMs must be an integer/);
  assert.match(text, /npm registry verification failed: intervalMs must be an integer/);
  assert.doesNotMatch(text, /Verified/);

  // Preload a local mock so CLI coverage never contacts or writes to the real npm registry.
  const mock = path.join(root, "registry.mjs"), args = ["--import", mock, script, "verify-published"];
  const env = { ...process.env, EXPECT_LATEST: "true", NPM_VERIFY_TIMEOUT_MS: "25", NPM_VERIFY_INTERVAL_MS: "10", GITHUB_STEP_SUMMARY: summary };
  await writeFile(mock, "globalThis.fetch = async () => new Response(null, { status: 404 });\n");
  assert.throws(() => execFileSync(process.execPath, args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), error => {
    assert.equal(error.status, 1);
    assert.match(error.stdout, /Waiting up to 0.025s/);
    assert.match(error.stderr, /verification timed out.*not visible/);
    return true;
  });
  const failureSummary = await readFile(summary, "utf8");
  assert.match(failureSummary, /verification timed out after 0.025s/);
  assert.match(failureSummary, /rerun the same tag without bumping the version/);
  assert.doesNotMatch(failureSummary, /Verified/);

  await writeFile(mock, 'globalThis.fetch = async () => Response.json({ version: "0.4.4" });\n');
  const stdout = execFileSync(process.execPath, args, {
    cwd, env: { ...env, NPM_VERIFY_TIMEOUT_MS: "1000" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  assert.match(stdout, /Waiting up to 1s/);
  assert.match(stdout, /Verified @test\/prices@0.4.4 on npm \(latest\)/);
  assert.match(await readFile(summary, "utf8"), /Verified @test\/prices@0.4.4 on npm \(latest\)/);
});
