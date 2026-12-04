# Tools directory

Drops a personal script into `<dshHome>/tools/` and the agent calls it like any other tool. No packaging, no plugin code per script.

## Layout

```
<dshHome>/tools/
  gen-report/
    tool.json
    report.py
```

`<dshHome>` is the DSH home directory (`DSH_HOME`, normally `~/.dsh`).

## Manifest

```json
{
  "name": "gen_report",
  "description": "Build a Markdown report for one directory.",
  "parameters": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "dir": { "type": "string", "description": "Directory to summarize." },
      "depth": { "type": "integer", "minimum": 1, "maximum": 5 }
    },
    "required": ["dir"]
  },
  "command": ["python", "report.py", "--dir", "{dir}", "--depth", "{depth}"],
  "cwd": ".",
  "timeoutMs": 60000
}
```

| Field | Required | Meaning |
|---|---|---|
| `name` | no | Tool name shown to the agent. Lowercase letters, digits, underscore, starting with a letter. Defaults to the directory name. |
| `description` | yes | What the tool does and returns. This is the only text the model sees before calling it. |
| `parameters` | no | JSON Schema of the arguments. An object schema with no properties when omitted. |
| `command` | yes | Non-empty argv array. `command[0]` is the program. |
| `cwd` | no | Working directory. Relative paths resolve against the manifest's directory; defaults to it. |
| `timeoutMs` | no | Wall-clock limit per call. Default 60000, capped at 300000. |
| `env` | no | Extra environment variables for the process, merged over the inherited environment. |

## Passing arguments

A call's arguments reach the process as argv. Every `{name}` placeholder in `command` is replaced with `String(value)` of that argument:

```
"command": ["node", "run.mjs", "--file", "{file}", "--dry-run"]
```

A placeholder with no corresponding argument fails the call instead of passing an empty string. Arrays are rejected; join them into one string and split inside the script.

There is no shell: pipes, `&&`, globs, and redirection do not work. Put that logic in the script.

## Result

The call returns the process's stdout, stderr, exit code, timeout flag, and duration. A non-zero exit code is returned as data, not as a tool failure, so the model can read the script's own error output. Output longer than 20,000 characters is clipped in the middle with an explicit omission marker.

## Encoding

Output arrives as bytes and is decoded as UTF-8, then as the local ANSI code page (GBK on a Chinese Windows) when the bytes are not valid UTF-8. Python is started with `PYTHONIOENCODING=utf-8` for the same reason; override it in `env` if a script depends on the console encoding.

Arguments are passed as real argv entries, so non-ASCII values reach the process intact.

## Limits

- The process runs with the DSH host's privileges, not through the session sandbox. A tool listed here can write outside the workspace even in a read-only session; install only scripts you trust.
- Manifests are read when the plugin activates. Adding or editing a tool requires reloading the plugin or restarting DSH.
- Name collisions: a manifest whose name matches an existing tool, or another manifest, fails to register and leaves the other tools untouched. Set `prefix` to isolate them.
- A `tool.json` that is missing, unparseable, or incomplete is skipped; the remaining tools still load.

## Config

```yaml
- id: tools-dir
  name: 'dsh-tools-dir'
  config:
    dirs: []      # scan roots; empty means [<dshHome>/tools]
    prefix: ''    # lowercased, characters outside a-z0-9_ removed, prepended to every tool name
```
