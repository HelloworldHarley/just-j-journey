/**
 * 首页「行程指纹」竖条的排布公式 —— 纯函数，组件只画。
 *
 * 条宽随天数收缩，长途行程也不会撑破卡片；上限 20px 防止两三天的
 * 短行程画成三根粗柱子，下限 3px 保证一个月的长行程每天仍可辨认。
 * 天数多到默认块宽放不下时，块跟着变宽，而不是让条变细 ——
 * 块宽写死的话 flex 会把条压扁（overflow-hidden 的 flex 子项 min-width 为 0），
 * 一个月的行程在窄屏上曾被挤到 1.6px。块的加宽有上限：窄屏 100px（25 天以内条宽不低于 3px）、
 * 宽屏 208px（约 52 天），再长的行程条才继续变细 —— 否则标题那一栏会被挤没。
 * 窄屏曾经也能加宽到两倍：35 天的行程在 390 宽的卡片上，标题只剩两个字。
 */
export function dayBarLayout(
  count: number,
  /** 窄屏让出更多空间给标题 */
  narrow: boolean,
): { blockW: number; gap: number; barW: number } {
  const base = narrow ? 80 : 104
  const maxW = narrow ? 100 : 2 * base
  const gap = count > 12 ? 1 : 3
  const want = Math.max(3, Math.min(20, (base - gap * (count - 1)) / count))
  const blockW = Math.min(maxW, Math.max(base, count * want + (count - 1) * gap))
  return { blockW, gap, barW: Math.min(want, (blockW - gap * (count - 1)) / count) }
}

/** 最短的一天也要占这么高（百分比），否则会缩成一条看不清的线 */
export const BAR_MIN_PCT = 34

/** 每根条的高度（百分比）：按当天跨度相对最长那天，再托底到 BAR_MIN_PCT */
export function dayBarHeights(days: readonly { span: number }[]): number[] {
  const longest = Math.max(...days.map((d) => d.span), 1)
  return days.map((d) => BAR_MIN_PCT + (100 - BAR_MIN_PCT) * (d.span / longest))
}
