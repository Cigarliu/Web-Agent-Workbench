import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { z } from '../core/schema.js'
import { blocks, readReport } from '../core/visual.js'
import { checkSlots, validateAction, validateSurface, makeCommands } from '../ui/policy.js'
import { createSurfaceHost } from '../core/surfaces.js'

const definition = { owner: 'fixture', version: '1', schema: z.object({}).passthrough(), usage: 'fixture' }
const catalog = new Map(
  ['Column', 'Text', 'Slider', 'Button', 'Chart', 'Table'].map((name) => [name, definition]),
)
const slots = ['conversation', 'workspace']
const form = () => ({
  surfaceId: 'counter',
  title: 'Pick',
  slot: 'workspace',
  data: { n: 3 },
  components: [
    { component: 'Column', id: 'root', children: ['scale', 'ok'] },
    { component: 'Slider', id: 'scale', min: 1, max: 8, value: { '@path': '/n' } },
    {
      component: 'Button',
      id: 'ok',
      label: 'Pick',
      action: { event: { name: 'pick', context: { count: { '@path': '/n' }, fixed: 'X' } } },
    },
  ],
})
function stub(config = {}) {
  const emitted = []
  const w = {
    ready: true,
    t: { id: 'session', messages: [] },
    options: { event: (e) => emitted.push(e) },
    schedule() {},
    subscribe(fn) {
      this.emit = fn
      return () => {}
    },
    commit: async () => {},
    ...config,
  }
  const host = createSurfaceHost(
    w,
    async () => {},
    () => {},
  )
  const commands = makeCommands(host.bridge, slots, catalog)
  w.caps = {
    ui: {
      ...commands,
      action: validateAction,
      slots,
      target: (v) => v,
      mount: () => ({
        draw(rows) {
          w.view = rows
        },
      }),
    },
  }
  host.api.mount({ workspace: 'standin' })
  return { w, host, api: host.api, emitted }
}
const action = () => ({
  surfaceId: 'counter',
  sourceComponentId: 'ok',
  name: 'pick',
  context: { count: 5, fixed: 'X' },
})
test('Exactly one installed Zod package and a shared schema instance', () => {
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'))
  assert.deepEqual(
    Object.keys(lock.packages).filter((p) => p.endsWith('/zod')),
    ['node_modules/zod'],
  )
  assert(blocks.chart instanceof z.ZodObject)
})
test('Both legacy report records and current records yield identical validated report data', () => {
  const b = { type: 'metric', label: 'T', value: 12 }
  const old = {
    root: 'root',
    elements: {
      root: { type: 'Report', props: { title: 'Time' }, children: ['k'] },
      k: { type: b.type, props: b },
    },
  }
  const current = { title: 'Time', blocks: [b] }
  assert.deepEqual(JSON.parse(JSON.stringify(readReport(old))), current)
  assert.deepEqual(readReport(current), current)
  old.elements.k.type = 'Script'
  assert.throws(() => readReport(old))
})
test('Unknown component, hidden orphan, cycle, duplicate, bad ref, non-protocol id, extra directive, data type and range fail before publication', () => {
  assert.deepEqual(validateSurface(form(), slots, catalog), { fixture: '1' })
  for (const mutation of [
    (s) => (s.components[1].component = 'Script'),
    (s) => s.components[0].children.pop(),
    (s) => s.components[0].children.push('root'),
    (s) => s.components.push(s.components[0]),
    (s) => (s.components[0].children[0] = 'missing'),
    (s) => {
      s.components[1].id = s.components[0].children[0] = 'sat-am'
    },
    (s) => (s.components[2].action.event.context = { a: { '@call': 'execute' } }),
    (s) => (s.components[1].value = { '@path': '/__proto__' }),
    (s) => (s.components[1].value = { '@path': '/a/n' }),
    (s) => (s.data.n = '3'),
    (s) => (s.data.n = 22),
    (s) => (s.slot = 'overlay'),
    (s) => (s.components[1].value = { '@path': '/missing' }),
    (s) => (s.components[1].bad = JSON.parse('{"constructor":{"prototype":{"foo":"bad"}}}')),
    (s) =>
      (s.components[1] = {
        id: 'scale',
        component: 'Chart',
        spec: { mark: 'bar', data: { url: 'https://example.org/' } },
      }),
    (s) => (s.components[1] = { id: 'scale', component: 'Table', columns: ['a'], rows: [[1, 2]] }),
  ]) {
    const s = form()
    mutation(s)
    assert.throws(() => validateSurface(s, slots, catalog), undefined, String(mutation))
  }
  const orphan = form()
  orphan.components[0].children.pop()
  assert.throws(() => validateSurface(orphan, slots, catalog), /ok.*children.*replace:true/)
  assert.throws(() => checkSlots(['workspace', 'workspace']))
})
test('Action names, source, fixed fields, bindings and range are rechecked', () => {
  const s = form()
  assert.equal(validateAction(s, action()).context.count, 5)
  for (const patch of [
    { surfaceId: 'other' },
    { sourceComponentId: 'scale' },
    { name: 'run' },
    { context: { extra: true } },
    { context: { count: 22, fixed: 'X' } },
    { context: { count: '5', fixed: 'X' } },
    { context: { count: 6, fixed: 'Y' } },
  ]) {
    assert.throws(() => validateAction(s, { ...action(), ...patch }))
  }
})
test('Version conflicts and rejected updates leave the current view unchanged, removed ids cannot replay', async () => {
  const { api, emitted, w } = stub()
  assert.equal(api.publish(form()).revision, 1)
  const old = w.view[0]
  assert.throws(() => api.publish(form()), { code: 'UI_EXISTS' })
  assert.throws(() => api.publish({ surfaceId: 'counter', revision: 1, data: { n: 9 } }))
  assert.equal(api.inspect('counter').data.n, 3)
  const edit = api.inspect('counter')
  edit.data.n = 99
  assert.equal(api.inspect('counter').data.n, 3)
  assert.equal(api.publish({ surfaceId: 'counter', revision: 1, data: { n: 4 } }).revision, 2)
  assert.throws(() => api.remove('counter', 1), { code: 'UI_STALE' })
  api.remove('counter', 2)
  assert.equal(api.list().length, 0)
  const latest = api.publish(form())
  assert(latest.revision > 2)
  await assert.rejects(old.emit(action()), { code: 'UI_STALE' })
  assert.deepEqual(
    emitted.map((e) => e.action),
    ['create', 'update', 'remove', 'create'],
  )
  for (let i = 0; i < 132; i++) {
    const surfaceId = 'a' + i
    const { revision } = api.publish({ ...form(), surfaceId })
    api.remove(surfaceId, revision)
  }
  assert.equal(w.t.surfaces.length, 1)
})
test('A new session, revoked extension, cancelled binding or obsolete component version cannot accept old clicks', async () => {
  const { api, w, host } = stub()
  api.publish(form())
  const old = w.view[0]
  w.t = { ...w.t, id: 'copy' }
  w.emit()
  assert(w.view[0].readonly)
  await assert.rejects(old.emit(action()), { code: 'UI_STALE' })
  const newer = makeCommands(
    host.bridge,
    slots,
    new Map([...catalog].map(([name, d]) => [name, { ...d, version: '2' }])),
  )
  assert(!newer.accepts(api.inspect('counter')))
  assert(!makeCommands(host.bridge, slots, catalog, 'host').accepts(api.inspect('counter')))
  w.caps = {}
  host.refresh()
  assert.equal(api.list().length, 0)
  assert.throws(() => api.publish(form()), { code: 'UI_UNAVAILABLE' })
})
test('Host callback requires a durable selection. A failed save leaves it retryable.', async () => {
  const { api, w } = stub({
    commit: async () => {
      throw Error('storage')
    },
  })
  let calls = 0
  w.caps.ui.onAction = () => calls++
  api.publish(form())
  await assert.rejects(w.view[0].emit(action()), /storage/)
  assert.equal(calls, 0)
  assert.equal(api.inspect('counter').submitted, undefined)
  w.commit = async () => {}
  await w.view[0].emit(action())
  assert.equal(calls, 1)
  await assert.rejects(w.view[0].emit(action()), { code: 'UI_STALE' })
})
