import type { GroupKey, KindKey } from '@jjj/schema'

/**
 * 全站颜色的出厂值 —— 颜色是展示，只属于网页层（schema 只认类别、族、分组这些键与中文名）。
 * 色值只写在这里与设置面板的标准色板里（rules.test 锁着）。
 *
 * 三类：
 *   - 分组色（玩 / 吃 / 其他）与强调色（住 / 行 / 收藏 / 注意）：palette.ts 注入成 CSS 变量，设置里可覆盖；
 *   - 天色环：地图上按天区分路径；
 *   - 地图色：pin、旗子、路线描边 —— 压在底图上，不随主题变。
 */

export interface TokenColor {
  light: string
  dark: string
}

/**
 * 分组色。绿 = 玩、桃红 = 吃，跟 Google 地图的习惯对齐。
 * 浅色档与深色档成对：深色模式要更亮一档才有对比度。
 */
export const GROUP_COLORS: Record<GroupKey, TokenColor> = {
  // 彩度刻意提到与桃红相当（OKLCH C≈0.14 vs 0.19）。
  // 更暗淡的绿在同尺寸下会显得比桃红「窄」—— 高彩度色块视觉上更占地方。
  play: { light: '#0E9160', dark: '#4FC58C' },
  // 桃红而非橙红 —— 必须和「注意」的警告红（#C0392B）拉开，
  // 否则一个粉圆片和一个红标签在小尺寸下会被读成同一类信号
  food: { light: '#D6407C', dark: '#F58CB4' },
  // 位移和杂务退到中性灰 —— 它们是必要的，但不该跟「玩」抢注意力
  other: { light: '#6B7684', dark: '#9AA5B3' },
}

/** 强调色：分组色之外的可自定义色槽。住 = 中性、行 = 蓝、收藏 = 金、注意 = 全站唯一的「会出事」红 */
export const ACCENT_KEYS = ['stay', 'move', 'faved', 'tight'] as const
export type AccentKey = (typeof ACCENT_KEYS)[number]

export const ACCENT_COLORS: Record<AccentKey, TokenColor> = {
  stay: { light: '#6B7684', dark: '#9AA5B3' },
  move: { light: '#2963D6', dark: '#84ACF4' },
  faved: { light: '#B8860B', dark: '#E8C05C' },
  tight: { light: '#C0392B', dark: '#FF7A6B' },
}

/** 能自定义颜色的令牌：分组色 + 强调色 */
export type PaletteToken = GroupKey | AccentKey

/** 令牌在 :root 上的 CSS 变量名：分组用 --g-*，强调用 --a-*（深色档再加 -dark） */
export function tokenVar(token: PaletteToken): string {
  return (ACCENT_KEYS as readonly string[]).includes(token) ? `--a-${token}` : `--g-${token}`
}

/**
 * 族用哪个令牌上色。事务没有族色（null）—— 杂务是必要的，但不该抢注意力，
 * 卡片与圆片落到中性的 --fog（见 CategoryChip 的 kindVars）
 */
export const KIND_TOKEN: Record<KindKey, PaletteToken | null> = {
  play: 'play',
  food: 'food',
  stay: 'stay',
  move: 'move',
  misc: null,
}

/**
 * 「天」的配色环，地图上按天区分路径。与类别色是两套独立体系：
 *   地图  颜色 = 天（路径必须按天区分），图标 = 类别
 *   列表 / 日历  颜色 = 类别（天已由分组表达）
 * 不这么分工，两套色系会在同一屏里互相打架。
 * 这一环是为「浅色底图上的路径线」调的：饱和度更高、明度更低，压得住地图底噪。超过 12 天循环复用。
 */
const DAY_COLORS = [
  '#D6402F', // 朱
  '#1170A8', // 钴蓝
  '#1F7A4C', // 松绿
  '#B5610C', // 琥珀
  '#7A3E9D', // 紫罗兰
  '#00767A', // 孔雀
  '#A31B57', // 覆盆子
  '#4A5EAE', // 群青
  '#6B7B12', // 橄榄
  '#B03A6B', // 玫红
  '#3F6B8C', // 钢蓝
  '#8A4B22', // 赭石
] as const

/** 第 index 天（Day N 的 N，不是数组下标 —— 乱序书写的行程颜色也不会错位）的路径色 */
export function dayColor(index: number): string {
  return DAY_COLORS[(index - 1) % DAY_COLORS.length] ?? DAY_COLORS[0]
}

/**
 * 地图上的颜色不随主题变 —— 全都压在底图上，与页面的深浅档无关。
 * pin、旗子、路线、箭头的描边共用一种米白：彩色底图上靠它把天色托出来
 */
export const MAP_COLORS = {
  halo: '#fffdf6',
  /** 瓦片不可达时的兜底纸底 */
  paper: '#f1e9d2',
  /** 3d 档的建筑挤出 */
  building: '#d9d0be',
  /** 起点旗的黑格 / 白格 */
  flagInk: '#1d1a14',
  flagCloth: '#fdfcf7',
} as const
