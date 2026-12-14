import { action, check, query, choice, integer } from '../cases/contract.js'
export const ingredients = {
  coffee: ['浓缩', '#6c3a25'],
  milk: ['牛奶', '#fff3d5'],
  foam: ['奶泡', '#fffefa'],
  water: ['热水', '#b6d9eb'],
  matcha: ['抹茶', '#8eae59'],
  cocoa: ['可可', '#a65439'],
}
export const drinks = [
  ['云朵拿铁', ['coffee', 'milk', 'foam']],
  ['抹茶牛乳', ['matcha', 'milk']],
  ['经典美式', ['coffee', 'water']],
  ['热可可', ['cocoa', 'milk', 'foam']],
  ['双份浓缩', ['coffee', 'coffee']],
  ['摩卡', ['coffee', 'cocoa', 'milk', 'foam']],
]
const sequence = [0, 1, 2, 3, 4, 5, 1, 0, 5, 2, 3, 4]
const fresh = () => ({ cup: [], served: [], orders: [1, 2, 3], discarded: 0, deadline: 0 })
export const drink = (n) => drinks[sequence[(n - 1) % sequence.length]]
export const remaining = (s) => (s.deadline ? Math.max(0, Math.ceil((s.deadline - Date.now()) / 1000)) : null)
const active = (s) => check(remaining(s) !== 0, 'TIME_UP', '本轮已结束，请重新开店。')
const read = (s) => ({
  orders: s.orders.map((n) => ({ order: n, title: drink(n)[0], layers: drink(n)[1] })),
  cup: s.cup,
  served: s.served.length,
  secondsLeft: remaining(s),
  discarded: s.discarded,
})
export const product = {
  interactive: true,
  id: 'cafe',
  title: '街角咖啡店',
  hint: '看小票按顺序加料，然后把杯子拖到订单上交付。',
  demo: '帮我准备 1 号的云朵拿铁，留给我亲手出杯。',
  skill:
    '纯虚拟咖啡店。杯中原料按从下到上的顺序添加，必须完全匹配小票。配好与交付是两件独立的事，未经明确要求不要出杯、不要倒掉现有饮品。超过截止时间不能继续操作。',
  initial: fresh,
  finished: (s) => remaining(s) === 0,
  queries: {
    counter: query('读取小票队列、杯中配料、已完成数量、剩余时间，null 代表不限时。', read),
    menu: query('读取菜单和配料编号。', () => ({
      menu: drinks,
      ingredients: Object.fromEntries(Object.entries(ingredients).map(([k, v]) => [k, v[0]])),
    })),
  },
  commands: {
    add_ingredient: action(
      '向杯中增加一份配料。',
      { ingredient: choice(...Object.keys(ingredients)) },
      (s, { ingredient }) => {
        active(s)
        check(s.cup.length < 4, 'FULL', '杯子满了，请撤销或清空。')
        s.cup.push(ingredient)
        return read(s)
      },
    ),
    prepare_drink: action(
      '给指定小票配好一整杯，要求空杯，不出杯。',
      { order: integer(1) },
      (s, { order }) => {
        active(s)
        check(s.orders.includes(order), 'GONE', '这张小票已经完成。')
        check(!s.cup.length, 'NOT_EMPTY', '杯中已有原料，无法覆盖。')
        s.cup = [...drink(order)[1]]
        return read(s)
      },
    ),
    clear_cup: action('倒掉杯中原料。', {}, (s) => {
      active(s)
      check(s.cup.length, 'EMPTY', '杯子已经空了。')
      s.cup = []
      s.discarded++
      return read(s)
    }),
    serve_order: action('把当前饮品交给指定订单。', { order: integer(1) }, (s, { order }) => {
      active(s)
      check(s.orders.includes(order), 'GONE', '这张小票已经完成。')
      check(s.cup.join() === drink(order)[1].join(), 'RECIPE', '配方或顺序不对。杯子已保留，可以撤销上一步。')
      s.orders.splice(s.orders.indexOf(order), 1)
      s.served.push(order)
      s.cup = []
      s.orders.push(3 + s.served.length)
      return read(s)
    }),
  },
  // A challenge has its own wall clock. Undo must not reset the timer or switch shifts.
  shift(s) {
    Object.assign(s, fresh(), { deadline: Date.now() + 90000 })
  },
}
