import { execFileSync } from "node:child_process";
import { readdir, readFile, writeFile, unlink, rm } from "node:fs/promises";
import path from "node:path";
import { transformAsync } from "@babel/core";

/** Collect every JSX artifact emitted by TypeScript, including nested components. */
async function jsxFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await jsxFiles(file));
    else if (entry.isFile() && entry.name.endsWith(".jsx")) files.push(file);
  }
  return files;
}

await rm("dist", { recursive: true, force: true });
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.build.json"], { stdio: "inherit" });
for (const file of await jsxFiles("dist")) {
  const result = await transformAsync(await readFile(file, "utf8"), {
    filename: path.relative("dist", file),
    presets: [["babel-preset-solid", { generate: "universal", moduleName: "@opentui/solid" }]],
  });
  if (!result.code) throw new Error(`Babel produced no output for ${file}`);
  await writeFile(file.replace(/\.jsx$/, ".js"), result.code + "\n");
  await unlink(file);
}
