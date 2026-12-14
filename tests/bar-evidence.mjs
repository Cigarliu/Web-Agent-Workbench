// A source row containing the right number does not prove the right field was drawn.
// Re-run the bounded renderer without external resources and measure the two rendered bars.
import assert from 'node:assert/strict'
import { compile } from 'vega-lite'
import { parse, View } from 'vega'
import { expressionInterpreter } from 'vega-interpreter'
import { checkedChart } from '../core/visual.js'

export async function verifyBars(spec, expected) {
  const chart = checkedChart(spec)
  const compiled = compile({ ...chart, width: 600, height: 238 }).spec
  const deny = async () => {
    throw Error('External chart resource')
  }
  const view = new View(parse(compiled, null, { ast: true }), {
    expr: expressionInterpreter,
    loader: { load: deny, sanitize: deny },
    renderer: 'none',
  })
  try {
    await view.runAsync()
    const x = view.scale('x'),
      y = view.scale('y')
    const horizontal = y?.type === 'band'
    const category = horizontal ? y : x,
      measure = horizontal ? x : y
    assert.equal(category?.type, 'band')
    assert.equal(measure?.type, 'linear')
    const observed = new Map()
    function visit(item) {
      if (item.mark?.role === 'mark' && item.mark.marktype === 'rect') {
        const mid = horizontal ? item.y + item.height / 2 : item.x + item.width / 2
        const key = String(category.invert(mid)).trim()
        assert.ok(
          item.width > 0 && item.height > 0 && item.opacity !== 0 && item.fillOpacity !== 0,
          'Invisible column',
        )
        const p = horizontal ? item.x : item.y,
          end = horizontal ? item.x2 : item.y2
        const values = [measure.invert(p), measure.invert(end)]
        assert.ok(values.every(Number.isFinite))
        const bars = observed.get(key) || []
        bars.push([Math.min(...values), Math.max(...values)])
        observed.set(key, bars)
      }
      for (const child of item.items || []) visit(child)
    }
    visit(view.scenegraph().root)
    assert.deepEqual([...observed.keys()].sort(), Object.keys(expected).sort(), 'Displayed categories')
    for (const [key, segments] of observed) {
      let high = 0
      for (const [from, to] of segments.sort(([a], [b]) => a - b)) {
        assert.ok(Math.abs(from - high) < 1e-6, key + ' has gaps or overlaps')
        high = to
      }
      assert.ok(
        Math.abs(high - expected[key]) < 1e-6,
        key + ' displays ' + high + ' instead of ' + expected[key],
      )
    }
  } finally {
    view.finalize()
  }
}
