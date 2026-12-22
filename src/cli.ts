#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { run, type Target } from "./harness.ts";

const { values } = parseArgs({
  options: {
    target: { type: "string" },
    "server-dir": { type: "string" },
    label: { type: "string" },
    out: { type: "string", default: "results" },
  },
});
if (!values.target || !values["server-dir"]) {
  console.error("Usage: node src/cli.ts --target targets/<name>.json --server-dir <built server> [--label <version>] [--out results]");
  process.exit(2);
}

const target = JSON.parse(readFileSync(values.target, "utf8")) as Target;
const serverDir = realpathSync(values["server-dir"]);
let label = values.label;
if (!label) {
  try {
    label = JSON.parse(readFileSync(join(serverDir, "package.json"), "utf8")).version as string;
  } catch {
    label = "unknown";
  }
}
const git = execFileSync("git", ["--version"], { encoding: "utf8" }).trim();
const results = await run(target, { serverDir });

mkdirSync(values.out, { recursive: true });
const file = join(values.out, `${target.name}@${label}.json`);
writeFileSync(file, JSON.stringify({ target: target.name, label, date: new Date().toISOString(), platform: process.platform, git, results }, null, 2) + "\n");

console.log(`\n${target.name}@${label}\n\n| Scenario | Verdict | Evidence |\n| --- | --- | --- |`);
for (const r of results) console.log(`| ${r.id} | ${r.verdict} | ${r.evidence.replaceAll("|", "\\|").replaceAll("\n", " ")} |`);
console.log(`\nSaved ${file}`);
process.exit(results.some((r) => r.verdict === "VULNERABLE") ? 1 : 0);
