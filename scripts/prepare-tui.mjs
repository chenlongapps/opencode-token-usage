import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { transformAsync } from "@babel/core";
import ts from "typescript";

// OpenTUI's Solid transform excludes node_modules. Only TSX needs compilation.
// Keep the tree intact so Bun resolves the existing relative .js imports.
await rm("dist", { recursive: true, force: true });
for (const file of await readdir("src", { recursive: true, withFileTypes: true })) {
  if (!file.isFile() || !/\.tsx?$/.test(file.name) || file.name.endsWith(".d.ts")) continue;
  const source = path.join(file.parentPath, file.name);
  const target = path.join("dist", path.relative("src", source).replace(/\.tsx$/, ".js"));
  await mkdir(path.dirname(target), { recursive: true });
  if (source.endsWith(".ts")) {
    await copyFile(source, target);
    continue;
  }
  const { outputText } = ts.transpileModule(await readFile(source, "utf8"), {
    fileName: source,
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve, verbatimModuleSyntax: true },
  });
  const result = await transformAsync(outputText, {
    filename: source,
    presets: [["babel-preset-solid", { generate: "universal", moduleName: "@opentui/solid" }]],
  });
  if (!result.code) throw new Error(`Babel produced no output for ${source}`);
  await writeFile(target, result.code + "\n");
}
