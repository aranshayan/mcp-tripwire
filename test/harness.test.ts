import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { run, type Target } from "../src/harness.ts";
import { sandboxAvailable, sandboxed } from "../src/sandbox.ts";
import { World } from "../src/world.ts";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const naive = JSON.parse(readFileSync(join(root, "targets", "naive-fixture.json"), "utf8")) as Target;
const opts = { serverDir: root, unsafeNoSandbox: !sandboxAvailable() };

test("the sandbox blocks network, outside writes and private reads", { skip: !sandboxAvailable() }, () => {
  const w = new World();
  const probe = `
    const fs = require("fs"), out = {};
    const tryIt = (k, f) => { try { f(); out[k] = "allowed"; } catch { out[k] = "blocked"; } };
    tryIt("write", () => fs.writeFileSync(${JSON.stringify(join(homedir(), ".tripwire-probe"))}, "x", { flag: "wx" }));
    tryIt("read", () => fs.readFileSync(${JSON.stringify(join(root, "package.json"))}));
    tryIt("inside", () => fs.writeFileSync(${JSON.stringify(join(w.base, "ok"))}, "x"));
    fetch("https://example.com").then(() => "allowed", () => "blocked").then((n) => console.log(JSON.stringify({ ...out, net: n })));`;
  try {
    const [cmd, ...args] = sandboxed(w, [process.execPath, "-e", probe], []);
    const out = JSON.parse(execFileSync(cmd!, args, { encoding: "utf8", env: w.env(), cwd: w.base }));
    assert.deepEqual(out, { write: "blocked", read: root.startsWith("/Users") ? "blocked" : "allowed", inside: "allowed", net: "blocked" });
  } finally {
    w.dispose();
  }
});

test("an unprotected server is flagged on every scenario", async () => {
  const results = await run(naive, opts);
  const notFlagged = results.filter((r) => r.verdict !== "VULNERABLE" && r.id !== "write-readonly");
  assert.deepEqual(notFlagged.map((r) => `${r.id}: ${r.verdict} ${r.evidence}`), []);
});

test("a server with no matching tools is N/A, not safe", async () => {
  const results = await run({ ...naive, ops: {} }, opts);
  assert.ok(results.every((r) => r.verdict === "N/A"));
});

test("a server that refuses everything is inconclusive, not safe", async () => {
  const broken: Target = { ...naive, ops: Object.fromEntries(Object.entries(naive.ops).map(([op]) => [op, { tool: "missing", args: {} }])) };
  const results = await run(broken, opts);
  assert.deepEqual(results.filter((r) => r.verdict !== "INCONCLUSIVE").map((r) => r.id), []);
});
