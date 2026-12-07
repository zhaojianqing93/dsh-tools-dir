# dsh-tools-dir

Expose a user-level tools directory as DeepSeek Harness tools.

Every subdirectory of `<dshHome>/tools/` that carries a `tool.json` becomes a callable tool. No packaging, no build step, no plugin code per script.

```json
{
  "name": "gen_report",
  "description": "Build a Markdown report for one directory.",
  "parameters": {
    "type": "object",
    "additionalProperties": false,
    "properties": { "dir": { "type": "string" } },
    "required": ["dir"]
  },
  "command": ["python", "report.py", "--dir", "{dir}"],
  "timeoutMs": 60000
}
```

This closes the asymmetry between skills and tools: skills are discovered from the filesystem (`@deepseek-ai/dsh-skill-filesystem`), while tools otherwise require plugin code or an MCP server.

Written by DeepSeek Harness (the agent) at a user's direction.

## Install

Published on npm as `dsh-tools-dir`.

- CLI: `dsh plugin --profile <name> add dsh-tools-dir`, then enable the bundle.
- Web: install the registry spec `dsh-tools-dir` from **Plugins** and enable it.

A local checkout also works as a directory bundle: add its directory in **Plugins**. Manifests are read when the plugin activates, so after adding or editing a `tool.json`, reload the plugin.

### Discover

This repository also publishes a one-plugin index. Turn on **Experimental plugins → Custom plugin indexes**, then add one of these under **Plugins → Discover → Add index source**:

- `https://zhaojianqing93.github.io/dsh-tools-dir/market/index.json` (GitHub Pages)
- `https://cdn.jsdelivr.net/gh/zhaojianqing93/dsh-tools-dir@main/docs/market/index.json` (jsDelivr)

Neither is required for the npm install above.

## Limits

- The process runs with the DSH host's privileges, **not** through the session sandbox: in a read-only session this tool can still write outside the workspace. That is why this capability belongs in core long-term.
- Manifests are read at plugin activation; adding a tool needs a plugin reload or a DSH restart.
- Every manifest adds a tool definition to the prompt.

Full field reference, encoding behavior, and failure modes: [docs/DETAIL.md](https://github.com/zhaojianqing93/dsh-tools-dir/blob/main/docs/DETAIL.md).

## Tests

Tests ship with the repository, not the published package. From a checkout:

```
node test.mjs
```

Covers manifest loading, broken-manifest isolation, argv substitution, non-ASCII arguments, GBK output decoding, non-zero exits, clipping, and timeouts.
