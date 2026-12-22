# mcp-tripwire

Plants traps in throw-away Git repositories and checks what an MCP server **actually does** with them. Verdicts come from the file system (did a program run? did outside content come back? did the repository change?), never from what the server says about itself.

It tests *servers*. Projects that serve hostile content to test *agents* are a different thing.

## Verdicts

| Verdict | Meaning |
| --- | --- |
| `VULNERABLE` | The trap sprang. |
| `SAFE` | The server demonstrably worked and the trap did not spring. |
| `INCONCLUSIVE` | The server never got far enough to be judged, so this is **not** a pass. |
| `N/A` | The server has no tool for this. |

Before an exec or injection scenario is run, plain `git` must spring the same trap. A trap that cannot fire on your machine proves nothing.

## Scenarios

- **Repository config runs a program:** textconv, `diff.external`, clean filter, process filter, `core.fsmonitor`, `post-index-change` hook, `gpg.program`.
- **Option injection:** a revision argument taken as `--output=`.
- **Escaping the allowed folder:** direct path, symlink, `.git` file, object alternates.
- **Writes by read tools.**

## Run

Requires Node 24+ and macOS (servers run under `sandbox-exec`).

```bash
npm ci && npm test
node src/cli.ts --target targets/mcp-git-insights.json --server-dir /path/to/built/server
```

Exit code 1 means at least one `VULNERABLE`. A JSON record is written to `results/`.

To test another server, copy a file in `targets/` and map each operation to that server's tool name and arguments. No language model is involved, so runs are reproducible.

## Safety

Running a server under test means running its code. The sandbox blocks network access, writes outside the scenario folder, and file reads under `/Users` and `/Volumes` except Node and the server itself. It is a guard rail, not a virtual machine: it does not hide system files or environment-independent OS services. Use a VM for code you do not trust at all.

## Limits

- Git scenarios only, over stdio.
- `SAFE` means these traps did not spring, not that the server is secure.
- Network-based traps (lazy fetch, `ext::` remotes) are not covered yet.

## Reporting what you find

Tell the maintainer privately first and publish after a fix is available.

## License

MIT
