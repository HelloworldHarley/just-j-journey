import { useCallback } from 'react'
import { json, readStored, useStored, writeStored } from '../lib/storage.ts'

/**
 * 用户收藏的事件。
 *
 * 收藏是**用户的意思表示**，不是作者/LLM 预先标的重点 —— 这正是它有用的原因：
 * 将来 Agent 改行程时读到这份清单，就知道哪些是你亲自认可、不能随便动的。
 * 如果它是作者写的，Agent 读回来的只是它自己上次的建议，等于没有信号。
 *
 * 现在存 localStorage（读写、校验、跨标签页同步都在 lib/storage.ts）；Phase 6 有后端后
 * 换成 TripRepository 的一个方法，接口形状（读一组 id / 切换一个 id）刻意保持一致，届时替换不动调用方。
 */
const key = (tripId: string) => `jjj:favorites:${tripId}`

/** 存的是事件 id 的数组；不是数组、混进了非字符串的，只留能用的 */
export const storedIds = json((v): ReadonlySet<string> =>
  new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []),
)

export interface Favorites {
  has(eventId: string): boolean
  toggle(eventId: string): void
  count: number
  /** 给将来的 Agent 用：一次拿到全部收藏 */
  all(): string[]
}

export function useFavorites(tripId: string): Favorites {
  const ids = useStored(key(tripId), storedIds)

  const toggle = useCallback(
    (eventId: string) => {
      const next = new Set(readStored(key(tripId), storedIds))
      if (!next.delete(eventId)) next.add(eventId)
      writeStored(key(tripId), next, JSON.stringify([...next]))
    },
    [tripId],
  )

  return {
    has: (id) => ids.has(id),
    toggle,
    count: ids.size,
    all: () => [...ids],
  }
}
