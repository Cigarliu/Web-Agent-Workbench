// Run from the full project. WB_HOME can target a separate extracted release.
import { existsSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
const target = (process.env.WB_HOME = resolve(process.env.WB_HOME || root))
const args = process.argv.slice(2)
if (args.some((x) => !['--live', '--package', '--go'].includes(x))) throw Error('Unknown flag')
const checks = []
const node = process.execPath
const test = (name, ...flags) => checks.push([name, node, 'tests/' + name + '.mjs', ...flags])
checks.push([
  'unit',
  node,
  '--test',
  ...readdirSync('tests')
    .filter((n) => n.endsWith('.test.mjs'))
    .map((n) => 'tests/' + n),
])
if (args.includes('--go')) {
  const go = process.env.GO || 'go'
  checks.push(
    ['go-vet', go, '-C', 'launcher', 'vet', './...'],
    ['go-test', go, '-C', 'launcher', 'test', '-count=1', './...'],
  )
}
if (args.includes('--package') || existsSync(join(target, 'SHA256SUMS'))) test('package')
for (const suite of [
  'agent-guest',
  'snapshot-faults',
  'terminal-durability',
  'first-contact',
  'infrastructure',
  'reliability',
  'consumers',
  'regression',
  'browser',
  'sdk',
  'offline',
  'manage',
  'network',
  'guest',
  'file-turn',
  'tiny',
  'static',
  'snapshots',
  'snapshot-ui',
  'routes',
])
  test(suite)
if (process.env.WB_PREVIOUS) test('upgrade', resolve(process.env.WB_PREVIOUS))
if (args.includes('--live')) {
  if (!process.env.MODEL_BASE || !process.env.MODEL_ID)
    throw Error('Set MODEL_BASE and MODEL_ID for real tests')
  test('live-extension')
  test('live-shell')
  test('live-sdk', '--restore')
  test('live-tinycc')
  test('live', '--direct-quickjs')
  test('live-chart')
}
console.log('Target', target, 'platform', process.platform, process.arch, 'Node', process.version)
const failed = []
for (const [label, command, ...flags] of checks) {
  console.log('\nRunning', label)
  const result = spawnSync(command, flags, { stdio: 'inherit' })
  if (result.status !== 0) {
    console.error('FAILED', label, result.error?.message || result.signal || result.status)
    failed.push(label)
  }
}
console.log(
  JSON.stringify({
    platform: process.platform,
    checks: checks.map((c) => c[0]),
    failed,
    live: args.includes('--live'),
    upgrade: !!process.env.WB_PREVIOUS,
  }),
)
if (failed.length) process.exitCode = 1
