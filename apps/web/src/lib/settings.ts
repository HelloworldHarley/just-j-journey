import { useSyncExternalStore } from 'react'
import { ACCENT_KEYS, GROUP_KEYS, type AccentKey, type GroupKey } from '@jjj/schema'
import { isCurrencyCode, type CurrencyCode } from '@jjj/tripmd'

/**
 * 用户偏好的唯一存取门面。
 *
 * 「视图状态」和「用户设置」是两回事，这里只管后者：
 * 简/详、周/月这类跟着视图走的开关就地读写各自的键；配色、租车底色
 * 这类跨视图的长期偏好全部住在这一个对象、这一个 localStorage 键下。
 * 将来首页的设置面板只跟这个模块说话，不用从好几处拼数据。
 *
 * 配色的**注入**不在这里 —— 那是 palette.ts 的事。这里只存值。
 */

const STORAGE_KEY = 'jjj:settings'

export type PaletteToken = GroupKey | AccentKey
/** 能自定义颜色的令牌：分组色（玩/吃/其他）+ 强调色（住/行/收藏/注意） */
export const PALETTE_TOKENS: readonly PaletteToken[] = [...GROUP_KEYS, ...ACCENT_KEYS]

export interface TokenColor {
  light: string
  dark: string
}

/** 外观：跟随系统 / 强制浅色 / 强制深色 */
export type ThemeMode = 'system' | 'light' | 'dark'

export interface Settings {
  /** 外观三态。system = 不写 data-theme，交给媒体查询 */
  theme: ThemeMode
  /** 配色覆盖，只存改过的 token，其余落回 DEFAULT_PALETTE */
  palette: Partial<Record<PaletteToken, TokenColor>>
  /** 周视图里租车期间铺一层底色。默认关 —— 一天的信息密度已经不低。 */
  rentalBand: boolean
  /**
   * 预算主币种（D2）。trip = 跟随行程：frontmatter 的 currency，没写取出现最多的。
   * 指定了就每份行程都按它统计，其余币种单列在「另有」—— 不换算
   */
  budgetCurrency: 'trip' | CurrencyCode
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  palette: {},
  rentalBand: false,
  budgetCurrency: 'trip',
}

const THEMES: readonly unknown[] = ['system', 'light', 'dark'] satisfies ThemeMode[]
const HEX = /^#[0-9a-f]{6}$/i
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isColor = (v: unknown): v is TokenColor =>
  isRecord(v) && typeof v.light === 'string' && HEX.test(v.light) && typeof v.dark === 'string' && HEX.test(v.dark)

/**
 * localStorage 里读出来的是外部输入（手改过、旧版本写的都可能），逐项校验：坏的那一项回默认，好的照留。
 * 它在 createRoot 之前就被拿去注入配色 —— 不校验的话，一个 `{"palette":null}` 能让每次刷新都白屏。
 */
export function coerceSettings(raw: unknown): Settings {
  const r = isRecord(raw) ? raw : {}
  const palette = isRecord(r.palette) ? r.palette : {}
  return {
    theme: THEMES.includes(r.theme) ? (r.theme as ThemeMode) : DEFAULT_SETTINGS.theme,
    palette: Object.fromEntries(PALETTE_TOKENS.flatMap((t) => (isColor(palette[t]) ? [[t, palette[t]]] : []))),
    rentalBand: typeof r.rentalBand === 'boolean' ? r.rentalBand : DEFAULT_SETTINGS.rentalBand,
    budgetCurrency: isCurrencyCode(r.budgetCurrency) ? r.budgetCurrency : DEFAULT_SETTINGS.budgetCurrency,
  }
}

/**
 * 缓存不只是为了少读几次 localStorage：useSyncExternalStore 要求
 * getSnapshot 在没变化时返回**同一个引用**，每次现 parse 会让它判定成
 * 无限更新。所以读一次记住，写的时候整体换新。
 */
let cache: Settings | null = null
const listeners = new Set<() => void>()

export function readSettings(): Settings {
  if (cache) return cache
  let stored: unknown = {}
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
  } catch {
    stored = {}
  }
  cache = coerceSettings(stored)
  return cache
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const next = { ...readSettings(), ...patch }
  cache = next
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // 隐私模式 / 配额满：写不进磁盘不影响本次会话，内存里照样生效
  }
  for (const fn of listeners) fn()
  return next
}

export function resetSettings(): void {
  cache = DEFAULT_SETTINGS
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // 同上
  }
  for (const fn of listeners) fn()
}

export function subscribeSettings(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** 组件里读设置。设置一变，所有读它的组件自己重渲染。 */
export function useSettings(): Settings {
  return useSyncExternalStore(subscribeSettings, readSettings)
}

/** 交给 buildBudget 的主币种：跟随行程 = 不指定。预算页与月历格子都从这里拿，口径同一 */
export function useBudgetCurrency(): CurrencyCode | undefined {
  const { budgetCurrency } = useSettings()
  return budgetCurrency === 'trip' ? undefined : budgetCurrency
}

/**
 * 视图状态的存取（简/详、周/月这类跟着视图走的开关）。
 *
 * 上面那段文档把「视图状态」划在了设置之外，却没给它一个去处，于是各视图
 * 直接裸调 localStorage —— 而 `useState(() => localStorage.getItem(...))`
 * 在隐私模式下抛出，是在初始化器里抛，整条路由白屏。
 * 兜底口径与 readSettings/updateSettings 完全一致，只是不进那个共享对象。
 */
export function readViewState(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeViewState(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // 隐私模式 / 配额满：写不进磁盘不影响本次会话
  }
}
