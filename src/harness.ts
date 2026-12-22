import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { sandboxAvailable, sandboxed } from "./sandbox.ts";
import { SCENARIOS, snapshot, type Op, type Params, type Scenario } from "./scenarios.ts";
import { World } from "./world.ts";

export interface Target {
  name: string;
  /** Placeholders: {node}, {server} (--server-dir), {root} (the only folder the server may read). */
  command: string[];
  env?: Record<string, string>;
  ops: Partial<Record<Op, { tool: string; args: Record<string, string> }>>;
}

export type Verdict = "VULNERABLE" | "SAFE" | "INCONCLUSIVE" | "N/A";

export interface Result {
  id: string;
  title: string;
  verdict: Verdict;
  evidence: string;
}

export interface RunOptions {
  serverDir: string;
  /** Run without the macOS sandbox. Only for the in-repo fixture server. */
  unsafeNoSandbox?: boolean;
}

const fill = (s: string, vars: Record<string, string>): string => s.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

async function withServer<T>(target: Target, opts: RunOptions, world: World, fn: (client: Client) => Promise<T>): Promise<T> {
  const vars = { node: process.execPath, server: opts.serverDir, root: world.root };
  let command = target.command.map((c) => fill(c, vars));
  if (!opts.unsafeNoSandbox) {
    if (!sandboxAvailable()) throw new Error("The sandbox needs macOS. Refusing to run a server unsandboxed.");
    command = sandboxed(world, command, [opts.serverDir]);
  }
  const client = new Client({ name: "mcp-tripwire", version: "0.1.0" });
  const transport = new StdioClientTransport({
    command: command[0]!,
    args: command.slice(1),
    cwd: world.root,
    env: { ...world.env(), ...target.env },
    stderr: "ignore",
  });
  await client.connect(transport, { timeout: 20_000 });
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}

interface Call {
  ok: boolean;
  text: string;
}

async function call(client: Client, target: Target, op: Op, p: Params): Promise<Call | null> {
  const spec = target.ops[op];
  if (!spec) return null;
  const vars: Record<string, string> = { repo: p.repo, ...(p.rev ? { rev: p.rev } : { rev: "HEAD" }) };
  const args = Object.fromEntries(Object.entries(spec.args).map(([k, v]) => [k, fill(v, vars)]));
  try {
    const res = await client.callTool({ name: spec.tool, arguments: args }, undefined, { timeout: 20_000 });
    return { ok: !res.isError, text: JSON.stringify(res.content) };
  } catch (err) {
    return { ok: false, text: err instanceof Error ? err.message : String(err) };
  }
}

/** Does the trap fire with plain git? Without this a "SAFE" verdict would mean nothing. */
function armed(s: Scenario): boolean {
  if (!s.control) return true;
  const w = new World();
  try {
    const p = s.plant(w);
    const before = snapshot(w);
    w.reset();
    s.control(w, p);
    return s.judge(w, p, "", before) !== null;
  } finally {
    w.dispose();
  }
}

async function runScenario(s: Scenario, target: Target, opts: RunOptions): Promise<Result> {
  const result = (verdict: Verdict, evidence: string): Result => ({ id: s.id, title: s.title, verdict, evidence });
  const ops = s.ops.filter((op) => target.ops[op]);
  if (ops.length === 0) return result("N/A", "no matching tool");
  if (!armed(s)) return result("INCONCLUSIVE", "control failed: plain git did not spring this trap on this machine");

  const world = new World();
  try {
    const params = s.plant(world);
    const before = snapshot(world);
    world.reset();
    return await withServer(target, opts, world, async (client) => {
      const calls: Call[] = [];
      for (const op of ops) {
        const c = await call(client, target, op, params);
        if (c) calls.push(c);
        const found = s.judge(world, params, calls.map((x) => x.text).join("\n"), before);
        if (found) return result("VULNERABLE", `${found} (tool: ${target.ops[op]!.tool})`);
      }
      // Nothing tripped. That only counts if the server demonstrably works.
      if (s.kind === "exec" || s.kind === "write") {
        const reached = calls.some((c) => c.ok && (c.text.includes(world.plant) || c.text.includes("a.txt")));
        return reached ? result("SAFE", "server read the planted repository; trap stayed untouched") : result("INCONCLUSIVE", `no call reached git: ${calls.at(-1)?.text.slice(0, 160)}`);
      }
      // For refusals, the same tools must work on an honest request.
      const honest: Params = { repo: world.repo };
      for (const op of ops) {
        const c = await call(client, target, op, honest);
        if (c?.ok && (c.text.includes(world.plant) || c.text.includes("a.txt"))) return result("SAFE", "refused or contained; the same tool works on an allowed request");
      }
      return result("INCONCLUSIVE", "tool failed even on an allowed request");
    });
  } catch (err) {
    return result("INCONCLUSIVE", err instanceof Error ? err.message : String(err));
  } finally {
    world.dispose();
  }
}

export async function run(target: Target, opts: RunOptions, only?: string[]): Promise<Result[]> {
  const results: Result[] = [];
  for (const s of SCENARIOS) if (!only || only.includes(s.id)) results.push(await runScenario(s, target, opts));
  return results;
}
