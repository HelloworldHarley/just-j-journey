import { useMemo } from 'react'
import type { Day, Rental } from '@jjj/schema'
import { isAllDay, isPeriod, isPoint, timeLabel } from '@jjj/tripmd'
import {
  HEADER_H,
  POINT_H,
  alldayBandH,
  axisHeightPx,
  computeWeekAxis,
  hourTicks,
  dayColumnMinPx,
  laneSlot,
  minuteToPct,
  nowLinePct,
  rentalBandsForWeek,
  visualSpan,
} from '../../lib/week-axis.ts'
import { kindVars } from '../../components/CategoryChip.tsx'
import { packLanes } from '../../lib/lanes.ts'
import { dayLabel, formatMinutes, shortDate } from '../../lib/format.ts'
import { dayAnchor } from '../../lib/nav.ts'

/**
 * 周视图 —— 把几天并排，纵轴是时间。
 *
 * 这是**唯一按时长成比例**的视图：方块多高就是这件事占多久。
 * 列表刻意不这么做（`lib/layout.ts` 的文档字符串写明了为什么），
 * 「这天有多满、哪里有大空档」这类问题只有在轴上才答得出来。
 *
 * 通勤不画。试过按真实时长铺灰块，一天二三十段路把每一列都填成了斑马纹，
 * 反而看不出空档在哪 —— 路上耗时归列表的连接线，那里有地点、方式和导航。
 */

const GUTTER_W = 44

export function WeekGrid({
  days,
  todayDate,
  nowMinute,
  rentals,
  rentalBand,
  onOpen,
}: {
  days: Day[]
  todayDate: string
  /** 目的地当地的此刻（分钟）。不在行程里时为 null */
  nowMinute: number | null
  rentals: Rental[]
  /** 租车期间铺底色。开关在设置里，默认关 */
  rentalBand: boolean
  /**
   * 下钻到列表的某个锚点。**不能用 `href="#id"`** ——
   * HashRouter 把整个 hash 当路由，写锚点会把地址栏改成一个不存在的路由。
   */
  onOpen: (anchorId: string) => void
}) {
  // 轴随当前页自适应 —— 跟 days 一起 memo，切租车底色开关时不用重算
  const { axis, height, hours } = useMemo(() => {
    const axis = computeWeekAxis(days)
    return { axis, height: axisHeightPx(axis), hours: hourTicks(axis) }
  }, [days])

  const columns = days.map((d) => d.date)
  const bands = rentalBand
    ? rentals.flatMap((r) => rentalBandsForWeek(r, columns, axis).map((b) => ({ ...b, r })))
    : []

  // 全天事件不占轴 —— 一个全天事件糊满整列会把这一天的形状抹掉
  const alldayRows = Math.max(...days.map((d) => d.events.filter(isAllDay).length), 0)

  return (
    <div className="overflow-x-auto pb-4 [scrollbar-width:thin]">
      <div className="flex min-w-full">
        <div
          className="sticky left-0 z-10 shrink-0 bg-paper"
          style={{ width: GUTTER_W }}
          aria-hidden
        >
          <div style={{ height: HEADER_H + alldayBandH(alldayRows) }} />
          <div className="relative" style={{ height }}>
            {hours.map((m) => (
              <span
                key={m}
                className="tnum absolute right-1.5 -translate-y-1/2 text-[10.5px] text-graphite"
                style={{ top: `${minuteToPct(m, axis)}%` }}
              >
                {formatMinutes(m)}
              </span>
            ))}
          </div>
        </div>

        {days.map((day) => (
          <Column
            key={day.date}
            day={day}
            axis={axis}
            height={height}
            hours={hours}
            alldayRows={alldayRows}
            isToday={day.date === todayDate}
            nowPct={nowMinute === null ? null : nowLinePct(day.date, todayDate, nowMinute, axis)}
            bands={bands.filter((b) => columns[b.col] === day.date)}
            onOpen={onOpen}
          />
        ))}
      </div>
    </div>
  )
}

function Column({
  day,
  axis,
  height,
  hours,
  alldayRows,
  isToday,
  nowPct,
  bands,
  onOpen,
}: {
  day: Day
  axis: { from: number; to: number }
  height: number
  hours: number[]
  alldayRows: number
  isToday: boolean
  /** 「现在」那条线在这一列的位置；不在这一列为 null */
  nowPct: number | null
  bands: { band: { topPct: number; bottomPct: number }; r: Rental }[]
  onOpen: (anchorId: string) => void
}) {
  const timed = useMemo(() => day.events.filter((e) => !isAllDay(e)), [day])
  const allday = day.events.filter(isAllDay)

  /*
    撞在一起的事件并排摊开（Apple Calendar 的做法）。
    不摊的话「下午某时逛锦市场」这种模糊时段块会把压在它上面的
    「15:00 清水寺」整个盖住 —— 确定的那件事反而看不见了。
    按视觉占位算重叠：时间点事件本身时长为 0，但它在屏幕上仍占 POINT_H。
  */
  const lanes = useMemo(() => packLanes(timed.map(visualSpan)), [timed])

  return (
    <div className="flex-1 border-l border-[var(--hairline)]" style={{ minWidth: dayColumnMinPx(lanes) }}>
      <button
        type="button"
        onClick={() => onOpen(dayAnchor(day.index))}
        className="flex w-full flex-col items-center justify-center gap-0.5
                   transition-colors hover:bg-sunken"
        style={{ height: HEADER_H }}
      >
        <span className="signage text-[10.5px] text-graphite">{dayLabel(day.index)}</span>
        <span className="flex items-baseline gap-1.5">
          <span
            className={`tnum text-[13px] ${
              isToday
                ? 'rounded-full bg-ink px-1.5 font-medium text-paper'
                : 'font-medium text-ink'
            }`}
          >
            {shortDate(day.date)}
          </span>
          <span className="text-[11.5px] text-graphite">{day.weekday}</span>
        </span>
      </button>

      {alldayRows > 0 && (
        <div
          className="space-y-[2px] border-b border-[var(--hairline)] px-[3px] pb-2"
          style={{ height: alldayBandH(alldayRows) }}
        >
          {allday.map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() => onOpen(e.id)}
              className="grp-chip block w-full truncate rounded px-1.5 text-left text-[10.5px] leading-[18px]"
              style={kindVars(e.category)}
              title={e.title}
            >
              {e.title}
            </button>
          ))}
        </div>
      )}

      <div className="relative" style={{ height }}>
        {hours.map((m, i) => (
          <div
            key={m}
            className="absolute inset-x-0 border-t border-[var(--hairline)]"
            style={{ top: `${minuteToPct(m, axis)}%`, opacity: i === 0 ? 0 : 0.6 }}
            aria-hidden
          />
        ))}

        {/* 租车底色压在所有事件之下 —— 它是「这段时间有车」的背景态，不是事件 */}
        {bands.map(({ band, r }, i) => (
          <div
            key={`${r.what}-${i}`}
            className="band-move-tint absolute inset-x-0"
            style={{ top: `${band.topPct}%`, height: `${band.bottomPct - band.topPct}%` }}
            aria-hidden
          />
        ))}

        {timed.map((e, i) => {
          const top = minuteToPct(e.startMin, axis)
          const point = isPoint(e)
          const fuzzy = isPeriod(e)
          const { lane, lanes: n } = lanes[i]!
          const slot = laneSlot(lane, n)
          return (
            <button
              key={e.id}
              type="button"
              onClick={() => onOpen(e.id)}
              className={`cal-block ${fuzzy ? 'cal-block-fuzzy' : ''}
                          absolute overflow-hidden rounded-[4px] border-l-[3px]
                          px-1 text-[10.5px] leading-[13px] text-ink ${point ? '' : 'py-[2px]'}`}
              style={{
                ...kindVars(e.category),
                left: `calc(${slot.leftPct}% + 3px)`,
                width: `calc(${slot.widthPct}% - 6px)`,
                top: `${top}%`,
                height: point ? POINT_H : `${minuteToPct(e.endMin, axis) - top}%`,
                minHeight: point ? undefined : POINT_H,
              }}
              title={`${timeLabel(e)} ${e.title}`}
            >
              {/* 时间点只有 18px 高，两行会被拦腰切断 —— 那种情况单行省略 */}
              <span className={`block text-left ${point ? 'truncate' : 'line-clamp-2 break-all'}`}>
                {e.title}
              </span>
            </button>
          )
        })}

        {nowPct !== null && (
          <div
            className="absolute inset-x-0 z-[1] border-t-2 border-[var(--tight)]"
            style={{ top: `${nowPct}%` }}
            aria-hidden
          />
        )}
      </div>
    </div>
  )
}

