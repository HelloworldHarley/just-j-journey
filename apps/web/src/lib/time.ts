import { daysBetween } from '@jjj/tripmd'

/** 目的地当地的「今天」。用行程时区而非浏览器时区 —— 人在西雅图时看的是西雅图的今天。 */
export function todayIso(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

/** 距目的地当地的今天还有几天（负数 = 已经过去） */
export function daysUntil(iso: string, timeZone: string): number {
  return daysBetween(todayIso(timeZone), iso)
}

/** 目的地当地此刻的分钟数。取不到时区就返回 null，周视图不画那条红线。 */
export function nowMinuteIn(timeZone: string): number | null {
  try {
    const [h, m] = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .format(new Date())
      .split(':')
      .map(Number)
    return (h ?? 0) * 60 + (m ?? 0)
  } catch {
    return null
  }
}
