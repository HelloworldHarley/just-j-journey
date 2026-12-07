interface Dated {
  dates: { start: string; end: string }
  timezone: string
}

/**
 * 首页两节怎么分、怎么排。「过没过」按各自目的地的今天判 —— 与行程内视图同一口径，
 * 统一用 UTC 会在跨日界的那几小时把还在进行的行程归进「已完成」。
 * 即将出发：最近的在最上，进行中的那份自然排第一；已完成：最近出发的在最上。
 * 曾经两节都按出发日倒序：进行中的行程排在所有未来行程下面，旅途中打开首页要翻到底。
 */
export function homeSections<T extends Dated>(trips: readonly T[], todayIn: (timeZone: string) => string): { upcoming: T[]; past: T[] } {
  const over = (t: T): boolean => t.dates.end < todayIn(t.timezone)
  return {
    upcoming: trips.filter((t) => !over(t)).sort((a, b) => a.dates.start.localeCompare(b.dates.start)),
    past: trips.filter(over).sort((a, b) => b.dates.start.localeCompare(a.dates.start)),
  }
}
