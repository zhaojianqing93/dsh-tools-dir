import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadTools, makeTool } from './index.js'

const NODE = process.execPath
const root = mkdtempSync(join(tmpdir(), 'tools-dir-test-'))
const results = []
function check(label, ok, extra = '') {
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  ' + extra : ''}`)
}

function writeManifest(dir, manifest, script) {
  const full = join(root, dir)
  mkdirSync(full, { recursive: true })
  writeFileSync(join(full, 'tool.json'), manifest, 'utf8')
  if (script) writeFileSync(join(full, 'run.mjs'), script, 'utf8')
}

const hello = `console.log('hello ' + process.argv[2] + ' count=' + process.argv[3])`

writeManifest('hello', JSON.stringify({
  name: 'hello_tool',
  description: 'Greets someone.',
  parameters: { type: 'object', properties: { who: { type: 'string' }, n: { type: 'integer' } }, required: ['who'] },
  command: [NODE, 'run.mjs', '{who}', '{n}'],
}), hello)

writeManifest('crash', JSON.stringify({
  name: 'crash_tool',
  description: 'Exits with code 3 and prints to stderr.',
  command: [NODE, '-e', 'console.error("boom"); process.exit(3)'],
}))

writeManifest('badname', JSON.stringify({ name: 'Bad-Name', description: 'x', command: [NODE, '-e', '0'] }))
writeManifest('nocommand', JSON.stringify({ name: 'nocommand', description: 'x' }))
writeManifest('badjson', '{not json')
mkdirSync(join(root, 'emptydir'), { recursive: true })

writeManifest('gbk', JSON.stringify({
  name: 'gbk_tool',
  description: 'Emits GBK-encoded bytes.',
  command: [NODE, '-e', 'process.stdout.write(Buffer.from([0xd6,0xd0,0xce,0xc4]))'],
}))

const { tools, problems } = loadTools([root])
const names = tools.map((t) => t.name).sort()
check('loads valid manifests', names.join(',') === 'crash_tool,gbk_tool,hello_tool', names.join(','))
check('skips 3 broken manifests', problems.length === 3, `problems=${problems.length}`)

const byName = Object.fromEntries(tools.map((t) => [t.name, t]))

const ok = await makeTool(byName.hello_tool).execute({ who: 'dsh', n: 2 }, {})
check('runs with placeholder substitution', ok.stdout.trim() === 'hello dsh count=2', JSON.stringify(ok.stdout))
check('exit code 0', ok.exitCode === 0)

const cjk = await makeTool(byName.hello_tool).execute({ who: '中文', n: 2 }, {})
check('non-ASCII arguments survive', cjk.stdout.trim() === 'hello 中文 count=2', JSON.stringify(cjk.stdout))

const gbk = await makeTool(byName.gbk_tool).execute({}, {})
check('GBK stdout is decoded', gbk.stdout === '中文', JSON.stringify(gbk.stdout))

let missing = ''
try {
  await makeTool(byName.hello_tool).execute({ who: 'dsh' }, {})
  missing = 'no error'
} catch (error) {
  missing = error.message
}
check('missing placeholder argument fails', /missing argument "n"/.test(missing), missing)

const crash = await makeTool(byName.crash_tool).execute({}, {})
check('non-zero exit returns data', crash.exitCode === 3 && crash.stderr.includes('boom'), JSON.stringify(crash.stderr))

const clipped = await makeTool({
  name: 'big',
  description: 'x',
  parameters: { type: 'object', properties: {} },
  command: [NODE, '-e', 'process.stdout.write("x".repeat(30000))'],
  cwd: root,
  timeoutMs: 20000,
  source: 'synthetic',
}).execute({}, {})
check('long output is clipped', clipped.stdout.includes('characters omitted'), String(clipped.stdout.length))

const slow = await makeTool({
  name: 'slow',
  description: 'x',
  parameters: { type: 'object', properties: {} },
  command: [NODE, '-e', 'setTimeout(() => {}, 5000)'],
  cwd: root,
  timeoutMs: 500,
  source: 'synthetic',
}).execute({}, {})
check('timeout is reported', slow.timedOut === true, `exit=${slow.exitCode} timedOut=${slow.timedOut}`)

rmSync(root, { recursive: true, force: true })
console.log(results.join('\n'))
process.exitCode = results.some((r) => r.startsWith('FAIL')) ? 1 : 0
