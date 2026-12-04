import { CATEGORIES, type Day, type TripEvent } from '@jjj/schema'

/**
 * 列表筛选的规则 —— 纯函数，ListView 只画。
 *
 * 筛选是「过滤事件」而不是「过滤天」：玩/吃保留天的骨架，只隐藏不匹配的卡片。
 * 住/行是「订好的东西一览」：同一家酒店 / 同一辆租车只留最开始那张卡（dup = 之后的简单提及），
 * 没货的天整节不出现。
 */
export type EventFilter = 'all' | 'play' | 'food' | 'stay' | 'move' | 'faved'

export interface FilterContext {
  isFaved: (eventId: string) => boolean
  /** resolveDetails 的 dup：首次引用之后的简单提及（回酒店、还车） */
  dup: ReadonlySet<string>
}

export function isBookingView(filter: EventFilter): boolean {
  return filter === 'stay' || filter === 'move'
}

export function eventMatches(filter: EventFilter, e: TripEvent, ctx: FilterContext): boolean {
  if (filter === 'all') return true
  if (filter === 'faved') return ctx.isFaved(e.id)
  if (CATEGORIES[e.category].kind !== filter) return false
  return !(isBookingView(filter) && ctx.dup.has(e.id))
}

/** 每一天在这个筛选下剩下的卡片；住/行视图里一张都不剩的天是 null —— 那一节整个不画 */
export function visibleEvents(days: readonly Day[], filter: EventFilter, ctx: FilterContext): (TripEvent[] | null)[] {
  return days.map((d) => {
    const visible = d.events.filter((e) => eventMatches(filter, e, ctx))
    return isBookingView(filter) && visible.length === 0 ? null : visible
  })
}

/**
 * 点日导航里的第 i 天，实际该滚到哪一节（D9）：它在就是它；被筛选藏起来了就去它后面最近的一节，
 * 后面都没有就退到前面最近的一节；一节都不剩为 null。
 * 曾经直接拿被藏那天的空引用去滚 —— 点了没有任何反应
 */
export function jumpTarget(i: number, shown: readonly boolean[]): number | null {
  for (let j = i; j < shown.length; j++) if (shown[j]) return j
  for (let j = Math.min(i, shown.length) - 1; j >= 0; j--) if (shown[j]) return j
  return null
}
