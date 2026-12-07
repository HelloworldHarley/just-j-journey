import { useLocation, useNavigate } from 'react-router-dom'

/**
 * 「在列表里打开并定位」—— 日历、地图下钻到列表都走这一处，列表那头也只在这里读。
 *
 * 锚点是事件卡的 id（就是事件 id）或一天的分区 id（dayAnchor）。
 * 不能用 `href="#id"`：HashRouter 把整个 hash 当路由，写锚点会把地址栏改成一个不存在的路由。
 * 所以锚点放进路由 state，列表进场后自己滚过去。
 */

/**
 * 列表里一天那一节的 DOM id。带冒号：手写的事件 id 只能用字母、数字、`-`、`_`，写不出它 ——
 * 曾经是 `day-2`，作者写 `id: day-2` 的那张卡就和 Day 2 的分区重了 id，「跳到 Day 2」落进了 Day 1
 */
export function dayAnchor(index: number): string {
  return `day:${index}`
}

interface ListFocusState {
  focus: string
}

export function useOpenInList(): (anchorId: string) => void {
  const navigate = useNavigate()
  return (anchorId) => navigate('../list', { state: { focus: anchorId } satisfies ListFocusState })
}

/** 列表要滚到的锚点（从日历 / 地图下钻过来时才有） */
export function useListFocus(): string | undefined {
  const state = useLocation().state as Partial<ListFocusState> | null
  return typeof state?.focus === 'string' ? state.focus : undefined
}
