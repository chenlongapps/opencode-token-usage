import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Hosts that must always pass before a release is allowed. The minimum host and
// the host matching the pinned SDK stay explicit; the remaining entries are the
// last stable release of every historical minor line between the two.
// npm @opencode/cli-linux-x64 published 2.0.14–2.0.32, 2.1.0–2.1.4,
// 2.2.0–2.2.7, 2.3.0–2.3.2 and 2.4.0–2.4.3 when this matrix was introduced.
export const HOST_NPM_PACKAGE = "@opencode/cli-linux-x64";
export const MINIMUM_HOST_VERSION = "2.0.28";
export const SDK_HOST_VERSION = "2.3.0";
export const FIXED_OPENCODE_VERSIONS = Object.freeze([
  MINIMUM_HOST_VERSION,
  "2.1.4",
  "2.2.7",
  SDK_HOST_VERSION,
]);
export const LATEST_STABLE_COUNT = 3;

const stableVersionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const installedVersionPattern = /^opencode v((0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*))$/;

export function compareVersions(left, right) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

export function stableVersions(versions) {
  const unique = new Set();
  for (const value of versions ?? []) {
    const version = String(value);
    if (stableVersionPattern.test(version)) unique.add(version);
  }
  return [...unique].sort(compareVersions);
}

export function selectLatestStable(versions, count = LATEST_STABLE_COUNT) {
  assert.ok(Number.isInteger(count) && count > 0, "Latest stable count must be a positive integer");
  return stableVersions(versions).slice(-count);
}

export function latestCompatibilityMatrix({ published, latest, count = LATEST_STABLE_COUNT }) {
  const versions = selectLatestStable(published, count);
  if (latest && stableVersionPattern.test(latest) && !versions.includes(latest)) versions.push(latest);
  return {
    include: stableVersions(versions).map(version => ({ opencode: version, channel: "latest" })),
    latest: stableVersions(versions),
  };
}

export function fixedCompatibilityMatrix(fixed = FIXED_OPENCODE_VERSIONS) {
  const versions = stableVersions(fixed);
  assert.equal(versions.length, fixed.length, "Fixed OpenCode versions must be unique stable versions");
  return {
    include: versions.map(version => ({ opencode: version, channel: "fixed" })),
    fixed: versions,
  };
}

export function fullCompatibilityMatrix({ published, latest, fixed = FIXED_OPENCODE_VERSIONS, count = LATEST_STABLE_COUNT }) {
  const stable = stableVersions(published);
  for (const version of fixed) {
    assert.ok(stable.includes(version), `${HOST_NPM_PACKAGE}@${version} is not published on npm; update the fixed compatibility hosts`);
  }
  const fixedMatrix = fixedCompatibilityMatrix(fixed);
  const latestMatrix = latestCompatibilityMatrix({ published: stable, latest, count });
  const fixedVersions = new Set(fixedMatrix.fixed);
  const latestEntries = latestMatrix.include.filter(entry => !fixedVersions.has(entry.opencode));
  return {
    include: [...fixedMatrix.include, ...latestEntries],
    fixed: fixedMatrix.fixed,
    latest: latestMatrix.latest,
  };
}

export function requiredSmokeJobNames(fixed = FIXED_OPENCODE_VERSIONS) {
  return fixed.map(version => `smoke (${version})`);
}

export function parseInstalledVersion(output) {
  return installedVersionPattern.exec(String(output ?? "").trim())?.[1];
}

export function assertInstalledVersion(requested, output) {
  const installed = parseInstalledVersion(output);
  assert.ok(installed, `opencode --version must report a stable version; found ${JSON.stringify(String(output ?? "").trim())}`);
  assert.equal(installed, requested, `npm installed OpenCode ${installed}, expected ${requested}`);
  return installed;
}

export async function fetchHostMetadata({
  fetcher = globalThis.fetch,
  packageName = HOST_NPM_PACKAGE,
  attempts = 3,
  retryDelayMs = 1_000,
} = {}) {
  const registryUrl = `https://registry.npmjs.org/${packageName.replace("/", "%2F")}`;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetcher(registryUrl, {
        headers: { accept: "application/vnd.npm.install-v1+json" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`npm registry returned HTTP ${response.status} for ${packageName}`);
      const metadata = await response.json();
      if (metadata === null || typeof metadata !== "object" || metadata.versions === null ||
          typeof metadata.versions !== "object" || Array.isArray(metadata.versions)) {
        throw new Error(`npm registry returned invalid metadata for ${packageName}`);
      }
      return { versions: Object.keys(metadata.versions), latest: metadata["dist-tags"]?.latest };
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, retryDelayMs * attempt));
    }
  }
  throw new Error(`Unable to read ${packageName} from npm: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

async function setOutputs(values) {
  const entries = Object.entries(values).map(([name, value]) => `${name}=${String(value).replace(/\r?\n/g, " ")}\n`).join("");
  if (!process.env.GITHUB_OUTPUT) {
    process.stdout.write(entries);
    return;
  }
  await appendFile(process.env.GITHUB_OUTPUT, entries);
}

async function readInstalledVersion(directory) {
  try {
    return await readFile(path.join(directory, "installed-version.txt"), "utf8");
  } catch {
    return "";
  }
}

async function matrixCommand() {
  let metadata;
  try {
    metadata = await fetchHostMetadata();
  } catch (error) {
    if (process.env.ALLOW_FIXED_FALLBACK !== "true") throw error;
    console.warn(`WARNING: ${error.message}. Running the fixed compatibility hosts without the latest-version lane.`);
    const matrix = fixedCompatibilityMatrix();
    return setOutputs({
      matrix: JSON.stringify({ include: matrix.include }),
      fixed: JSON.stringify(matrix.fixed),
      latest: "[]",
      resolution_error: error.message,
    });
  }
  const matrix = fullCompatibilityMatrix({ published: metadata.versions, latest: metadata.latest });
  console.log(`Resolved fixed OpenCode hosts: ${matrix.fixed.join(", ")}`);
  console.log(`Resolved latest stable OpenCode hosts: ${matrix.latest.join(", ")}`);
  return setOutputs({
    matrix: JSON.stringify({ include: matrix.include }),
    fixed: JSON.stringify(matrix.fixed),
    latest: JSON.stringify(matrix.latest),
    resolution_error: "",
  });
}

async function latestCommand() {
  const metadata = await fetchHostMetadata();
  const matrix = latestCompatibilityMatrix({ published: metadata.versions, latest: metadata.latest });
  console.log(`Resolved latest stable OpenCode hosts: ${matrix.latest.join(", ")}`);
  return setOutputs({
    matrix: JSON.stringify({ include: matrix.include }),
    latest: JSON.stringify(matrix.latest),
  });
}

async function checkInstalledCommand() {
  const requested = process.env.REQUESTED_VERSION;
  assert.ok(requested, "REQUESTED_VERSION is required");
  const output = await readInstalledVersion(process.env.DIAGNOSTICS_DIR ?? "");
  const installed = assertInstalledVersion(requested, output);
  console.log(`Installed OpenCode ${installed} for requested host ${requested}.`);
}

async function recordCommand() {
  const requested = process.env.REQUESTED_VERSION;
  assert.ok(requested, "REQUESTED_VERSION is required");
  assert.ok(["fixed", "latest"].includes(process.env.CHANNEL), "CHANNEL must be fixed or latest");
  const channel = process.env.CHANNEL;
  const smokeOutcome = process.env.SMOKE_OUTCOME || "unknown";
  const diagnostics = process.env.DIAGNOSTICS_DIR ?? "";
  const installedOutput = await readInstalledVersion(diagnostics);
  const installed = parseInstalledVersion(installedOutput) ?? null;
  const status = {
    requested,
    channel,
    installed,
    installedOutput: installedOutput.trim(),
    outcome: smokeOutcome === "success" && installed === requested ? "success" : "failure",
    smokeOutcome,
    runId: process.env.GITHUB_RUN_ID ?? "",
    attempt: process.env.GITHUB_RUN_ATTEMPT ?? "",
    sha: process.env.GITHUB_SHA ?? "",
    diagnostics,
  };
  const statusDirectory = process.env.STATUS_DIR;
  assert.ok(statusDirectory, "STATUS_DIR is required");
  await mkdir(statusDirectory, { recursive: true });
  await writeFile(path.join(statusDirectory, "status.json"), JSON.stringify(status, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const result = status.outcome === "success" ? "passed" : "FAILED";
    await appendFile(process.env.GITHUB_STEP_SUMMARY,
      `### OpenCode ${requested} (${channel})\n\n- Installed host: \`${installed ?? "unknown"}\`\n- Result: **${result}** (smoke: \`${smokeOutcome}\`)\n\n`);
  }
  if (status.outcome !== "success") {
    console.log(`::warning title=OpenCode ${requested} compatibility::${channel} compatibility ${status.outcome}; requested ${requested}, installed ${installed ?? "unknown"}, smoke ${smokeOutcome}.`);
  }
}

async function readStatuses(directory) {
  const statuses = [];
  async function walk(current) {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".json")) {
        try {
          const value = JSON.parse(await readFile(fullPath, "utf8"));
          if (value && typeof value.requested === "string" && typeof value.outcome === "string") statuses.push(value);
        } catch {
          // A malformed status file is reported as a missing result below.
        }
      }
    }
  }
  await walk(directory);
  return statuses;
}

function statusDetails(status) {
  if (!status) return "No status artifact or job did not start";
  if (status.outcome === "success") return `installed ${status.installed}`;
  if (status.smokeOutcome !== "success") return `smoke ${status.smokeOutcome ?? "unknown"}`;
  return `installed ${status.installed ?? "unknown"}, expected ${status.requested}`;
}

async function reportCommand() {
  const matrix = JSON.parse(process.env.MATRIX_JSON ?? "{\"include\":[]}");
  const statusDirectory = process.env.STATUS_DIR ?? "";
  const statuses = await readStatuses(statusDirectory);
  const byVersion = new Map();
  for (const status of statuses) {
    const current = byVersion.get(status.requested);
    // A re-run may execute only part of the matrix. Prefer the newest attempt
    // for each host so an older successful leg is not reported as missing.
    if (!current || Number(status.attempt || 0) > Number(current.attempt || 0)) {
      byVersion.set(status.requested, status);
    }
  }
  const rows = matrix.include.map(entry => {
    const status = byVersion.get(entry.opencode);
    return {
      version: entry.opencode,
      channel: entry.channel,
      installed: status?.installed ?? "unknown",
      outcome: status?.outcome ?? "missing",
      details: statusDetails(status),
    };
  });
  const latestFailures = rows.filter(row => row.channel !== "fixed" && row.outcome !== "success");
  const fixedFailures = rows.filter(row => row.channel === "fixed" && row.outcome !== "success");
  const resolutionError = process.env.RESOLUTION_ERROR ?? "";
  const report = [
    "## OpenCode compatibility",
    "",
    "| Host | Lane | Installed | Result | Details |",
    "| --- | --- | --- | --- | --- |",
    ...rows.map(row => `| ${row.version} | ${row.channel} | ${row.installed} | ${row.outcome} | ${row.details} |`),
    "",
  ];
  if (resolutionError) report.push(`Latest-version resolution failed: ${resolutionError}`, "");
  if (fixedFailures.length) report.push(`Fixed hosts that failed: ${fixedFailures.map(row => row.version).join(", ")}.`, "");
  if (latestFailures.length) {
    report.push(`Latest hosts that failed: ${latestFailures.map(row => row.version).join(", ")}.`,
      "This lane does not block npm publication; investigate the compatibility regression.", "");
  }
  const markdown = report.join("\n");
  console.log(markdown);
  if (process.env.REPORT_PATH) {
    await mkdir(path.dirname(process.env.REPORT_PATH), { recursive: true });
    await writeFile(process.env.REPORT_PATH, markdown);
  }
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  if (resolutionError) {
    console.log(`::warning title=OpenCode latest resolution::${resolutionError}`);
  }
  for (const failure of latestFailures) {
    console.log(`::error title=OpenCode ${failure.version} latest compatibility::Latest stable host ${failure.version} failed: ${failure.details}. This does not block publication.`);
  }
  await setOutputs({
    latest_failures: JSON.stringify(latestFailures),
    fixed_failures: JSON.stringify(fixedFailures),
  });
}

function openIssue(title, body) {
  const repository = process.env.GITHUB_REPOSITORY;
  if (!repository) return false;
  try {
    const existing = JSON.parse(execFileSync("gh", [
      "issue", "list", "--repo", repository, "--state", "open", "--search", `${title} in:title`, "--json", "number,title",
    ], { encoding: "utf8" }));
    if (existing.some(issue => issue.title === title)) {
      console.log(`Compatibility alert already tracked: ${title}`);
      return true;
    }
    execFileSync("gh", ["issue", "create", "--repo", repository, "--title", title, "--body", body], { stdio: "inherit" });
    return true;
  } catch (error) {
    console.warn(`WARNING: Could not create a compatibility alert issue: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

async function alertCommand() {
  const failures = JSON.parse(process.env.LATEST_FAILURES ?? "[]");
  if (!failures.length) return;
  const runUrl = process.env.RUN_URL ? `\n\nWorkflow run: ${process.env.RUN_URL}` : "";
  for (const failure of failures) {
    const title = `OpenCode ${failure.version} latest compatibility failure`;
    const body = [
      `The latest-stable OpenCode host \`${failure.version}\` failed the packaged compatibility suite.`,
      "",
      `- Installed host: \`${failure.installed}\``,
      `- Result: \`${failure.outcome}\` (${failure.details})`,
      "- This lane is intentionally isolated from the npm publish gate; fixed compatibility hosts still gate releases.",
      runUrl,
    ].join("\n");
    openIssue(title, body);
  }
}

async function main() {
  const command = process.argv[2];
  switch (command) {
    case "matrix": return matrixCommand();
    case "latest": return latestCommand();
    case "check-installed": return checkInstalledCommand();
    case "record": return recordCommand();
    case "report": return reportCommand();
    case "alert": return alertCommand();
    default: throw new Error("Expected matrix, latest, check-installed, record, report, or alert");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
