import { describe, expect, it } from 'vitest'
import { CATEGORIES, CATEGORY_KEYS } from '@jjj/schema'
import { buildBudget, groupKeyOf } from '../src/budget.ts'
import { parse } from '../src/parse.ts'
import { edit } from './support/index.ts'

/**
 * 预算的两个来源各记各的：前置块（长途/住宿/租车）+ 事件散项。
 * 这里钉住归属规则 —— 住宿记入住日、租车记取车日、长途记引用它的那天，
 * 以及「前置块的钱搬走之后事件不再重复计」这一迁移约定本身；再加主币种怎么定。
 */
const MD = `---
id: t
title: T
destination: X
timezone: UTC
start: 2026-10-01
end: 2026-10-03
currency: USD
---

## 长途

\`\`\`trip-transports
- what: 去程
  cost: $200
  transport: {mode: flight, from: A, to: B, arr_time: "13:00"}
\`\`\`

## 住宿

\`\`\`trip-stays
- what: Astra
  from: "2026-10-01 16:00"
  to: "2026-10-03 10:00"
  cost: $340
\`\`\`

## 租车

\`\`\`trip-rentals
- what: Macan
  from: "2026-10-02 11:30"
  to: "2026-10-03 11:20"
  cost: $310
\`\`\`

## Day 1 · 2026-10-01

### 抵达

\`\`\`trip-event
time: "13:00"
category: flight
detail: 去程
\`\`\`

## Day 2 · 2026-10-02

### 提车

\`\`\`trip-event
time: "11:30"
category: drive
cost: 停车 $20
\`\`\`
`

describe('buildBudget 前置块统计', () => {
  const trip = parse(MD).trip!
  const model = buildBudget(trip)

  it('三类前置记录 + 事件散项各计一次', () => {
    expect(model.total).toBe(200 + 340 + 310 + 20)
  })

  it('归属：长途记引用日、住宿记入住日、租车记取车日', () => {
    const d1 = model.byDay.find((d) => d.date === '2026-10-01')!
    const d2 = model.byDay.find((d) => d.date === '2026-10-02')!
    expect(d1.total).toBe(200 + 340)
    expect(d2.total).toBe(310 + 20)
  })

  it('入住日在行程区间外时不进 byDay，但总额不丢', () => {
    const early = edit(MD, 'from: "2026-10-01 16:00"', 'from: "2026-09-30 16:00"')
    const m2 = buildBudget(parse(early).trip!)
    expect(m2.total).toBe(870)
    expect(m2.byDay.reduce((n, d) => n + d.total, 0)).toBe(870 - 340)
  })
})

describe('主币种', () => {
  // 美元记账的行程：三笔大额美元 + 四笔日元小额（#17 的复现）
  const mixed = (fm: string) =>
    parse(
      edit(
        edit(MD, 'currency: USD\n', fm),
        'cost: 停车 $20',
        'cost: ¥500\n```\n\n### 小吃\n\n```trip-event\ntime: "15:00"\ncategory: food\ncost: ¥800\n```\n\n### 咖啡\n\n```trip-event\ntime: "17:00"\ncategory: food\ncost: ¥200\n```\n\n### 夜宵\n\n```trip-event\ntime: "21:00"\ncategory: food\ncost: ¥300',
      ),
    ).trip!

  it('frontmatter 写了 currency 就用它，不按笔数（曾让四笔日元小额压过大额美元）', () => {
    const m = buildBudget(mixed('currency: USD\n'))
    expect(m.currency).toBe('USD')
    expect(m.total).toBe(200 + 340 + 310)
    expect(m.otherCurrencies).toEqual([{ currency: 'JPY', amount: 1800 }])
  })

  it('没写 currency 才按出现最多的', () => {
    expect(buildBudget(mixed('')).currency).toBe('JPY')
  })

  it('设置里指定的主币种优先；行程里没有这种钱，总额就是 0，其余全列在「另有」（不换算）', () => {
    const m = buildBudget(mixed('currency: USD\n'), 'EUR')
    expect(m.currency).toBe('EUR')
    expect(m.total).toBe(0)
    expect(m.otherCurrencies.map((c) => c.currency).sort()).toEqual(['JPY', 'USD'])
  })

  it('「免费」在没写币种的行程里不算一个币种：笔数再多也不当主币种', () => {
    let md = edit(edit(MD, 'currency: USD\n', ''), '  cost: $340\n', '')
    md = edit(md, '  cost: $310\n', '')
    md = edit(md, 'cost: 停车 $20', 'cost: 免费\n```\n\n### 公园\n\n```trip-event\ntime: "15:00"\ncategory: sight\ncost: 免费')
    const m = buildBudget(parse(md).trip!)
    expect(m.currency).toBe('USD')
    expect(m.total).toBe(200)
    expect(m.otherCurrencies).toEqual([])
    expect(m.items.filter((i) => i.raw === '免费').map((i) => i.amount)).toEqual([0, 0])
  })

  it('明细每一行带着自己的币种', () => {
    const m = buildBudget(mixed('currency: USD\n'))
    expect(m.items.filter((i) => i.currency === 'JPY').map((i) => i.amount)).toEqual([500, 800, 200, 300])
  })

  it('人数随模型给出（预算页说明里的「/人 已乘 N 人」）', () => {
    expect(buildBudget(parse(MD).trip!).travelers).toBe(1)
    expect(buildBudget(parse(edit(MD, 'currency: USD\n', 'currency: USD\ntravelers: 3\n')).trip!).travelers).toBe(3)
  })
})

describe('groupKeyOf：族 → 构成占比的三分组', () => {
  it('玩、吃各成一组，住、行、事务并进「其他」', () => {
    for (const c of CATEGORY_KEYS) {
      const kind = CATEGORIES[c].kind
      expect(groupKeyOf(c)).toBe(kind === 'play' || kind === 'food' ? kind : 'other')
    }
    expect(groupKeyOf('cafe')).toBe('food')
    expect(groupKeyOf('hotel')).toBe('other')
    expect(groupKeyOf('logistics')).toBe('other')
  })
})
