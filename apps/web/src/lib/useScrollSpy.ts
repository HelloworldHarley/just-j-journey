import { useEffect, useRef, useSyncExternalStore } from 'react'
import { jumpTarget } from './list-filter.ts'

/**
 * 滚动到哪一节了。
 *
 * 用 IntersectionObserver 而非 scroll 事件 —— 后者每帧都要读
 * getBoundingClientRect，会强制同步布局，长页面上很卡。
 *
 * rootMargin 把判定区压成「吸顶区下沿到屏幕中部」这一条：
 * 问的是「哪一节正占据视口上半部分」，而不是「哪一节可见」——
 * 后者在长页面上会同时命中好几节。
 *
 * 节是**随时进出**的：住/行筛选会把没货的天整节拿掉，切回「全部」再装回来。
 * 所以每一节在挂上 / 摘下的那一刻自己进出观察（register 给的 ref 回调），
 * 不在某个时刻对一份快照观察一次 —— 曾经那样做，筛选切回来之后重新挂上的节没人观察，高亮卡死；
 * 点被藏起来的那天也只拿到一个空引用，什么都不发生（D9 规定跳到下一个看得见的天）。
 *
 * 当前高亮不放进组件 state：只有日导航要它（useActiveSection 订阅）。
 * 放在列表的 state 里，每滚过一天整张列表连同几十块正文一起重渲染（#55）。
 */
export interface ScrollSpy {
  /** 第 i 节的 ref 回调。同一个 i 永远拿到同一个函数 —— 每次渲染换新函数会让 React 反复摘挂 */
  register: (i: number) => (el: HTMLElement | null) => void
  /** 滚到第 i 节；它此刻不在（被筛选藏了）就去 jumpTarget 给的那一节 */
  jumpTo: (i: number) => void
  subscribe: (fn: () => void) => () => void
  getActive: () => number
}

export function useScrollSpy(): ScrollSpy {
  const ref = useRef<(ScrollSpy & { start: () => () => void }) | null>(null)
  ref.current ??= createSpy()
  const spy = ref.current
  useEffect(() => spy.start(), [spy])
  return spy
}

/** 日导航读当前高亮；高亮一变只有它重渲染 */
export function useActiveSection(spy: ScrollSpy): number {
  return useSyncExternalStore(spy.subscribe, spy.getActive)
}

/**
 * 吸顶区（顶栏 + 工具条）的实际像素高。值只写在 index.css 的 --chrome-h ——
 * 各节的 scroll-margin-top 与日导航的吸顶位置直接用那个变量；rootMargin 不认 var() / calc()，只好量出来
 */
function chromeHeightPx(): number {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:absolute;visibility:hidden;height:var(--chrome-h)'
  document.body.append(probe)
  const h = probe.getBoundingClientRect().height
  probe.remove()
  return h
}

function createSpy(): ScrollSpy & { start: () => () => void } {
  const els = new Map<number, HTMLElement>()
  const indexOf = new Map<Element, number>()
  const refs = new Map<number, (el: HTMLElement | null) => void>()
  const listeners = new Set<() => void>()
  /**
   * 当前命中判定区的所有节。**必须自己攒着** —— 回调的 entries 只包含
   * 「相交状态发生了变化」的那几节，不是「当前所有相交的节」。
   * 直接对 entries 取 min 会在下滚时提前一天切换：下一天的顶刚探进判定区底部，
   * 批次里只有它一个，min 就成了它，而这时上一天还占着判定区的大半。
   */
  const hits = new Set<number>()
  let active = 0
  let observer: IntersectionObserver | null = null

  const setActive = (i: number): void => {
    if (i === active) return
    active = i
    for (const fn of listeners) fn()
  }

  return {
    register: (i) => {
      let cb = refs.get(i)
      if (!cb) {
        cb = (el) => {
          const old = els.get(i)
          if (old === el) return
          if (old) {
            observer?.unobserve(old)
            indexOf.delete(old)
            els.delete(i)
            hits.delete(i)
          }
          if (el) {
            els.set(i, el)
            indexOf.set(el, i)
            observer?.observe(el)
          }
        }
        refs.set(i, cb)
      }
      return cb
    },

    jumpTo: (i) => {
      const shown = Array.from({ length: Math.max(i, ...els.keys()) + 1 }, (_, j) => els.has(j))
      const target = jumpTarget(i, shown)
      if (target !== null) els.get(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    },

    subscribe: (fn) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },

    getActive: () => active,

    start: () => {
      // 判定区上沿比跳转落点（--chrome-h）低 8px：点某天跳过去时，上一天最后几个像素
      // 不能还压在判定区里，否则按「取最靠上」会把高亮判回上一天
      const top = Math.round(chromeHeightPx()) + 8
      observer = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            const i = indexOf.get(e.target)
            if (i === undefined) continue
            if (e.isIntersecting) hits.add(i)
            else hits.delete(i)
          }
          // 同时命中多节时取最靠上的那一节；一节都没有（滚过了末尾）就保持原样
          if (hits.size > 0) setActive(Math.min(...hits))
        },
        { rootMargin: `-${top}px 0px -55% 0px`, threshold: 0 },
      )
      for (const el of els.values()) observer.observe(el)
      return () => {
        observer?.disconnect()
        observer = null
        hits.clear()
      }
    },
  }
}
