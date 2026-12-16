import { BOOKING_STATUSES, FLAGS, PERIOD_ZH, type Day, type TripEvent } from '@jjj/schema'
import { legsOf } from './resolve.ts'
import { formatMinutes } from './values.ts'

/**
 * 一个事件自己的时间与状态 —— 只凭事件（或相邻两个事件）就能回答的规则。
 *
 * 这些规则曾在解析器的提醒、列表、周视图、月历、首页、日历导出里各写一份，
 * 已经互相矛盾（同一个事件这里算待订、那里不算；同一处撞车这里差 20 分、那里差 50 分）。
 * 现在只有这一份，别处一律调用。
 */

type Timed = Pick<TripEvent, 'timeKind' | 'startMin' | 'endMin'>

/** 全天事件：周游券、整天的自由活动 */
export const isAllDay = (ev: Pick<TripEvent, 'timeKind'>): boolean => ev.timeKind === 'allday'
/** 时段事件：只写了「下午」，没有排定时刻 */
export const isPeriod = (ev: Pick<TripEvent, 'timeKind'>): boolean => ev.timeKind === 'period'
/** 起止是名义窗口而不是排定时刻 —— 拿它算空档、余量只会误报 */
export const isFuzzyTime = (ev: Pick<TripEvent, 'timeKind'>): boolean => isPeriod(ev) || isAllDay(ev)
/** 时间点事件：只有开始时刻，时长 0 */
export const isPoint = (ev: Pick<TripEvent, 'timeKind'>): boolean => ev.timeKind === 'point'
/** 有排定的起止时刻（`18:25–18:55`）：卡片上才写结束时刻 */
export const isTimeRange = (ev: Pick<TripEvent, 'timeKind'>): boolean => ev.timeKind === 'exact'

/**
 * 时间点事件在不同用途里按多长算。用途不同、数也不同，是有意的：
 * - composition：构成条里给一个看得见的最小份额（比它短的精确事件也补到它）
 * - calendar：日历 App 里时长 0 会画成看不见的一条线
 * - constraint：硬约束（截止时刻）在日历里占的一小格
 */
export const POINT_MIN = { composition: 15, calendar: 30, constraint: 15 } as const

export interface EventGap {
  /** 后一个开始减前一个结束，**不钳成 0**：负数 = 两个事件撞在一起 */
  gapMin: number
  /** 重叠了多少分钟；不重叠为 null */
  overlapMin: number | null
  /** 空档减去路上耗时；没有路程分钟数时为 null。负数 = 时间冲突，差多少就是它的绝对值 */
  slackMin: number | null
}

/**
 * 相邻两个事件之间的空档、余量、重叠。解析器的提醒与列表的冲突徽标都用它，口径只有一个。
 * 任一边是时段或全天事件时返回 null —— 名义窗口不是排定时刻，算出来的数没有意义
 */
export function eventGap(prev: Timed, next: Timed, legMinutes?: number | null): EventGap | null {
  if (isFuzzyTime(prev) || isFuzzyTime(next)) return null
  const gapMin = next.startMin - prev.endMin
  return {
    gapMin,
    overlapMin: gapMin < 0 ? -gapMin : null,
    slackMin: legMinutes == null ? null : gapMin - legMinutes,
  }
}

/**
 * 当天有时刻的安排从几点到几点 —— 只看卡片。周视图的轴用它：那里不画通勤，轴只跟着画出来的卡片走。
 * 日头的时间范围、首页竖条的高度要从出门算到回到住处，用 `dayWindow`。
 * **全天事件不算** —— 周游券的名义窗口是 00:00–24:00，算进来这天永远是「00:00–24:00」，
 * 真正有事的十几个小时反而被压扁。时段窗口算（它确实占着那段时间）
 */
export function daySpan(day: Pick<Day, 'events'>): { from: number; to: number } | null {
  const timed = day.events.filter((e) => !isAllDay(e))
  if (timed.length === 0) return null
  return { from: Math.min(...timed.map((e) => e.startMin)), to: Math.max(...timed.map((e) => e.endMin)) }
}

/**
 * 当天几点从住处出门、几点回到住处：开场通勤（`from_stay`）从第一个事件的开始倒推，
 * 收尾通勤（`to_stay`）从最后一个事件的结束顺推。列表的通勤条把它写成提示，`dayWindow` 把它算进当天。
 *
 * 推不出就是 null：没有那段路（这一头有专门的卡片，比如「到家」）、没写分钟数、
 * 那一头是时段或全天事件（名义窗口不是钟点，倒推出来的数没有意义）
 */
export function edgeTimes(day: Pick<Day, 'events' | 'legs'>): { leave: number | null; back: number | null } {
  const { opening, closing } = legsOf(day)
  const first = day.events[0]
  const last = day.events.at(-1)
  return {
    leave: opening?.durationMin != null && first && !isFuzzyTime(first) ? first.startMin - opening.durationMin : null,
    back: closing?.durationMin != null && last && !isFuzzyTime(last) ? last.endMin + closing.durationMin : null,
  }
}

/** 当天从出门到回到住处：`daySpan` 两头接上 `edgeTimes`。日头的时间范围、首页竖条的高度都用它 */
export function dayWindow(day: Pick<Day, 'events' | 'legs'>): { from: number; to: number } | null {
  const span = daySpan(day)
  if (!span) return null
  const { leave, back } = edgeTimes(day)
  return { from: Math.min(span.from, leave ?? span.from), to: Math.max(span.to, back ?? span.to) }
}

/** 卡片、周视图、地图地点卡、日历导出里的时间文字：全天 / 时段的中文 / 开始钟点 */
export function timeLabel(ev: Pick<TripEvent, 'timeKind' | 'period' | 'startMin'>): string {
  if (isAllDay(ev)) return '全天'
  if (ev.period) return PERIOD_ZH[ev.period]
  return formatMinutes(ev.startMin)
}

/**
 * 待定：作者标了 tentative，或者是时段事件。
 * 卡片上只有标记才挂「待定」角标（时段事件的时间栏本来就写着「下午」）；
 * 日历 App 里没有时段可写，时段事件只能标成 TENTATIVE —— 两边的差异是有意的，由调用方取舍
 */
export const isTentative = (ev: Pick<TripEvent, 'flags' | 'timeKind'>): boolean =>
  ev.flags.includes('tentative') || isPeriod(ev)

// ── 预订 ────────────────────────────────────────────────────────

export type BookingState = 'todo' | 'booked' | 'none'

type Bookable = Pick<TripEvent, 'flags' | 'booking'>

/**
 * 这件事订没订：写了预订块就以它为准，没写才看 `needs-booking` 标记。
 * 首页「N 项待订」、月历格子、卡片角标、日历提醒都从这里取 —— 曾经有的只看标记、有的只看预订块，
 * 同一个事件这里算待订、那里显示已预订
 */
export function bookingState(ev: Bookable): BookingState {
  if (ev.booking) return ev.booking.status === 'required' ? 'todo' : ev.booking.status === 'booked' ? 'booked' : 'none'
  return ev.flags.includes('needs-booking') ? 'todo' : 'none'
}

/** 角标与日历描述里的字：待办与首页「N 项待订」同一个词 */
export const BOOKING_LABEL: Record<Exclude<BookingState, 'none'>, string> = {
  todo: FLAGS['needs-booking'].zh,
  booked: BOOKING_STATUSES.booked.zh,
}

export const todoCount = (events: readonly Bookable[]): number => events.filter((e) => bookingState(e) === 'todo').length

/** 标了待订，预订块却说已订或不用订 —— 以预订块为准，但这是作者写矛盾了，要说出来 */
export const bookingConflict = (ev: Bookable): boolean =>
  ev.booking !== undefined && ev.booking.status !== 'required' && ev.flags.includes('needs-booking')
