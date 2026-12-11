import { GROUP_KEYS } from '@jjj/schema'
import { isCurrencyCode, type CurrencyCode } from '@jjj/tripmd'
import { ACCENT_KEYS, type PaletteToken, type TokenColor } from './colors.ts'
import { isRecord, json, peekStored, readStored, subscribeStored, useStored, writeStored } from './storage.ts'

/**
 * 用户偏好的唯一存取门面。
 *
 * 「视图状态」和「用户设置」是两回事，这个文件两样都管，但分开存：
 * 配色、外观、预算币种、家的显示这类跨视图的长期偏好住在一个对象、一个键下（设置面板只跟它说话）；
 * 简/详、周/月、底图、租车底色这类跟着某个视图走的开关各占一个键，键名都在 VIEW_KEYS 里。
 * 怎么读写本地存储（校验、吞异常、跨标签页同步）是 storage.ts 的事，这里只定形状。
 *
 * 配色的**注入**不在这里 —— 那是 palette.ts 的事。这里只存值。
 */

const STORAGE_KEY = 'jjj:settings'

/** 能自定义颜色的令牌：分组色（玩/吃/其他）+ 强调色（住/行/收藏/注意），出厂值在 colors.ts */
export const PALETTE_TOKENS: readonly PaletteToken[] = [...GROUP_KEYS, ...ACCENT_KEYS]

/** 外观：跟随系统 / 强制浅色 / 强制深色 */
export type ThemeMode = 'system' | 'light' | 'dark'

/**
 * 家那段（从家出门、回家的通勤条）与地图上家的标点：显示 / 只藏远途（离家过夜那两段）/ 隐藏。
 * 「家」只认行程 frontmatter 的 `home:`；远途怎么判见 tripmd 的 `homeLegs`，按设置收起见 home-display.ts。
 * 只管显示，不起保密作用 —— 公开版里这几段照发（只留交通方式），谁都能切回「显示」
 */
export const HOME_DISPLAYS = ['show', 'far', 'hide'] as const
export type HomeDisplay = (typeof HOME_DISPLAYS)[number]

export interface Settings {
  /** 外观三态。system = 不写 data-theme，交给媒体查询 */
  theme: ThemeMode
  /** 配色覆盖，只存改过的 token，其余落回 DEFAULT_PALETTE */
  palette: Partial<Record<PaletteToken, TokenColor>>
  /**
   * 预算主币种（D2）。trip = 跟随行程：frontmatter 的 currency，没写取出现最多的。
   * 指定了就每份行程都按它统计，其余币种单列在「另有」—— 不换算
   */
  budgetCurrency: 'trip' | CurrencyCode
  /** 家那段与家的标点怎么显示，见 HOME_DISPLAYS */
  homeDisplay: HomeDisplay
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  palette: {},
  budgetCurrency: 'trip',
  homeDisplay: 'show',
}

const THEMES: readonly unknown[] = ['system', 'light', 'dark'] satisfies ThemeMode[]
const HEX = /^#[0-9a-f]{6}$/i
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
    budgetCurrency: isCurrencyCode(r.budgetCurrency) ? r.budgetCurrency : DEFAULT_SETTINGS.budgetCurrency,
    homeDisplay: HOME_DISPLAYS.find((m) => m === r.homeDisplay) ?? DEFAULT_SETTINGS.homeDisplay,
  }
}

const storedSettings = json(coerceSettings)

export function readSettings(): Settings {
  return readStored(STORAGE_KEY, storedSettings)
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const next = { ...readSettings(), ...patch }
  writeStored(STORAGE_KEY, next, JSON.stringify(next))
  return next
}

/** 设置一变（本页改、别的标签页改）就回调 —— main.tsx 靠它重新注入配色与外观 */
export function subscribeSettings(fn: () => void): () => void {
  return subscribeStored(STORAGE_KEY, fn)
}

/** 组件里读设置。设置一变，所有读它的组件自己重渲染。 */
export function useSettings(): Settings {
  return useStored(STORAGE_KEY, storedSettings)
}

/** 交给 buildBudget 的主币种：跟随行程 = 不指定。预算页与月历格子都从这里拿，口径同一 */
export function useBudgetCurrency(): CurrencyCode | undefined {
  const { budgetCurrency } = useSettings()
  return budgetCurrency === 'trip' ? undefined : budgetCurrency
}

/**
 * 视图状态的键名 —— 全站只在这张表里。值是存储里的原文（'brief'、'month'……），
 * 读的时候按调用方给的取值范围校验，不认识的回默认。
 */
export const VIEW_KEYS = {
  /** 列表的简 / 详 */
  detail: 'jjj:detail',
  /** 日历的周 / 月 */
  calendarMode: 'jjj:calmode',
  /** 地图底图样式 */
  mapStyle: 'jjj:mapstyle',
  /** 地图动线：真实路网 / 站点直连 */
  mapRoutes: 'jjj:maproutes',
  /** 周视图租车期间铺底色。默认关 —— 一天的信息密度已经不低 */
  rentalBand: 'jjj:rentalband',
} as const

type ViewKey = (typeof VIEW_KEYS)[keyof typeof VIEW_KEYS]

/** 读写一个视图状态：只认 allowed 里的值，其余（没写过、写坏了）都是 fallback */
export function useViewState<T extends string>(
  key: ViewKey,
  allowed: readonly T[],
  fallback: T,
): [T, (value: T) => void] {
  const value = useStored(key, (raw) => (allowed.includes(raw as T) ? (raw as T) : fallback))
  return [value, (next) => writeStored(key, next, next)]
}

/** 开关类的视图状态 */
const ON_OFF = ['on', 'off'] as const

export function useRentalBand(): [boolean, (on: boolean) => void] {
  const [value, set] = useViewState(VIEW_KEYS.rentalBand, ON_OFF, 'off')
  return [value === 'on', (on) => set(on ? 'on' : 'off')]
}

/**
 * 旧版本把租车底色存在设置对象里（`rentalBand: boolean`），现在它是视图状态，有自己的键。
 * 启动时挪一次：新键还没写过、旧对象里有布尔值就照搬过去，之后设置对象再写时自然不带它
 */
export function migrateStoredSettings(): void {
  if (peekStored(VIEW_KEYS.rentalBand) !== null) return
  const legacy = json((v) => (isRecord(v) ? v.rentalBand : undefined))(peekStored(STORAGE_KEY))
  if (typeof legacy === 'boolean') writeStored(VIEW_KEYS.rentalBand, legacy ? 'on' : 'off', legacy ? 'on' : 'off')
}
