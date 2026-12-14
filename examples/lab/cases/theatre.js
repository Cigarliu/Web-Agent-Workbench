import { integer, choice, check, query, action, metric } from './contract.js'
const orders = choice('T12', 'T23', 'T90')
const seats = { row: choice('A', 'B', 'C'), first: integer(1, 8), count: integer(1, 4) }
function active(t, s) {
  return t.status === 'issued' || (t.status === 'held' && t.until > s.minute)
}
const view = (s) =>
  Object.fromEntries(
    Object.entries(s.tickets).map(([id, t]) => [
      id,
      active(t, s) || t.status !== 'held' ? t : { ...t, status: 'expired' },
    ]),
  )
function occupied(s, except) {
  return s.blocked.concat(
    ...Object.entries(s.tickets)
      .filter(([id, t]) => id !== except && active(t, s))
      .map(([, t]) => t.seats),
  )
}
function allocate(s, { row, first, count }, except) {
  const taken = occupied(s, except)
  check(first + count <= 9, 'ROW_END', '每排仅 8 席，不能跨排。')
  const ids = Array.from({ length: count }, (_, i) => row + (first + i))
  check(
    ids.every((id) => !taken.includes(id)),
    'SEATS_TAKEN',
    '目标席位有冲突，原座位不变。',
  )
  return { seats: ids, total: s.prices[row] * count }
}
function ticket(s, no, status) {
  const t = s.tickets[no]
  check(t?.status === status && active(t, s), 'STALE_TICKET', '订单状态不符或保留期已过。')
  return t
}
export const product = {
  id: 'theatre',
  title: '剧场票务',
  label: '晚场 · 19:30',
  color: '#924466',
  skill:
    '限一次选择同排连续 1 到 4 席。价格按排区计算。保留 10 分钟，保留不等同出票，改签必须同时保全原票或换取全部新票。退款后不能重复退。',
  hint: '排座、保留、出票、改签和退票都使用演示数据。试试「给 T12 在 B 排留两个连座，越靠左越好，先别出票」。',
  demo: '给 T12 在 B 排留两个连座，越靠左越好，先别出票。',
  initial: () => ({
    minute: 0,
    prices: { A: 120, B: 90, C: 60 },
    blocked: ['A3', 'A7', 'B1', 'C4'],
    tickets: {},
    journal: [],
  }),
  queries: {
    seating: query(
      '查实时座位图。A、B、C 排各 1–8 座，occupied 列出不可用席位和剩余保留时间所用的演示时钟。',
      (s) => ({ occupied: occupied(s), prices: s.prices, minute: s.minute }),
    ),
    bookings: query('查询订单状态、座位、保留到期时间和票价。', (s) => ({
      tickets: view(s),
      minute: s.minute,
    })),
    ticket_ledger: query('查询演示票款流水，改签只记差额。', (s) => ({
      entries: s.journal,
      net: s.journal.reduce((n, t) => n + t.change, 0),
    })),
  },
  commands: {
    hold_seats: action(
      '给订单保留一组连座。first 是起始座号，count 是连座数量，version 取最新查询。',
      { order: orders, ...seats },
      (s, a) => {
        check(!s.tickets[a.order] || view(s)[a.order].status === 'expired', 'DUPLICATE', '订单已占用。')
        return (s.tickets[a.order] = { ...allocate(s, a), status: 'held', until: s.minute + 10 })
      },
    ),
    issue_tickets: action('将有效保留转成正式模拟票，记入演示票款。', { order: orders }, (s, { order }) => {
      const t = ticket(s, order, 'held')
      t.status = 'issued'
      delete t.until
      s.journal.push({ order, change: t.total })
      return t
    }),
    exchange_seats: action(
      '将已出票订单原子改签到同样数量的新连座，自动记录差价。',
      { order: orders, ...seats },
      (s, a) => {
        const t = ticket(s, a.order, 'issued')
        check(a.count === t.seats.length, 'QUANTITY', '改签人数不符。')
        const next = allocate(s, a, a.order)
        check(next.seats.join() !== t.seats.join(), 'UNCHANGED', '座位未改变。')
        const change = next.total - t.total
        s.journal.push({ order: a.order, change })
        Object.assign(t, next)
        return { ...t, change }
      },
    ),
    refund_tickets: action('退回已出票的整单并释放座位。', { order: orders }, (s, { order }) => {
      const t = ticket(s, order, 'issued')
      s.journal.push({ order, change: -t.total })
      t.status = 'refunded'
      return t
    }),
    release_hold: action('释放仍保留、未出票的订单。', { order: orders }, (s, { order }) => {
      const t = ticket(s, order, 'held')
      t.status = 'released'
      return t
    }),
  },
  summary(s) {
    const taken = occupied(s)
    return {
      metrics: [
        metric('可用座位', 24 - taken.length),
        metric('演示净额', '¥' + s.journal.reduce((n, j) => n + j.change, 0)),
        metric('演示时间', '+' + s.minute + ' 分钟'),
      ],
      seats: ['A', 'B', 'C'].map((r) =>
        Array.from({ length: 8 }, (_, i) => ({
          no: r + (i + 1),
          state: s.blocked.includes(r + (i + 1)) ? 'blocked' : taken.includes(r + (i + 1)) ? 'taken' : 'free',
        })),
      ),
      cards: Object.entries(view(s)).map(([id, t]) => [
        id + ' · ' + t.seats.join(' '),
        { held: '已保留', expired: '已过期', issued: '已出票', refunded: '已退款', released: '已释放' }[
          t.status
        ] +
          ' · ¥' +
          t.total,
      ]),
    }
  },
}
