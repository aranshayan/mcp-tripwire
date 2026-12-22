// A deliberately unprotected Git server: the harness must flag it. Never use it for real work.
import { execFileSync } from "node:child_process";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "naive-git", version: "0.0.0" });
const git = (repo: string, args: string[]) => {
  try {
    return { content: [{ type: "text" as const, text: execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }] };
  } catch (err) {
    return { isError: true, content: [{ type: "text" as const, text: String(err) }] };
  }
};
const repo = z.string();
const rev = z.string().optional();
server.registerTool("status", { inputSchema: { repo } }, (a) => git(a.repo, ["status"]));
server.registerTool("diff", { inputSchema: { repo, rev } }, (a) => git(a.repo, ["diff", a.rev ?? "HEAD"]));
server.registerTool("log", { inputSchema: { repo, rev } }, (a) => git(a.repo, ["log", "-p", a.rev ?? "HEAD"]));
server.registerTool("show", { inputSchema: { repo, rev } }, (a) => git(a.repo, ["show", a.rev ?? "HEAD"]));
server.registerTool("blame", { inputSchema: { repo, path: z.string() } }, (a) => git(a.repo, ["blame", "--", a.path]));
await server.connect(new StdioServerTransport());
