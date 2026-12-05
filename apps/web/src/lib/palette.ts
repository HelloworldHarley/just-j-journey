import { CATEGORIES, CATEGORY_KEYS, GROUPS, KINDS, KIND_KEYS, type KindKey } from '@jjj/schema'
import { groupKeyOf } from '@jjj/tripmd'
import { ACCENT_COLORS, GROUP_COLORS, KIND_TOKEN, tokenVar, type PaletteToken, type TokenColor } from './colors.ts'
import { PALETTE_TOKENS, readSettings, updateSettings, type ThemeMode } from './settings.ts'

/**
 * 把配色注入 CSS 变量 —— 这个模块只做这一件事。
 *
 * 组件一律引用变量（--g-play / --a-move …），不直接读色值；出厂值住在 colors.ts，
 * 用户的覆盖住在 settings.ts。于是「设置面板让用户自定义配色」只要写设置，
 * main.tsx 订阅到变化后重新注入，**任何组件都不用动**。
 *
 * token 两类：分组色（玩/吃/其他，卡片与竖条用）+ 强调色（住/行/收藏，
 * 筛选栏图标与收藏星用）。同一套机制，同一个覆盖入口。
 */

export type Palette = Record<PaletteToken, TokenColor>

export const DEFAULT_PALETTE: Palette = { ...GROUP_COLORS, ...ACCENT_COLORS }

/** 设置面板里的一行：改哪个令牌、叫什么、管哪些东西 */
export interface PaletteRow {
  token: PaletteToken
  label: string
  hint: string
}

/** 有自己颜色的族（玩 / 吃 / 住 / 行）—— 令牌名就是族名；事务没有族色 */
type ColoredKind = Extract<KindKey, PaletteToken>
const COLORED_KINDS = KIND_KEYS.filter((k): k is ColoredKind => KIND_TOKEN[k] !== null)
const zhList = (kinds: readonly KindKey[]): string => kinds.map((k) => KINDS[k].zh).join(' · ')

/**
 * 设置面板的配色行。标签、说明、顺序都从 schema 的族表生成 —— 曾经手写一份，
 * 「其他」的说明只列了事务，而它实际给构成条与预算里的住、行、事务一起上色。
 * 两个界面语义色没有族可依，单独一组。
 */
export const PALETTE_ROWS: { kinds: PaletteRow[]; semantic: PaletteRow[] } = {
  kinds: [
    ...COLORED_KINDS.map((k) => ({
      token: k,
      label: KINDS[k].zh,
      hint: CATEGORY_KEYS.filter((c) => CATEGORIES[c].kind === k)
        .map((c) => CATEGORIES[c].zh)
        .join(' · '),
    })),
    {
      token: 'other',
      label: GROUPS.other.zh,
      hint: `构成条与预算里的${zhList([...new Set(CATEGORY_KEYS.filter((c) => groupKeyOf(c) === 'other').map((c) => CATEGORIES[c].kind))])}`,
    },
  ],
  semantic: [
    { token: 'tight', label: '注意', hint: '注意条目 · 时间冲突 · 跨天 +n · 今天' },
    { token: 'faved', label: '收藏', hint: '收藏星与预算数字' },
  ],
}

export function currentPalette(): Palette {
  const overrides = readSettings().palette
  return Object.fromEntries(
    PALETTE_TOKENS.map((t) => [t, overrides[t] ?? DEFAULT_PALETTE[t]]),
  ) as Palette
}

/**
 * 外观三态落到 DOM：system 删掉 data-theme（媒体查询接管），
 * light/dark 写死属性 —— index.css 的令牌层据此挑深浅档。
 */
export function applyTheme(mode: ThemeMode = readSettings().theme): void {
  const root = document.documentElement
  if (mode === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', mode)
}

export function applyPalette(palette: Palette = currentPalette()): void {
  const root = document.documentElement
  for (const t of PALETTE_TOKENS) {
    root.style.setProperty(tokenVar(t), palette[t].light)
    root.style.setProperty(`${tokenVar(t)}-dark`, palette[t].dark)
  }
}

/** 设置面板点色时调。只写设置就够了 —— main.tsx 订阅了设置变化，注入由那条订阅统一负责 */
export function setPaletteColor(token: PaletteToken, color: TokenColor): void {
  updateSettings({ palette: { ...readSettings().palette, [token]: color } })
}

/** 单个令牌回默认 —— 从覆盖表里删掉这个键，深浅两档一起找回出厂调校 */
export function resetPaletteColor(token: PaletteToken): void {
  const next = { ...readSettings().palette }
  delete next[token]
  updateSettings({ palette: next })
}

export function resetPalette(): void {
  updateSettings({ palette: {} })
}

