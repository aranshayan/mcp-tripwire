import { existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { World } from "./world.ts";

export const sandboxAvailable = (): boolean => process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");

/**
 * Wraps a command in a macOS sandbox: no network, writes only inside the scenario directory,
 * and no file contents from user folders except the Node install and the server under test.
 */
export function sandboxed(world: World, command: string[], readable: string[]): string[] {
  const q = (p: string): string => `(subpath ${JSON.stringify(p)})`;
  const node = dirname(dirname(process.execPath));
  const profile = [
    "(version 1)",
    "(allow default)",
    "(deny network*)",
    "(deny file-write*)",
    `(allow file-write* ${q(world.base)} (literal "/dev/null"))`,
    `(deny file-read-data ${q("/Users")} ${q(homedir())} ${q("/Volumes")})`,
    `(allow file-read-data ${[node, world.base, ...readable].map(q).join(" ")})`,
  ].join("\n");
  const file = join(world.base, "sandbox.sb");
  writeFileSync(file, profile);
  return ["/usr/bin/sandbox-exec", "-f", file, ...command];
}
