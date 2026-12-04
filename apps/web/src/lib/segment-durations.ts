import type { Transport, TransportStop } from '@jjj/schema'
import { formatDurationCompact } from '@jjj/tripmd'

/**
 * 票面时间轴上每个**行进段**的显示时长 —— 分配算法，组件只拿结果画宽度。
 *
 * 中转前的段可由作者用 `leg` 提供（跨时区没法从两端时刻算出来），
 * 没提供的段按「全程 − Σ停留 − Σ已填段」均分；末段收余数，
 * 保证各段与停留加起来**恒等于全程** —— 差一分钟都会让轴上的比例撒谎。
 *
 * 均分只在全部 `wait` 已知时进行：缺任何一个停留时长，
 * 「剩余行进时间」就无从谈起，未填的段保持 null（UI 画等宽段）。
 */
export function segFlyDurations(t: Transport): (number | null)[] {
  const perSeg: (number | null)[] = [...t.stops.map((s) => s.legMin), null]
  if (t.durationMin === null || t.stops.some((s) => s.waitMin === null)) return perSeg

  const totalFly = t.durationMin - t.stops.reduce((a, s) => a + (s.waitMin ?? 0), 0)
  const authoredSum = perSeg.reduce<number>((a, m) => a + (m ?? 0), 0)
  const unknown = perSeg.flatMap((m, i) => (m === null ? [i] : []))
  const remaining = totalFly - authoredSum
  if (unknown.length === 0 || remaining <= 0) return perSeg

  const each = Math.floor(remaining / unknown.length)
  unknown.forEach((idx, k) => {
    perSeg[idx] = k === unknown.length - 1 ? remaining - each * (unknown.length - 1) : each
  })
  return perSeg
}

/**
 * 票面时间轴的分段：行进段与中转停留交替，三行（时刻 / 线 / 地点）逐段同宽才能对齐。
 *
 * - `grow` 按时长分配宽度；时长不知道的行进段按 3 小时、停留按 1 小时占位 —— 比例失真好过画不出来；
 * - `minW` 是每段的最小宽度：段两端各压着一个时刻标签（居中于端点），比例过悬殊时短段会被压到几十像素，
 *   两个标签直接叠在一起。首尾段外侧压着 15px 的大时刻，中间段两侧只有 11px 小时刻；
 *   异地中转（到达与再出发不是同一个站）下方要并排写两个站名，留得更宽；
 * - `label` 是卡在线上的那段用时 —— 只有中转时才写（直飞的全程已经在头行），停留不知道多久写「—」
 */
export type TicketSeg = { grow: number; minW: string; label: string } & (
  | { kind: 'fly' }
  | { kind: 'wait'; stop: TransportStop }
)

/** 时长不知道时的占位宽度（分钟） */
const UNKNOWN_FLY_MIN = 180
const UNKNOWN_WAIT_MIN = 60

export function ticketSegments(t: Transport): TicketSeg[] {
  const fly = segFlyDurations(t)
  const last = t.stops.length * 2
  const out: TicketSeg[] = []
  for (let i = 0; i <= t.stops.length; i++) {
    const min = fly[i] ?? null
    out.push({
      kind: 'fly',
      grow: min ?? UNKNOWN_FLY_MIN,
      minW: i === 0 || i * 2 === last ? '4.75rem' : '3rem',
      label: t.stops.length > 0 && min !== null ? formatDurationCompact(min) : '',
    })
    const stop = t.stops[i]
    if (stop) {
      out.push({
        kind: 'wait',
        stop,
        grow: stop.waitMin ?? UNKNOWN_WAIT_MIN,
        minW: stop.depAirport ? '8rem' : '4.5rem',
        label: stop.waitMin !== null ? formatDurationCompact(stop.waitMin) : '—',
      })
    }
  }
  return out
}
