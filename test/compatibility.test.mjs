import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FIXED_OPENCODE_VERSIONS,
  assertInstalledVersion,
  compareVersions,
  fetchHostMetadata,
  fullCompatibilityMatrix,
  latestCompatibilityMatrix,
  parseInstalledVersion,
  requiredSmokeJobNames,
  selectLatestStable,
  stableVersions,
} from "../scripts/compatibility.mjs";

const published = [
  "2.0.9", "2.0.10", "2.0.28", "2.0.32", "2.1.0", "2.1.4", "2.2.0", "2.2.7",
  "2.3.0", "2.3.2", "2.4.0", "2.4.1", "2.4.2", "2.4.3", "2.5.0-beta.1",
];

test("stable versions sort numerically, drop prereleases and duplicates", () => {
  assert.deepEqual(stableVersions(["2.0.10", "2.0.9", "2.0.10", "2.0.0-beta.1", "2.0", "02.0.1", "2.0.1"]),
    ["2.0.1", "2.0.9", "2.0.10"]);
  assert.equal(compareVersions("2.10.0", "2.9.9"), 1);
  assert.deepEqual(selectLatestStable(published, 3), ["2.4.1", "2.4.2", "2.4.3"]);
});

test("the fixed matrix gates releases on hosts that load installed TSX", () => {
  assert.deepEqual(FIXED_OPENCODE_VERSIONS, ["2.5.0", "2.5.1", "2.6.4"]);
  assert.deepEqual(requiredSmokeJobNames(), ["smoke (2.5.0)", "smoke (2.5.1)", "smoke (2.6.4)"]);
});

test("the full matrix combines fixed hosts and newer stable hosts without duplicates", () => {
  const matrix = fullCompatibilityMatrix({ published: [...published, ...FIXED_OPENCODE_VERSIONS, "2.5.2", "2.6.0"], latest: "2.6.4" });
  assert.deepEqual(matrix.fixed, FIXED_OPENCODE_VERSIONS);
  assert.deepEqual(matrix.latest, ["2.5.2", "2.6.0", "2.6.4"]);
  assert.deepEqual(matrix.include.map(entry => entry.opencode), [...FIXED_OPENCODE_VERSIONS, "2.5.2", "2.6.0"]);
  assert.deepEqual(matrix.include.map(entry => entry.channel), ["fixed", "fixed", "fixed", "latest", "latest"]);
});

test("latest hosts include a supported npm latest tag outside the newest three", () => {
  const matrix = latestCompatibilityMatrix({ published: ["2.5.1", "2.5.2", "2.5.3"], latest: "2.5.0" });
  assert.deepEqual(matrix.latest, ["2.5.0", "2.5.1", "2.5.2", "2.5.3"]);
});

test("the latest lane skips unsupported hosts even when fewer than three qualify", () => {
  const matrix = latestCompatibilityMatrix({ published: [...published, "2.5.0", "3.0.0"], latest: "2.3.0" });
  assert.deepEqual(matrix.latest, ["2.5.0"]);
});

test("an unpublished fixed host fails loudly", () => {
  assert.throws(() => fullCompatibilityMatrix({ published: ["2.5.0"], latest: "2.5.0" }),
    /@opencode\/cli-linux-x64@2\.5\.1 is not published on npm/);
});

test("installed host output must match the requested stable version", () => {
  assert.equal(parseInstalledVersion("opencode v2.2.7\n"), "2.2.7");
  assert.equal(assertInstalledVersion("2.2.7", "opencode v2.2.7"), "2.2.7");
  assert.throws(() => assertInstalledVersion("2.2.7", "opencode v2.3.0"), /expected 2\.2\.7/);
  assert.throws(() => assertInstalledVersion("2.2.7", "2.2.7"), /must report a stable version/);
  assert.throws(() => assertInstalledVersion("2.2.7", "opencode v2.2.7-beta.1"), /must report a stable version/);
});

test("registry metadata is retried and prerelease versions are excluded", async () => {
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    if (calls === 1) return { ok: false, status: 503 };
    return {
      ok: true,
      json: async () => ({
        versions: { "2.0.28": {}, "2.3.0": {}, "2.4.3": {}, "2.5.0-beta.1": {} },
        "dist-tags": { latest: "2.4.3" },
      }),
    };
  };
  assert.deepEqual(await fetchHostMetadata({ fetcher, retryDelayMs: 0 }), {
    versions: ["2.0.28", "2.3.0", "2.4.3", "2.5.0-beta.1"],
    latest: "2.4.3",
  });
  assert.equal(calls, 2);
});
