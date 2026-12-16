import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, MoveRight, Sunrise as SunriseIcon, Sunset as SunsetIcon } from 'lucide-react'
import type { Day, Trip } from '@jjj/schema'
import { dayWindow, resolveDetails } from '@jjj/tripmd'
import { DayTimeline } from './DayTimeline.tsx'
import { Markdown } from '../../components/Markdown.tsx'
import { dayLabel, shortDate, spanLabel } from '../../lib/format.ts'
import { todayIso } from '../../lib/time.ts'
import { useFavorites } from '../../data/useFavorites.ts'
import { DayRail } from './DayRail.tsx'
import { RailLayout } from '../../components/RailLayout.tsx'
import { useScrollSpy } from '../../lib/useScrollSpy.ts'
import { VIEW_KEYS, useViewState } from '../../lib/settings.ts'
import { dayAnchor, useListFocus } from '../../lib/nav.ts'
import { useHomeView } from '../../lib/home-display.ts'
import { isBookingView, visibleEvents, type EventFilter } from '../../lib/list-filter.ts'
import { FilterBar } from './FilterBar.tsx'

const DETAIL_MODES = ['full', 'brief'] as const

export default function ListView({ trip }: { trip: Trip }) {
  const places = useMemo(() => new Map(trip.places.map((p) => [p.id, p])), [trip.places])
  // 设置「家」收起的家那段：只换掉交给时间轴和日头的路（日头的时间范围从出门算起，收起了就不算），事件、筛选、模块归属仍按原行程
  const { trip: shown } = useHomeView(trip)
  const favorites = useFavorites(trip.id)
  const today = todayIso(trip.timezone)
  const spy = useScrollSpy()
  const [filter, setFilter] = useState<EventFilter>('all')
  // 全局详略。默认「详」；选择记住，下次打开还是你上次的读法
  const [detailMode, setDetailMode] = useViewState(VIEW_KEYS.detail, DETAIL_MODES, 'full')
  const detail = detailMode === 'full'

  // 信息模块的归属：`detail:` 首次引用的卡片长出模块。
  // dup = 之后的简单提及（回酒店、还车），住/行视图里藏起来（规则在 list-filter.ts）
  const details = useMemo(() => resolveDetails(trip), [trip])
  const visible = visibleEvents(trip.days, filter, { isFaved: favorites.has, dup: details.dup })
  /** 住/行是「订好的东西一览」：极简眉头、去时间列、没货的天直接不出现 */
  const bookingView = isBookingView(filter)

  /*
    进场定位。两个来源，由这一处统一决定滚到哪 —— 分散到各处会互相抢：

    - 从日历 / 地图下钻过来：路由 state 带着锚点 id（事件卡或一天的分区）
    - 平时打开：当前日期落在行程区间内就滚到今天。旅行中最常见的动作是
      「我现在该干嘛」，不该让人每次都自己找
  */
  const focus = useListFocus()
  useEffect(() => {
    if (focus) {
      document.getElementById(focus)?.scrollIntoView({ block: 'start' })
      return
    }
    const i = trip.days.findIndex((d) => d.date === today)
    if (i >= 0) spy.jumpTo(i)
    // 只在换行程 / 换锚点时跑：把 spy、today 加进依赖会在每次重建时把
    // 视图弹回今天，用户滚动的位置就保不住了。仓库里没有 ESLint，不需要抑制注释。
  }, [trip.id, focus])

  return (
    <div className="pb-24">
      <FilterBar
        value={filter}
        onChange={setFilter}
        detail={detail}
        onDetailChange={(d) => setDetailMode(d ? 'full' : 'brief')}
      />

      <RailLayout rail={<DayRail days={trip.days} spy={spy} todayDate={today} />}>
        {trip.days.map((day, i) => {
          const events = visible[i]
          if (!events) return null
          return (
            <section
              key={day.index}
              id={dayAnchor(day.index)}
              ref={spy.register(i)}
              className="scroll-mt-[var(--chrome-h)] pt-11"
            >
              <DayHeader
                day={shown.days[i]!}
                isToday={day.date === today}
                events={events}
                detail={detail}
                minimal={bookingView}
              />
              <DayTimeline
                day={filter === 'all' ? shown.days[i]! : { ...day, events, legs: [] }}
                places={places}
                favorites={favorites}
                connectors={filter === 'all'}
                showTime={!bookingView}
                detail={detail}
                details={details}
              />
              {!bookingView && filter !== 'all' && events.length === 0 && (
                <p className="py-3 text-[12.5px] text-graphite">这天没有匹配的安排。</p>
              )}
            </section>
          )
        })}
      </RailLayout>
    </div>
  )
}

/** 事件快速跳转链上的极简标签：取「·」前的第一段，不复制整条标题 */
function shortLabel(title: string): string {
  return (title.split('·')[0] ?? title).trim()
}

/**
 * 每日眉头，四行结构：
 *
 *   1  Day n · 日期 · 周几            …右侧: 日升日落
 *   2  当天主题（给这一天起的名字）
 *   3  行程时间范围 · 事件快速跳转链   ← 详略开关控制
 *   4  当天导语（介绍/注意/亮点）      ← 详略开关控制
 *
 * 简态收起 3/4 行，留「详情」单独展开。
 * minimal（住/行视图）：只留第一行 —— 那是订单一览，不是行程叙事。
 */
function DayHeader({
  day,
  isToday,
  events,
  detail,
  minimal = false,
}: {
  day: Day
  isToday: boolean
  /** 当前筛选下可见的事件 —— 快速跳转链只指向看得见的卡片 */
  events: Day['events']
  detail: boolean
  minimal?: boolean
}) {
  const [open, setOpen] = useState(false)
  const expanded = detail || open
  // 从出门算到回到住处 —— 与通勤条上的钟点同一个出处（tripmd 的 edgeTimes）
  const span = dayWindow(day)
  const foldable = !minimal && (Boolean(span) || events.length > 0 || Boolean(day.intro))

  return (
    <header className={minimal ? 'mb-3' : 'mb-5'}>
      {/* 第一行：定位锚 + 日升日落 */}
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <span className="signage text-[15px] text-ink">{dayLabel(day.index)}</span>
          <span className="tnum text-[14px] text-soft">{shortDate(day.date)}</span>
          <span className="text-[14px] text-graphite">{day.weekday}</span>
          {!minimal && isToday && (
            <span className="rounded-full bg-ink px-2 py-[2px] text-[11px] font-medium text-paper">
              今天
            </span>
          )}
        </div>
        {!minimal && (day.sunrise || day.sunset) && (
          <div className="flex shrink-0 items-center gap-3 text-[12px] text-graphite">
            {day.sunrise && (
              <span className="tnum inline-flex items-center gap-1">
                <SunriseIcon size={12} aria-hidden />
                {day.sunrise}
              </span>
            )}
            {day.sunset && (
              <span className="tnum inline-flex items-center gap-1">
                <SunsetIcon size={12} aria-hidden />
                {day.sunset}
              </span>
            )}
          </div>
        )}
      </div>

      {/* 第二行：当天主题 */}
      {!minimal && day.theme && (
        <h3 className="display mt-1.5 text-[26px] leading-[1.25] tracking-[-0.02em] text-ink sm:text-[30px]">
          {day.theme}
        </h3>
      )}

      {!minimal && expanded && (
        <>
          {/* 第三行：时间范围 + 事件快速跳转链（点一下滚到那张卡） */}
          {(span || events.length > 0) && (
            <div
              className="mt-3 flex items-center gap-2 overflow-x-auto text-[12px] text-graphite
                         [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {span && (
                <span className="tnum shrink-0 rounded-md bg-sunken px-2 py-[3px] text-soft">
                  {spanLabel(span)}
                </span>
              )}
              {events.map((e, i) => (
                <span key={e.id} className="flex shrink-0 items-center gap-2">
                  {i > 0 && <MoveRight size={11} className="text-graphite/60" aria-hidden />}
                  <button
                    type="button"
                    onClick={() =>
                      document
                        .getElementById(e.id)
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }
                    className="max-w-[8rem] truncate transition-colors hover:text-ink"
                    title={e.title}
                  >
                    {shortLabel(e.title)}
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* 第四行起：当天导语 */}
          {day.intro && <Markdown className="mt-2.5">{day.intro}</Markdown>}
        </>
      )}
      {foldable && !detail && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={expanded}
          className="mt-2 inline-flex items-center gap-1 text-[11.5px] text-graphite
                     transition-colors hover:text-ink"
        >
          <ChevronDown
            size={12}
            className={`transition-transform ${expanded ? 'rotate-180' : ''}`}
            aria-hidden
          />
          {expanded ? '收起' : '详情'}
        </button>
      )}
      <div className="mt-4 h-px bg-[var(--hairline)]" />
    </header>
  )
}
