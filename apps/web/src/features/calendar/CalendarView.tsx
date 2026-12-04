import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { Trip } from '@jjj/schema'
import { shortDate } from '../../lib/format.ts'
import { useNow } from '../../lib/time.ts'
import { VIEW_KEYS, useRentalBand, useViewState } from '../../lib/settings.ts'
import { useOpenInList } from '../../lib/nav.ts'
import { weekPageCount, weekPageDays, weekPageOf } from '../../lib/week-axis.ts'
import { Segmented } from '../../components/Segmented.tsx'
import { WeekGrid } from './WeekGrid.tsx'
import { MonthGrid } from './MonthGrid.tsx'

/**
 * 日历 —— 三级下钻的中间两级。
 *
 *   月：这趟旅行的结构（哪几天在哪、有没有车、哪天满哪天松）
 *   周：每件事占多长时间、多少时间在路上、哪里有大空档
 *   列表：这件事是什么、有什么坑、怎么订
 *
 * 点月格子 → 周视图定位到那天；点周方块 → 列表对应卡片（列表卡片自带 id 锚点）。
 * 没有日视图：一天的细节归列表，日历再切一层只是重复。
 * 周视图按「行程周」分页（一页 7 天、从第一天数起），规则在 week-axis.ts。
 */

const MODES = ['week', 'month'] as const

export default function CalendarView({ trip }: { trip: Trip }) {
  const openInList = useOpenInList()
  const [rentalBand, setRentalBand] = useRentalBand()
  const [mode, setMode] = useViewState(VIEW_KEYS.calendarMode, MODES, 'week')
  const { today, nowMinute } = useNow(trip.timezone)
  const [page, setPage] = useState(() => weekPageOf(trip.days, today) ?? 0)

  const pages = weekPageCount(trip.days.length)
  const current = Math.min(page, pages - 1)
  // 跟着页码 memo：每次渲染现切一份新数组，WeekGrid 按 days 记的轴就白记了
  const days = useMemo(() => weekPageDays(trip.days, current), [trip.days, current])

  const jumpToWeek = (date: string): void => {
    const p = weekPageOf(trip.days, date)
    if (p === null) return
    setMode('week')
    setPage(p)
  }

  return (
    <div className="pb-24">
      <div className="toolbar-sticky chrome-glass">
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-2">
          <Segmented
            ariaLabel="日历粒度"
            options={[
              { key: 'week', label: '周' },
              { key: 'month', label: '月' },
            ] as const}
            value={mode}
            onChange={setMode}
            itemClass="px-3 py-[3px] text-[12.5px]"
          />

          {/* 租车底色是周视图专属的显示开关，就住在它作用的地方 —— 不进首页设置 */}
          {mode === 'week' && trip.rentals.length > 0 && (
            <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-[12px] text-graphite">
              租车底色
              <Toggle checked={rentalBand} onChange={setRentalBand} label="租车底色" />
            </label>
          )}
          <span
            className={`tnum text-[12.5px] text-graphite ${
              mode === 'week' && trip.rentals.length > 0 ? '' : 'ml-auto'
            }`}
          >
            {mode === 'week' && days.length > 0
              ? `${shortDate(days[0]!.date)} – ${shortDate(days[days.length - 1]!.date)}`
              : `${shortDate(trip.dates.start)} – ${shortDate(trip.dates.end)}`}
          </span>

          {mode === 'week' && pages > 1 && (
            <div className="flex shrink-0 gap-0.5">
              <PageButton
                dir="prev"
                disabled={current === 0}
                onClick={() => setPage(current - 1)}
              />
              <PageButton
                dir="next"
                disabled={current >= pages - 1}
                onClick={() => setPage(current + 1)}
              />
            </div>
          )}
        </div>
      </div>

      {mode === 'week' ? (
        <div className="mx-auto max-w-3xl px-2 pt-2 sm:px-4">
          <WeekGrid
            days={days}
            todayDate={today}
            nowMinute={nowMinute}
            rentals={trip.rentals}
            rentalBand={rentalBand}
            onOpen={openInList}
          />
        </div>
      ) : (
        <MonthGrid trip={trip} todayDate={today} onPickDay={jumpToWeek} />
      )}
    </div>
  )
}

function PageButton({
  dir,
  disabled,
  onClick,
}: {
  dir: 'prev' | 'next'
  disabled: boolean
  onClick: () => void
}) {
  const Icon = dir === 'prev' ? ChevronLeft : ChevronRight
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={dir === 'prev' ? '上一页' : '下一页'}
      className="rounded-full p-1 text-graphite transition-colors hover:text-ink
                 disabled:cursor-default disabled:opacity-30"
    >
      <Icon size={16} aria-hidden />
    </button>
  )
}

/** 迷你开关 —— 工具栏尺寸的 iOS 胶囊。「开」用「行」的颜色：它开的正是租车（行）那层底色，深色模式跟着换档 */
function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-[20px] w-[34px] shrink-0 rounded-full transition-colors ${
        checked ? 'bg-[var(--t-move)]' : 'bg-fog'
      }`}
    >
      <span
        aria-hidden
        className={`absolute top-[2px] h-4 w-4 rounded-full bg-white shadow transition-[left] ${
          checked ? 'left-[16px]' : 'left-[2px]'
        }`}
      />
    </button>
  )
}

