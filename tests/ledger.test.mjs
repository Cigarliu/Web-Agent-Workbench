// Repeatable checks of product invariants independent of the model and the UI.
// IndexedDB contention, authorization and RPC failures run separately in products.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { validate } from '../examples/lab/cases/contract.js'
import { product as warehouse } from '../examples/lab/cases/warehouse.js'
import { product as theatre } from '../examples/lab/cases/theatre.js'
import { product as press } from '../examples/lab/cases/press.js'

function walk(product, scenario) {
  test(product.id + ' · 500 independent ledgers × 20 commands', (t) => {
    let seed = 122
    function random(n) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return Math.floor((seed / 4294967296) * n)
    }
    const pick = (xs) => xs[random(xs.length)]
    const committed = new Set()
    let ok = 0,
      rejects = 0
    for (let start = 0; start < 500; start++) {
      const s = product.initial()
      for (let step = 0; step < 20; step++) {
        const trial = scenario(s, pick, random)
        const { name, args, valid, verify } = trial
        const label = product.id + ' ledger ' + start + ' step ' + step + ' ' + name
        const cmd = product.commands[name]
        const before = structuredClone(s)
        validate(cmd.fields, { version: step + 1, ...args })
        if (valid) {
          cmd.apply(s, args)
          committed.add(name)
          ok++
        } else {
          assert.throws(
            () => cmd.apply(s, args),
            (e) => /^[A-Z_]+$/.test(e.code),
            label,
          )
          assert.deepEqual(s, before, label)
          rejects++
        }
        verify(before, label)
      }
    }
    assert.deepEqual([...committed].sort(), Object.keys(product.commands).sort())
    assert.ok(ok > 500 && rejects > 500)
    t.diagnostic(product.id + ' committed=' + ok + ' rejected=' + rejects)
  })
}

walk(warehouse, (s, pick, random) => {
  const batch = pick(Object.keys(s.orders))
  const state = s.transfers[batch]?.state
  const name = pick(['reserve_stock', 'reserve_stock', 'cancel_transfer', 'dispatch_stock', 'receive_stock'])
  const args = { batch }
  const need = s.orders[batch]
  const unallocated = (k) =>
    s.stock[k] -
    s.reserve[k] -
    Object.values(s.transfers)
      .filter((t) => t.state === 'reserved')
      .reduce((q, t) => q + t.parts[k], 0)
  const warehouses = ['north', 'south', 'east']
  let valid = state === (name === 'receive_stock' ? 'shipped' : 'reserved')
  if (name === 'reserve_stock') {
    args.north = random(need + 1)
    args.south = random(need - args.north + 1)
    args.east = need - args.south - args.north + (random(6) === 0 ? 1 : 0)
    valid =
      (!state || state === 'cancelled') &&
      args.north + args.south + args.east === need &&
      warehouses.every((k) => args[k] <= unallocated(k))
  }
  return {
    name,
    args,
    valid,
    verify(_, label) {
      const inTransit = Object.values(s.transfers)
        .filter((t) => t.state === 'shipped')
        .reduce((n, t) => n + t.quantity, 0)
      assert.equal(s.destination + inTransit + s.stock.north + s.stock.south + s.stock.east, 95, label)
      assert.ok(
        warehouses.every((k) => unallocated(k) >= 0),
        label,
      )
      if (valid)
        assert.equal(
          s.transfers[batch].state,
          {
            reserve_stock: 'reserved',
            dispatch_stock: 'shipped',
            receive_stock: 'received',
            cancel_transfer: 'cancelled',
          }[name],
          label,
        )
    },
  }
})

walk(theatre, (s, pick, random) => {
  s.minute += random(3)
  const order = pick(['T12', 'T23', 'T90'])
  const ticket = s.tickets[order]
  const live = (t) => t.status === 'issued' || (t.status === 'held' && s.minute < t.until)
  const ops = Object.keys(theatre.commands)
  const name =
    random(3) === 0
      ? pick(ops)
      : !ticket || (ticket.status === 'held' && !live(ticket))
        ? 'hold_seats'
        : ticket.status === 'held'
          ? 'issue_tickets'
          : pick(['exchange_seats', 'refund_tickets'])
  let valid =
    name === 'hold_seats'
      ? !ticket || (ticket.status === 'held' && !live(ticket))
      : name === 'release_hold' || name === 'issue_tickets'
        ? ticket?.status === 'held' && live(ticket)
        : ticket?.status === 'issued'
  const args = { order }
  if (name === 'hold_seats' || name === 'exchange_seats') {
    const row = pick(['A', 'B', 'C']),
      first = 1 + random(8)
    const count = name === 'exchange_seats' && ticket && random(2) ? ticket.seats.length : random(4) + 1
    Object.assign(args, { row, first, count })
    const seats = Array.from({ length: count }, (_, i) => row + (first + i))
    const other = Object.values(s.tickets).filter((t) => t !== ticket && live(t))
    valid &&=
      first + count <= 9 &&
      seats.every((k) => !s.blocked.includes(k) && other.every((t) => !t.seats.includes(k))) &&
      (name === 'hold_seats' || (count === ticket.seats.length && ticket.seats[0] !== seats[0]))
  }
  return {
    name,
    args,
    valid,
    verify(_, label) {
      const seats = [
        ...s.blocked,
        ...Object.values(s.tickets)
          .filter(live)
          .flatMap((t) => t.seats),
      ]
      assert.equal(new Set(seats).size, seats.length, label)
      for (const [id, ticket] of Object.entries(s.tickets)) {
        const paid = s.journal.filter((t) => t.order === id).reduce((n, t) => n + t.change, 0)
        const total = ticket.seats.reduce((n, k) => n + s.prices[k[0]], 0)
        assert.equal(paid, ticket.status === 'issued' ? total : 0, label)
      }
      if (valid)
        assert.equal(
          s.tickets[order].status,
          {
            hold_seats: 'held',
            issue_tickets: 'issued',
            release_hold: 'released',
            exchange_seats: 'issued',
            refund_tickets: 'refunded',
          }[name],
          label,
        )
    },
  }
})

walk(press, (s, pick, random) => {
  if (!random(9)) s.current = s.current === 'D1' ? 'D2' : 'D1'
  const report = pick(['R1', 'R2', 'R3', 'R4'])
  const record = s.reports[report]
  const step = record?.state
  const name =
    random(3) === 0
      ? pick(Object.keys(press.commands))
      : step === 'draft'
        ? 'review_report'
        : step === 'approved'
          ? 'publish_report'
          : step === 'archived'
            ? 'rollback_report'
            : 'draft_report'
  const args = { report }
  const current = record?.source === s.current
  let valid
  if (name === 'draft_report') {
    Object.assign(
      args,
      { source: s.current },
      s.current === 'D1' ? { east: 43, west: 24, count: 3 } : { east: 55, west: 56, count: 5 },
    )
    const badCount = random(5) === 0
    if (badCount) args.count++
    valid = !record && !badCount
  } else if (name === 'review_report') {
    args.decision = random(5) ? 'approve' : 'reject'
    valid = step === 'draft' && current
  } else valid = name === 'publish_report' ? step === 'approved' && current : step === 'archived'
  return {
    name,
    args,
    valid,
    verify(before, label) {
      const published = Object.keys(s.reports).filter((k) => s.reports[k].state === 'live')
      const changesLive = valid && ['publish_report', 'rollback_report'].includes(name)
      assert.equal(s.live, changesLive ? report : before.live, label)
      assert.deepEqual(published, s.live ? [s.live] : [], label)
      for (const [id, item] of Object.entries(before.reports)) {
        assert.deepEqual({ ...s.reports[id], state: item.state }, item, label)
      }
      if (valid && name === 'review_report')
        assert.equal(s.reports[report].state, args.decision === 'approve' ? 'approved' : 'rejected', label)
    },
  }
})
