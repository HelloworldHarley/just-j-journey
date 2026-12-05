/**
 * 时间模型
 *
 * 全部时间以「距当天 00:00 的分钟数」表示。跨午夜的事件 end 允许 > 1440。
 * 这样时间脊柱可以直接按 (end - start) 算高度，不需要在渲染层反复解析字符串。
 */

export const TIME_KINDS = ['exact', 'point', 'period', 'allday'] as const
export type TimeKind = (typeof TIME_KINDS)[number]

export const PERIOD_KEYS = ['morning', 'afternoon', 'evening', 'night'] as const
export type PeriodKey = (typeof PERIOD_KEYS)[number]

export const PERIOD_ZH: Record<PeriodKey, string> = {
  morning: '上午',
  afternoon: '下午',
  evening: '傍晚',
  night: '夜间',
}

// 怎么认（时段别名、resolvePeriod）住在 @jjj/tripmd 的 vocab.ts；时段落到哪个时间窗、
// 时刻的解析与格式化在 values.ts —— schema 只描述形状、不做决定。
