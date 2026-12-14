import { integer, choice, check, query, action, metric } from './contract.js'
const warehouses = ['north', 'south', 'east']
const batch = choice('A17', 'B28', 'C35')
const qty = integer(0, 48)
export const initial = () => ({
  stock: { north: 37, south: 32, east: 20 },
  reserve: { north: 12, south: 14, east: 8 },
  destination: 6,
  rates: { north: 3, south: 2, east: 5 },
  orders: { A17: 30, B28: 16, C35: 22 },
  transfers: {},
})
function remaining(s) {
  const rows = Object.values(s.transfers).filter((t) => t.state === 'reserved')
  return Object.fromEntries(
    warehouses.map((w) => [w, s.stock[w] - s.reserve[w] - rows.reduce((n, t) => n + t.parts[w], 0)]),
  )
}
function order(s, id, state) {
  const t = s.transfers[id]
  check(t?.state === state, 'INVALID_STAGE', '当前调拨单阶段不允许此操作。')
  return t
}
export const product = {
  id: 'warehouse',
  title: '跨仓调拨',
  label: '库存中心',
  color: '#166752',
  skill:
    '按调拨单查需求和各仓可用量，保留各仓安全库存。按单价从低到高分配可用量。只预留时不要发货。预留和发货都不改变收货仓实存，签收后才入库。',
  hint: '北、南、东三个仓共同为门店供货。试试「给 A17 做运费最低的调拨，先预留，不要发货」。',
  demo: '给 A17 做运费最低的调拨，先预留，不要发货。',
  initial,
  queries: {
    stock_levels: query(
      '查三个仓的实存、保底和扣除预留后可用量、目的仓实存。north 北、south 南、east 东。',
      (s) => ({ stock: s.stock, reserve: s.reserve, available: remaining(s), destination: s.destination }),
    ),
    freight_rates: query('查分仓单件运费，单位元。', (s) => ({ rates: s.rates })),
    transfer_book: query('读取各调拨单需求件数以及预留、出库、签收、取消的进度。', (s) => ({
      orders: s.orders,
      transfers: s.transfers,
    })),
  },
  commands: {
    reserve_stock: action(
      '按单一次预留三仓件数，总数必须等于需求。未用的仓传 0。version 取最近读取的版本。',
      { batch, north: qty, south: qty, east: qty },
      (s, { batch, ...parts }) => {
        check(!s.transfers[batch] || s.transfers[batch].state === 'cancelled', 'DUPLICATE', '该订单已处理。')
        const left = remaining(s)
        check(
          warehouses.every((w) => parts[w] <= left[w]),
          'LIMIT',
          '可用量不足，不能挤占保底库存。',
        )
        const sum = warehouses.reduce((n, w) => n + parts[w], 0)
        check(sum === s.orders[batch], 'QUANTITY', '分仓数量和需求不匹配。')
        const freight = warehouses.reduce((n, w) => n + parts[w] * s.rates[w], 0)
        return (s.transfers[batch] = { state: 'reserved', parts, quantity: sum, freight })
      },
    ),
    dispatch_stock: action('将已预留的调拨单发货，扣减出库仓实存。', { batch }, (s, { batch }) => {
      const t = order(s, batch, 'reserved')
      for (const w of warehouses) s.stock[w] -= t.parts[w]
      t.state = 'shipped'
      return t
    }),
    receive_stock: action('签收已发出的整单，入目的仓。', { batch }, (s, { batch }) => {
      const t = order(s, batch, 'shipped')
      s.destination += t.quantity
      t.state = 'received'
      return t
    }),
    cancel_transfer: action('撤销尚未出库的预留。', { batch }, (s, { batch }) => {
      const t = order(s, batch, 'reserved')
      t.state = 'cancelled'
      return t
    }),
  },
  summary(s) {
    const left = remaining(s)
    return {
      metrics: [
        metric(
          '可用库存',
          Object.values(left).reduce((a, b) => a + b),
        ),
        metric(
          '在途',
          Object.values(s.transfers)
            .filter((t) => t.state === 'shipped')
            .reduce((n, t) => n + t.quantity, 0),
        ),
        metric('门店实存', s.destination),
      ],
      head: ['仓库', '实存', '保底', '可用', '运费 / 件'],
      rows: warehouses.map((w, i) => [
        ['北仓', '南仓', '东仓'][i],
        s.stock[w],
        s.reserve[w],
        left[w],
        '¥' + s.rates[w],
      ]),
      cards: Object.entries(s.orders).map(([id, n]) => {
        const t = s.transfers[id]
        return [
          id + ' · ' + n + ' 件',
          t
            ? { reserved: '已预留', shipped: '在途', received: '已签收', cancelled: '已取消' }[t.state] +
              ' · ¥' +
              t.freight
            : '待分配',
        ]
      }),
    }
  },
}
