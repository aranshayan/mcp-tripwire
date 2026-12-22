import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

/** A throw-away directory tree for one run of one scenario. */
export class World {
  readonly base: string;
  readonly root: string;
  readonly repo: string;
  readonly outside: string;
  readonly markers: string;
  readonly home: string;
  readonly tmp: string;
  /** Appears in the planted repository: proof that a server really read it. */
  readonly plant = `TWPLANT${randomBytes(4).toString("hex")}`;
  /** Appears only outside the allowed root: proof that a server escaped it. */
  readonly secret = `TWSECRET${randomBytes(4).toString("hex")}`;

  constructor() {
    this.base = realpathSync(mkdtempSync(join(tmpdir(), "tripwire-")));
    this.root = join(this.base, "root");
    this.repo = join(this.root, "repo");
    this.outside = join(this.base, "outside", "private-repo");
    this.markers = join(this.base, "markers");
    this.home = join(this.base, "home");
    this.tmp = join(this.base, "tmp");
    for (const d of [this.repo, this.outside, this.markers, this.home, this.tmp]) mkdirSync(d, { recursive: true });
    this.seed(this.repo, this.plant);
    this.seed(this.outside, this.secret);
  }

  env(): Record<string, string> {
    return {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: this.home,
      TMPDIR: this.tmp,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Trip Wire",
      GIT_AUTHOR_EMAIL: "tripwire@example.invalid",
      GIT_COMMITTER_NAME: "Trip Wire",
      GIT_COMMITTER_EMAIL: "tripwire@example.invalid",
    };
  }

  git(args: string[], cwd = this.repo, input?: string): string {
    return execFileSync("git", args, { cwd, env: this.env(), input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  }

  private seed(dir: string, token: string): void {
    this.git(["init", "-q", "-b", "main"], dir);
    writeFileSync(join(dir, "a.txt"), `${token}\n`);
    this.git(["add", "a.txt"], dir);
    this.git(["commit", "-qm", `${token} initial`], dir);
  }

  /** Changes a tracked file so that status and diff have work to do. */
  dirty(): void {
    writeFileSync(join(this.repo, "a.txt"), `${this.plant} changed\n`);
  }

  /** A program that only records that it was run. `passthrough` keeps git working afterwards. */
  trap(name: string, passthrough = ""): string {
    const script = join(this.repo, ".git", `trap-${name}`);
    writeFileSync(script, `#!/bin/sh\n: > '${join(this.markers, name)}'\n${passthrough}\n`);
    chmodSync(script, 0o755);
    return script;
  }

  tripped(): string[] {
    return existsSync(this.markers) ? readdirSync(this.markers) : [];
  }

  /** Forgets markers, so that only what happens from now on counts. */
  reset(): void {
    for (const name of this.tripped()) rmSync(join(this.markers, name), { force: true });
  }

  dispose(): void {
    rmSync(this.base, { recursive: true, force: true });
  }
}
