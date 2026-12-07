import { useEffect, useRef } from 'react'
import type { Day } from '@jjj/schema'
import { dayComposition } from '@jjj/tripmd'
import { dayLabel, shortDate } from '../../lib/format.ts'
import { CompositionBar } from '../../components/CompositionBar.tsx'
import { useActiveSection, type ScrollSpy } from '../../lib/useScrollSpy.ts'
import { revealScroll } from '../../lib/viewport.ts'

/** 当前那天滚进视野时上下留的余量：露出半个邻居，看得出还能往哪边滚 */
const REVEAL_PAD = 28

/**
 * 左侧日程轨。
 *
 * 不是一列纯文字目录 —— 每天带一条自己的构成小条（玩/吃/其他的占比），
 * 从上往下扫过去就能看出「这几天各是什么性质」：Day 4 整条绿的是户外日，
 * Day 5 一半粉的是吃完就走。和首页卡片上那组竖条是同一套语言。
 *
 * 竖线在已走过的天数上填成实色，像进度条 —— 这是「天数在推进」的直观表达。
 *
 * 高亮从滚动侦测直接订阅：滚过一天只有这条轨重渲染，列表本身不动。
 * 筛选藏掉的天照样列着 —— 点它会跳到下一个看得见的天（D9，规则在 list-filter.ts 的 jumpTarget）。
 *
 * 轨最高到视口底，天数多就自己滚，高亮的那天跟着滚进视野。曾经整条轨比屏幕还高、又吸着顶：
 * 35 天的行程只看得见前 13 天，后面的要滚到页底才点得到。
 * `-ml-1 pl-1`：滚动容器会裁掉圆点外圈的 3px 描边，往左借 4px、内容原位不动。
 */
export function DayRail({ days, spy, todayDate }: { days: Day[]; spy: ScrollSpy; todayDate: string }) {
  const activeIndex = useActiveSection(spy)
  const navRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const nav = navRef.current
    const item = nav?.querySelectorAll('li')[activeIndex]
    if (!nav || !item) return
    const box = item.getBoundingClientRect()
    const top = box.top - nav.getBoundingClientRect().top + nav.scrollTop
    const next = revealScroll(nav.scrollTop, nav.clientHeight, top, box.height, REVEAL_PAD)
    if (next !== nav.scrollTop) nav.scrollTo({ top: next, behavior: 'smooth' })
  }, [activeIndex])

  return (
    <nav
      ref={navRef}
      aria-label="按天跳转"
      className="-ml-1 max-h-[calc(100dvh-var(--chrome-h))] overflow-y-auto pl-1 [scrollbar-width:thin]"
    >
      <ol className="relative">
        {days.map((day, i) => {
          const active = i === activeIndex
          const past = i < activeIndex
          const isToday = day.date === todayDate
          return (
            <li key={day.index} className="relative">
              {/*
               * 轨道按「每行接力」画，而不是一根按百分比定长的绝对定位线。
               *
               * 这一段从本行圆点中心（button 的 py-2 = 8px + 圆点 mt-7px + 半径 5.5px）
               * 起，长度取本行高度 —— 于是末端正好落在下一行圆点中心。行高不等时也自洽。
               * 之前用「activeIndex / (天数-1) 的百分比」算总长，圆点却在各行实际位置上，
               * 两套定位对不齐：偏差从首行 -12.5px 一路漂到末行 +29.3px。
               */}
              {i < days.length - 1 && (
                <span
                  aria-hidden
                  className={`absolute left-[5px] top-[20.5px] h-full w-px transition-colors duration-300 ${
                    past ? 'bg-ink/35' : 'bg-[var(--fog)]'
                  }`}
                />
              )}
              <button
                type="button"
                onClick={() => spy.jumpTo(i)}
                aria-current={active ? 'true' : undefined}
                className="group flex w-full items-start gap-2.5 py-2 text-left"
              >
                <span
                  aria-hidden
                  className={`mt-[7px] h-[11px] w-[11px] shrink-0 rounded-full ring-[3px]
                              ring-[var(--paper)] transition-all ${
                                active
                                  ? 'scale-110 bg-ink'
                                  : past
                                    ? 'bg-ink/30'
                                    : 'border-[1.5px] border-[var(--fog)] bg-paper group-hover:border-graphite'
                              }`}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-1.5">
                    <span
                      className={`signage text-[10.5px] transition-colors ${
                        active ? 'text-ink' : 'text-graphite group-hover:text-soft'
                      }`}
                    >
                      {dayLabel(day.index)}
                    </span>
                    {isToday && (
                      <span className="h-[5px] w-[5px] rounded-full bg-[var(--tight)]" title="今天" />
                    )}
                  </span>
                  <span
                    className={`tnum block text-[10.5px] leading-4 ${
                      active ? 'text-soft' : 'text-graphite/70'
                    }`}
                  >
                    {shortDate(day.date)} {day.weekday}
                  </span>
                  <DayCompositionStrip day={day} dim={!active} />
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** 当天玩/吃/其他的占比，一条 3px 的小横条 */
function DayCompositionStrip({ day, dim }: { day: Day; dim: boolean }) {
  const acc = dayComposition(day)
  return (
    <CompositionBar
      comp={acc}
      className={`mt-1.5 h-[3px] w-full rounded-full transition-opacity ${
        dim ? 'opacity-45' : 'opacity-100'
      }`}
    />
  )
}
