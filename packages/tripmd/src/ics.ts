import {
  CATEGORIES,
  CONSTRAINTS,
  FLAGS,
  TRANSPORTS,
  type Day,
  type Place,
  type Trip,
  type TripEvent,
} from '@jjj/schema'
import { roundMoneyText } from './cost.ts'
import { BOOKING_LABEL, POINT_MIN, bookingState, isAllDay, isPeriod, isTentative, timeLabel } from './event.ts'
import { isHome, legsOf } from './resolve.ts'
import { addDays, formatDurationZh, formatLatLng, formatMinutes, placeQuery, splitMinute } from './values.ts'

/**
 * RFC 5545 日历导出。
 *
 * 为什么值得做：`LOCATION` 字段一填，Apple Calendar 就会按实时路况推
 * 「该出发了」。对一份主线是「别误了 11:20 还车」的行程，这比任何视图都实用。
 *
 * 而且静态文件就能订阅 —— webcal://host/data/x.ics，日历 App 自己定期拉，
 * 不需要后端。顺带解决了离线：日历 App 会缓存，山里没信号照样看得到今天的安排。
 */

// 用 TextEncoder 而非 Buffer —— Phase 6 这段代码要在 Cloudflare Workers 里跑，
// 那里没有 Node 的 Buffer。TextEncoder 在 Node / 浏览器 / Workers 三处都有。
const enc = new TextEncoder()
const dec = new TextDecoder()

/** 折行：RFC 5545 规定单行不超过 75 字节，续行以单个空格开头。按字节而非字符切。 */
function fold(line: string): string {
  const bytes = enc.encode(line)
  if (bytes.length <= 75) return line

  const out: string[] = []
  let start = 0
  let limit = 75
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length)
    // 不能把一个 UTF-8 多字节序列劈开：0b10xxxxxx 是续字节，往回退
    while (end > start && end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end--
    out.push(dec.decode(bytes.subarray(start, end)))
    start = end
    limit = 74 // 续行前面要加一个空格，可用字节少一个
  }
  return out.join('\r\n ')
}

/** 转义 TEXT 值：反斜杠、分号、逗号、换行（CRLF、LF、单独的 CR 都算 —— 裸 CR 会把一行拆坏）。 */
function esc(v: string): string {
  return v
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n')
}

/** "2026-10-01" + 1105 → "20261001T182500"（浮动本地时间，配 TZID） */
function localStamp(date: string, min: number): string {
  const { dayOffset, minute } = splitMinute(min)
  return `${dateStamp(date, dayOffset)}T${formatMinutes(minute).replace(':', '')}00`
}

function dateStamp(date: string, dayOffset = 0): string {
  return addDays(date, dayOffset).replace(/-/g, '')
}

/**
 * LOCATION 是这份 .ics 的核心价值 —— Apple Calendar 靠它算「该出发了」。
 * 英文名对地图服务命中率更高；有坐标时用 GEO 属性补一道保险。
 * 住宅例外，只写名字、不写 GEO：订阅链接不在 Access 后面（旅伴、Apple / Google 的服务器都拿得到），
 * 而住宅的 en 常常就是门牌 —— 门牌与门口坐标都不跟着日历走
 */
function locationOf(place: Place | undefined): { text: string; geo: [number, number] | null } | null {
  if (!place) return null
  return isHome(place) ? { text: place.name, geo: null } : { text: placeQuery(place), geo: place.coord }
}

function push(lines: string[], key: string, value: string): void {
  lines.push(fold(`${key}:${value}`))
}

export interface IcsOptions {
  /** 提前多少分钟提醒需要行动的事件（待订）。0 或负数表示不加提醒。 */
  reminderMin?: number
  /** 硬约束提前多少分钟提醒 */
  deadlineReminderMin?: number
  /** 生成时间戳（可注入以保证幂等测试可重现） */
  now?: string
}

export function toIcs(trip: Trip, opts: IcsOptions = {}): string {
  const reminder = opts.reminderMin ?? 30
  const deadlineReminder = opts.deadlineReminderMin ?? 60
  const dtstamp = opts.now ?? new Date().toISOString().replace(/[-:]|\.\d{3}/g, '')
  const places = new Map(trip.places.map((p) => [p.id, p]))
  const tz = trip.timezone

  const L: string[] = []
  L.push('BEGIN:VCALENDAR')
  push(L, 'VERSION', '2.0')
  push(L, 'PRODID', '-//Just J Journey//TripMD v1//EN')
  push(L, 'CALSCALE', 'GREGORIAN')
  push(L, 'METHOD', 'PUBLISH')
  push(L, 'X-WR-CALNAME', esc(trip.title))
  push(L, 'X-WR-TIMEZONE', tz)
  if (trip.subtitle) push(L, 'X-WR-CALDESC', esc(trip.subtitle))
  // 订阅方多久回来拉一次。Apple 会尊重；Google 忽略它，固定 8–24 小时。
  push(L, 'REFRESH-INTERVAL;VALUE=DURATION', 'PT12H')
  push(L, 'X-PUBLISHED-TTL', 'PT12H')

  for (const day of trip.days) {
    for (const ev of day.events) {
      L.push(...eventBlock(trip, day, ev, places, { dtstamp, tz, reminder }))
    }
  }

  for (const [i, c] of trip.constraints.entries()) {
    L.push(...constraintBlock(trip, c, i, { dtstamp, tz, deadlineReminder }))
  }

  L.push('END:VCALENDAR')
  return L.join('\r\n') + '\r\n'
}

function eventBlock(
  trip: Trip,
  day: Day,
  ev: TripEvent,
  places: Map<string, Place>,
  ctx: { dtstamp: string; tz: string; reminder: number },
): string[] {
  const L: string[] = []
  const place = ev.placeId ? places.get(ev.placeId) : undefined
  const cat = CATEGORIES[ev.category]

  L.push('BEGIN:VEVENT')
  push(L, 'UID', `${ev.id}@${trip.id}.jjj`)
  push(L, 'DTSTAMP', ctx.dtstamp)

  if (isAllDay(ev)) {
    push(L, 'DTSTART;VALUE=DATE', dateStamp(day.date))
    push(L, 'DTEND;VALUE=DATE', dateStamp(day.date, 1))
  } else {
    push(L, `DTSTART;TZID=${ctx.tz}`, localStamp(day.date, ev.startMin))
    // 时间点事件（时长 0）给一个名义时长，否则很多日历 App 渲染成看不见的一条线
    const end = ev.endMin > ev.startMin ? ev.endMin : ev.startMin + POINT_MIN.calendar
    push(L, `DTEND;TZID=${ctx.tz}`, localStamp(day.date, end))
  }

  push(L, 'SUMMARY', esc(ev.title))
  push(L, 'CATEGORIES', esc(cat.zh))

  const loc = locationOf(place)
  if (loc) {
    push(L, 'LOCATION', esc(loc.text))
    if (loc.geo) push(L, 'GEO', formatLatLng(loc.geo, ';'))
  }

  const desc = describeEvent(day, ev, places)
  if (desc) push(L, 'DESCRIPTION', esc(desc))

  // 时间未定的时段事件也标为 TENTATIVE：日历 App 里写不出「下午」，只能显示为待定
  if (isTentative(ev)) {
    push(L, 'STATUS', 'TENTATIVE')
  } else {
    push(L, 'STATUS', 'CONFIRMED')
  }
  push(L, 'TRANSP', 'OPAQUE')

  // 提醒给「待订」的事件。收藏是用户在界面上标的，
  // .ics 是构建期产物读不到，Phase 6 有后端后再按收藏加提醒。
  if (ctx.reminder > 0 && bookingState(ev) === 'todo') {
    L.push('BEGIN:VALARM')
    push(L, 'ACTION', 'DISPLAY')
    push(L, 'TRIGGER', `-PT${ctx.reminder}M`)
    push(L, 'DESCRIPTION', esc(ev.title))
    L.push('END:VALARM')
  }

  L.push('END:VEVENT')
  return L
}

/**
 * 描述里塞进日历本身表达不了的东西：怎么走、余量多少、变体是什么。
 * 手机上点开一个日程就能看到全部决策依据，不用再切回网页。
 */
function describeEvent(
  day: Day,
  ev: TripEvent,
  places: Map<string, Place>,
): string {
  const parts: string[] = []

  // 标记的字与卡片同一套：标记的取 schema 的中文名，预订状态取 bookingState（预订块优先于标记）
  const marks = (['tentative', 'optional'] as const).filter((f) => ev.flags.includes(f)).map((f) => FLAGS[f].zh)
  if (bookingState(ev) === 'todo') marks.push(BOOKING_LABEL.todo)
  if (marks.length) parts.push(marks.join(' · '))

  if (isPeriod(ev)) parts.push(`时间未定（${timeLabel(ev)}）`)
  if (ev.cost) parts.push(`费用：${roundMoneyText(ev.cost.raw)}`) // 与卡片同一取整
  if (ev.booking?.note) parts.push(`预订：${ev.booking.note}`)

  if (ev.summary) parts.push(stripMd(ev.summary))
  if (ev.detail) parts.push(stripMd(ev.detail))

  for (const v of ev.variants) {
    parts.push(`【如果${v.when}】${stripMd(v.body)}`)
  }

  const leg = legsOf(day).after.get(ev.id)
  if (leg) {
    const t = TRANSPORTS[leg.mode]
    const to = leg.to ? places.get(leg.to) : undefined
    const bits = [`→ 下一站：${t.zh}`]
    if (leg.durationMin !== null) bits.push(formatDurationZh(leg.durationMin))
    if (to) bits.push(`到 ${to.name}`)
    if (leg.label) bits.push(`（${leg.label}）`)
    parts.push(bits.join(' '))
  }

  if (day.theme) parts.push(`— Day ${day.index}：${day.theme}`)
  return parts.join('\n\n')
}

function constraintBlock(
  trip: Trip,
  c: Trip['constraints'][number],
  index: number,
  ctx: { dtstamp: string; tz: string; deadlineReminder: number },
): string[] {
  const L: string[] = []
  const def = CONSTRAINTS[c.kind]

  L.push('BEGIN:VEVENT')
  push(L, 'UID', `constraint-${index}@${trip.id}.jjj`)
  push(L, 'DTSTAMP', ctx.dtstamp)
  push(L, `DTSTART;TZID=${ctx.tz}`, localStamp(c.at.date, c.at.minute))
  push(L, `DTEND;TZID=${ctx.tz}`, localStamp(c.at.date, c.at.minute + POINT_MIN.constraint))
  push(L, 'SUMMARY', esc(`⏱ ${c.label}`))
  push(L, 'CATEGORIES', esc(def.zh))
  push(L, 'STATUS', 'CONFIRMED')
  // 硬约束标为 OPAQUE 且置顶优先级 —— 它们是整趟行程唯一不可移动的东西
  push(L, 'PRIORITY', '1')
  if (c.note) push(L, 'DESCRIPTION', esc(`${formatMinutes(c.at.minute)} ${c.label}\n\n${c.note}`))

  if (ctx.deadlineReminder > 0) {
    L.push('BEGIN:VALARM')
    push(L, 'ACTION', 'DISPLAY')
    push(L, 'TRIGGER', `-PT${ctx.deadlineReminder}M`)
    push(L, 'DESCRIPTION', esc(c.label))
    L.push('END:VALARM')
  }

  L.push('END:VEVENT')
  return L
}

/** 日历 App 不渲染 Markdown，把标记剥掉只留文字。 */
function stripMd(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^\s*[-*+]\s+/gm, '· ')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

