import test from 'node:test'
import assert from 'node:assert/strict'
import { verifyBars } from './bar-evidence.mjs'
const expected = { 东店: 155, 西店: 332 }
const x = { field: 'store', type: 'nominal' }
const y = { field: 'units', type: 'quantitative' }
const totals = [
  { store: '西店', units: 332, other: 7 },
  { store: '东店', units: 155, other: 4 },
]
const rows = [
  { store: '西店', units: 310 },
  { store: '东店', units: 139 },
  { store: '东店', units: 16 },
  { store: '西店', units: 22 },
]
test('Compare horizontal, vertical, layered and aggregated bars by decoded scale values', async () => {
  await verifyBars({ data: { values: totals }, mark: 'bar', encoding: { x, y } }, expected)
  await verifyBars({ data: { values: rows }, mark: 'bar', encoding: { x, y } }, expected)
  await verifyBars({ data: { values: totals }, mark: 'bar', encoding: { x: y, y: x } }, expected)
  await verifyBars(
    {
      data: { values: totals },
      encoding: { x, y },
      layer: [{ mark: 'bar' }, { mark: 'text', encoding: { text: y } }],
    },
    expected,
  )
  await verifyBars(
    { data: { values: rows }, mark: 'bar', encoding: { x, y: { ...y, aggregate: 'sum' } } },
    expected,
  )
})
test('Reject wrong value field, swapped categories, overlapping bars and missing rows', async () => {
  const check = (values, m = y) =>
    verifyBars({ data: { values }, mark: 'bar', encoding: { x, y: m } }, expected)
  await assert.rejects(check(totals, { ...y, field: 'other' }), /displays/)
  await assert.rejects(check(totals.map((v, i) => ({ ...v, store: totals[1 - i].store }))), /displays/)
  await assert.rejects(check(rows, { ...y, stack: null }), /overlaps/)
  await assert.rejects(check(totals.slice(1)), /categories/)
})
