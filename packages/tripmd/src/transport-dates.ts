import type { Transport } from '@jjj/schema'
import { addDays, daysBetween, parseClock, splitMinute } from './values.ts'

/**
 * 换乘时间轴上每个节点落在哪一天 —— **时刻是输入，日期是派生**。
 *
 * 作者照票面写时刻（出发 / 中转到达 / 中转再出发 / 最终到达），
 * 这里沿时间轴走一遍把日期推出来，界面据此自动补红色 `+n` 角标。
 * 所有节点用同一条规则、同一个基准（出发日）算偏移，不存在两套口径。
 *
 * 住在 @jjj/tripmd 而非 web —— 这是 TRIPMD_SPEC「时刻是输入，日期是派生」
 * 一节的实现，任何前端（含将来的 .ics 中转段导出）都得用同一份。
 *
 * 推导优先级，每个节点都一样：
 *   1. 作者显式写的日期（`dep_date` / `arr_date` / 中转的 `arr_date`·`dep_date`）—— 锚点，后续从这里继续走
 *   2. 最终到达还接受 `arr_day_offset`（相对出发日），这是跨时区唯一能表达的方式
 *   3. 同一地点的停留：从到达时刻起用 `wait` 时长推进。**这是唯一能正确处理超过 24 小时停留的路径**
 *   4. 兜底：钟点回卷 —— 后一个时刻比前一个小就进一天
 *
 * **为什么第 4 条不够、必须留显式日期这条路：**
 * 跨时区时无法从时长反推天数。DL7 从 LAX 08:05 飞 14h25m 到 HND 15:30 次日 ——
 * 本地钟点只走了 7h25m，差出来的 17 小时是时区偏移，不是飞行时间。
 * 没有时区数据就解不出来，所以跨日期变更线的航班必须写 `arr_date` 或 `arr_day_offset`。
 * 而中转停留发生在**同一个机场**、必然同时区，所以第 3 条总是准的。
 */

export interface TimelineDates {
  dep: string | undefined
  /** 与 transport.stops 一一对应 */
  stops: { arr: string | undefined; dep: string | undefined }[]
  arr: string | undefined
}


/** "HH:MM" → 分钟；undefined / 不合法 → null。parseClock 的可空适配。 */
function clockOf(t?: string): number | null {
  return t === undefined ? null : parseClock(t)
}

export function timelineDates(t: Transport, eventDate?: string): TimelineDates {
  // 出发日：作者写的优先，否则就是事件所在那天
  const dep = t.depDate ?? eventDate
  let cur = dep
  let prevClock = clockOf(t.depTime)

  /**
   * 走一步。authored 是锚点；elapsedMin 只在「同地点停留」时给
   * （那种场景同时区，按时长推进能跨过 24 小时）；其余情况靠钟点回卷。
   */
  const step = (
    authored: string | undefined,
    time: string | undefined,
    elapsedMin: number | null,
  ): string | undefined => {
    const clock = clockOf(time)
    if (authored) {
      cur = authored
      if (clock !== null) prevClock = clock
      return authored
    }
    if (!cur) return undefined
    if (elapsedMin !== null && prevClock !== null) {
      const { dayOffset, minute } = splitMinute(prevClock + elapsedMin)
      cur = addDays(cur, dayOffset)
      prevClock = clock ?? minute
      return cur
    }
    if (clock === null) return undefined
    if (prevClock !== null && clock < prevClock) cur = addDays(cur, 1)
    prevClock = clock
    return cur
  }

  const stops = t.stops.map((s) => ({
    // 到达中转点：这一跳在移动，可能跨时区 → 只能靠作者或钟点回卷
    arr: step(s.arrDate, s.arrTime, null),
    // 从中转点再出发：人没挪窝，同时区 → 有 wait 就用它，能正确跨过 24 小时。
    // wait 从到达那一刻起算：没写到达时刻就不知道从几点起算，退回钟点回卷
    dep: step(s.depDate, s.depTime, clockOf(s.arrTime) === null ? null : s.waitMin),
  }))

  let arr: string | undefined
  if (t.arrDate) {
    arr = t.arrDate
  } else if (t.arrDayOffset !== null && dep) {
    // 规范里 arr_day_offset 是「相对出发日第几天」；写了 0 也算数（东行跨日期变更线：钟点回卷了，日子没变）
    arr = addDays(dep, t.arrDayOffset)
  } else {
    arr = step(undefined, t.arrTime, null)
  }

  return { dep, stops, arr }
}

/**
 * 某个节点相对出发日跨了几天。0 = 当天，界面据此决定要不要标红色 `+n`。
 * 所有节点（含中转）都走这一个函数 —— 这就是「口径统一」的落点。
 */
export function dayOffsetOf(dep: string | undefined, node: string | undefined): number {
  if (!dep || !node) return 0
  return Math.max(0, daysBetween(dep, node))
}
