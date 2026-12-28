import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, writeFile, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { OpenCode } from "@opencode/client";
import xterm from "@xterm/headless";
import { checkOpenCodeVersion, resolveOpenCodeBinary, verifiedOpenCodeVersions } from "./smoke-runtime.mjs";
import { concentratedText, respond as respondResponses } from "../test/fixtures/responses.mjs";

const repo = fileURLToPath(new URL("..", import.meta.url));
// The smoke tooling always runs from the trusted CI checkout. The plugin under
// test may be a historical commit checked out at another path, so only package
// metadata and the expected package contents follow SMOKE_SOURCE.
const sourceRoot = path.resolve(process.env.SMOKE_SOURCE ?? repo);
const performanceOnly = process.argv.includes("--performance-only");
// OpenCode 2.4 renamed the session picker title. Assert the picker behavior,
// not one host label, so the same suite can compare both host generations.
const sessionPicker = /(?:Sessions for project|Search sessions in project)/;
const opencode = resolveOpenCodeBinary(process.env);
const work = await mkdtemp(path.join(tmpdir(), "token-usage-smoke-"));
const project = path.join(work, "project");
const installation = path.join(work, "installation");
const provider = path.join(installation, "provider");
for (const directory of [project, installation, provider]) await mkdir(directory);
const env = {
  ...process.env,
  XDG_DATA_HOME: path.join(work, "data"), XDG_CONFIG_HOME: path.join(work, "config"),
  XDG_STATE_HOME: path.join(work, "state"), XDG_CACHE_HOME: path.join(work, "cache"),
  TERM: "xterm-256color", COLORTERM: "truecolor",
  // The baseline uses tabs.enabled; current OpenCode still supports this spelling.
  OPENCODE_CLI_CONFIG_CONTENT: JSON.stringify({ session: { sidebar: "auto", tps: true }, tabs: { enabled: false }, animations: false }),
};
delete env.OPENCODE_CONFIG;
delete env.OPENCODE_CONFIG_CONTENT;
const npmEnv = { ...process.env };
if (!npmEnv.npm_config_cache && !npmEnv.NPM_CONFIG_CACHE) npmEnv.npm_config_cache = path.join(work, "npm-cache");
console.log(`Smoke artifacts: ${work}`);
const opencodeVersion = execFileSync(opencode, ["--version"], { env, encoding: "utf8" }).trim();
const host = checkOpenCodeVersion(opencodeVersion);
console.log(`Smoke OpenCode: ${opencodeVersion} (${opencode})`);
if (!host.verified) console.warn(`WARNING: OpenCode ${host.version} has not been verified with the current SDK; running compatibility checks. Verified hosts: ${verifiedOpenCodeVersions.join(", ")}`);
const manifest = JSON.parse(await readFile(path.join(sourceRoot, "package.json"), "utf8"));
const packageName = manifest.name;

const tarball = process.env.SMOKE_PACKAGE
  ? path.resolve(process.env.SMOKE_PACKAGE)
  : path.join(work, JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", work], { cwd: sourceRoot, encoding: "utf8", env: npmEnv }))[0].filename);
const files = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" }).trim().split("\n")
  .filter(file => !file.endsWith("/")).map(file => file.replace(/^package\//, ""));
const packageFile = path.basename(tarball);
const packed = JSON.parse(execFileSync("tar", ["-xOzf", tarball, "package/package.json"], { encoding: "utf8" }));
assert.equal(packed.name, packageName);
assert.equal(packed.version, manifest.version);
assert.deepEqual(packed.exports, manifest.exports);
// Historical dispatches can point at a prepared package in a separate checkout.
// Resolve those modules from the archived entry instead of building anything here.
const entry = packed.exports["."]?.import ?? packed.exports["."];
const historical = sourceRoot !== path.resolve(repo) && manifest.scripts?.prepack && entry !== "./src/index.ts";
const moduleRoot = historical ? path.posix.dirname(entry) : "src";
const extension = path.posix.extname(entry);
const expectedModules = (await readdir(path.join(sourceRoot, "src"), { recursive: true }))
  .filter(file => /\.tsx?$/.test(file) && !file.endsWith(".d.ts"))
  .map(file => `src/${file.split(path.sep).join("/")}`);
if (!historical) {
  for (const hook of ["prepack", "prepare", "preinstall", "install", "postinstall"]) {
    assert.equal(packed.scripts?.[hook], undefined, `unexpected package hook: ${hook}`);
  }
  assert.deepEqual(packed.exports, { ".": "./src/index.ts", "./tui": "./src/tui.tsx" });
  assert.deepEqual(files.sort(), [
    "package.json", "README.md", "README.zh-CN.md", "ROADMAP.md", "LICENSE",
    "docs/pricing.md", "docs/verification.md", ...expectedModules,
  ].sort());
} else {
  const compiled = expectedModules.flatMap(file => {
    const name = path.posix.join(moduleRoot, path.posix.relative("src", file).replace(/\.tsx?$/, ""));
    if (extension === ".js") return [`${name}.js`, `${name}.d.ts`];
    return [name + (file.endsWith(".tsx") ? ".js" : extension)];
  });
  assert.deepEqual(files.filter(file => file.startsWith(`${moduleRoot}/`)).sort(), compiled.sort());
  assert.ok(files.includes("index.js") && files.includes("tui.js") && files.includes("docs/pricing.md"));
  assert.ok(files.every(file => !file.startsWith("test/") && !file.startsWith("node_modules/")));
}
await writeFile(path.join(installation, "package.json"), JSON.stringify({ private: true, type: "module" }));
execFileSync("npm", ["install", tarball, "--no-audit", "--no-fund", "--prefer-offline"], { cwd: installation, env: npmEnv, stdio: "inherit", timeout: 120_000 });
const plugin = path.join(installation, "node_modules", ...packageName.split("/"));
// Node's native type stripping excludes node_modules. Only this test process
// uses tsx. Both OpenCode processes load the installed package themselves.
if (!historical) {
  for (const file of expectedModules) {
    const source = await readFile(path.join(sourceRoot, file));
    assert.ok((await readFile(path.join(plugin, file))).equals(source), `stale or modified ${file}`);
  }
}
if (extension === ".ts") (await import("tsx/esm/api")).register();
const installed = name => import(path.join(plugin, moduleRoot, name + extension));
const { createSource, loadSnapshot, uniqueMessages, viewedMessages } = await installed("services/source");
const { contextUsage, summarize } = await installed("core/usage");
const { formatDuration, formatTps } = await installed("ui/presentation");
const { ContextSourceRpc } = await installed("services/context/context-rpc");
const { historicalPerformance, reasoningVisibility } = await installed("core/performance");
const { PerformanceMonitor } = await installed("services/performance-monitor");
const { prepareRuntime, summarizeRuntime } = await installed("core/runtime");

let childAgent = "general";
const requests = [];
// Keep live checks observable until the TUI has rendered them, rather than racing a fixed delay.
const streamGates = new Map(["SWITCH_SMOKE", "FIRST_SMOKE", "LONG_TTFT_SMOKE", "REASONING_SMOKE", "RUNTIME_INTERRUPT_SMOKE", "CHILD_RUNNING_SMOKE", "TOOL_WAIT_SMOKE", "PARENT_WAIT_SMOKE", "FIRST_TURN_TOOL_SMOKE", "FIRST_TURN_CONTINUE_SMOKE"]
  .map(marker => [marker, { started: false, ...Promise.withResolvers() }]));
const responsesGates = { started: false, textEnded: false, burst: Promise.withResolvers(), finish: Promise.withResolvers() };
const compactionSummary = `## Objective
- Return SMOKE_OK.
## Requirements
- (none)
## Decisions
- Use the local smoke provider.
## Work State
### Completed
- Returned SMOKE_OK.
### Active
- (none)
### Blocked
- (none)
## Next Move
1. Await the next smoke prompt.
## Relevant Files
- (none)
## Important Context
- This is an isolated smoke session.
`;
const mock = createServer(async (request, response) => {
  try {
    let body = "";
    for await (const chunk of request) body += chunk;
    const data = JSON.parse(body);
    requests.push(data);
    if (request.url === "/v1/responses") {
      await respondResponses(response, data, responsesGates);
      return;
    }
    const lastUser = data.messages.findLastIndex(message => message.role === "user");
    const userText = JSON.stringify(data.messages[lastUser]);
    let gate = [...streamGates].find(([marker]) => userText.includes(marker))?.[1];
    const longTtftSmoke = userText.includes("LONG_TTFT_SMOKE");
    const reasoningSmoke = userText.includes("REASONING_SMOKE");
    const compactionSmoke = (userText.includes("## Objective") && userText.includes("## Work State"))
      || userText.includes("required summary template");
    const spawnChild = (userText.includes("SPAWN_SMOKE_CHILD") || userText.includes("FIRST_TURN_TOOL_SMOKE"))
      && !data.messages.slice(lastUser + 1).some(message => message.role === "tool");
    const tool = data.tools?.find(tool => tool.function.name === "subagent");
    const toolCalls = spawnChild && tool ? [{ index: 0, id: "usage-smoke-child", type: "function", function: {
      name: "subagent", arguments: JSON.stringify({ agent: childAgent, description: "Usage smoke child",
        prompt: userText.includes("LONG_TOOL_SMOKE") ? "TOOL_WAIT_SMOKE Return CHILD_DONE." : "Return CHILD_DONE." }),
    } }] : undefined;
    // New hosts do not block the parent on its background child. Hold the
    // parent's continuation at the provider instead, so both remain genuinely
    // active during the lifecycle check; old hosts still wait inside the tool.
    if (userText.includes("LONG_TOOL_SMOKE") && !toolCalls) gate = streamGates.get("PARENT_WAIT_SMOKE");
    // Gated live-rate fixtures must exceed the response-wide 80-byte threshold.
    const content = compactionSmoke ? compactionSummary : toolCalls ? undefined : gate ? "SMOKE_OK ".repeat(10).trim() : "SMOKE_OK";
    const usage = reasoningSmoke ? {
      prompt_tokens: 1200, completion_tokens: 270, total_tokens: 1470,
      prompt_tokens_details: { cached_tokens: 1000, cache_write_tokens: 100 },
      completion_tokens_details: { reasoning_tokens: 200 },
    } : {
      prompt_tokens: 1200, completion_tokens: 70, total_tokens: 1270,
      prompt_tokens_details: { cached_tokens: 1000, cache_write_tokens: 100 },
      completion_tokens_details: { reasoning_tokens: 20 },
    };
    if (data.stream) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (delta, finish_reason = null, reportedUsage) => response.write(`data: ${JSON.stringify({
        id: "chatcmpl-smoke", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: data.model,
        choices: [{ index: 0, delta, finish_reason }], ...(reportedUsage ? { usage: reportedUsage } : {}),
      })}\n\n`);
      chunk({ role: "assistant" });
      await new Promise(resolve => setTimeout(resolve, longTtftSmoke ? 2_000 : reasoningSmoke ? 1_500 : 300));
      const fragmentSize = compactionSmoke ? content.length : gate ? 16 : 4;
      chunk(toolCalls ? { tool_calls: toolCalls } : { content: content.slice(0, fragmentSize) });
      if (content) {
        // Multiple spaced deltas survive host batching and fit inside the live TPS window.
        for (let offset = fragmentSize; offset < content.length; offset += fragmentSize) {
          await new Promise(resolve => setTimeout(resolve, gate ? 300 : 700));
          chunk({ content: content.slice(offset, offset + fragmentSize) });
        }
      }
      if (gate) { gate.started = true; await gate.promise; }
      await new Promise(resolve => setTimeout(resolve, 100));
      chunk({}, toolCalls ? "tool_calls" : "stop", usage);
      response.end("data: [DONE]\n\n");
    } else {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ id: "chatcmpl-smoke", object: "chat.completion", created: 1, model: data.model,
        choices: [{ index: 0, message: { role: "assistant", content: "Smoke session" }, finish_reason: "stop" }], usage }));
    }
  } catch (error) { response.writeHead(500); response.end(String(error)); }
});
await new Promise(resolve => mock.listen(0, "127.0.0.1", resolve));
const mockPort = mock.address().port;
await copyFile(path.join(repo, "test/fixtures/provider.mjs"), path.join(provider, "index.mjs"));
await writeFile(path.join(provider, "package.json"), JSON.stringify({ name: "usage-smoke-provider", type: "module", exports: { ".": "./index.mjs" } }));
await writeFile(path.join(project, "opencode.json"), JSON.stringify({
  model: "usage-test/small",
  plugins: [plugin, { package: provider, options: { baseURL: `http://127.0.0.1:${mockPort}/v1` } }],
}));

const probe = createServer();
await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const server = spawn(opencode, ["serve", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: project, env });
let serverLog = "";
server.stdout.on("data", data => { serverLog += data; });
server.stderr.on("data", data => { serverLog += data; });
const client = OpenCode.make({
  baseUrl: `http://127.0.0.1:${port}`,
  fetch: (url, init) => {
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Basic ${Buffer.from(`opencode:${env.OPENCODE_PASSWORD}`).toString("base64")}`);
    return fetch(url, { ...init, headers });
  },
});
const source = createSource(client);
const streamEvents = [];
const performanceObservers = new Set();
let orphanMonitor;
const eventController = new AbortController();
let eventCapture;
const wait = async (check, label, timeout = 30_000) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { if (await check()) return; } catch { /* Startup and projection may still be pending. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${label}`);
};
const settleChild = async (parentID, childID) => {
  await client.session.wait({ sessionID: childID });
  // Since 2.3, subagent returns immediately and completion is delivered as a
  // synthetic input. The parent's first idle need not be the final idle.
  if (Number(host.version.split(".")[1]) >= 3) {
    await wait(() => requests.some(request => request.messages?.some(message =>
      message.role === "user" && (String(message.content).includes(`<subagent sessionID="${childID}"`) ||
        String(message.content).includes(`<background-result kind="subagent" sessionID="${childID}"`)))),
    "parent consumes the background child's completion notification");
  }
  await client.session.wait({ sessionID: parentID });
};
const scrollToEnd = (tui, check, label) => wait(() => {
  if (check(tui.screen())) return true;
  // Expanded rows and optional RPC data can change the scroll extent after a frame.
  tui.send("\x1b[F");
  return false;
}, label);
const runtimeResults = {};
let nativePerformance;
// Independent oracle: the host's native footer backward scan, once per final turn.
// Before a new session's first idle, its metadata identifies one continuous turn.
// This uses only projected messages, never experimental session execution logs.
const ownRuntime = async (sessionID, endpoints) => {
  const session = await client.session.get({ sessionID });
  let messages = [], cursor;
  do {
    const page = await client.message.list(cursor ? { sessionID, cursor } : { sessionID, order: "asc", limit: 100 });
    messages.push(...page.data);
    cursor = page.cursor.next;
  } while (cursor);
  const retained = messages;
  const legacy = session.time.idle !== undefined && !messages.some(message => message.type === "idle");
  if (session.fork) messages = messages.filter(message => !/_\d+$/.test(message.id));
  const final = new Map();
  let turn = 0;
  for (const [index, message] of messages.entries()) {
    if (message.type === "idle" || (legacy && (message.type === "user" || message.type === "synthetic"))) turn++;
    if (message.type === "assistant" && ((message.finish && !["tool-calls", "unknown"].includes(message.finish)) || message.error || message.retry)) {
      assert.ok(message.time.completed !== undefined, "settled response has a native duration");
      final.set(turn, index);
    }
  }
  let milliseconds = 0;
  for (const index of final.values()) {
    const response = messages[index];
    let input;
    for (let before = index - 1; before >= 0; before--) {
      const message = messages[before];
      if (message.type === "idle") break;
      if (message.type !== "user" && message.type !== "synthetic") continue;
      input = message;
      if (legacy) break;
    }
    const start = input?.time.created ?? response.time.created;
    milliseconds += Math.max(0, response.time.completed - start);
    if (response.time.completed > start) endpoints?.push([start, 1], [response.time.completed, -1]);
  }
  assert.deepEqual(summarizeRuntime(retained, !!session.fork, session.time), { status: "ready", milliseconds });
  runtimeResults[sessionID] = milliseconds;
  return milliseconds;
};
const combinedRuntime = async (...ids) => {
  const endpoints = [];
  for (const id of ids) await ownRuntime(id, endpoints);
  let total = 0, depth = 0, last = 0;
  for (const [time, delta] of endpoints.sort(([a], [b]) => a - b)) {
    if (depth) total += time - last;
    depth += delta;
    last = time;
  }
  return total;
};
const runtimeRow = (screen, milliseconds) => screen.split("\n").some(line => line.includes("Run Time") && line.includes(formatDuration(milliseconds)) && !line.includes("~"));
const tpsRow = (screen, value) => value !== undefined && screen.split("\n")
  .some(line => line.trim().replace(/\s+/g, " ") === `TPS ${value}`);
const liveRuntime = (screen, label = "Run Time") => {
  const lines = screen.split("\n");
  const row = lines.findIndex(line => line.includes(label) && /~((?:\d+h\s*)?(?:\d+m\s*)?\d+(?:\.\d+)?s|\d+ms)/.test(line));
  if (row < 0) return;
  const line = lines[row];
  const value = line.match(/~((?:\d+h\s*)?(?:\d+m\s*)?\d+(?:\.\d+)?s|\d+ms)/)?.[1];
  if (!value) return;
  const units = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000 };
  const milliseconds = [...value.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)]
    .reduce((total, match) => total + Number(match[1]) * units[match[2]], 0);
  return { row, value, milliseconds };
};
const checkLiveRuntime = async (tui, label, baseline, artifact) => {
  let first;
  let stableSince = 0;
  await wait(() => {
    const live = liveRuntime(tui.screen(), label);
    if (!live || live.milliseconds <= baseline) {
      first = undefined;
      stableSince = 0;
      return false;
    }
    if (first?.row !== live.row) {
      first = live;
      stableSince = Date.now();
      return false;
    }
    // Capture only after the row has held its position across several frames;
    // a late appending row otherwise makes the stability assertion flaky.
    if (Date.now() - stableSince < 300) return false;
    first = live;
    return true;
  }, `${artifact} displays a stable elapsed estimate`);
  assert.doesNotMatch(tui.screen().split("\n")[first.row], /Running\./, "live time has no running label");
  await tui.save(`${artifact}-start`);
  await wait(() => liveRuntime(tui.screen(), label)?.milliseconds >= first.milliseconds + 500, `${artifact} elapsed estimate advances without stream deltas`);
  const advanced = liveRuntime(tui.screen(), label);
  assert.equal(advanced.row, first.row, "live time stays on the same row");
  assert.doesNotMatch(tui.screen().split("\n")[advanced.row], /Running\./, "advancing time has no running label");
  await tui.save(`${artifact}-advanced`);
};
const terminals = [];
const lineNumber = (screen, pattern) => screen.split("\n").findIndex(line => pattern.test(line));
const openTui = (sessionID, size = { cols: 160, rows: 54 }) => {
  const terminal = new xterm.Terminal({ ...size, allowProposedApi: true });
  const process = spawn("python3", [path.join(repo, "scripts/terminal.py"), opencode, "--server", `http://127.0.0.1:${port}`, "--session", sessionID], {
    cwd: project, env: { ...env, USAGE_SMOKE_COLS: String(size.cols), USAGE_SMOKE_ROWS: String(size.rows) },
  });
  const raw = [];
  // PTY chunks may split a UTF-8 glyph. Let xterm's streaming decoder join
  // bytes instead of replacing partial block characters in each chunk.
  process.stdout.on("data", data => { raw.push(data); terminal.write(data); });
  process.stderr.on("data", data => { raw.push(data); });
  terminal.onData(data => { if (!process.stdin.destroyed) process.stdin.write(data); });
  const screen = () => Array.from({ length: terminal.rows }, (_, line) => terminal.buffer.active.getLine(line)?.translateToString(true) ?? "").join("\n");
  const save = async name => {
    await writeFile(path.join(work, `${name}.txt`), screen());
    await writeFile(path.join(work, `${name}.ansi`), Buffer.concat(raw));
  };
  const send = data => process.stdin.write(data);
  const position = text => {
    const lines = Array.from({ length: terminal.rows }, (_, line) => terminal.buffer.active.getLine(line)?.translateToString(true) ?? "");
    const columns = lines.map(line => typeof text === "string" ? line.indexOf(text) : line.search(text));
    const row = columns.findIndex(column => column >= 0);
    if (row < 0) throw new Error(`Could not find text to click: ${text}`);
    return { column: columns[row] + 2, row: row + 1 };
  };
  const click = (text, button = 0) => {
    const { column, row } = position(text);
    send(`\x1b[<${button};${column};${row}M`);
    send(`\x1b[<${button};${column};${row}m`);
  };
  const drag = (text, offset = 4) => {
    const { column, row } = position(text);
    send(`\x1b[<0;${column};${row}M`);
    send(`\x1b[<32;${column + offset};${row}M`);
    send(`\x1b[<0;${column + offset};${row}m`);
  };
  const entry = { process, screen, save, send, click, drag, terminal };
  terminals.push(entry);
  return entry;
};

// Wait for the host to render the selected command instead of assuming a
// fixed input latency; slower hosts otherwise swallow the Enter keystroke.
const openTokenUsage = async (terminal, label) => {
  terminal.send("/token-usage");
  await wait(() => /\/token-usage\s+Token usage/.test(terminal.screen()), `${label} command palette`);
  terminal.send("\r");
};

// A focused lane can verify native timing even if unrelated host UI commands
// change. The full lane remains responsible for dialogs, forks and compaction.
// On OpenCode 2.6 the native footer uses the request span for hidden
// reasoning or an implausibly fast first-token span. This is the host
// oracle, not the plugin's production TPS calculation.
const nativeFooterTps = ({ time, tokens, content }) => {
  const generated = tokens.output + tokens.reasoning;
  const request = Math.max(0, time.streamed - time.created);
  const first = Math.max(0, time.streamed - (time.firstToken ?? time.created));
  const reasoningCharacters = content?.reduce((count, part) =>
    count + (part.type === "reasoning" ? (part.text?.length ?? 0) : 0), 0);
  const usesRequest = Number(host.version.split(".")[1]) >= 6
    && ((reasoningCharacters !== undefined && reasoningCharacters < tokens.reasoning)
      || generated > (first / 1_000) * 3000);
  return generated / ((usesRequest ? request : first) / 1_000);
};

const verifyNativePerformance = async (snapshot, tui, sessionID) => {
  const firstAssistant = viewedMessages(snapshot).find(message => message.type === "assistant");
  if (Number(host.version.split(".")[1]) >= 3) assert.ok(Number.isFinite(firstAssistant.time.firstToken),
    "OpenCode 2.3+ persists native first-token timing through the existing SDK adapter");
  if (firstAssistant.time.firstToken === undefined) {
    assert.ok(!performanceOnly, "the native-performance lane requires a host with first-token timing");
    return;
  }
  const time = firstAssistant.time;
  const ttft = time.firstToken - time.created;
  const generated = firstAssistant.tokens.output + firstAssistant.tokens.reasoning;
  const deliveryTps = generated / ((time.streamed - time.firstToken) / 1_000);
  const requestTps = generated / ((time.streamed - time.created) / 1_000);
  const reasoning = firstAssistant.content ?? [];
  const fullReasoning = reasoning.some(part => part.type === "reasoning" && part.text
    && reasoningVisibility(part.native) === "full");
  const hasReasoningText = reasoning.some(part => part.type === "reasoning" && part.text);
  const hiddenReasoning = !fullReasoning && (hasReasoningText || firstAssistant.tokens.reasoning > 0);
  const tps = hiddenReasoning ? requestTps : deliveryTps;
  const nativeTps = nativeFooterTps(firstAssistant);
  assert.deepEqual(historicalPerformance(uniqueMessages(snapshot)), { tps, ttft },
    "packed history calculation matches the independent native formula");
  const capturedFirst = streamEvents.find(event => event.type === "session.step.first-token" && event.data.assistantMessageID === firstAssistant.id);
  const capturedDelta = streamEvents.find(event => event.type === "session.text.delta" && event.data.assistantMessageID === firstAssistant.id);
  assert.equal(capturedFirst?.created, time.firstToken);
  assert.ok(capturedDelta?.created > time.firstToken, "host's buffered delta arrives after the native first-token marker");
  const replay = new PerformanceMonitor();
  try {
    for (const event of streamEvents) replay.handle(event);
    assert.equal(replay.summary([], [sessionID]).ttft, ttft, "native live event wins over delayed delivery");
  } finally { replay.dispose(); }
  const matchesPerformance = screen => new RegExp(`TTFT\\s+${(ttft / 1_000).toFixed(1).replace(".", "\\.")}s`).test(screen)
    && tpsRow(screen, `${tps.toFixed(1)} tok/s`)
    && screen.includes(`· ${nativeTps.toFixed(1)} tok/s`)
    // The 2.4 native TUI footer no longer renders TTFT; the event and plugin checks still apply.
    && (Number(host.version.split(".")[1]) > 3 || screen.includes(`${formatDuration(ttft)} ttft`));
  await wait(() => matchesPerformance(tui.screen()), "native footer delivery rate and plugin effective rate agree on timing");
  const reopened = openTui(sessionID);
  await wait(() => matchesPerformance(reopened.screen()), "new TUI restores native TTFT from text-only history");
  await reopened.save("05-native-performance-reopened");
  reopened.process.kill("SIGTERM");
  console.log("PASS: native first-token timing agrees with the footer, hidden-reasoning history uses the effective request rate, and reopening restores it");
  return { ttft, tps, deltaDelay: capturedDelta.created - time.firstToken };
};

const verifyConcentratedResponses = async () => {
  const timings = {};
  for (const mode of ["BURST", "DONE"]) {
    const session = await client.session.create({ location: { directory: project }, title: `Responses ${mode}`,
      model: { providerID: "usage-responses-test", id: "responses" } });
    const tui = openTui(session.id);
    await wait(() => /Token Usage/.test(tui.screen()), `${mode} Responses sidebar`);
    await client.session.prompt({ sessionID: session.id, text: `RESPONSES_HISTORY_${mode}` });
    await client.session.wait({ sessionID: session.id });
    const snapshot = await loadSnapshot(source, session.id, new AbortController().signal);
    const steps = viewedMessages(snapshot).filter(message => message.type === "assistant");
    assert.equal(steps.length, 1);
    const { id, time, tokens, content } = steps[0];
    assert.equal(tokens.output, 115);
    assert.equal(tokens.reasoning, 0);
    assert.equal(content.filter(part => part.type === "text").map(part => part.text).join(""), concentratedText,
      `${mode}: persisted response text`);
    const usage = summarize(uniqueMessages(snapshot), snapshot.model.catalog);
    assert.equal(usage.steps, 1);
    assert.deepEqual(usage.tokens, { input: 200, output: 115, reasoning: 0, cache: { read: 1000, write: 0 } });
    assert.equal(usage.total, 1315);
    await wait(() => streamEvents.some(event => event.type === "session.step.ended" && event.data.assistantMessageID === id),
      `${mode} Responses completion event`);
    const events = streamEvents.filter(event => event.data?.assistantMessageID === id);
    assert.equal(events.find(event => event.type === "session.step.started")?.data.started, time.created);
    assert.equal(events.find(event => event.type === "session.step.first-token")?.created, time.firstToken);
    assert.equal(events.find(event => event.type === "session.step.streamed")?.created, time.streamed);
    assert.equal(events.find(event => event.type === "session.step.ended")?.created, time.completed);
    const deltas = events.filter(event => event.type === "session.text.delta");
    // OpenCode may flush the first fragment immediately and buffer the rest.
    // Concentration is defined by the delivery window, independent of chunking.
    assert.ok(deltas.length > 0, `${mode}: missing text delivery`);
    assert.deepEqual(events.map(event => event.type), [
      "session.step.started", "session.step.first-token", ...deltas.map(() => "session.text.delta"),
      "session.step.streamed", "session.step.ended",
    ], `${mode}: delivery order`);
    assert.equal(deltas.map(event => event.data.delta).join(""), concentratedText, `${mode}: streamed response text`);
    const span = time.streamed - time.firstToken;
    assert.ok(span > 0 && span < 100, `${mode}: observed first-output to stream-end span ${span}ms`);
    const ttft = time.firstToken - time.created;
    const replay = new PerformanceMonitor();
    try {
      let previous = time.firstToken;
      for (const event of events) {
        replay.handle(event);
        if (event.type !== "session.text.delta") continue;
        assert.ok(typeof event.data.delta === "string" && event.data.delta.length > 0, `${mode}: empty fragment`);
        assert.ok(previous <= event.created && event.created <= time.streamed, `${mode}: fragment outside delivery order`);
        previous = event.created;
        assert.deepEqual(replay.summary([], [session.id]), { ttft }, `${mode}: native TTFT without a live TPS sample`);
      }
    } finally { replay.dispose(); }
    const nativeTps = nativeFooterTps(steps[0]);
    const requestTps = 115 / ((time.streamed - time.created) / 1_000);
    const performance = historicalPerformance(uniqueMessages(snapshot));
    assert.deepEqual(performance, { tps: requestTps, ttft });
    const matches = screen => screen.includes(`· ${nativeTps.toFixed(1)} tok/s`)
      && tpsRow(screen, `${requestTps.toFixed(1)} tok/s`)
      && new RegExp(`TTFT\\s+${(ttft / 1_000).toFixed(1).replace(".", "\\.")}s`).test(screen);
    await wait(() => matches(tui.screen()), `${mode} native footer and completed plugin TPS`);
    await tui.save(`11-responses-history-${mode.toLowerCase()}`);
    tui.process.kill("SIGTERM");
    if (mode === "DONE") {
      const reopened = openTui(session.id);
      await wait(() => matches(reopened.screen()), "done-only TPS survives reopening");
      reopened.process.kill("SIGTERM");
    }
    const fragments = deltas.map(event => ({ length: event.data.delta.length, offset: event.created - time.firstToken }));
    timings[mode] = { session: session.id, time, span, fragments, nativeTps, performance };
    console.log(`PASS: Responses ${mode}: ${span}ms delivery span; native ${nativeTps.toFixed(1)} tok/s, plugin ${requestTps.toFixed(1)} tok/s`);
  }
  return timings;
};

const run = async () => {
  await wait(() => {
    const password = serverLog.match(/server password (\S+)/)?.[1];
    if (!password) return false;
    env.OPENCODE_PASSWORD = password;
    return true;
  }, "server credentials");
  await wait(() => client.server.info(), "server startup");
  eventCapture = (async () => {
    for await (const event of client.event.subscribe({ signal: eventController.signal })) {
      if (/^session\.(?:execution\.|step\.|text\.delta|reasoning\.delta|tool\.input\.delta)/.test(event.type)) streamEvents.push(event);
      for (const observe of performanceObservers) observe(event);
    }
  })().catch(error => {
    if (!eventController.signal.aborted) streamEvents.push({ error: String(error) });
  });
  await writeFile(path.join(work, "config.json"), JSON.stringify(await client.config.get({ location: { directory: project } }), null, 2));
  await wait(async () => {
    const inventory = await client.plugin.list({ location: { directory: project } });
    await writeFile(path.join(work, "plugins.json"), JSON.stringify(inventory, null, 2));
    return inventory.data.some(info => info.id === "opencode-token-usage" && info.state.status === "active");
  }, "packed server plugin activation");
  const models = await client.model.list({ location: { directory: project } });
  assert.ok(models.data.some(model => model.providerID === "usage-test"));
  assert.deepEqual(models.data.find(model => model.providerID === "usage-test" && model.id === "gpt-5.6-luna")?.cost, []);
  const agents = await client.agent.list({ location: { directory: project } });
  childAgent = agents.data.find(agent => agent.mode !== "primary")?.id;
  assert.ok(childAgent, "a built-in subagent is available");
  const root = await client.session.create({ location: { directory: project }, title: "Token Usage Smoke", permissions: [{ action: "*", resource: "*", effect: "allow" }] });
  const tui = openTui(root.id);
  await wait(() => /Token Usage/.test(tui.screen()) && /Overall Cache Rate\s+0\.0%/.test(tui.screen()), "empty sidebar");
  const emptyCacheRow = tui.screen().split("\n").find(line => line.includes("Overall Cache Rate")) ?? "";
  assert.match(emptyCacheRow, /Overall Cache Rate[ \t]+0\.0%/, "sidebar cache label and value share one row");
  assert.match(tui.screen(), /Steps\s+0\b/, "empty session shows zero steps");
  assert.equal(await ownRuntime(root.id), 0, "empty session has genuine zero run time");
  assert.doesNotMatch(tui.screen(), /Run Time/, "empty session hides the zero runtime row");
  assert.doesNotMatch(tui.screen(), /Cache Write/);
  assert.doesNotMatch(tui.screen(), /Est\. Cost\b/);
  assert.doesNotMatch(tui.screen(), /\/ 128,000/, "empty session shows no context rows");
  assert.doesNotMatch(tui.screen(), /\b(?:TPS|TTFT)\b/, "empty session hides unavailable performance rows");
  await tui.save("01-empty");
  if (performanceOnly) {
    const prompt = client.session.prompt({ sessionID: root.id, text: "FIRST_SMOKE Return SMOKE_OK." });
    await wait(() => /TPS\s+~[\d.]+ tok\/s/.test(tui.screen()) && /TTFT\s+[\d.]+s/.test(tui.screen()), "native live TPS and TTFT");
    const live = await loadSnapshot(source, root.id, new AbortController().signal);
    const first = viewedMessages(live).find(message => message.type === "assistant");
    const ttft = first.time.firstToken - first.time.created;
    assert.ok(Number.isFinite(ttft));
    await wait(() => new RegExp(`TTFT\\s+${(ttft / 1_000).toFixed(1).replace(".", "\\.")}s`).test(tui.screen()), "native TTFT while streaming");
    await tui.save("04-native-performance-streaming");
    streamGates.get("FIRST_SMOKE").resolve();
    await prompt;
    await client.session.wait({ sessionID: root.id });
    const completed = await loadSnapshot(source, root.id, new AbortController().signal);
    nativePerformance = await verifyNativePerformance(completed, tui, root.id);
    const concentratedResponses = await verifyConcentratedResponses();
    await writeFile(path.join(work, "result.json"), JSON.stringify({
      version: host.version, binary: opencode, scope: "native-performance", root: root.id,
      nativePerformance, concentratedResponses, package: packageFile, files,
    }, null, 2));
    return;
  }
  // Match only the panel title, not the host's separate "Token Usage Smoke" session title.
  const sidebarTitle = /Token Usage\s*$/;
  const requestsBeforeSidebar = requests.length;
  for (const button of [1, 2]) {
    tui.click(sidebarTitle, button);
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.doesNotMatch(tui.screen(), /Context Window/, "non-left title clicks do not open usage");
  }
  tui.drag(sidebarTitle);
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.doesNotMatch(tui.screen(), /Context Window/, "drag-selecting the title does not open usage");
  tui.click("Steps");
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.doesNotMatch(tui.screen(), /Context Window/, "statistics rows are not launchers");
  tui.click(sidebarTitle);
  await wait(() => /Context Window/.test(tui.screen()) && /No model usage yet/.test(tui.screen()), "empty sidebar title opens full usage");
  assert.match(tui.screen(), /Token Usage Smoke · usage-test\/small/, "sidebar entry selects the viewed session");
  assert.doesNotMatch(tui.screen(), /Calls\s+0\b/, "sidebar dialog opens in compact mode");
  tui.send("d");
  await wait(() => /Calls\s+0\b/.test(tui.screen()), "sidebar dialog supports detailed mode");
  await tui.save("01-sidebar-usage-dialog");
  tui.send("\x1b");
  await wait(() => !/Context Window/.test(tui.screen()) && /Steps\s+0\b/.test(tui.screen()), "close sidebar dialog with Escape");
  assert.equal((await client.message.list({ sessionID: root.id })).data.length, 0, "sidebar clicks do not add messages");
  assert.equal(requests.length, requestsBeforeSidebar, "sidebar clicks do not call the provider");
  if (Number(host.version.split(".")[1]) >= 3) {
    tui.send("/usage");
    await new Promise(resolve => setTimeout(resolve, 250));
    tui.send("\r");
    await wait(() => /Sign in to OpenCode Console/.test(tui.screen()), "native /usage remains available");
    assert.doesNotMatch(tui.screen(), /Context Window|Context Breakdown/, "native /usage is not the plugin dialog");
    tui.send("\x1b");
    await wait(() => !/Sign in to OpenCode Console/.test(tui.screen()), "close native usage dialog");
    assert.equal((await client.message.list({ sessionID: root.id })).data.length, 0);
    assert.equal(requests.length, requestsBeforeSidebar, "native usage does not prompt the model");
  }
  await openTokenUsage(tui, "token-usage command");
  await wait(() => /By Model/.test(tui.screen()) && /No model usage yet/.test(tui.screen()), "empty /token-usage dialog");
  assert.doesNotMatch(tui.screen(), /Used \/ Limit/, "empty context does not show a fabricated zero");
  assert.match(tui.screen(), /Request usage unavailable/);
  assert.doesNotMatch(tui.screen(), /Run Time/, "compact usage hides zero runtime");
  assert.doesNotMatch(tui.screen().split("\n").find(line => line.includes("Last Request")) ?? "", /\d+:\d+/,
    "an empty request has no timestamp");
  tui.send("d");
  await wait(() => /Calls\s+0\b/.test(tui.screen()), "empty detailed usage dialog");
  assert.doesNotMatch(tui.screen(), /Run Time/, "detailed usage also hides zero runtime");
  await tui.save("01-empty-usage-dialog");
  tui.send("\x1b");
  await wait(() => !/By Model/.test(tui.screen()), "close empty usage dialog");
  assert.equal((await client.message.list({ sessionID: root.id })).data.length, 0, "/token-usage is a local UI command");
  assert.equal(requests.length, requestsBeforeSidebar, "/token-usage does not call the provider");
  console.log("PASS: packed plugin loads; empty sidebar hides zero-value and context rows and shows Steps 0");

  const emptyChild = await client.session.create({ parentID: root.id, title: "Empty Child Smoke" });
  const emptyChildTui = openTui(emptyChild.id);
  await wait(() => /Token Usage · Context — · Total 0 · Cost —/.test(emptyChildTui.screen()), "empty child summary");
  assert.doesNotMatch(emptyChildTui.screen().split("\n").find(line => line.includes("Token Usage ·")) ?? "", /\bTime\b/,
    "empty child summary hides zero runtime");
  emptyChildTui.click("Token Usage ·");
  await wait(() => /Steps\s+0\b/.test(emptyChildTui.screen()) && /Overall Cache Rate\s+0\.0%/.test(emptyChildTui.screen()), "empty child usage dialog");
  assert.doesNotMatch(emptyChildTui.screen(), /Run Time/, "empty child dialog hides zero runtime");
  await emptyChildTui.save("01-empty-child-usage-dialog");
  const emptyNarrowChild = openTui(emptyChild.id, { cols: 48, rows: 28 });
  await wait(() => /Token Usage · .*Total 0/.test(emptyNarrowChild.screen()), "empty narrow child summary");
  const emptyNarrowSummary = emptyNarrowChild.screen().split("\n").find(line => line.includes("Token Usage ·")) ?? "";
  assert.doesNotMatch(emptyNarrowSummary, /\bTime\b|·\s*·|·\s*$/, "hidden zero time leaves no empty summary field");
  await emptyNarrowChild.save("01-empty-child-narrow");
  emptyChildTui.process.kill("SIGTERM");
  emptyNarrowChild.process.kill("SIGTERM");
  await client.session.remove({ sessionID: emptyChild.id });
  console.log("PASS: zero runtime is hidden in sidebar, both /token-usage modes, child summary/dialog and narrow child views");

  const switchTarget = await client.session.create({ location: { directory: project }, title: "Live Switch Target", permissions: [{ action: "*", resource: "*", effect: "allow" }] });
  const switchPrompt = client.session.prompt({ sessionID: switchTarget.id, text: "SWITCH_SMOKE" });
  await wait(() => streamGates.get("SWITCH_SMOKE").started, "switch target begins streaming");
  await writeFile(path.join(work, "switch-stream-messages.json"), JSON.stringify(await client.message.list({ sessionID: switchTarget.id }), null, 2));
  tui.send("\x18");
  await new Promise(resolve => setTimeout(resolve, 50));
  tui.send("l");
  await wait(() => sessionPicker.test(tui.screen()) && /Live Switch Target/.test(tui.screen()), "session switch dialog");
  tui.send("Live Switch Target");
  await new Promise(resolve => setTimeout(resolve, 100));
  tui.send("\r");
  await wait(() => !sessionPicker.test(tui.screen()) && /TPS\s+~[\d.]+ tok\/s/.test(tui.screen())
    && /TTFT\s+[\d.]+s/.test(tui.screen()), "live performance restored after session switch");
  await wait(() => liveRuntime(tui.screen())?.milliseconds > 0, "unfinished first turn reveals projected runtime after a session switch");
  const switchedLiveTime = liveRuntime(tui.screen()).milliseconds;
  assert.equal(await ownRuntime(switchTarget.id), 0, "live time never enters the native historical subtotal");
  await new Promise(resolve => setTimeout(resolve, 1_200));
  assert.ok(liveRuntime(tui.screen()).milliseconds > switchedLiveTime, "quiet streaming wait continues to advance elapsed time");
  await tui.save("02-switched-streaming");
  streamGates.get("SWITCH_SMOKE").resolve();
  await switchPrompt;
  await wait(async () => (await client.message.list({ sessionID: switchTarget.id })).data.some(m => m.type === "assistant" && m.tokens), "switched session usage");
  const switchSnapshot = await loadSnapshot(source, switchTarget.id, new AbortController().signal);
  const switchPerformance = historicalPerformance(uniqueMessages(switchSnapshot));
  assert.ok(switchPerformance.tps && switchPerformance.tps > 0);
  await wait(() => tpsRow(tui.screen(), formatTps(switchPerformance)), "switched stream historical TPS");
  await tui.save("03-switched-complete");
  await client.session.wait({ sessionID: switchTarget.id });
  const switchRunTime = await ownRuntime(switchTarget.id);
  await wait(() => runtimeRow(tui.screen(), switchRunTime), "switched runtime settles exactly");
  tui.click(sidebarTitle);
  await wait(() => /Live Switch Target · usage-test\/small/.test(tui.screen()) && /Context Window/.test(tui.screen()),
    "sidebar title follows the newly viewed session after switching");
  assert.doesNotMatch(tui.screen(), /Token Usage Smoke · usage-test\/small/, "sidebar dialog does not retain the previous session");
  tui.send("\x1b");
  await wait(() => !/Context Window/.test(tui.screen()), "close switched sidebar dialog");
  console.log("PASS: switching to an in-flight session restores live TPS/TTFT and converges to historical TPS");

  tui.send("\x18");
  await new Promise(resolve => setTimeout(resolve, 50));
  tui.send("l");
  await wait(() => sessionPicker.test(tui.screen()) && /Token Usage Smoke/.test(tui.screen()), "return session dialog");
  tui.send("\x1b[B");
  await new Promise(resolve => setTimeout(resolve, 100));
  tui.send("\r");
  await wait(() => !sessionPicker.test(tui.screen()) && /Token Usage/.test(tui.screen())
    && /Overall Cache Rate\s+0\.0%/.test(tui.screen()) && !/\bTPS\b/.test(tui.screen()), "return to empty root session");

  const firstPrompt = client.session.prompt({ sessionID: root.id, text: "FIRST_SMOKE Return SMOKE_OK." });
  await wait(() => /TPS\s+~[\d.]+ tok\/s/.test(tui.screen()) && /TTFT\s+[\d.]+s/.test(tui.screen()), "live TPS and TTFT");
  await wait(() => liveRuntime(tui.screen())?.milliseconds > 0, "first root turn displays nonzero estimated elapsed time");
  await tui.save("04-streaming");
  streamGates.get("FIRST_SMOKE").resolve();
  await firstPrompt;
  await wait(async () => (await client.message.list({ sessionID: root.id })).data.some(m => m.type === "assistant" && m.tokens), "first usage");
  let snapshot = await loadSnapshot(source, root.id, new AbortController().signal);
  const firstSummary = summarize(uniqueMessages(snapshot), snapshot.model.catalog);
  assert.equal(firstSummary.total, 1270);
  assert.equal(firstSummary.cost, 0.00126);
  assert.equal(firstSummary.costStatus, "complete");
  const context = contextUsage(viewedMessages(snapshot), snapshot.model.context);
  assert.equal(context?.used, 1270);
  assert.equal(snapshot.model.context, 128000);
  assert.equal(context?.percent.toFixed(1), "1.0");
  const captured = await client.rpc(ContextSourceRpc).latest({ sessionID: root.id }, { location: { directory: project } });
  assert.ok(captured.estimate?.tokens.Messages > 0, "server hook records estimated message content");
  assert.ok(captured.estimate?.tokens["System Prompt"] > 0, "server hook records estimated system content");
  assert.ok(captured.estimate?.tokens["System Tools"] > 0, "server hook records estimated tool definitions");
  const performance = historicalPerformance(uniqueMessages(snapshot));
  assert.ok(performance.tps && performance.tps > 0);
  await wait(() => /Cache Read\s+1,000/.test(tui.screen()) && /Input\s+100/.test(tui.screen()), "sidebar refresh after completion");
  await wait(() => /Context\s+1,270 \/ 128,000 \(1\.0%\)/.test(tui.screen()), "context row after completion");
  const stepsAfterFirst = firstSummary.steps;
  assert.equal(stepsAfterFirst, 1);
  await wait(() => new RegExp(`Steps\\s+${stepsAfterFirst}\\b`).test(tui.screen()), "steps row after completion");
  assert.ok(lineNumber(tui.screen(), /Context\s+1,270 \/ 128,000 \(1\.0%\)/) < lineNumber(tui.screen(), /\bSteps\s+1\b/),
    "steps row follows the context row");
  assert.ok(lineNumber(tui.screen(), /\bSteps\s+1\b/) < lineNumber(tui.screen(), /\bInput\s+100\b/), "steps row precedes input");
  await wait(() => tpsRow(tui.screen(), formatTps(performance)), "historical TPS after completion");
  assert.match(tui.screen(), /TTFT\s+[\d.]+s/);
  assert.ok(lineNumber(tui.screen(), /Context\s+1,270 \/ 128,000 \(1\.0%\)/) < lineNumber(tui.screen(), /\bInput\s+100\b/), "context row leads the panel");
  assert.equal(lineNumber(tui.screen(), /\bTPS\s+/), lineNumber(tui.screen(), /Est\. Cost\s+/) + 2, "one blank line separates usage and performance/runtime");
  assert.equal(lineNumber(tui.screen(), /\bTTFT\s+/), lineNumber(tui.screen(), /\bTPS\s+/) + 1);
  assert.equal(lineNumber(tui.screen(), /\bRun Time\s+/), lineNumber(tui.screen(), /\bTTFT\s+/) + 1, "Run Time is the last metric row");
  assert.ok(lineNumber(tui.screen(), /\bTPS\s+/) < lineNumber(tui.screen(), /\bTTFT\s+/));
  assert.ok(lineNumber(tui.screen(), /Est\. Cost\s+/) < lineNumber(tui.screen(), /\bTPS\s+/));
  // A single response has both the same inputs and the same scope here.
  // Native v2.6 rounds the ratio to 83%; the plugin retains one decimal.
  if (Number(host.version.split(".")[1]) >= 6) {
    await wait(() => /83% cached/.test(tui.screen()) && /Overall Cache Rate\s+83\.3%/.test(tui.screen()),
      "native per-session and plugin cache rates agree within display rounding");
    const populatedCacheRow = tui.screen().split("\n").find(line => line.includes("Overall Cache Rate")) ?? "";
    assert.match(populatedCacheRow, /Overall Cache Rate[ \t]+83\.3%/, "sidebar cache row keeps its alignment when populated");
  }
  await tui.save("05-message");
  console.log("PASS: live estimates converge to historical TPS; TTFT and token/context rows update");
  await client.session.wait({ sessionID: root.id });
  const firstRunTime = await ownRuntime(root.id);
  assert.ok(firstRunTime > 0);
  await wait(() => runtimeRow(tui.screen(), firstRunTime), "first native turn runtime settles");
  assert.ok(tui.screen().split("\n").some(line => line.includes(`· ${formatDuration(firstRunTime)} ·`)),
    "the first turn's cumulative value matches the host's visible native footer");
  nativePerformance = await verifyNativePerformance(snapshot, tui, root.id);
  await new Promise(resolve => setTimeout(resolve, 1_200));
  assert.ok(runtimeRow(tui.screen(), firstRunTime), "idle time does not increase runtime");
  const messagesBeforeUsage = (await client.message.list({ sessionID: root.id })).data.length;
  await openTokenUsage(tui, "token-usage command");
  await wait(() => /Context Breakdown/.test(tui.screen()) && /Used \/ Limit\s+1\.3K \/ 128\.0K \(1\.0%\)/.test(tui.screen()), "root /token-usage dialog");
  const reported = viewedMessages(snapshot).findLast(message => message.type === "assistant" && message.tokens);
  assert.ok(reported.time.streamed, "host records the reported request's stream end");
  const requestTime = new Date(reported.time.streamed).toLocaleTimeString();
  const sourceTime = new Date(captured.estimate.capturedAt).toLocaleTimeString();
  assert.notEqual(requestTime, sourceTime, "the streamed smoke request has distinct measured and capture times");
  await wait(() => tui.screen().split("\n").some(line => line.includes("Context Breakdown") && line.includes(sourceTime)),
    "source capture time belongs to Context Breakdown");
  assert.ok(tui.screen().split("\n").some(line => line.includes("Last Request") && line.includes(requestTime)),
    "Last Request uses the reported assistant's time, not the estimate's capture time");
  assert.match(tui.screen(), /Tools?\s+█*░*\s?[\d.]+K? \(?\d+\.\d%\)?/, "breakdown ranks sources with bars");
  assert.match(tui.screen(), /Cache Read\s+1\.0K/, "last request lists the current call");
  assert.match(tui.screen(), /Session\b/, "dialog shows the session summary");
  assert.ok(tui.screen().split("\n").some(line => line.includes("Run Time (this session)") && line.includes(formatDuration(firstRunTime))),
    "usage dialog explicitly labels session-local runtime");
  tui.send("d");
  await wait(() => /Calls/.test(tui.screen()) && /Cache Read\s+1,000 \(78\.7%\)/.test(tui.screen()), "detailed mode keeps exact numbers");
  tui.click("d details");
  await wait(() => /1 step · 1 call · 1\.3K tokens · 83\.3% cached/.test(tui.screen())
    && /Used \/ Limit\s+1\.3K \/ 128\.0K \(1\.0%\)/.test(tui.screen()), "clicking d details switches to compact mode");
  tui.click("d details");
  await wait(() => /Calls/.test(tui.screen()) && /Cache Read\s+1,000 \(78\.7%\)/.test(tui.screen()), "clicking d details switches back to detailed mode");
  tui.send("d");
  await wait(() => /1 step · 1 call · 1\.3K tokens · 83\.3% cached/.test(tui.screen()), "d switches back to compact mode");
  assert.match(tui.screen(), /Tools\s+[█░]+\s+[\d.]+K?\s+\d+\.\d%/, "compact mode merges the tool families into Tools");
  await scrollToEnd(tui, screen => /By Model/.test(screen) && /usage-test\/small/.test(screen), "model cost in dialog");
  assert.match(tui.screen(), /Token Usage Smoke · usage-test\/small/, "identity line carries session and model");
  tui.send("d");
  await wait(() => /Rates used for Est\. Cost/.test(tui.screen()), "model rate details rendered");
  await scrollToEnd(tui, screen => /OpenCode · all incoming sizes · 1 call/.test(screen)
    && /Input\s+\$2\.00/.test(screen) && /Cache Write\s+\$3\.00/.test(screen), "applied model rates in detailed mode");
  tui.send("d");
  await scrollToEnd(tui, screen => /By Model/.test(screen) && !/OpenCode · all incoming sizes/.test(screen), "compact mode hides model rates");
  await tui.save("06-usage-dialog-root");
  tui.send("\x1b");
  await wait(() => !/By Model/.test(tui.screen()) && /Context\s+1,270 \/ 128,000/.test(tui.screen()), "close usage dialog");
  assert.equal((await client.message.list({ sessionID: root.id })).data.length, messagesBeforeUsage, "/token-usage does not prompt the model");
  console.log("PASS: /token-usage opens a native scrollable dialog with context window, request, sources, session and model costs without a prompt");
  const requestsBeforeReopen = requests.length;
  for (const close of [() => tui.click("esc"), () => tui.send("\x1b")]) {
    tui.click(sidebarTitle);
    await wait(() => /Token Usage Smoke · usage-test\/small/.test(tui.screen())
      && /1 step · 1 call · 1\.3K tokens · 83\.3% cached/.test(tui.screen()), "reopen populated usage from the sidebar in compact mode");
    assert.match(tui.screen(), /Used \/ Limit\s+1\.3K \/ 128\.0K \(1\.0%\)/);
    tui.send("d");
    await wait(() => /Cache Read\s+1,000 \(78\.7%\)/.test(tui.screen()), "sidebar details match slash-command details");
    await tui.save("06-sidebar-usage-dialog");
    close();
    await wait(() => !/Context Window/.test(tui.screen()) && /Context\s+1,270 \/ 128,000/.test(tui.screen()), "sidebar dialog closes and restores the panel");
  }
  assert.equal((await client.message.list({ sessionID: root.id })).data.length, messagesBeforeUsage, "reopening sidebar usage does not add messages");
  assert.equal(requests.length, requestsBeforeReopen, "reopening sidebar usage never calls the provider");
  console.log("PASS: sidebar title opens the same compact/detailed usage dialog; other buttons, rows and drag selection do not; close/reopen preserves the viewed session without prompting");
  const narrowTui = openTui(root.id, { cols: 100, rows: 28 });
  await wait(() => /SMOKE_OK/.test(narrowTui.screen()), "narrow TUI session");
  await openTokenUsage(narrowTui, "narrow token-usage command");
  await wait(() => /Used \/ Limit/.test(narrowTui.screen()), "narrow usage dialog");
  await scrollToEnd(narrowTui, screen => /usage-test\/small\s+\$0\.001\b/.test(screen), "scroll narrow usage to model cost");
  narrowTui.send("d");
  await wait(() => /Calls\s+1\b/.test(narrowTui.screen()), "narrow detailed mode rendered");
  await scrollToEnd(narrowTui, screen => /OpenCode · all incoming sizes · 1 call/.test(screen)
    && /Cache Write\s+\$3\.00/.test(screen), "narrow detailed model rates");
  await narrowTui.save("06-narrow-usage-dialog");
  narrowTui.send("\x1b");
  await wait(() => !/By Model/.test(narrowTui.screen()), "close narrow usage dialog");
  const slimTui = openTui(root.id, { cols: 48, rows: 28 });
  await wait(() => /SMOKE_OK/.test(slimTui.screen()), "slim TUI session");
  await openTokenUsage(slimTui, "slim token-usage command");
  await wait(() => /Context Window/.test(slimTui.screen()), "slim usage dialog");
  slimTui.send("d");
  await wait(() => /Input\s+100\b/.test(slimTui.screen()), "slim detailed mode rendered");
  await scrollToEnd(slimTui, screen => /OpenCode/.test(screen) && /Cache Write\s+\$3\.00/.test(screen), "slim single-column model rates");
  const slimScreen = slimTui.screen();
  assert.ok(lineNumber(slimScreen, /Input\s+\$2\.00/) >= 0 && lineNumber(slimScreen, /Output\s+\$8\.00/) >= 0);
  assert.notEqual(lineNumber(slimScreen, /Input\s+\$2\.00/), lineNumber(slimScreen, /Output\s+\$8\.00/), "slim terminal stacks rates");
  await slimTui.save("06-slim-usage-dialog");
  slimTui.send("\x1b");
  await wait(() => !/By Model/.test(slimTui.screen()), "close slim usage dialog");
  console.log("PASS: narrow and slim terminals scroll to model rates, with single-column rates when needed");
  await client.session.prompt({ sessionID: root.id, text: "SPAWN_SMOKE_CHILD" });
  await wait(async () => (await client.session.list({ parentID: root.id })).data.length > 0, "real subagent creation");
  const child = (await client.session.list({ parentID: root.id })).data[0];
  await settleChild(root.id, child.id);
  // Independent oracle: count this tree's actual mock-provider requests, not
  // the plugin's summary. Old hosts make four calls; background delivery adds
  // a fifth on 2.3. Each fixture response reports the same five token classes.
  const rootRequests = requests.filter(request => request.stream && request.messages?.some(message =>
    message.role === "user" && message.content === "FIRST_SMOKE Return SMOKE_OK."));
  const childRequests = requests.filter(request => request.stream && request.messages?.some(message =>
    message.role === "user" && String(message.content).endsWith("Return CHILD_DONE.")));
  assert.ok(rootRequests.length >= 3, "root includes its initial response, tool call and continuation");
  assert.equal(childRequests.length, 1, "one child inference request");
  const treeCalls = rootRequests.length + childRequests.length;
  const expectedTree = { calls: treeCalls, total: treeCalls * 1270, cost: treeCalls * 0.00126 };
  const rootMessages = (await client.message.list({ sessionID: root.id, order: "asc", limit: 100 })).data;
  const childMessages = (await client.message.list({ sessionID: child.id, order: "asc", limit: 100 })).data;
  for (const [messages, calls] of [[rootMessages, rootRequests.length], [childMessages, childRequests.length]]) {
    const assistants = messages.filter(message => message.type === "assistant");
    assert.equal(assistants.length, calls, "each provider call is projected exactly once");
    for (const message of assistants) assert.deepEqual(message.tokens,
      { input: 100, output: 50, reasoning: 20, cache: { read: 1000, write: 100 } });
  }
  await writeFile(path.join(work, "tree-fixture.json"), JSON.stringify({ expected: expectedTree, rootMessages, childMessages }, null, 2));
  const treeInput = new RegExp(`Input\\s+${(treeCalls * 100).toLocaleString("en-US")}\\b`);
  const treeCache = new RegExp(`Cache Read\\s+${(treeCalls * 1000).toLocaleString("en-US")}\\b`);
  const treeTotal = new RegExp(`Total\\s+${expectedTree.total.toLocaleString("en-US")}\\b`);
  const treeCostLabel = `$${expectedTree.cost.toFixed(3)}`;
  const rootRunTime = await combinedRuntime(root.id, child.id), childRunTime = await ownRuntime(child.id);
  assert.ok(rootRunTime > firstRunTime && childRunTime > 0);
  await wait(() => runtimeRow(tui.screen(), rootRunTime), "root runtime excludes separately adding child runtime");
  await wait(() => treeInput.test(tui.screen()) && treeCache.test(tui.screen()), "child usage in root sidebar");
  await tui.save("06-subagent");
  const childTui = openTui(child.id);
  await wait(() => childTui.screen().includes(`Token Usage · Context 1,270 / 128,000 (1.0%) · Total ${expectedTree.total.toLocaleString("en-US")} · Cost ${treeCostLabel} · Time `)
    && /· TPS ~?[\d.]+ tok\/s/.test(childTui.screen())
    && childTui.screen().includes(`Time ${formatDuration(childRunTime, true)}`), "subagent usage summary with its own runtime");
  const childSummary = childTui.screen().split("\n").find(line => line.includes("Token Usage ·")) ?? "";
  assert.doesNotMatch(childSummary, /ctrl\+x/i, "subagent summary does not advertise a shortcut");
  assert.doesNotMatch(childTui.screen(), treeInput, "subagent metrics do not take up composer space while closed");
  await childTui.save("07-child-view");
  const childMessagesBeforeUsage = (await client.message.list({ sessionID: child.id })).data.length;
  childTui.click("Token Usage ·");
  await wait(() => treeInput.test(childTui.screen()) && treeCache.test(childTui.screen()), "subagent usage dialog");
  assert.match(childTui.screen(), /Context\s+1,270 \/ 128,000 \(1\.0%\)/);
  assert.match(childTui.screen(), new RegExp(`Steps\\s+${treeCalls}\\b`));
  assert.match(childTui.screen(), treeTotal);
  assert.ok(runtimeRow(childTui.screen(), childRunTime), "child dialog restores only the child's own time");
  assert.ok(lineNumber(childTui.screen(), /\bRun Time\s+/) > Math.max(
    lineNumber(childTui.screen(), /\bTPS\s+/), lineNumber(childTui.screen(), /\bTTFT\s+/),
  ), "Run Time follows performance metrics in the child dialog too");
  const childDialogScreen = childTui.screen();
  await childTui.save("07-child-usage-dialog");
  childTui.send("\x1b");
  await wait(() => /Token Usage · Context/.test(childTui.screen()) && !treeInput.test(childTui.screen()), "close subagent usage dialog");
  childTui.click("Token Usage ·");
  await wait(() => treeInput.test(childTui.screen()), "reopen subagent usage dialog with a fresh snapshot");
  childTui.send("\x1b");
  await wait(() => !treeInput.test(childTui.screen()), "close reopened subagent usage dialog");
  assert.equal((await client.message.list({ sessionID: child.id })).data.length, childMessagesBeforeUsage, "subagent usage does not prompt the model");
  snapshot = await loadSnapshot(source, child.id, new AbortController().signal);
  assert.equal(snapshot.rootID, root.id);
  assert.equal(snapshot.viewedID, child.id);
  const tree = summarize(uniqueMessages(snapshot), snapshot.model.catalog);
  assert.equal(tree.total, expectedTree.total);
  assert.equal(tree.steps, treeCalls, "every root and child provider call counts exactly once");
  assert.ok(Math.abs(tree.cost - expectedTree.cost) < 1e-12);
  assert.equal(tree.costStatus, "complete");
  assert.equal(contextUsage(viewedMessages(snapshot), snapshot.model.context)?.used, 1270);
  assert.match(childDialogScreen, new RegExp(`Steps\\s+${tree.steps}\\b`), "tree-wide steps in child dialog");
  assert.equal(summarize(viewedMessages(snapshot), snapshot.model.catalog).steps, 1, "viewed session counts only its own step");
  console.log("PASS: real subagent usage is counted from parent and child views; context stays session-local; steps accumulate tree-wide");
  const narrowChild = openTui(child.id, { cols: 48, rows: 28 });
  await wait(() => narrowChild.screen().includes(`Time ${formatDuration(childRunTime, true)}`), "narrow child summary retains runtime");
  await narrowChild.save("07-child-narrow-runtime");
  console.log("PASS: runtime merges parent and child turns, excludes idle gaps and fits narrow child views");
  await client.session.switchModel({ sessionID: root.id, model: { providerID: "usage-test", id: "large" } });
  await wait(async () => (await loadSnapshot(source, root.id, new AbortController().signal)).model.label === "usage-test/large", "active model switch");
  await wait(() => /Context\s+1,270 \/ 32,000 \(4\.0%\)/.test(tui.screen()), "context window follows model switch");
  const switchedSnapshot = await loadSnapshot(source, root.id, new AbortController().signal);
  const switchedSummary = summarize(uniqueMessages(switchedSnapshot), switchedSnapshot.model.catalog);
  assert.equal(switchedSummary.cost, tree.cost, "model switching does not reprice recorded history");
  await openTokenUsage(tui, "token-usage command");
  await wait(() => /Used \/ Limit\s+1\.3K \/ 32\.0K \(4\.0%\)/.test(tui.screen()), "usage after model switch");
  assert.match(tui.screen(), /Token Usage Smoke · usage-test\/large/);
  await scrollToEnd(tui, screen => screen.split("\n").some(line => line.includes("usage-test/small") && line.includes(treeCostLabel)), "historical costs stay on the recorded model");
  tui.send("\x1b");
  await wait(() => !/By Model/.test(tui.screen()), "close switched usage dialog");
  await tui.save("08-model-switch");
  console.log("PASS: active model switch preserves per-message pricing and refreshes the context window");

  await client.session.switchModel({ sessionID: root.id, model: { providerID: "usage-test", id: "unknown-context" } });
  await wait(() => !/Context\s+1,270 \/ 32,000/.test(tui.screen()), "unknown context limit hides sidebar context");
  await openTokenUsage(tui, "token-usage command");
  await wait(() => /Token Usage Smoke · usage-test\/unknown-context/.test(tui.screen())
    && /Context usage unavailable/.test(tui.screen()) && /Cache Read\s+1\.0K/.test(tui.screen()),
  "last request is available without a valid model context limit");
  assert.doesNotMatch(tui.screen(), /Used \/ Limit|Request usage unavailable/);
  assert.match(tui.screen(), /Cache Rate\s+83\.3%/);
  tui.send("d");
  await wait(() => /Cache Read\s+1,000 \(78\.7%\)/.test(tui.screen()), "request percentages do not depend on the model limit");
  await tui.save("08-unknown-context-limit");
  tui.send("\x1b");
  await wait(() => !/Context Window/.test(tui.screen()), "close unknown context usage dialog");
  await client.session.switchModel({ sessionID: root.id, model: { providerID: "usage-test", id: "large" } });
  await wait(() => /Context\s+1,270 \/ 32,000/.test(tui.screen()), "context returns with a valid limit");
  console.log("PASS: unknown context limit preserves last-request tokens, percentages and cache rate");

  const officialTarget = await client.session.create({ location: { directory: project }, title: "Official Price Fallback", permissions: [{ action: "*", resource: "*", effect: "allow" }] });
  await client.session.switchModel({ sessionID: officialTarget.id, model: { providerID: "usage-test", id: "gpt-5.6-luna" } });
  await client.session.prompt({ sessionID: officialTarget.id, text: "Return SMOKE_OK." });
  await client.session.wait({ sessionID: officialTarget.id });
  await wait(async () => (await client.message.list({ sessionID: officialTarget.id })).data.some(m => m.type === "assistant" && m.tokens), "official fallback usage");
  const officialSnapshot = await loadSnapshot(source, officialTarget.id, new AbortController().signal);
  const officialSummary = summarize(uniqueMessages(officialSnapshot), officialSnapshot.model.catalog);
  assert.ok(Math.abs(officialSummary.cost - 0.000149) < 1e-12);
  assert.equal(officialSummary.costStatus, "complete");
  const officialTui = openTui(officialTarget.id);
  await wait(() => /Est\. Cost\s+<\$0\.001/.test(officialTui.screen()), "official fallback cost in sidebar");
  officialTui.send("/token-usage");
  await new Promise(resolve => setTimeout(resolve, 250));
  officialTui.send("\r");
  await wait(() => /By Model/.test(officialTui.screen()), "official fallback usage dialog");
  officialTui.send("d");
  await wait(() => /Calls/.test(officialTui.screen()), "official fallback detailed mode");
  await scrollToEnd(officialTui, screen => /Built-in snapshot · ≤272,000 incoming · 1 call/.test(screen)
    && /Input\s+\$0\.20/.test(screen), "fallback rate source in detailed mode");
  officialTui.send("\x1b");
  await officialTui.save("09-official-price-fallback");
  console.log("PASS: a model with no OpenCode price uses the packaged manufacturer price");
  const longTtftTarget = await client.session.create({ location: { directory: project }, title: "Long TTFT Smoke", permissions: [{ action: "*", resource: "*", effect: "allow" }] });
  const longTtftTui = openTui(longTtftTarget.id);
  await wait(() => /Token Usage/.test(longTtftTui.screen()), "long TTFT sidebar");
  const longTtftPrompt = client.session.prompt({ sessionID: longTtftTarget.id, text: "LONG_TTFT_SMOKE Return SMOKE_OK." });
  await wait(() => /TPS\s+~([\d.]+) tok\/s/.test(longTtftTui.screen()), "live TPS after long TTFT");
  const longTtftLive = Number(longTtftTui.screen().match(/TPS\s+~([\d.]+) tok\/s/)?.[1]);
  assert.ok(longTtftLive > 5, `long TTFT must not pin live TPS near zero, got ${longTtftLive}`);
  streamGates.get("LONG_TTFT_SMOKE").resolve();
  await longTtftPrompt;
  await wait(async () => (await client.message.list({ sessionID: longTtftTarget.id })).data.some(m => m.type === "assistant" && m.tokens), "long TTFT usage");
  const longTtftSnapshot = await loadSnapshot(source, longTtftTarget.id, new AbortController().signal);
  const longTtftPerformance = historicalPerformance(uniqueMessages(longTtftSnapshot));
  await wait(() => tpsRow(longTtftTui.screen(), formatTps(longTtftPerformance)), "long TTFT converges to historical TPS");
  await longTtftTui.save("10-long-ttft");
  console.log("PASS: a 2s TTFT followed by fast output shows responsive live TPS and converges to historical TPS");
  await client.session.wait({ sessionID: longTtftTarget.id });
  const beforeInterrupt = await ownRuntime(longTtftTarget.id);
  await client.session.prompt({ sessionID: longTtftTarget.id, text: "RUNTIME_INTERRUPT_SMOKE" });
  await wait(() => streamGates.get("RUNTIME_INTERRUPT_SMOKE").started && liveRuntime(longTtftTui.screen())?.milliseconds > beforeInterrupt, "unfinished interrupted response projects beyond earlier cumulative time");
  await checkLiveRuntime(longTtftTui, "Run Time", beforeInterrupt, "10-running-sidebar");
  longTtftTui.click(sidebarTitle);
  await wait(() => /Run Time \(this session\)/.test(longTtftTui.screen()), "sidebar opens running usage dialog");
  await checkLiveRuntime(longTtftTui, "Run Time (this session)", beforeInterrupt, "10-running-usage-compact");
  longTtftTui.send("d");
  await wait(() => /Calls\s+1\b/.test(longTtftTui.screen()), "running usage detailed mode");
  await checkLiveRuntime(longTtftTui, "Run Time (this session)", beforeInterrupt, "10-running-usage-detailed");
  longTtftTui.send("\x1b");
  await wait(() => !/Context Window/.test(longTtftTui.screen()), "close running usage dialog");
  await client.session.interrupt({ sessionID: longTtftTarget.id });
  streamGates.get("RUNTIME_INTERRUPT_SMOKE").resolve();
  await client.session.wait({ sessionID: longTtftTarget.id });
  const afterInterrupt = await ownRuntime(longTtftTarget.id);
  assert.ok(afterInterrupt > beforeInterrupt, "interrupted native response contributes its reported duration");
  await wait(() => runtimeRow(longTtftTui.screen(), afterInterrupt), "interrupted runtime matches the native response duration");
  assert.doesNotMatch(longTtftTui.screen().split("\n").find(line => line.includes("Run Time")) ?? "", /Running\./,
    "interrupted runtime has no running label");
  await new Promise(resolve => setTimeout(resolve, 1_200));
  assert.ok(runtimeRow(longTtftTui.screen(), afterInterrupt), "idle runtime remains settled after projection stops");
  console.log("PASS: interruption retains earlier cumulative runtime and adds the interrupted native response duration");

  const runningChild = await client.session.create({ parentID: longTtftTarget.id, title: "Running Child Smoke" });
  await client.session.prompt({ sessionID: runningChild.id, text: "Return SMOKE_OK." });
  await settleChild(longTtftTarget.id, runningChild.id);
  // A completed background child can legitimately trigger a new parent turn.
  // Measure the idle baseline after that notification, before holding the child.
  const idleParentRuntime = await combinedRuntime(longTtftTarget.id, runningChild.id);
  await wait(() => runtimeRow(longTtftTui.screen(), idleParentRuntime), "parent settles after child's initial completion");
  const beforeChildRunning = await ownRuntime(runningChild.id);
  assert.ok(beforeChildRunning > 0);
  await client.session.prompt({ sessionID: runningChild.id, text: "CHILD_RUNNING_SMOKE" });
  await wait(() => streamGates.get("CHILD_RUNNING_SMOKE").started, "child starts running independently of idle parent");
  const runningChildTui = openTui(runningChild.id);
  const runningNarrowChild = openTui(runningChild.id, { cols: 48, rows: 28 });
  await checkLiveRuntime(runningChildTui, "Time", beforeChildRunning, "10-running-child-summary");
  await checkLiveRuntime(runningNarrowChild, "Time", beforeChildRunning, "10-running-child-narrow");
  await checkLiveRuntime(longTtftTui, "Run Time", idleParentRuntime, "10-parent-waiting");
  runningChildTui.click("Token Usage ·");
  await wait(() => /Run Time\s+/.test(runningChildTui.screen()), "running child usage dialog");
  await checkLiveRuntime(runningChildTui, "Run Time", beforeChildRunning, "10-running-child-dialog");
  runningChildTui.send("\x1b");
  await wait(() => !/Run Time\s+/.test(runningChildTui.screen()), "close running child usage dialog");
  streamGates.get("CHILD_RUNNING_SMOKE").resolve();
  await client.session.wait({ sessionID: runningChild.id });
  const afterChildRunning = await ownRuntime(runningChild.id);
  assert.ok(afterChildRunning > beforeChildRunning);
  const settledChildTime = `Time ${formatDuration(afterChildRunning, true)}`;
  for (const childView of [runningChildTui, runningNarrowChild]) {
    await wait(() => childView.screen().split("\n").some(line => line.trim().split(" · ").includes(settledChildTime)
      && !line.includes("Running.")),
    "completed child restores native runtime without estimate or running labels");
  }
  await settleChild(longTtftTarget.id, runningChild.id);
  const settledParent = await combinedRuntime(longTtftTarget.id, runningChild.id);
  await wait(() => runtimeRow(longTtftTui.screen(), settledParent), "waiting parent settles to merged duration");
  console.log("PASS: runtime advances during background child execution and settles to merged timing");
  const reasoningTarget = await client.session.create({ location: { directory: project }, title: "Reasoning Smoke", permissions: [{ action: "*", resource: "*", effect: "allow" }] });
  const reasoningTui = openTui(reasoningTarget.id);
  await wait(() => /Token Usage/.test(reasoningTui.screen()), "reasoning sidebar");
  const reasoningPrompt = client.session.prompt({ sessionID: reasoningTarget.id, text: "REASONING_SMOKE Return SMOKE_OK." });
  await wait(() => /TPS\s+~([\d.]+) tok\/s/.test(reasoningTui.screen()), "reasoning-style live TPS");
  const reasoningLive = Number(reasoningTui.screen().match(/TPS\s+~([\d.]+) tok\/s/)?.[1]);
  assert.ok(reasoningLive > 5, `reasoning-style live TPS reflects visible speed, got ${reasoningLive}`);
  streamGates.get("REASONING_SMOKE").resolve();
  await reasoningPrompt;
  await wait(async () => (await client.message.list({ sessionID: reasoningTarget.id })).data.some(m => m.type === "assistant" && m.tokens?.reasoning === 200), "reasoning usage");
  const reasoningSnapshot = await loadSnapshot(source, reasoningTarget.id, new AbortController().signal);
  const reasoningPerformance = historicalPerformance(uniqueMessages(reasoningSnapshot));
  await wait(() => tpsRow(reasoningTui.screen(), formatTps(reasoningPerformance)), "reasoning converges to historical TPS");
  await reasoningTui.save("11-reasoning");
  console.log("PASS: reasoning-style streams show visible-speed live TPS, then switch to provider-reported TPS");
  const responsesTarget = await client.session.create({ location: { directory: project }, title: "Responses Stream Smoke",
    model: { providerID: "usage-responses-test", id: "responses" }, permissions: [{ action: "*", resource: "*", effect: "allow" }] });
  const responsesTui = openTui(responsesTarget.id);
  await wait(() => /Token Usage/.test(responsesTui.screen()), "Responses sidebar");
  const responsesPrompt = client.session.prompt({ sessionID: responsesTarget.id, text: "RESPONSES_TPS_SMOKE Return SMOKE_OK." });
  await wait(() => responsesGates.started && /TTFT\s+[\d.]+s/.test(responsesTui.screen()), "Responses summary burst with TTFT");
  assert.doesNotMatch(responsesTui.screen(), /\bTPS\s+~?[\d.]+ tok\/s/, "a short summary burst does not masquerade as generation speed");
  await responsesTui.save("11-responses-burst");
  responsesGates.burst.resolve();
  await wait(() => /TPS\s+~([\d.]+) tok\/s/.test(responsesTui.screen()), "Responses live TPS after warmup");
  const responsesLive = Number(responsesTui.screen().match(/TPS\s+~([\d.]+) tok\/s/)?.[1]);
  assert.ok(responsesLive > 0 && responsesLive < 100, `initial summary bytes must not inflate text speed, got ${responsesLive}`);
  await responsesTui.save("11-responses-live");
  await wait(() => responsesGates.textEnded && !/\bTPS\s+~?[\d.]+ tok\/s/.test(responsesTui.screen()) && /TTFT\s+[\d.]+s/.test(responsesTui.screen()), "quiet Responses TPS expires without losing TTFT");
  await responsesTui.save("11-responses-quiet");
  const responsesDeltas = streamEvents.filter(event => event.type === "session.reasoning.delta" && event.data.sessionID === responsesTarget.id);
  assert.ok(responsesDeltas.reduce((bytes, event) => bytes + Buffer.byteLength(event.data.delta), 0) >= 1200,
    "real Responses adapter includes streamed and done-only reasoning summaries");
  responsesGates.finish.resolve();
  await responsesPrompt;
  await client.session.wait({ sessionID: responsesTarget.id });
  const responsesHistory = await loadSnapshot(source, responsesTarget.id, new AbortController().signal);
  const responsesPerformance = historicalPerformance(uniqueMessages(responsesHistory));
  const reportedResponse = viewedMessages(responsesHistory).find(message => message.type === "assistant" && message.tokens);
  assert.equal(reportedResponse.tokens.output, 200);
  assert.equal(reportedResponse.tokens.reasoning, 800);
  await wait(() => tpsRow(responsesTui.screen(), formatTps(responsesPerformance)), "Responses completion restores historical throughput");
  await responsesTui.save("11-responses-completed");
  console.log("PASS: real Responses summary bursts/done fallback do not inflate live TPS; quiet values expire and completion restores provider usage");
  const concentratedResponses = nativePerformance && await verifyConcentratedResponses();
  const cleanupTarget = await client.session.create({ location: { directory: project }, title: "Context Cleanup Smoke" });
  await client.session.prompt({ sessionID: cleanupTarget.id, text: "Return SMOKE_OK." });
  await client.session.wait({ sessionID: cleanupTarget.id });
  await wait(async () => (await client.rpc(ContextSourceRpc).latest({ sessionID: cleanupTarget.id },
    { location: { directory: project } })).estimate !== null, "context stored before deletion");
  await client.session.remove({ sessionID: cleanupTarget.id });
  await wait(async () => (await client.rpc(ContextSourceRpc).latest({ sessionID: cleanupTarget.id },
    { location: { directory: project } })).estimate === null, "deleted session context removed");
  console.log("PASS: session deletion removes its persisted context estimate");

  // Version upgrades must recheck the host's fork-copy and compaction projection semantics.
  const semanticsTarget = await client.session.create({ location: { directory: project }, title: "Host Semantics Smoke", permissions: [{ action: "*", resource: "*", effect: "allow" }] });
  await client.session.prompt({ sessionID: semanticsTarget.id, text: "Return SMOKE_OK." });
  await client.session.wait({ sessionID: semanticsTarget.id });
  const beforeCompaction = await loadSnapshot(source, semanticsTarget.id, new AbortController().signal);
  const originalAssistant = viewedMessages(beforeCompaction).find(message => message.type === "assistant" && message.tokens);
  assert.ok(originalAssistant, "host semantics source has reported usage");
  const sessionID = semanticsTarget.id;
  const input = viewedMessages(beforeCompaction).find(message => message.type === "user");
  assert.ok(input);
  await client.session.revert.stage({ sessionID, messageID: input.id, files: false });
  const undone = await loadSnapshot(source, sessionID, new AbortController().signal);
  const boundary = undone.sessions.get(sessionID).revert?.messageID;
  assert.equal(boundary, input.id);
  assert.equal(contextUsage(viewedMessages(undone), undone.model.context, boundary), undefined);
  assert.equal(summarize(uniqueMessages(undone)).total, 1270);
  await client.session.revert.clear({ sessionID });
  const redone = await loadSnapshot(source, sessionID, new AbortController().signal);
  assert.equal(redone.sessions.get(sessionID).revert, undefined);
  assert.equal(contextUsage(viewedMessages(redone), redone.model.context)?.used, 1270);
  console.log("PASS: undo and redo change viewed context without subtracting staged usage");
  const fork = await client.session.fork({ sessionID: semanticsTarget.id });
  let forkSnapshot = await loadSnapshot(source, fork.id, new AbortController().signal);
  assert.equal(forkSnapshot.rootID, fork.id, "a fork is a separate root, not a subagent");
  assert.equal(forkSnapshot.sessions.get(fork.id).fork?.sessionID, semanticsTarget.id);
  const inherited = viewedMessages(forkSnapshot).filter(message => message.type === "assistant");
  assert.equal(await ownRuntime(fork.id), 0, "a new fork never inherits the source session's run time");
  assert.equal(inherited.length, 1, "fork projects the source assistant");
  assert.match(inherited[0].id, /_\d+$/, "inherited copy IDs retain the source-sequence suffix");
  assert.equal(summarize(uniqueMessages(forkSnapshot), forkSnapshot.model.catalog).total, 0, "inherited usage stays with its original source");
  assert.equal(summarize(uniqueMessages(forkSnapshot)).steps, 0);
  assert.equal(contextUsage(viewedMessages(forkSnapshot), forkSnapshot.model.context)?.used, 1270, "inherited usage still counts toward the viewed context");
  await client.session.prompt({ sessionID: fork.id, text: "Return SMOKE_OK in the fork." });
  await client.session.wait({ sessionID: fork.id });
  forkSnapshot = await loadSnapshot(source, fork.id, new AbortController().signal);
  const forkSummary = summarize(uniqueMessages(forkSnapshot), forkSnapshot.model.catalog);
  assert.equal(forkSummary.total, 1270, "only the fork's own call is charged");
  assert.equal(forkSummary.steps, 1);
  assert.equal(forkSummary.cost, 0.00126);
  assert.ok(await ownRuntime(fork.id) > 0, "the fork counts its own later execution");
  console.log("PASS: real forks retain copy IDs, independent roots, inherited context and source-only billing");

  await client.session.compact({ sessionID: semanticsTarget.id });
  await client.session.wait({ sessionID: semanticsTarget.id });
  const compacted = await loadSnapshot(source, semanticsTarget.id, new AbortController().signal);
  const compactedMessages = viewedMessages(compacted);
  await writeFile(path.join(work, "compaction-messages.json"), JSON.stringify(compactedMessages, null, 2));
  const compactionIndex = compactedMessages.findIndex(message => message.type === "compaction");
  const compaction = compactedMessages[compactionIndex];
  assert.equal(compaction?.status, "completed", "host compaction projects the completed status");
  assert.ok(compactionIndex > compactedMessages.findIndex(message => message.id === originalAssistant.id), "ascending history retains the assistant before compaction");
  assert.equal(contextUsage(compactedMessages, compacted.model.context), undefined, "completed compaction clears the previous assistant context");
  await client.session.prompt({ sessionID: semanticsTarget.id, text: "Return SMOKE_OK after compaction." });
  await client.session.wait({ sessionID: semanticsTarget.id });
  const afterCompaction = await loadSnapshot(source, semanticsTarget.id, new AbortController().signal);
  const afterMessages = viewedMessages(afterCompaction);
  assert.ok(afterMessages.findIndex(message => message.type === "compaction") < afterMessages.findLastIndex(message => message.type === "assistant"), "new assistant follows compaction in ascending history");
  assert.equal(contextUsage(afterMessages, afterCompaction.model.context)?.used, 1270);
  assert.equal(summarize(uniqueMessages(afterCompaction)).steps, 2, "compaction is not an assistant step");
  console.log("PASS: real completed compaction resets viewed context and preserves ascending full history");

  await ownRuntime(semanticsTarget.id);

  // A packaged monitor with no mounted view/history: inject lost terminal events and
  // synthetic reconnect handshakes, but read activity from the real isolated host.
  let age = 0;
  const activitySnapshots = [];
  orphanMonitor = new PerformanceMonitor(listener => {
    const observe = event => {
      if (/^session\.(?:step\.(?:ended|failed)|execution\.(?:succeeded|failed|interrupted)|idle|status)$/.test(event.type)) return;
      listener(event);
    };
    performanceObservers.add(observe);
    return () => performanceObservers.delete(observe);
  }, { retention: 100, monotonic: () => globalThis.performance.now() + age, active: async signal => {
    const active = await source.active(signal);
    activitySnapshots.push([...active]);
    return active;
  } });
  const toolWaitTarget = await client.session.create({ location: { directory: project }, title: "Offscreen Tool Wait", permissions: [{ action: "*", resource: "*", effect: "allow" }] });
  await client.session.prompt({ sessionID: toolWaitTarget.id, text: "SPAWN_SMOKE_CHILD LONG_TOOL_SMOKE" });
  await wait(() => streamGates.get("TOOL_WAIT_SMOKE").started, "real subagent reaches the held provider response");
  const toolWaitChild = (await client.session.list({ parentID: toolWaitTarget.id })).data[0];
  assert.ok(toolWaitChild);
  const waitingIDs = [toolWaitTarget.id, toolWaitChild.id];
  // A complete tool input can arrive without input.delta; preserve that parent's
  // stream without inventing TTFT, while the child's real text deltas supply TTFT.
  await wait(() => waitingIDs.every(id => [...orphanMonitor.active.values()].some(step => step.sessionID === id))
    && orphanMonitor.summary([], [toolWaitChild.id]).ttft !== undefined, "offscreen streams and measurable TTFT captured");
  const waitingTtft = waitingIDs.map(id => orphanMonitor.summary([], [id]).ttft);
  const reconcileActivity = async () => {
    const before = activitySnapshots.length;
    orphanMonitor.handle({ type: "server.connected", data: {} });
    await wait(() => activitySnapshots.length > before && !orphanMonitor.synchronization, "reconnect activity snapshot applied");
  };
  for (const elapsed of [60 * 60_000, 24 * 60 * 60_000]) {
    age += elapsed; // Accelerated local age, not a claim of a day-long wall-clock run.
    await reconcileActivity();
    assert.ok(waitingIDs.every(id => activitySnapshots.at(-1).includes(id)), "host considers parent tool/provider and child provider waits running");
    assert.deepEqual(waitingIDs.map(id => orphanMonitor.summary([], [id]).ttft), waitingTtft);
    assert.equal(orphanMonitor.active.size, 2, "long waits retain both streams");
  }
  streamGates.get("TOOL_WAIT_SMOKE").resolve();
  streamGates.get("PARENT_WAIT_SMOKE").resolve();
  await settleChild(toolWaitTarget.id, toolWaitChild.id);
  await wait(() => streamEvents.some(event => event.type === "session.execution.succeeded" && event.data.sessionID === toolWaitTarget.id), "terminal events captured but withheld from the monitor");
  await reconcileActivity();
  assert.ok(waitingIDs.every(id => !activitySnapshots.at(-1).includes(id)), "host confirms both offscreen sessions inactive");
  await wait(() => orphanMonitor.active.size === 0 && orphanMonitor.observed.size === 0, "lost-ending streams and TTFT reclaimed without history reads");
  assert.equal(orphanMonitor.cleanupTimer, undefined);
  assert.deepEqual(orphanMonitor.summary([], waitingIDs), {});
  orphanMonitor.dispose();
  console.log("PASS: real active-session reconciliation protects offscreen tool/child waits at accelerated 25h age and reclaims lost endings without history");

  const firstTurnTarget = await client.session.create({ location: { directory: project }, title: "First Turn Runtime", permissions: [{ action: "*", resource: "*", effect: "allow" }] });
  const firstTurnTui = openTui(firstTurnTarget.id);
  await wait(() => /Token Usage/.test(firstTurnTui.screen()), "first-turn regression TUI opens");
  await client.session.prompt({ sessionID: firstTurnTarget.id, text: "FIRST_TURN_TOOL_SMOKE SPAWN_SMOKE_CHILD" });
  await wait(() => streamGates.get("FIRST_TURN_TOOL_SMOKE").started, "first-turn tool response is held before completion");
  await wait(() => liveRuntime(firstTurnTui.screen())?.milliseconds >= 4_000, "first turn accumulates measurable time before synthetic deliveries");
  const beforeSynthetic = liveRuntime(firstTurnTui.screen()).milliseconds;
  await firstTurnTui.save("13-first-turn-before-synthetic");
  const deliveries = [];
  for (let index = 0; index < 2; index++) deliveries.push(await client.session.synthetic({
    sessionID: firstTurnTarget.id, text: `FIRST_TURN_CONTINUE_SMOKE notification ${index}`,
  }));
  streamGates.get("FIRST_TURN_TOOL_SMOKE").resolve();
  await wait(() => streamGates.get("FIRST_TURN_CONTINUE_SMOKE").started, "continued first turn is held after tool and synthetic inputs");
  const firstTurnSnapshot = await loadSnapshot(source, firstTurnTarget.id, new AbortController().signal);
  const firstTurnHistory = viewedMessages(firstTurnSnapshot);
  const firstInput = firstTurnHistory.find(message => message.type === "user" || message.type === "synthetic");
  assert.ok(firstInput);
  assert.equal(firstTurnSnapshot.sessions.get(firstTurnTarget.id).time.idle, undefined, "host has not settled the first execution");
  assert.ok(!firstTurnHistory.some(message => message.type === "idle"), "first-turn history has no idle marker yet");
  assert.ok(firstTurnHistory.some(message => message.type === "assistant" && message.finish === "tool-calls"));
  assert.ok(deliveries.every(input => firstTurnHistory.some(message => message.type === "synthetic" && message.id === input.id)), "both native synthetic inbox items were delivered");
  const preparedFirstTurn = prepareRuntime(firstTurnHistory, false, firstTurnSnapshot.sessions.get(firstTurnTarget.id).time);
  assert.equal(preparedFirstTurn.turn.started, firstInput.time.created);
  assert.deepEqual(preparedFirstTurn.summary, { status: "ready", milliseconds: 0 }, "tools do not create separate native footers");
  const matchFirstTurnElapsed = async (terminal, label = "Run Time") => {
    let observed;
    await wait(async () => {
      const displayed = liveRuntime(terminal.screen(), label);
      if (!displayed) return false;
      const serverNow = await client.rpc(ContextSourceRpc).clock({}, { location: { directory: project } });
      const elapsed = serverNow - firstInput.time.created;
      observed = { displayed: displayed.milliseconds, elapsed };
      return Math.abs(displayed.milliseconds - elapsed) <= 1_250;
    }, `first-turn elapsed matches its original input in ${label}`);
    return observed;
  };
  const afterSynthetic = await matchFirstTurnElapsed(firstTurnTui);
  assert.ok(afterSynthetic.displayed >= beforeSynthetic, "synthetic deliveries cannot reset the visible runtime");
  await firstTurnTui.save("13-first-turn-after-synthetic");
  const reopenedFirstTurnTui = openTui(firstTurnTarget.id, { cols: 180, rows: 48 });
  const reopenedFirstTurn = await matchFirstTurnElapsed(reopenedFirstTurnTui);
  await reopenedFirstTurnTui.save("13-first-turn-reopened");
  // Exercise terminal focus envelopes, not a claim of a physical macOS display switch.
  reopenedFirstTurnTui.send("\x1b[O");
  await new Promise(resolve => setTimeout(resolve, 600));
  reopenedFirstTurnTui.send("\x1b[I");
  const focusedFirstTurn = await matchFirstTurnElapsed(reopenedFirstTurnTui);
  assert.ok(focusedFirstTurn.displayed >= reopenedFirstTurn.displayed, "terminal refocus cannot shrink the original turn");
  reopenedFirstTurnTui.click(sidebarTitle);
  const compactFirstTurn = await matchFirstTurnElapsed(reopenedFirstTurnTui, "Run Time (this session)");
  await reopenedFirstTurnTui.save("13-first-turn-usage-compact");
  reopenedFirstTurnTui.send("d");
  const detailedFirstTurn = await matchFirstTurnElapsed(reopenedFirstTurnTui, "Run Time (this session)");
  await reopenedFirstTurnTui.save("13-first-turn-usage-detailed");
  streamGates.get("FIRST_TURN_CONTINUE_SMOKE").resolve();
  await client.session.wait({ sessionID: firstTurnTarget.id });
  const firstTurnNative = await ownRuntime(firstTurnTarget.id);
  await wait(() => runtimeRow(firstTurnTui.screen(), firstTurnNative) && runtimeRow(reopenedFirstTurnTui.screen(), firstTurnNative), "first-turn elapsed settles to its full native duration after the first idle");
  await reopenedFirstTurnTui.save("13-first-turn-completed");
  const firstTurnRuntime = { session: firstTurnTarget.id, firstInput: firstInput.time.created, deliveries: deliveries.map(input => input.id), beforeSynthetic, afterSynthetic, reopened: reopenedFirstTurn, focused: focusedFirstTurn, compact: compactFirstTurn, detailed: detailedFirstTurn, native: firstTurnNative };
  console.log("PASS: first-turn synthetic/tool continuations, new TUI restoration and terminal refocus retain elapsed runtime before the first idle");

  await writeFile(path.join(work, "result.json"), JSON.stringify({ version: host.version, binary: opencode, root: root.id, child: child.id, switchTarget: switchTarget.id, officialTarget: officialTarget.id, total: tree.total, calls: treeCalls, cost: tree.cost, officialFallbackCost: officialSummary.cost, performance, nativePerformance, switchPerformance, responses: { session: responsesTarget.id, live: responsesLive, performance: responsesPerformance }, concentratedResponses, runtime: runtimeResults, firstTurnRuntime, performanceLifecycle: { sessions: waitingIDs, acceleratedAge: age, waitingTtft, activitySnapshots }, context: { used: 1270, limitBefore: 128000, limitAfter: 32000, percentAfter: "4.0" }, hostSemantics: { session: semanticsTarget.id, fork: fork.id, inheritedCopies: inherited.length, forkTotal: forkSummary.total, compactionStatus: compaction.status }, package: packageFile, files }, null, 2));
};

try {
  await run();
} finally {
  orphanMonitor?.dispose();
  for (const gate of streamGates.values()) gate.resolve();
  responsesGates.burst.resolve(); responsesGates.finish.resolve();
  eventController.abort();
  await eventCapture;
  for (const [index, terminal] of terminals.entries()) {
    await terminal.save(`final-${index}`);
    terminal.process.kill("SIGTERM");
    terminal.terminal.dispose();
  }
  server.kill("SIGTERM");
  mock.closeAllConnections();
  await new Promise(resolve => mock.close(resolve));
  await writeFile(path.join(work, "server.log"), serverLog.replace(/server password \S+/g, "server password [redacted]"));
  await writeFile(path.join(work, "requests.json"), JSON.stringify(requests, null, 2));
  await writeFile(path.join(work, "stream-events.json"), JSON.stringify(streamEvents, null, 2));
}
