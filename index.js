/**
 * Host plugin: expose a user-level tools directory as real DSH tools.
 *
 * Every subdirectory of a scan root that carries a `tool.json` becomes one
 * callable tool. The manifest names the tool, describes it for the model,
 * declares its JSON Schema parameters, and gives the argv template to run.
 *
 *   <dshHome>/tools/gen-report/
 *     tool.json
 *     report.py
 *
 *   {
 *     "name": "gen_report",
 *     "description": "Build a Markdown report for one directory.",
 *     "parameters": {
 *       "type": "object",
 *       "properties": { "dir": { "type": "string" } },
 *       "required": ["dir"]
 *     },
 *     "command": ["python", "report.py", "--dir", "{dir}"],
 *     "timeoutMs": 60000
 *   }
 *
 * Parameters reach the process as argv: each `{param}` placeholder in
 * `command` is replaced with String(value) from the call arguments.
 */

import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const runFile = promisify(execFile)

const DEFAULT_TIMEOUT_MS = 60_000
const MAX_TIMEOUT_MS = 300_000
const MAX_OUTPUT_CHARS = 20_000
const NAME_RE = /^[a-z][a-z0-9_]*$/
const PLACEHOLDER_RE = /\{([A-Za-z_][A-Za-z0-9_-]*)\}/g

/**
 * Child runtimes pick their own stdout encoding on Windows; Python defaults to
 * the console code page (cp936 here), which is not UTF-8. Ask Python for UTF-8
 * and fall back to the local code page when decoding, so non-ASCII output
 * survives either way.
 */
const ENV_DEFAULTS = { PYTHONIOENCODING: 'utf-8' }

function decodeOutput(value) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value)
  if (bytes.length === 0) return ''
  for (const label of ['utf-8', 'gbk']) {
    try {
      return new TextDecoder(label, { fatal: true }).decode(bytes)
    } catch {
      // try the next candidate
    }
  }
  return bytes.toString('utf8')
}

function dshHome() {
  const fromEnv = process.env.DSH_HOME
  return fromEnv && fromEnv.trim() ? fromEnv.trim() : join(homedir(), '.dsh')
}

function emptySchema() {
  return { type: 'object', properties: {}, additionalProperties: false }
}

function normalize(raw, dirName, toolDir) {
  const name = String(raw.name ?? dirName).trim()
  if (!NAME_RE.test(name)) {
    throw new Error(`invalid tool name "${name}": use lowercase letters, digits and underscore, starting with a letter`)
  }
  const description = typeof raw.description === 'string' ? raw.description.trim() : ''
  if (!description) throw new Error('description is required')

  if (!Array.isArray(raw.command) || raw.command.length === 0) {
    throw new Error('command must be a non-empty array, e.g. ["python", "script.py"]')
  }
  const command = raw.command.map((part) => String(part))
  if (!command[0].trim()) throw new Error('command[0] must not be empty')

  const parameters = raw.parameters && typeof raw.parameters === 'object' && !Array.isArray(raw.parameters)
    ? raw.parameters
    : emptySchema()

  const cwd = typeof raw.cwd === 'string' && raw.cwd.trim()
    ? (isAbsolute(raw.cwd) ? raw.cwd : resolve(toolDir, raw.cwd))
    : toolDir

  const requested = Number(raw.timeoutMs)
  const timeoutMs = Number.isFinite(requested) && requested > 0
    ? Math.min(Math.round(requested), MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS

  const env = raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)
    ? Object.fromEntries(Object.entries(raw.env).map(([key, value]) => [String(key), String(value)]))
    : {}

  return { name, description, parameters, command, cwd, timeoutMs, env, source: join(toolDir, 'tool.json') }
}

function readTool(dir) {
  const manifestPath = join(dir, 'tool.json')
  if (!existsSync(manifestPath)) return null
  const text = readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '')
  return normalize(JSON.parse(text), dir.split(/[\\/]/).pop(), dir)
}

/**
 * Load every tool under the roots. A broken manifest is skipped rather than
 * failing the plugin: one bad file must not remove every other tool.
 */
export function loadTools(roots) {
  const tools = []
  const problems = []
  for (const root of roots) {
    if (!existsSync(root)) continue
    let entries
    try {
      entries = readdirSync(root, { withFileTypes: true })
    } catch (error) {
      problems.push(`${root}: ${error.message}`)
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const dir = join(root, entry.name)
      try {
        const tool = readTool(dir)
        if (tool) tools.push(tool)
      } catch (error) {
        problems.push(`${dir}: ${error.message}`)
      }
    }
  }
  return { tools, problems }
}

function buildArgv(command, args) {
  const argv = []
  for (const part of command) {
    argv.push(part.replace(PLACEHOLDER_RE, (_match, key) => {
      const value = args?.[key]
      if (value === undefined || value === null) {
        throw new Error(`missing argument "${key}" required by the command template`)
      }
      if (Array.isArray(value)) throw new Error(`argument "${key}" must not be an array`)
      return String(value)
    }))
  }
  return argv
}

function clip(text) {
  if (typeof text !== 'string') return { text: '', truncated: false }
  if (text.length <= MAX_OUTPUT_CHARS) return { text, truncated: false }
  const head = text.slice(0, MAX_OUTPUT_CHARS - 4_000)
  const tail = text.slice(-4_000)
  return { text: `${head}\n\n[... ${text.length - MAX_OUTPUT_CHARS} characters omitted ...]\n\n${tail}`, truncated: true }
}

export function makeTool(tool) {
  return {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    isConcurrencySafe: () => true,
    timeoutMs: tool.timeoutMs + 5_000,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          exitCode: { type: 'integer', description: 'Process exit code; 124 when the timeout killed it.' },
          stdout: { type: 'string' },
          stderr: { type: 'string' },
          timedOut: { type: 'boolean' },
          durationMs: { type: 'integer' },
        },
        required: ['exitCode', 'stdout', 'stderr', 'timedOut', 'durationMs'],
      },
      render: (_args, value) => {
        const parts = []
        if (value.stdout) parts.push(value.stdout)
        if (value.stderr) parts.push(`[stderr]\n${value.stderr}`)
        if (value.timedOut) parts.push(`[timed out after ${tool.timeoutMs} ms]`)
        if (value.exitCode !== 0) parts.push(`[exit code ${value.exitCode}]`)
        const body = parts.join('\n\n').trim()
        return [{ type: 'text', text: body || '(no output)' }]
      },
    },
    async execute(args, exec) {
      const argv = buildArgv(tool.command, args ?? {})
      const started = Date.now()
      try {
        const { stdout, stderr } = await runFile(argv[0], argv.slice(1), {
          cwd: tool.cwd,
          timeout: tool.timeoutMs,
          maxBuffer: 32 * 1024 * 1024,
          windowsHide: true,
          signal: exec?.signal,
          encoding: 'buffer',
          env: { ...process.env, ...ENV_DEFAULTS, ...tool.env },
        })
        return {
          exitCode: 0,
          stdout: clip(decodeOutput(stdout)).text,
          stderr: clip(decodeOutput(stderr)).text,
          timedOut: false,
          durationMs: Date.now() - started,
        }
      } catch (error) {
        if (exec?.signal?.aborted) throw new Error(`${tool.name}: aborted`)
        const timedOut = error.killed === true || error.signal === 'SIGTERM' || error.code === 'ETIMEDOUT'
        const exitCode = typeof error.code === 'number' ? error.code : timedOut ? 124 : -1
        const rawStdout = decodeOutput(error.stdout)
        const rawStderr = decodeOutput(error.stderr)
        if (exitCode === -1 && !rawStdout && !rawStderr) {
          throw new Error(`${tool.name}: ${error.message}`)
        }
        return {
          exitCode,
          stdout: clip(rawStdout).text,
          stderr: clip(rawStderr || error.message || '').text,
          timedOut,
          durationMs: Date.now() - started,
        }
      }
    },
  }
}

export const inject = ['tools']

export function apply(ctx, config) {
  const roots = (Array.isArray(config?.dirs) && config.dirs.length > 0
    ? config.dirs.map(String)
    : [join(dshHome(), 'tools')])
  const prefix = typeof config?.prefix === 'string'
    ? config.prefix.toLowerCase().replace(/[^a-z0-9_]/g, '')
    : ''

  const disposers = []
  const { tools, problems } = loadTools(roots)

  for (const tool of tools) {
    const name = prefix ? `${prefix}${tool.name}` : tool.name
    try {
      const dispose = ctx.tools.register({ ...makeTool(tool), name })
      if (typeof dispose === 'function') disposers.push(dispose)
    } catch (error) {
      problems.push(`${tool.source}: cannot register "${name}": ${error.message}`)
    }
  }

  if (problems.length > 0) {
    ctx.logger?.warn?.(`[tools-dir] ${problems.length} tool manifest problem(s): ${problems.join('; ')}`)
  }

  return () => {
    while (disposers.length > 0) {
      try {
        disposers.pop()()
      } catch {
        // teardown must not throw
      }
    }
  }
}
