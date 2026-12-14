import { integer, choice, check, query, action, metric } from './contract.js'
const names = ['R1', 'R2', 'R3', 'R4']
const report = choice(...names)
const sources = choice('D1', 'D2')
const roles = choice('editor', 'reviewer')
const numeric = integer(0, 1_000_000)
function find(s, id, status) {
  const r = s.reports[id]
  check(r && r.state === status, 'STAGE', '请核对报告阶段和编号。')
  return r
}
function verify(rows) {
  const unique = new Map()
  for (const [id, region, amount, status] of rows) {
    if (status === 'ok' && !unique.has(id)) unique.set(id, [region, amount])
  }
  const by = (label) => [...unique.values()].reduce((n, [k, v]) => n + (k === label ? v : 0), 0)
  return { east: by('east'), west: by('west'), count: unique.size }
}
function review(s, id, approve) {
  const r = find(s, id, 'draft')
  check(r.source === s.current, 'STALE_SOURCE', '数据已换版，需另建新报告。')
  r.state = approve ? 'approved' : 'rejected'
  return r
}
function makeCurrent(s, id) {
  if (s.live) s.reports[s.live].state = 'archived'
  s.live = id
  s.reports[id].state = 'live'
  return s.reports[id]
}
export const product = {
  id: 'press',
  title: '数据发布台',
  label: '数据编辑部',
  color: '#3559a9',
  skill:
    '按流水号去重，排除非 ok 记录，按 east 和 west 汇总，count 为有效唯一笔数。先查哪一份是当前数据。编辑可以提交草稿、发布通过审核的版本或回滚。必须由另一角色审核。不要把审核通过说成已经发布。',
  hint: '两版含重复和作废行的收货清单。用编辑身份起草，切到复核员审核，再由编辑发布。所有发布都只写入当前浏览器。',
  demo: '用当前清单按流水号去重，忽略作废行，算出东西两区件数和有效笔数，提交草稿 R1。',
  initial: () => ({
    current: 'D1',
    reports: {},
    live: null,
    sources: {
      D1: [
        ['x1', 'east', 18, 'ok'],
        ['x2', 'west', 24, 'ok'],
        ['x1', 'east', 18, 'ok'],
        ['x3', 'west', 907, 'cancelled'],
        ['x4', 'east', 25, 'ok'],
      ],
      D2: [
        ['x1', 'east', 18, 'ok'],
        ['x2', 'west', 24, 'ok'],
        ['x4', 'east', 25, 'ok'],
        ['x5', 'west', 32, 'ok'],
        ['x6', 'east', 12, 'ok'],
        ['x6', 'east', 12, 'ok'],
        ['x7', 'west', 223, 'cancelled'],
      ],
    },
  }),
  queries: {
    publication_status: query('查询当前清单版本、所有报告的内容和审核状态、当前发布编号。', (s) => ({
      current: s.current,
      live: s.live,
      reports: s.reports,
    })),
    source_rows: query('读取当前清单，列为流水号、区域、件数和状态。需要只统计 ok 且按流水号去重。', (s) => ({
      source: s.current,
      columns: ['id', 'region', 'units', 'status'],
      rows: s.sources[s.current],
    })),
    publisher_rights: query('查看本人角色和各阶段授权范围。', (s, role) => ({
      role,
      editor: ['draft_report', 'publish_report', 'rollback_report'],
      reviewer: ['review_report'],
    })),
  },
  commands: {
    draft_report: action(
      '提交指定编号的新草稿。east 和 west 是各区件数，count 为去重后有效笔数。version 是宿主版本。',
      { report, source: sources, east: numeric, west: numeric, count: numeric },
      (s, { report, source, ...numbers }) => {
        check(source === s.current, 'STALE_SOURCE', '数据源已更新。')
        check(!s.reports[report], 'DUPLICATE', '该编号已使用，请新建编号。')
        const expected = verify(s.sources[source])
        check(
          Object.entries(expected).every(([k, v]) => v === numbers[k]),
          'RECALCULATE',
          '与原始数据不符，核对去重、单据状态和笔数。',
        )
        return (s.reports[report] = { source, ...expected, state: 'draft' })
      },
    ),
    review_report: action(
      '复核员通过或驳回草稿。',
      { report, decision: choice('approve', 'reject') },
      (s, { report, decision }) => review(s, report, decision === 'approve'),
    ),
    publish_report: action(
      '编辑将已通过审核且绑定当前清单的报告发布到演示看板。',
      { report },
      (s, { report }) => {
        const r = find(s, report, 'approved')
        check(r.source === s.current, 'STALE_SOURCE', '数据源已变化，原审核不可沿用。')
        return makeCurrent(s, report)
      },
    ),
    rollback_report: action('编辑把已发布过并已归档的版本恢复到演示看板。', { report }, (s, { report }) => {
      find(s, report, 'archived')
      return makeCurrent(s, report)
    }),
  },
  roles: roles.enum,
  allowed: (op, role) => (op === 'review_report' ? role === 'reviewer' : role === 'editor'),
  summary(s) {
    const shown = s.reports[s.live]
    return {
      metrics: [
        metric('已发布', s.live || '暂无'),
        metric('东区', shown?.east ?? '—'),
        metric('西区', shown?.west ?? '—'),
      ],
      head: ['流水号', '区域', '件数', '状态'],
      rows: s.sources[s.current].map(([id, r, n, t]) => [
        id,
        r === 'east' ? '东区' : '西区',
        n,
        t === 'ok' ? '有效' : '作废',
      ]),
      cards: Object.entries(s.reports).map(([id, t]) => [
        id + ' · ' + t.source,
        { draft: '待审核', approved: '已批准', live: '正式发布', archived: '已归档', rejected: '已驳回' }[
          t.state
        ] +
          ' · ' +
          (t.east + t.west) +
          ' 件',
      ]),
    }
  },
}
