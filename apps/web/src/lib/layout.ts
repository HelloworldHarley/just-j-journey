import type { Day, Leg, TripEvent } from '@jjj/schema'
import { edgeTimes, eventGap, legsOf } from '@jjj/tripmd'

/**
 * 列表视图的行编排。
 *
 * **不按时长设置高度。** 早期版本让事件块和空档正比于真实分钟数，想让人
 * 「看出时间的形状」。但列表里没有时间轴 —— 没有刻度可读，34px 和 92px
 * 的间隔只会被读成节奏不齐，而时长本来就已经用文字写在通勤条上了。
 * 比例高度要能被读懂，前提是旁边有一根轴，那是日历视图的活。
 *
 * 这里改成：每个事件一张等距卡片，卡片之间用通勤条连接。
 */

/** 小于这个分钟数的空档只当作卡片间距，不单独成行 */
const IDLE_FLOOR = 20

export interface EventRow {
  kind: 'event'
  key: string
  event: TripEvent
}

export interface LegRow {
  kind: 'leg'
  key: string
  leg: Leg
  /**
   * 当天的开场通勤（早上的住处 → 第一站）或收尾通勤（最后一站 → 当晚住处）：
   * 前面 / 后面没有卡片，通勤条要说出起点 / 终点。其余为 null
   */
  edge: 'opening' | 'closing' | null
  /** 开场段 = 几点出门，收尾段 = 几点回到住处（tripmd 的 `edgeTimes`）；推不出或中间的路为 null */
  at: number | null
  /** 空档减去路上耗时。负数 = 时间冲突 */
  slackMin: number | null
  /** 后一个开始减前一个结束，不钳：负数 = 两个事件重叠。模糊时段或开场 / 收尾段为 null */
  gapMin: number | null
}

export interface IdleRow {
  kind: 'idle'
  key: string
  minutes: number
  /** 短空档只画一小段连接线；长空档才标出「N 小时空档」 */
  labelled: boolean
  /** 两个事件真实重叠了多少分钟（没有通勤段时的撞车）。null = 不重叠 */
  overlapMin: number | null
}

export type TimelineRow = EventRow | LegRow | IdleRow

export function buildTimeline(day: Day): TimelineRow[] {
  const { opening, closing, after } = legsOf(day)
  const { leave, back } = edgeTimes(day)
  const rows: TimelineRow[] = []
  const events = day.events

  /*
    开场那一段（住处 → 第一站）排在首卡之前，收尾那一段（最后一站 → 住处）排在末卡之后。
    它们**不长成事件卡** —— 「从酒店出门」「回家」不是一项安排，是安排之外的路；给它一张卡，
    每一天就都会以一张什么都没说的卡开头和结尾（Harley 2026-12-09：不要喧宾夺主）。
    余量留空：另一头没有事件的时刻可减，编一个只会误报冲突。几点出门、几点到住处倒是推得出（`at`），
    写在通勤条上当提示（Harley 2026-12-15：自驾行程每天几点出门、几点到家要看得见）。
  */
  if (opening) rows.push({ kind: 'leg', key: opening.id, leg: opening, edge: 'opening', at: leave, slackMin: null, gapMin: null })

  events.forEach((ev, i) => {
    const prev = i > 0 ? events[i - 1] : undefined

    if (prev) {
      const leg = after.get(prev.id)
      // 空档、余量、重叠与解析器的提醒是同一个 eventGap：原始差值不钳成 0（撞车就是负数），
      // 模糊时段（上午/下午/全天）的名义窗口不算 —— 拿它算余量会误报冲突，也不能编出「N 小时空档」
      const gap = eventGap(prev, ev, leg?.durationMin)

      if (leg) {
        rows.push({ kind: 'leg', key: leg.id, leg, edge: null, at: null, slackMin: gap?.slackMin ?? null, gapMin: gap?.gapMin ?? null })
      } else {
        // 没有通勤时也要有一行 —— 否则两张卡片会贴在一起，看不出先后。
        // 大段空档额外标出分钟数：「机场等 3 小时」是有用的信息，不能静默吞掉。
        const minutes = Math.max(0, gap?.gapMin ?? 0)
        rows.push({
          kind: 'idle',
          key: `idle-${prev.id}`,
          minutes,
          labelled: gap !== null && minutes >= IDLE_FLOOR,
          overlapMin: gap?.overlapMin ?? null,
        })
      }
    }

    rows.push({ kind: 'event', key: ev.id, event: ev })
  })

  if (closing) rows.push({ kind: 'leg', key: closing.id, leg: closing, edge: 'closing', at: back, slackMin: null, gapMin: null })

  return rows
}

/**
 * 余量只在**为负**（真冲突）时显示。
 *
 * 一开始每段都标余量，结果 Day 4 一屏四个红色「余量 0 分」。原因是行程按
 * 「上个事件结束 + 路上耗时 = 下个事件开始」排的，0 余量是**基准而非异常** ——
 * 一个永远亮着的警告等于没有警告。
 */
export function isConflict(slackMin: number | null): boolean {
  return slackMin !== null && slackMin < 0
}
