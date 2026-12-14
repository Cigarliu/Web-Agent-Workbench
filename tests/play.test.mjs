import test from 'node:test'
import assert from 'node:assert/strict'
import { product as room, conflict, names } from '../examples/lab/play/room.js'
import { product as beat } from '../examples/lab/play/beat.js'
import { product as prism, levels, beam, solve } from '../examples/lab/play/prism.js'
import { product as cafe, drink } from '../examples/lab/play/cafe.js'
import { product as photo } from '../examples/lab/play/photo.js'
import { adjust } from '../examples/lab/play/photo-ui.js'
import { synth, wave } from '../examples/lab/play/beat-ui.js'
import { validate } from '../examples/lab/cases/contract.js'
import { evaluate } from '../examples/lab/cases/host.js'
import { extension } from '../examples/lab/cases/bridge.js'
test('five business extensions keep execution outside the generic SDK', () => {
  const names = new Set()
  for (const p of [room, beat, photo, prism, cafe]) {
    const ext = extension(p, {}, {})
    assert.equal(ext.skills.length, 1)
    assert.equal(ext.prompts.length, 1)
    for (const tool of ext.tools) {
      assert(!names.has(tool.name))
      names.add(tool.name)
      if (tool.effect === 'write') {
        assert(tool.inputSchema.required.includes('version'))
        assert.equal(typeof tool.reconcile, 'function')
        assert.equal(tool.resourceKey(), p.id)
      } else assert(!('version' in tool.inputSchema.properties))
    }
  }
  assert.equal(names.size, 27)
})
test('every orientation and tile is checked without mutating rejected layouts', () => {
  for (const item of names)
    for (let i = 0; i < 4; i++)
      for (let x = 0; x < 12; x++)
        for (let y = 0; y < 8; y++) {
          const state = room.initial()
          state.items[item].r = i
          const before = structuredClone(state),
            candidate = structuredClone(state)
          Object.assign(candidate.items[item], { x, y })
          if (conflict(candidate, item)) {
            assert.throws(() => room.commands.move_piece.apply(state, { item, x, y }), { code: 'OVERLAP' })
            assert.deepEqual(state, before)
          } else {
            room.commands.move_piece.apply(state, { item, x, y })
            assert.deepEqual(state, candidate)
            for (const key of names) assert(!conflict(state, key))
          }
        }
  const state = room.initial()
  state.items.desk.locked = true
  assert.throws(() => room.commands.rotate_piece.apply(state, { item: 'desk' }), { code: 'PINNED' })
})
test('all mirror states have a solution of minimal length', () => {
  levels.forEach(({ bits }, i) => {
    const states = Array.from({ length: 2 ** bits.length }, (_, n) => ({
      level: i + 1,
      bits: n.toString(2).padStart(bits.length, '0'),
      moves: 0,
    }))
    const solutions = states.filter((s) => beam(s).lit)
    assert(solutions.length)
    for (const s of states) {
      const moves = solve(s)
      const shortest = Math.min(...solutions.map((x) => [...x.bits].filter((v, i) => v !== s.bits[i]).length))
      assert.equal(moves.length, shortest)
      for (const tile of moves) prism.commands.flip_mirror.apply(s, { tile })
      assert(beam(s).lit)
    }
  })
})
test('beat accepts only exact binary sequences, WAV reflects tempo, mute and audible PCM', async () => {
  const s = beat.initial()
  for (const pattern of ['1'.repeat(15), '1'.repeat(17), 'x'.repeat(16), 1111111111111111]) {
    assert.throws(() => validate(beat.commands.write_track.fields, { version: 1, track: 'kick', pattern }))
  }
  for (const bpm of [60, 96, 160]) {
    const bytes = await wave({ ...s, bpm }).arrayBuffer()
    assert.equal(bytes.byteLength, 44 + Math.round((22050 * 240) / bpm) * 2)
    assert.equal(new DataView(bytes).getInt32(24, true), 22050)
    assert(synth({ ...s, bpm }).some((x) => x > 0.05))
  }
  assert(synth({ ...s, muted: Object.keys(s.lines) }).every((v) => !v))
})
test('photo adjustments preserve alpha and model-facing views exclude local bytes', () => {
  const s = photo.initial()
  const data = new Uint8ClampedArray([127, 7, 56, 180, 22, 237, 89, 77])
  photo.commands.apply_look.apply(s, { look: 'origin' })
  assert.deepEqual(adjust(data, s.tone), data)
  photo.commands.apply_look.apply(s, { look: 'mono' })
  const x = adjust(data, s.tone)
  assert.equal(x[0], x[1])
  assert.equal(x[1], x[2])
  assert.equal(x[7], 77)
  s.blob = new Blob(['local'])
  for (const q of Object.values(photo.queries)) assert(!('blob' in q.read(s)))
})
test('cafe has no duplicate delivery, validates order and rejects late actions', () => {
  const s = cafe.initial(),
    cmd = cafe.commands
  const serve = (order) => cmd.serve_order.apply(s, { order })
  const prepare = (order) => cmd.prepare_drink.apply(s, { order })
  for (let n = 1; n <= 24; n++) {
    prepare(n)
    assert.deepEqual(s.cup, drink(n)[1])
    assert.throws(() => prepare(n), { code: 'NOT_EMPTY' })
    assert.throws(() => serve(n + 1), { code: 'RECIPE' })
    serve(n)
    assert.throws(() => serve(n), { code: 'GONE' })
    assert.equal(s.served.length, n)
  }
  cafe.shift(s)
  assert.equal(s.served.length, 0)
  s.deadline = Date.now() - 1
  assert.throws(() => prepare(1), { code: 'TIME_UP' })
})

test('a finished round rejects undo and redo even when bypassing the button', () => {
  const s = { ...cafe.initial(), deadline: Date.now() - 1000 }
  for (const op of ['undo', 'redo']) {
    const { response, write } = evaluate(
      cafe,
      { version: 5, allow: true, data: s, past: [s], future: [s] },
      { type: 'manual', op, args: { version: 5 } },
    )
    assert.equal(response.code, 'TIME_UP')
    assert.equal(write, undefined)
  }
})
