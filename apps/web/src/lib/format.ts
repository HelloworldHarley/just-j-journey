import { formatDurationCompact, formatDurationZh, formatMinutes, formatMoney, parenParts, roundMoneyText } from '@jjj/tripmd'

/**
 * 展示层的格式化，全站唯一去处。
 *
 * 建这个文件是因为「写了共享函数但没人知道、各自重写」在这个仓库**已经发生过一次**：
 * `lib/time.ts` 里曾有个 `shortDate` 导出着却零调用，同时「MM/DD」在别处被重写了 6 遍。
 * 加视图前先收敛，免得日历变成第 7 份。
 *
 * 时长（紧凑的 "11h55m"、中文的「2 小时 50 分钟」）与钟点（"18:25"）住在 `@jjj/tripmd` 的 `values.ts` ——
 * 它们是 `parseDurationMin` / `parseClock` 的逆运算，.ics 导出也要用，
 * 不能只放在前端。金额（`formatMoney` / `roundMoneyText` / `parenParts`）同理，住在 `cost.ts`，
 * 和解析共用一张币种表。这里转出来，让前端只需要认识一个格式化模块。
 */
export { formatDurationCompact, formatDurationZh, formatMinutes, formatMoney, parenParts, roundMoneyText }

/**
 * 天的标签：long「Day 3」用在眉头、日导航、日历列头、预算行、地图小卡；
 * short「D3」只用在地图的天数页签 —— 那一排要挤进手机宽度
 */
export function dayLabel(index: number, style: 'long' | 'short' = 'long'): string {
  return style === 'long' ? `Day ${index}` : `D${index}`
}

/** "2026-10-01" → "10/01" */
export function shortDate(iso: string): string {
  return `${iso.slice(5, 7)}/${iso.slice(8, 10)}`
}

/** 日头的时间范围「09:20–19:30」；一天只有一个时刻（几张卡同一时刻、都没写结束）就只写那个钟点 */
export function spanLabel(span: { from: number; to: number }): string {
  const from = formatMinutes(span.from)
  return span.to === span.from ? from : `${from}–${formatMinutes(span.to)}`
}

/** 站名 —— 与 index.html 的 <title> 同一个 */
const SITE_NAME = 'Just J Journey'

/** 浏览器标签页标题：行程页带上行程名（手机上行程页头部放不下标题，标签页、历史记录、加到主屏都用它） */
export function pageTitle(tripTitle: string): string {
  return tripTitle ? `${tripTitle} · ${SITE_NAME}` : SITE_NAME
}
