import { useCallback } from 'react'
import { PUBLIC_BUILD } from '../lib/public.ts'
import { isRecord, json, readStored, useStored, writeStored } from '../lib/storage.ts'

/**
 * 用户在前端改过的行程属性（目前只有标题）。
 *
 * 与收藏同一套模式：现在存 localStorage（读写、校验、跨标签页同步都在 lib/storage.ts），
 * Phase 6 有后端后换成 TripRepository 的一个方法。接口形状（读一个值 / 写一个值 / 清除）刻意保持一致，
 * 届时替换不动调用方。
 *
 * 覆盖值与 plan.md 分开存 —— 重新编辑行程文件不会冲掉你改的名字。
 * 注意这是当前唯一一处「行程内容不以 TripMD 为准」的地方，编辑模式落地时应收回 TripMD。
 */
const KEY = 'jjj:overrides'

type Overrides = Readonly<Record<string, { title: string }>>

/**
 * 存储里读出来的覆盖表。只收「行程 id → 非空字符串标题」，其余丢掉 ——
 * 曾经原样信任，存进去一个 `null` 就在组件初始化时抛错、首页白屏，清存储才好
 */
export const storedOverrides = json((v): Overrides => {
  if (!isRecord(v)) return {}
  return Object.fromEntries(
    Object.entries(v).flatMap(([id, o]) => (isRecord(o) && typeof o.title === 'string' && o.title ? [[id, { title: o.title }]] : [])),
  )
})

export function useTripTitle(
  tripId: string,
  fallback: string,
): { title: string; setTitle: (v: string) => void; isCustom: boolean } {
  const stored = useStored(KEY, storedOverrides)[tripId]?.title
  // 公开版不给改名（首页不画铅笔），以前在这个浏览器里存过的改名也不认 —— 否则改过的人在公开版上改不回来
  const custom = PUBLIC_BUILD ? undefined : stored

  const setTitle = useCallback(
    (v: string) => {
      const trimmed = v.trim()
      const next: Record<string, { title: string }> = { ...readStored(KEY, storedOverrides) }
      // 改回原名等于取消覆盖，不留一条无意义的记录
      if (!trimmed || trimmed === fallback) delete next[tripId]
      else next[tripId] = { title: trimmed }
      writeStored(KEY, next, JSON.stringify(next))
    },
    [tripId, fallback],
  )

  return { title: custom ?? fallback, setTitle, isCustom: custom !== undefined }
}
