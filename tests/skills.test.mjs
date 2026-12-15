import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assemble, describe, pinPackage, fingerprint } from '../core/capabilities.js'
import { skillDocument, skillDisclosure } from '../core/disclosure.js'
import { wireBody, defaults } from '../core/provider.js'
import { defaultModules, composePrompt } from '../core/prompts.js'

const tool = { name: 'sample', description: 'secret details', inputSchema: { type: 'object' }, run: () => 1 }
const guide = { name: 'special', description: 'read samples', body: 'secret details' }
const folder = '/wb/skills-a'
const skillPath = folder + '/special/SKILL.md'
function bundle(tools) {
  const p = pinPackage({ id: 'demo', version: '1', tools: [tool], skills: [{ ...guide, tools }] })
  return assemble({
    packages: new Map([[p.id, p]]),
    options: { tools: [] },
    modules: defaultModules(),
    servers: [],
    keys: new Map(),
    routes: {},
    network: { mode: 'off' },
    profile: defaults,
  })
}
function observed(d, path = skillPath, is_error = false, tool_name = 'read', id = '1', endId = id) {
  d.observe({ type: 'tool_execution_start', tool_name, tool_call_id: id, args: { path } })
  d.observe({ type: 'tool_execution_end', tool_name, tool_call_id: endId, is_error })
}
const functions = ['read', 'mcp__wb__third_party__sample', 'mcp__wb__sample'].map((name) => ({
  type: 'function',
  function: { name },
}))

test('The read-only document links wire names while legacy bodies stay intact', () => {
  const old = skillDocument(guide)
  assert.equal(old, '---\nname: special\ndescription: read samples\n---\nsecret details')
  assert(skillDocument({ ...guide, tools: ['sample'] }).includes('mcp__wb__sample'))
})
test('Only own unique host tools can be associated, including after caller mutations', () => {
  for (const refs of [
    'sample',
    null,
    {},
    new Array(1),
    [null],
    ['missing'],
    ['read'],
    ['sample', 'sample'],
    ['mcp__wb__sample'],
  ])
    assert.throws(() => bundle(refs), { code: 'INVALID_EXTENSION' })
  const refs = ['sample']
  const caps = bundle(refs)
  refs.length = 0
  describe(caps).skills[0].tools.length = 0
  assert.deepEqual(describe(caps).skills[0].tools, ['sample'])
})
test('Legacy skills keep their prompt, wire payload and fingerprint; changing links causes drift', async () => {
  const original = bundle(),
    empty = bundle([]),
    linked = bundle(['sample'])
  assert(!Object.hasOwn(describe(original).skills[0], 'tools'))
  assert.equal(await fingerprint(empty), await fingerprint(original))
  assert.notEqual(await fingerprint(empty), await fingerprint(linked))
  assert.equal(skillDisclosure(original, folder), undefined)
  const base = composePrompt(defaultModules())
  assert.equal(base, composePrompt(defaultModules(), undefined, '', [], empty.skillTools))
  assert(!composePrompt(defaultModules(), undefined, '', [], linked.skillTools).includes(tool.description))
  const request = { messages: [{ role: 'system', content: base }], tools: functions }
  assert.equal(wireBody(defaults, request).tools, functions)
  assert.deepEqual(request.messages, [{ role: 'system', content: base }])
})
test('Only native success on a current skill file activates it, once; state is per turn', () => {
  const events = []
  const caps = bundle(['sample'])
  const d = skillDisclosure(caps, folder, (e) => events.push(e))
  observed(d, skillPath, true)
  observed(d, skillPath, false, 'bash')
  observed(d, skillPath, false, 'read', 'a', 'b')
  observed(d, '/workspace/special/SKILL.md')
  observed(d, folder + '/special/ref.txt')
  observed(d, skillPath, false, 'read', '')
  observed(d, skillPath.replace('skills-a', 'skills-b'))
  d.observe({ type: 'tool_execution_end', tool_name: 'read', tool_call_id: 'missing', is_error: false })
  assert.deepEqual(d.project(functions), functions.slice(0, 2))
  assert(!d.advertised(tool.name))
  observed(d)
  observed(d)
  assert(!d.advertised(tool.name))
  assert.deepEqual(d.project(functions), functions)
  assert(d.advertised(tool.name))
  assert.equal(events.filter((e) => e.type === 'skill-loaded').length, 1)
  const next = skillDisclosure(caps, folder, () => {})
  assert.deepEqual(next.project(functions), functions.slice(0, 2))
  assert(!next.advertised(tool.name))
})
test('Compaction and replayed skill reads cannot present declarations or change later calls', () => {
  const events = []
  const d = skillDisclosure(bundle(['sample']), folder, (e) => events.push(e))
  const messages = [
    { role: 'system', content: 'system' },
    { role: 'tool', content: skillPath },
  ]
  const request = { messages, tools: functions }
  const src = structuredClone(request)
  assert.equal(wireBody(defaults, { messages }, [], d).tools, undefined)
  assert.equal(events.length, 0)
  const result = wireBody(defaults, request, [], d)
  assert.equal(result.tools.length, 2)
  assert.deepEqual(request, src)
  assert.equal(events[0].schemaBytes, Buffer.byteLength(JSON.stringify(result.tools)))
  assert(!JSON.stringify(events).includes(skillPath))
})
