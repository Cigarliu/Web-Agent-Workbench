import { integer, choice, check, query, action } from '../cases/contract.js'
export const furniture = {
  sofa: ['双人沙发', 4, 2, 1, 1],
  table: ['茶几', 2, 1, 2, 4],
  plant: ['琴叶榕', 1, 1, 0, 0],
  desk: ['书桌', 3, 2, 8, 1],
  shelf: ['书柜', 3, 1, 7, 7],
  chair: ['单椅', 2, 2, 6, 4],
}
export const names = Object.keys(furniture)
export const door = { x: 1, y: 7, w: 2, h: 1 }
export function box(s, id) {
  const { x, y, r } = s.items[id],
    [, a, b] = furniture[id]
  return { x, y, w: r % 2 ? b : a, h: r % 2 ? a : b }
}
export function conflict(s, id) {
  const { x, y, w, h } = box(s, id)
  if (x < 0 || y < 0 || x + w > 12 || y + h > 8) return '超出房间边界'
  const hits = (q) => q.x < x + w && x < q.x + q.w && q.y < y + h && y < q.y + q.h
  if (hits(door)) return '请留出入口'
  const other = names.find((n) => n !== id && hits(box(s, n)))
  return other ? '与' + furniture[other][0] + '重叠' : ''
}
const item = choice(...names)
function place(s, id, values) {
  const current = s.items[id]
  check(!current.locked, 'PINNED', '这件家具已固定，请先解锁。')
  const next = { ...current, ...values }
  const issue = conflict({ items: { ...s.items, [id]: next } }, id)
  check(!issue, 'OVERLAP', issue + '，请换一个位置。')
  s.items[id] = next
  return { id, ...next, ...box(s, id) }
}
const list = (s) => ({
  grid: [12, 8],
  cellCm: 50,
  door,
  items: names.map((id) => ({ id, name: furniture[id][0], ...s.items[id], ...box(s, id) })),
  palette: s.palette,
})
export const product = {
  interactive: true,
  id: 'room',
  title: '一间小屋',
  skill:
    '房间左上角为 (0,0)，向右是 x，向下是 y。每格 0.5 米。坐标表示家具左上角，w 和 h 是占用格数，r 为顺时针四分之一圈次数。保留入口，避免与其他家具重叠，不要擅自解锁家具。',
  hint: '拖动家具，点一下选中后可以旋转或固定。',
  demo: '把琴叶榕放到房间最右下角，其他家具不动。',
  initial: () => ({
    palette: 'sage',
    items: Object.fromEntries(
      names.map((k) => [k, { x: furniture[k][3], y: furniture[k][4], r: 0, locked: false }]),
    ),
  }),
  queries: {
    room_plan: query('读取房间尺寸、入口、家具位置与当前风格。', list),
    open_space: query('查看每行占用，点为空格，# 为已占用。', (s) => ({
      rows: Array.from({ length: 8 }, (_, y) =>
        Array.from({ length: 12 }, (_, x) =>
          [door, ...names.map((k) => box(s, k))].some(
            (b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h,
          )
            ? '#'
            : '.',
        ).join(''),
      ),
    })),
  },
  commands: {
    move_piece: action(
      '移动家具到整格坐标。',
      { item, x: integer(0, 11), y: integer(0, 7) },
      (s, { item, x, y }) => place(s, item, { x, y }),
    ),
    rotate_piece: action('顺时针旋转一件家具 90 度。', { item }, (s, { item }) =>
      place(s, item, { r: (s.items[item].r + 1) % 4 }),
    ),
    pin_piece: action(
      '固定或解锁家具。',
      { item, state: choice('lock', 'unlock') },
      (s, { item, state }) => ({ item, locked: (s.items[item].locked = state === 'lock') }),
    ),
    set_palette: action(
      '选择空间配色，sage 鼠尾草、rust 陶土、blue 雾蓝。',
      { palette: choice('sage', 'rust', 'blue') },
      (s, a) => ({ palette: (s.palette = a.palette) }),
    ),
  },
}
