import type { Day, Rental } from '@jjj/schema'
import { MIN_PER_DAY, daySpan, daysBetween } from '@jjj/tripmd'
import type { Lane } from './lanes.ts'

/**
 * 周视图的纵轴数学 —— 分钟换成百分比，组件只管画。
 *
 * 轴范围跟着当前这几天自适应：早出发的行程从 06:00 开始，
 * 夜生活多的行程往后延。写死 00:00–24:00 的话，
 * 一天里真正有事的那 12 小时会被压成半屏。
 */

/**
 * 一页放几天。按**行程顺序**分页，不按自然周边界切：
 * 西雅图 10/01（周四）–10/05（周一）会被自然周切成两页，
 * 第一页空 4 格、第二页空 6 格 —— 一趟 5 天的行程看起来像散落在两周里。
 */
export const WEEK_PAGE_DAYS = 7

export function weekPageCount(dayCount: number): number {
  return Math.max(1, Math.ceil(dayCount / WEEK_PAGE_DAYS))
}

/** 这一天（按日期）落在第几页；不在行程里为 null */
export function weekPageOf(days: readonly { date: string }[], date: string): number | null {
  const i = days.findIndex((d) => d.date === date)
  return i < 0 ? null : Math.floor(i / WEEK_PAGE_DAYS)
}

/** 第 page 页的那几天（page 越界时钳到最后一页） */
export function weekPageDays<T>(days: readonly T[], page: number): T[] {
  const p = Math.min(Math.max(0, page), weekPageCount(days.length) - 1)
  return days.slice(p * WEEK_PAGE_DAYS, (p + 1) * WEEK_PAGE_DAYS)
}

/** 轴至少这么宽，否则只有一两个事件的一页会被拉成巨型方块 */
const MIN_SPAN_MIN = 8 * 60

export interface WeekAxis {
  /** 轴起点（分钟，整点） */
  from: number
  /** 轴终点（分钟，整点，可 > 1440 表示跨午夜） */
  to: number
}

/**
 * 取当前页所有天的最早开始 / 最晚结束，向整点外扩，再保证 8 小时下限。
 *
 * **租车不参与** —— 一辆凌晨 3 点取的车会把所有列的轴硬拉宽，
 * 而它只是一层底色。底色超出轴范围时钳到边界即可（精确时刻在卡片里逐字写着）。
 */
export function computeWeekAxis(days: Day[]): WeekAxis {
  let from = Infinity
  let to = -Infinity
  for (const d of days) {
    const s = daySpan(d)
    if (!s) continue
    from = Math.min(from, s.from)
    to = Math.max(to, s.to)
  }
  if (!Number.isFinite(from) || !Number.isFinite(to)) return { from: 8 * 60, to: 22 * 60 }

  from = Math.floor(from / 60) * 60
  to = Math.ceil(to / 60) * 60
  if (to - from < MIN_SPAN_MIN) {
    // 优先往下补（晚上的空白比清晨的更常被用到），不够再往上
    to = from + MIN_SPAN_MIN
    if (to > MIN_PER_DAY + 6 * 60) {
      to = MIN_PER_DAY + 6 * 60
      from = to - MIN_SPAN_MIN
    }
  }
  return { from, to }
}

/** 一小时在屏幕上的高度。周视图唯一按时长成比例的换算基准。 */
export const PX_PER_HOUR = 56
/**
 * 时间点事件（时长 0）的固定高度 —— 高度不按时长撒谎，
 * 但保留族色粉彩底：全透明会被读成「这块漏画了」。
 */
export const POINT_H = 18
/** POINT_H 换算成分钟 —— 分道时按屏幕上真正占的高度算，而不是名义时长 0 */
export const POINT_SPAN_MIN = Math.round((POINT_H / PX_PER_HOUR) * 60)

/** 列头（Day N + 日期）的高度；左侧刻度栏顶上留同样高的空 */
export const HEADER_H = 46
/** 全天事件一行的高度 */
const ALLDAY_ROW_H = 20

/** 全天事件带的高度：一行都没有就不占地方，有就按最多的那一列算、底下留 8px */
export function alldayBandH(rows: number): number {
  return rows === 0 ? 0 : rows * ALLDAY_ROW_H + 8
}

/** 轴的总像素高 */
export function axisHeightPx(axis: WeekAxis): number {
  return ((axis.to - axis.from) / 60) * PX_PER_HOUR
}

/** 整点刻度（分钟值），首尾都含 */
export function hourTicks(axis: WeekAxis): number[] {
  const out: number[] = []
  for (let m = axis.from; m <= axis.to; m += 60) out.push(m)
  return out
}

/** 事件在分道计算里的视觉占位区间 —— 时间点事件按 POINT_H 折算的分钟数占位 */
export function visualSpan(e: { startMin: number; endMin: number }): { from: number; to: number } {
  return { from: e.startMin, to: Math.max(e.endMin, e.startMin + POINT_SPAN_MIN) }
}

/** 一天这一列的最小宽度：手机上一屏放不下一周，列宽到这儿就不再缩、整张表横着滑 */
const DAY_MIN_PX = 88
/** 每一道的最小宽度：扣掉缝隙、色条与内边距，10.5px 的字一行放得下三个 */
const LANE_MIN_PX = 52

/**
 * 这一天的列最少多宽：按撞得最多的那一簇的道数加宽 —— 四件事撞在一起时 88px 劈成四道，每道只剩一个字一行。
 * 列本来就横着滑，加宽只多滑一点；谁也不撞谁的天不变
 */
export function dayColumnMinPx(lanes: readonly Lane[]): number {
  return Math.max(DAY_MIN_PX, ...lanes.map((l) => l.lanes * LANE_MIN_PX))
}

/** 撞在一起的事件并排摊开时，第 lane/n 道的横向位置（百分比，不含缝隙修正） */
export function laneSlot(lane: number, n: number): { leftPct: number; widthPct: number } {
  return { leftPct: (lane / n) * 100, widthPct: 100 / n }
}

/** 分钟 → 轴上的百分比。超出轴的钳到 0 / 100。 */
export function minuteToPct(minute: number, axis: WeekAxis): number {
  const pct = ((minute - axis.from) / (axis.to - axis.from)) * 100
  return Math.min(100, Math.max(0, pct))
}

/**
 * 「现在」那条红线在这一列的位置（百分比），不画为 null。
 * 与事件、租车底色同一个约定：轴跨午夜时，一列的下半截是第二天凌晨 ——
 * 所以凌晨 00:30 的线画在**前一天**那一列的 24:30 处（曾只看今天那列，一过午夜线就没了）
 */
export function nowLinePct(columnDate: string, today: string, nowMinute: number, axis: WeekAxis): number | null {
  const m = daysBetween(columnDate, today) * MIN_PER_DAY + nowMinute
  return m >= axis.from && m <= axis.to ? minuteToPct(m, axis) : null
}

/** 租车底色在某一列里的上下缘（百分比） */
export interface RentalBand {
  topPct: number
  bottomPct: number
}

/**
 * 某一列上这辆车占据的时段。
 *
 * 一列画的不只是那一天的 00:00–24:00：轴跨午夜时（夜游行程，轴到 26:00），
 * 列的下半截是**第二天凌晨** —— 与事件的画法同一个约定。所以把租期换算成以这一列 00:00 为原点的分钟数，
 * 和这一列的轴窗口 [from, to] 取交集即可，取车日、中间日、还车日、跨午夜不用分情况：
 * 凌晨 1 点还车，前一天那列铺到 25:00 为止（曾一直铺到轴底）；凌晨 2 点取车，前一天那列的 26:00 起就有车；
 * 交集为空（整段在轴外、或还车时刻早于这一列的轴起点）就是没有带，不产出零高度的空带。
 */
export function rentalBandForColumn(
  rental: Rental,
  columnDate: string,
  axis: WeekAxis,
): RentalBand | null {
  const start = daysBetween(columnDate, rental.from.date) * MIN_PER_DAY + rental.from.minute
  const end = daysBetween(columnDate, rental.to.date) * MIN_PER_DAY + rental.to.minute
  const top = Math.max(start, axis.from)
  const bottom = Math.min(end, axis.to)
  if (bottom <= top) return null
  return { topPct: minuteToPct(top, axis), bottomPct: minuteToPct(bottom, axis) }
}

/** 一辆车在这一页所有列上的底色带 */
export function rentalBandsForWeek(
  rental: Rental,
  columns: string[],
  axis: WeekAxis,
): { col: number; band: RentalBand }[] {
  const out: { col: number; band: RentalBand }[] = []
  for (const [col, date] of columns.entries()) {
    const band = rentalBandForColumn(rental, date, axis)
    if (band) out.push({ col, band })
  }
  return out
}
