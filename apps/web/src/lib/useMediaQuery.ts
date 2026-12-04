import { useCallback, useSyncExternalStore } from 'react'

/**
 * 订阅一条媒体查询。之前有组件在 render 里直接读 `window.innerWidth` ——
 * 不纯、不随窗口变化更新，而且和 CSS 断点是两套口径。
 * 这里走 matchMedia：查询串与 CSS 同一种语言，变化自动重渲染。
 * subscribe 按查询串记住 —— 每次渲染换一个新函数，React 会每次都退订再重订一遍。
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mql = window.matchMedia(query)
      mql.addEventListener('change', onChange)
      return () => mql.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}

/**
 * Tailwind 的 sm 断点以下。与 `sm:` 类**同一种写法**（Tailwind v4 的 sm 就是 `width >= 40rem`）——
 * 曾写成 `max-width: 639px`，在 639–640px 之间的小数宽度上两边都不算
 */
export function useIsNarrow(): boolean {
  return useMediaQuery('(width < 40rem)')
}
