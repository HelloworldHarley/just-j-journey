import { useMemo } from 'react'
import type { Trip } from '@jjj/schema'
import { homeLegs } from '@jjj/tripmd'
import { useSettings, type HomeDisplay } from './settings.ts'

/**
 * 首页设置「家」三档在列表与地图上的样子 —— 全站只在这里按设置收起家那段。
 *
 * - 显示：原样；
 * - 只藏远途：去掉离家过夜的出门段、回家段（远途怎么判只在 tripmd 的 `homeLegs`）。
 *   家点本来就是这两段带进地图的，段去了点也就没了；
 * - 隐藏：去掉所有家那段，地图也不画家这个地点 —— 落在家里的事件卡照样留在列表，地图上当它没坐标。
 *
 * 只收开场 / 收尾段：事件卡是作者写的安排，`to_next` 连着两项安排，都不是「从家出门、回家」。
 * 「家」只认 `home:`，没写的行程原样返回。预算、日历、信息页不读通勤段，不经过这里。
 */
export interface HomeView {
  trip: Trip
  /** 地图上不画的地点（当作没有坐标） */
  unpinned: ReadonlySet<string>
}

const NONE: ReadonlySet<string> = new Set()

export function withHomeDisplay(trip: Trip, mode: HomeDisplay): HomeView {
  if (mode === 'show' || trip.home === null) return { trip, unpinned: NONE }
  let changed = false
  const days = trip.days.map((day) => {
    const drop = new Set(
      homeLegs(trip, day)
        .filter((h) => mode === 'hide' || h.away)
        .map((h) => h.leg),
    )
    if (drop.size === 0) return day
    changed = true
    return { ...day, legs: day.legs.filter((l) => !drop.has(l)) }
  })
  const unpinned = mode === 'hide' ? new Set([trip.home]) : NONE
  return { trip: changed ? { ...trip, days } : trip, unpinned }
}

/** 列表与地图的入口各调一次：设置一变，两边一起变 */
export function useHomeView(trip: Trip): HomeView {
  const { homeDisplay } = useSettings()
  return useMemo(() => withHomeDisplay(trip, homeDisplay), [trip, homeDisplay])
}
