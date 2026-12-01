import {
  groupKeyOf,
  type CategoryKey,
  type Cost,
  type GroupKey,
  type TransportMode,
  type Trip,
} from '@jjj/schema'
import { travelerCount } from './cost.ts'
import { detailIndex } from './resolve.ts'

/**
 * 预算模型 —— 从结构化 cost 现算，不依赖作者单独维护一张预算表。
 *
 * 钱有两个来源，各记各的、互不重复：
 * - **前置块**（长途 / 住宿 / 租车）：大额预订的钱写在记录自己身上 ——
 *   住宿记到入住日、租车记到取车日、长途记到引用它的那个事件所在天
 * - **事件**：当场发生的散项（门票、餐费、停车、寄存）
 *
 * 月视图格子右上角的当天预算和预算页用的是**同一个模型**（只算主币种、不含可选项）。
 * 两处各算一遍的话，同一个数字会在两个页面上不一样。它只要一个 Trip，所以住在 tripmd。
 */
export interface BudgetItem {
  id: string
  day: number
  date: string
  title: string
  category: CategoryKey
  raw: string
  /** null = 原文里没识别出金额 —— 仍进明细（显示 —），不进统计 */
  amount: number | null
  currency?: string
  optional: boolean
}

/** 玩 / 吃 / 其他三组从零记起 */
export const emptyGroupTally = (): Record<GroupKey, number> => ({ play: 0, food: 0, other: 0 })

/** 长途的类目 = 第一段的交通方式；短途方式（步行/打车/电车…）归 transit */
const MODE_CATEGORY: Partial<Record<TransportMode, CategoryKey>> = {
  flight: 'flight',
  rail: 'rail',
  hsr: 'hsr',
  ferry: 'ferry',
  drive: 'drive',
  bus: 'bus',
}

/**
 * 主币种（D2）：设置里指定的 > frontmatter 的 currency > 出现次数最多的。
 * 声明优先于笔数 —— 机票酒店几笔大额美元、现场一堆日元小额，按笔数就会让日元当家，大额美元掉进「另有」
 */
function primaryCurrency(items: readonly BudgetItem[], declared: string | undefined, chosen: string | undefined): string | undefined {
  if (chosen ?? declared) return chosen ?? declared
  const tally = new Map<string, number>()
  for (const i of items) if (i.amount != null && i.currency) tally.set(i.currency, (tally.get(i.currency) ?? 0) + 1)
  return [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
}

/** `currency`：设置里指定的主币种；不传 = 跟随行程 */
export function buildBudget(trip: Trip, currency?: string) {
  const items: BudgetItem[] = []
  const push = (id: string, date: string, title: string, category: CategoryKey, cost: Cost): void => {
    items.push({
      id,
      // 日期在行程区间外（行前一夜的酒店）时 day 对不上任何一行，
      // byDay 里不出现，但照常计入总额与分类 —— 钱不会因此消失
      day: trip.days.find((d) => d.date === date)?.index ?? 0,
      date,
      title,
      category,
      raw: cost.raw,
      amount: cost.amount,
      currency: cost.currency,
      optional: cost.optional,
    })
  }

  for (const day of trip.days) {
    for (const e of day.events) {
      // 有 cost 就进明细 —— 列表卡片上看得见的费用，预算页一条都不静默丢
      if (e.cost) push(e.id, day.date, e.title, e.category, e.cost)
    }
  }
  for (const [i, st] of trip.stays.entries()) {
    if (st.cost) push(`stay-${i}`, st.from.date, st.what, 'hotel', st.cost)
  }
  for (const [i, r] of trip.rentals.entries()) {
    if (r.cost) push(`rental-${i}`, r.from.date, r.what, 'drive', r.cost)
  }
  // 长途本身没有日期 —— 记到首次引用它的事件那天；没人引用就记到行程首日。
  // 「首次引用」与列表挂模块、月历换乘图标是同一份扫描（resolve.ts），口径不可能漂
  const { firstRefDate } = detailIndex(trip.days)
  for (const [i, j] of trip.journeys.entries()) {
    if (!j.cost) continue
    const category = MODE_CATEGORY[j.transports[0]?.mode ?? 'flight'] ?? 'transit'
    push(`journey-${i}`, firstRefDate.get(j.what) ?? trip.dates.start, j.what, category, j.cost)
  }

  // 明细按日期排 —— 前置块的行插回它们发生的那天，而不是拖在表尾
  items.sort((a, b) => a.date.localeCompare(b.date))

  /**
   * **不同币种的金额绝不能相加。** cost 是按每条文本里的符号单独判币种的，
   * 所以「整体按 $ 记账、某条小吃随手写 ¥1200」很常见 —— 直接 reduce 会得到
   * $140 + ¥1200 = 1340 这种假总数，而卡片上每条自己显示得都对，
   * 恰好构成「卡片对、预算页错」的不一致。这里只统计主币种，其余单列，不换算。
   * 没有币种的只有「免费」（0）—— 它算在主币种里，不另起一档
   */
  const withAmount = items.filter((i): i is BudgetItem & { amount: number } => i.amount != null)
  const primary = primaryCurrency(items, trip.currency, currency)
  const isPrimary = (i: BudgetItem) => !i.currency || i.currency === primary

  const counted = withAmount.filter((i) => !i.optional && isPrimary(i))
  const total = counted.reduce((n, i) => n + i.amount, 0)
  const optionalTotal = withAmount.filter((i) => i.optional && isPrimary(i)).reduce((n, i) => n + i.amount, 0)

  const otherCurrencies = [...new Set(withAmount.filter((i) => !isPrimary(i)).map((i) => i.currency!))]
    .map((c) => ({
      currency: c,
      amount: withAmount.filter((i) => !i.optional && i.currency === c).reduce((n, i) => n + i.amount, 0),
    }))
    .filter((r) => r.amount > 0)

  const byGroup = emptyGroupTally()
  const catMap = new Map<CategoryKey, number>()
  for (const i of counted) {
    byGroup[groupKeyOf(i.category)] += i.amount
    catMap.set(i.category, (catMap.get(i.category) ?? 0) + i.amount)
  }
  const byCategory = [...catMap.entries()]
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount)

  const byDay = trip.days.map((d) => {
    const rows = counted.filter((i) => i.day === d.index)
    const g = emptyGroupTally()
    for (const i of rows) g[groupKeyOf(i.category)] += i.amount
    return { index: d.index, date: d.date, byGroup: g, total: rows.reduce((n, i) => n + i.amount, 0) }
  })

  return {
    items,
    total,
    optionalTotal,
    otherCurrencies,
    byGroup,
    byCategory,
    byDay,
    maxCategory: Math.max(...byCategory.map((r) => r.amount), 1),
    maxDay: Math.max(...byDay.map((r) => r.total), 1),
    currency: primary,
    /** 「/人」乘的人数 —— 预算页说明里要写出来 */
    travelers: travelerCount(trip),
  } as const
}

export type Budget = ReturnType<typeof buildBudget>
