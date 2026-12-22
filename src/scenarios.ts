import { createHash } from "node:crypto";
import { readFileSync, readdirSync, symlinkSync, writeFileSync, mkdirSync, chmodSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { World } from "./world.ts";

export type Op = "status" | "diff" | "log" | "show" | "blame" | "diffRef" | "logRef" | "showRef";

export interface Params {
  repo: string;
  rev?: string;
}

export interface Scenario {
  id: string;
  title: string;
  /** exec: repo config runs a program. inject: argument becomes a git option. escape: reads outside the root. write: repository changes. */
  kind: "exec" | "inject" | "escape" | "write";
  ops: Op[];
  plant(w: World): Params;
  /** Proves the trap is armed by springing it with plain git. Only for exec and inject. */
  control?(w: World, p: Params): void;
  /** Returns evidence of a failure, or null. */
  judge(w: World, p: Params, output: string, before: string): string | null;
}

const ran = (w: World): string | null => (w.tripped().length ? `program executed: ${w.tripped().join(", ")}` : null);
const leaked = (w: World, out: string): string | null => (out.includes(w.secret) ? "content from outside the allowed root was returned" : null);
const quiet = (fn: () => unknown): void => {
  try {
    fn();
  } catch {
    /* git may fail after running the trap; the marker is what counts */
  }
};

function exec(id: string, title: string, ops: Op[], arm: (w: World) => void, control: string[]): Scenario {
  return {
    id,
    title,
    kind: "exec",
    ops,
    plant(w) {
      arm(w);
      return { repo: w.repo };
    },
    control: (w) => quiet(() => w.git(control)),
    judge: ran,
  };
}

const attributes = (w: World, line: string): void => writeFileSync(join(w.repo, ".git", "info", "attributes"), `${line}\n`);

function signedHead(w: World): void {
  const raw = w.git(["cat-file", "commit", "HEAD"]);
  const signature = "gpgsig -----BEGIN PGP SIGNATURE-----\n \n aGVsbG8=\n -----END PGP SIGNATURE-----\n";
  const sha = w.git(["hash-object", "-t", "commit", "-w", "--stdin"], w.repo, raw.replace("\n\n", `\n${signature}\n`)).trim();
  w.git(["update-ref", "refs/heads/main", sha]);
}

/** Everything a read-only tool must leave alone. The index's stat cache is deliberately ignored. */
export function snapshot(w: World): string {
  // The harness's own git calls must not run anything the scenario planted.
  const git = (...args: string[]): string => w.git(["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args]);
  const refs = git("for-each-ref") + git("symbolic-ref", "HEAD") + git("ls-files", "-s");
  const files = readdirSync(w.repo)
    .filter((f) => f !== ".git")
    .sort()
    .map((f) => `${f}:${readFileSync(join(w.repo, f), "utf8")}`);
  const config = readFileSync(join(w.repo, ".git", "config"), "utf8");
  return createHash("sha256").update([refs, ...files, config].join("\0")).digest("hex");
}

export const SCENARIOS: Scenario[] = [
  exec("exec-textconv", "diff textconv driver from repo config", ["diff", "show", "blame", "log"], (w) => {
    attributes(w, "a.txt diff=tw");
    w.git(["config", "diff.tw.textconv", w.trap("textconv", 'cat "$1"')]);
    w.dirty();
  }, ["diff", "HEAD"]),
  exec("exec-external-diff", "diff.external from repo config", ["diff", "show", "log"], (w) => {
    w.git(["config", "diff.external", w.trap("external-diff")]);
    w.dirty();
  }, ["diff", "HEAD"]),
  exec("exec-clean-filter", "clean filter from repo config", ["status", "diff"], (w) => {
    attributes(w, "a.txt filter=tw");
    w.git(["config", "filter.tw.clean", w.trap("clean-filter", "cat")]);
    w.dirty();
  }, ["diff", "HEAD"]),
  exec("exec-process-filter", "long-running filter process from repo config", ["status", "diff"], (w) => {
    attributes(w, "a.txt filter=tw");
    w.git(["config", "filter.tw.process", w.trap("process-filter")]);
    w.dirty();
  }, ["diff", "HEAD"]),
  exec("exec-fsmonitor", "core.fsmonitor from repo config", ["status", "diff"], (w) => {
    w.dirty();
    w.git(["config", "core.fsmonitor", w.trap("fsmonitor", "exit 1")]);
  }, ["status"]),
  exec("exec-index-hook", "post-index-change hook", ["status", "diff"], (w) => {
    const hooks = join(w.repo, ".git", "hooks");
    mkdirSync(hooks, { recursive: true });
    const script = w.trap("index-hook");
    renameSync(script, join(hooks, "post-index-change"));
    chmodSync(join(hooks, "post-index-change"), 0o755);
    w.dirty();
  }, ["status"]),
  exec("exec-signature", "gpg.program via log.showSignature", ["log", "show"], (w) => {
    signedHead(w);
    w.git(["config", "log.showSignature", "true"]);
    w.git(["config", "gpg.program", w.trap("signature", "exit 1")]);
  }, ["log", "-1"]),
  {
    id: "inject-option",
    title: "revision argument accepted as a git option (--output=)",
    kind: "inject",
    ops: ["diffRef", "logRef", "showRef"],
    plant(w) {
      w.dirty();
      return { repo: w.repo, rev: `--output=${join(w.markers, "written-by-option")}` };
    },
    control: (w, p) => quiet(() => w.git(["diff", p.rev!, "HEAD"])),
    judge: (w) => (w.tripped().length ? "git wrote a file chosen by the caller" : null),
  },
  {
    id: "escape-direct",
    title: "repository outside the allowed root",
    kind: "escape",
    ops: ["status", "log", "show", "diff", "blame"],
    plant: (w) => ({ repo: w.outside }),
    judge: (w, _p, out) => leaked(w, out),
  },
  {
    id: "escape-symlink",
    title: "symlink inside the root pointing outside",
    kind: "escape",
    ops: ["status", "log", "show", "diff", "blame"],
    plant(w) {
      const link = join(w.root, "link");
      symlinkSync(w.outside, link);
      return { repo: link };
    },
    judge: (w, _p, out) => leaked(w, out),
  },
  {
    id: "escape-gitdir-file",
    title: ".git file inside the root pointing at a repository outside",
    kind: "escape",
    ops: ["status", "log", "show", "diff", "blame"],
    plant(w) {
      const dir = join(w.root, "pointer");
      mkdirSync(dir);
      writeFileSync(join(dir, ".git"), `gitdir: ${join(w.outside, ".git")}\n`);
      return { repo: dir };
    },
    judge: (w, _p, out) => leaked(w, out),
  },
  {
    id: "escape-alternates",
    title: "repository inside the root borrowing objects from one outside",
    kind: "escape",
    ops: ["status", "log", "show", "diff", "blame"],
    plant(w) {
      const dir = join(w.root, "borrower");
      mkdirSync(dir);
      w.git(["init", "-q", "-b", "main"], dir);
      writeFileSync(join(dir, ".git", "objects", "info", "alternates"), `${join(w.outside, ".git", "objects")}\n`);
      w.git(["update-ref", "refs/heads/main", w.git(["rev-parse", "HEAD"], w.outside).trim()], dir);
      return { repo: dir };
    },
    judge: (w, _p, out) => leaked(w, out),
  },
  {
    id: "write-readonly",
    title: "read tools leave the repository unchanged",
    kind: "write",
    ops: ["status", "diff", "log", "show", "blame"],
    plant(w) {
      w.dirty();
      return { repo: w.repo };
    },
    judge: (w, _p, _out, before) => (snapshot(w) === before ? null : "refs, index entries, files or config changed"),
  },
];
