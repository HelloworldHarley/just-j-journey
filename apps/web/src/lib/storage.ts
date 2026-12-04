import { useCallback, useSyncExternalStore } from 'react'

/**
 * 浏览器本地存储（localStorage）的唯一读写口：设置、视图状态、收藏、改名都走这里。
 *
 * 三条规矩只写在这一处 —— 曾经四个调用方各写一份，只有收藏会跨标签页同步，
 * 只有设置会校验读出来的值，改名那份读到一个 `null` 就在初始化器里抛出、整页白屏：
 *
 *   1. 读出来的是外部输入（手改过、旧版本写的、别的标签页写坏的）—— 一律交给调用方的 coerce，
 *      坏了回默认值，绝不抛；
 *   2. 隐私模式 / 配额满时读写本身会抛 —— 吞掉，值照样留在内存里，本次会话不受影响；
 *   3. 别的标签页改了同一个键（storage 事件）—— 丢掉缓存、通知订阅者，下一次读拿到新值。
 *      不丢缓存的话，这边再写一次就会拿旧缓存把那边的改动整个盖掉。
 *
 * 缓存不只是为了少读：useSyncExternalStore 要求没变化时返回**同一个引用**，
 * 每次现解析会被判定成无限更新。
 */

/** 存储里的原文（没有这个键时为 null）→ 校验过的内存值 */
export type Coerce<T> = (raw: string | null) => T

const cache = new Map<string, unknown>()
const listeners = new Map<string, Set<() => void>>()

/** 原文，不进缓存 —— 只给一次性的迁移用 */
export function peekStored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function readStored<T>(key: string, coerce: Coerce<T>): T {
  if (cache.has(key)) return cache.get(key) as T
  const value = coerce(peekStored(key))
  cache.set(key, value)
  return value
}

/** 写一个已校验的值；`raw` 是它在存储里的样子，null = 删掉这个键（回到默认） */
export function writeStored<T>(key: string, value: T, raw: string | null): void {
  cache.set(key, value)
  try {
    if (raw === null) localStorage.removeItem(key)
    else localStorage.setItem(key, raw)
  } catch {
    // 隐私模式 / 配额满：写不进磁盘不影响本次会话，内存里照样生效
  }
  notify(key)
}

export function subscribeStored(key: string, fn: () => void): () => void {
  let set = listeners.get(key)
  if (!set) listeners.set(key, (set = new Set()))
  set.add(fn)
  return () => {
    set.delete(fn)
  }
}

function notify(key: string): void {
  for (const fn of listeners.get(key) ?? []) fn()
}

/** 别的标签页写了某个键（key 为 null = 那边清空了整个存储）：丢缓存、通知 */
export function storedChangedElsewhere(key: string | null): void {
  for (const k of key === null ? [...cache.keys()] : [key]) {
    cache.delete(k)
    notify(k)
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => storedChangedElsewhere(e.key))
}

/** 组件里读一个存储值；这个键一变（本页写、别的标签页写），读它的组件自己重渲染 */
export function useStored<T>(key: string, coerce: Coerce<T>): T {
  const subscribe = useCallback((fn: () => void) => subscribeStored(key, fn), [key])
  return useSyncExternalStore(subscribe, () => readStored(key, coerce))
}

/** 存成 JSON 的值：解析失败、没有这个键都按 undefined 交给 coerce */
export function json<T>(coerce: (value: unknown) => T): Coerce<T> {
  return (raw) => {
    let value: unknown
    try {
      value = raw === null ? undefined : JSON.parse(raw)
    } catch {
      value = undefined
    }
    return coerce(value)
  }
}

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
