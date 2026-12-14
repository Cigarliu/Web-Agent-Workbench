import { choice, check, action, query, integer } from '../cases/contract.js'
export const levels = [
  {
    name: '初见',
    entry: 3,
    goal: 4,
    tiles: [
      [2, 3],
      [2, 1],
      [6, 1],
      [6, 4],
    ],
    rocks: [
      [4, 3],
      [7, 2],
    ],
    bits: '1011',
  },
  {
    name: '折返',
    entry: 4,
    goal: 1,
    tiles: [
      [1, 4],
      [1, 2],
      [4, 2],
      [4, 5],
      [7, 5],
      [7, 1],
    ],
    rocks: [
      [2, 4],
      [5, 2],
      [6, 3],
      [3, 1],
    ],
    bits: '011010',
  },
  {
    name: '回廊',
    entry: 1,
    goal: 4,
    tiles: [
      [5, 1],
      [5, 3],
      [2, 3],
      [2, 5],
      [7, 5],
      [7, 4],
      [3, 0],
      [8, 2],
    ],
    rocks: [
      [1, 3],
      [3, 2],
      [6, 1],
      [6, 4],
      [4, 4],
    ],
    bits: '00110110',
  },
]
export const labels = 'ABCDEFGH'
const start = (level) => ({ level, bits: levels[level - 1].bits, moves: 0 })
export function beam({ bits, level }) {
  const { tiles, entry, goal, rocks } = levels[level - 1]
  let x = -1,
    y = entry,
    dx = 1,
    dy = 0
  const path = [[-1, y]],
    seen = new Set(),
    hits = []
  for (;;) {
    x += dx
    y += dy
    const key = [x, y, dx, dy].join()
    const hit = ([a, b]) => x === a && y === b
    if (x < 0 || x > 8 || y < 0 || y > 5 || rocks.some(hit) || seen.has(key)) {
      path.push([x, y])
      return { lit: x === 9 && y === goal, hits, path }
    }
    seen.add(key)
    const i = tiles.findIndex(hit)
    if (i >= 0) {
      path.push([x, y])
      hits.push(labels[i])
      const n = bits[i] === '0' ? -1 : 1
      ;[dx, dy] = [n * dy, n * dx]
    }
  }
}
const flipped = (bits, i) => bits.slice(0, i) + (bits[i] === '1' ? '0' : '1') + bits.slice(i + 1)
export function solve(s) {
  const work = [[s.bits, []]],
    seen = new Set([s.bits])
  for (const [bits, moves] of work) {
    if (beam({ ...s, bits }).lit) return moves
    for (let i = 0; i < bits.length; i++) {
      const next = flipped(bits, i)
      if (!seen.has(next)) {
        seen.add(next)
        work.push([next, [...moves, labels[i]]])
      }
    }
  }
  throw Error('关卡没有解')
}
const read = (s) => ({ ...levels[s.level - 1], ...s, ...beam(s) })
export const product = {
  interactive: true,
  id: 'prism',
  title: '折光谜局',
  hint: '点镜片改变方向，让左侧的光束照进右侧圆环。',
  demo: '给我一个提示。只告诉我下一步转哪一块，先别替我动。',
  skill:
    '共三关。左上角是 (0,0)，光从左侧进入。tiles 顺序对应 A 到 H，bits 0 表示 /，1 表示反斜线。可以查最短解。只要求提示时不要自动修改。',
  initial: () => start(1),
  queries: {
    light_path: query('读取关卡、镜片、障碍和当前光路。', read),
    solution: query('求出一组最少需要翻转的镜片，返回字母列表。', (s) => ({
      level: s.level,
      flip: solve(s),
    })),
  },
  commands: {
    flip_mirror: action('翻转一面指定字母的镜子。', { tile: choice(...labels) }, (s, { tile }) => {
      const i = labels.indexOf(tile)
      check(i < s.bits.length, 'NO_TILE', '本关没有这面镜子。')
      s.bits = flipped(s.bits, i)
      s.moves++
      return read(s)
    }),
    choose_level: action('从初始姿态进入指定关卡。', { level: integer(1, 3) }, (s, a) =>
      Object.assign(s, start(a.level)),
    ),
  },
}
