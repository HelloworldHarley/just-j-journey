import { describe, expect, it } from 'vitest'
import type { Trip, TripEvent } from '@jjj/schema'
import {
  POINT_MIN,
  bookingState,
  dayWindow,
  daySpan,
  edgeTimes,
  eventGap,
  isTentative,
  timeLabel,
} from '../src/event.ts'
import { parse } from '../src/parse.ts'
import { dayComposition, summarize } from '../src/summary.ts'
import { categoryOfMode, journeyMode, nightsOf, resolveDetails, ticketOf } from '../src/resolve.ts'
import {
  MIN_PER_DAY,
  compareMoment,
  formatDurationZh,
  formatMinutes,
  splitMinute,
  weekdayOf,
  WEEKDAY_ZH,
} from '../src/values.ts'
import type { Diagnostic } from '../src/diagnostics.ts'
import { makeDay, makeEvent, makeLeg } from './support/index.ts'

/**
 * 事件的时间与状态：空档、余量、重叠怎么算，时段叫什么，待订算不算，票面画不画。
 * 这些规则曾在解析器、列表、月历、首页、日历导出里各写一份，已经互相矛盾。样例全是合成数据。
 */

const doc = (body: string): string => `---
id: t
title: T
destination: X
timezone: UTC
start: 2026-10-01
end: 2026-10-02
---
${body}`

const event = (title: string, ...lines: string[]): string =>
  ['### ' + title, '```trip-event', ...lines, '```', ''].join('\n')

const day1 = (...events: string[]): string => `## Day 1 · 2026-10-01\n${events.join('')}`
const messages = (ds: Diagnostic[], text: string): string[] => ds.filter((d) => d.message.includes(text)).map((d) => d.message)

const tev = (id: string, startMin: number, endMin: number, timeKind: TripEvent['timeKind'] = 'exact'): TripEvent =>
  makeEvent({ id, startMin, endMin, timeKind })
const eleg = (afterEventId: string | null, durationMin: number | null) =>
  makeLeg({ id: `leg-${afterEventId}`, afterEventId, durationMin })
/** 10:30 出门、开 70 分钟到第一站 11:40；最后一站 13:50 结束，开 50 分钟回到住处 14:40 */
const commuteDay = makeDay({
  events: [tev('a', 700, 745), tev('b', 755, 830)],
  legs: [eleg(null, 70), eleg('a', 10), eleg('b', 50)],
})

describe('两个事件之间：空档、余量、重叠只有一种算法', () => {
  const ev = (startMin: number, endMin: number, timeKind: TripEvent['timeKind'] = 'exact'): TripEvent =>
    makeEvent({ id: `e${startMin}`, startMin, endMin, timeKind })

  it('原始差值不钳成 0：重叠 30 分钟、路上 20 分钟 → 差 50 分钟', () => {
    expect(eventGap(ev(600, 720), ev(690, 780), 20)).toEqual({ gapMin: -30, overlapMin: 30, slackMin: -50 })
  })
  it('路程没写分钟数：余量 null，重叠照报', () => {
    expect(eventGap(ev(600, 720), ev(690, 780), null)).toEqual({ gapMin: -30, overlapMin: 30, slackMin: null })
  })
  it('时段和全天事件的起止是名义窗口：一律不算', () => {
    expect(eventGap(ev(780, 1080, 'period'), ev(1140, 1200), 30)).toBeNull()
    expect(eventGap(ev(0, MIN_PER_DAY, 'allday'), ev(540, 600), 20)).toBeNull()
  })

  it('解析器的提醒与列表同一口径：重叠 + 路程报「差 50 分钟」，不是 20', () => {
    const md = doc(day1(
      event('A', 'time: "10:00-12:00"', 'category: sight', 'to_next: {mode: walk, minutes: 20}'),
      event('B', 'time: "11:30-13:00"', 'category: sight'),
    ))
    expect(messages(parse(md).diagnostics, '时间冲突')).toEqual([
      expect.stringContaining('只有 -30 分钟，但这段路要 20 分钟'),
    ])
    expect(parse(md).diagnostics.find((d) => d.message.includes('时间冲突'))?.hint).toContain('差 50 分钟')
  })

  it('全天事件后面那段路不再报「只有 -900 分钟」', () => {
    const md = doc(day1(
      event('周游券', 'time: allday', 'category: transit', 'to_next: {mode: walk, minutes: 20}'),
      event('B', 'time: "09:00"', 'category: sight'),
    ))
    expect(messages(parse(md).diagnostics, '时间冲突')).toEqual([])
  })

  it('重叠、路程又没写分钟数：以前哪里都不报，现在报重叠', () => {
    const md = doc(day1(
      event('A', 'time: "10:00-12:00"', 'category: sight', 'to_next: {mode: walk}'),
      event('B', 'time: "11:30-13:00"', 'category: sight'),
    ))
    expect(messages(parse(md).diagnostics, '时段重叠')).toHaveLength(1)
  })

  it('一天的跨度不算全天事件、算时段窗口', () => {
    const day = { events: [ev(0, MIN_PER_DAY, 'allday'), ev(540, 600), ev(780, 1080, 'period')] }
    expect(daySpan(day)).toEqual({ from: 540, to: 1080 })
    expect(daySpan({ events: [ev(0, MIN_PER_DAY, 'allday')] })).toBeNull()
  })

  it('出门与回到住处：开场段从第一站的开始倒推，收尾段从最后一站的结束顺推', () => {
    expect(edgeTimes(commuteDay)).toEqual({ leave: 630, back: 880 })
  })

  it('推不出就是 null：没有那段路（那一头有专门的卡片）、没写分钟数', () => {
    expect(edgeTimes(makeDay({ events: [tev('a', 600, 660)] }))).toEqual({ leave: null, back: null })
    expect(edgeTimes(makeDay({ events: [tev('a', 600, 660)], legs: [eleg(null, null), eleg('a', null)] }))).toEqual({
      leave: null,
      back: null,
    })
  })

  it('那一头是时段或全天事件：名义窗口不是钟点，推不出', () => {
    const day = makeDay({
      events: [tev('a', 780, 1080, 'period'), tev('b', 0, MIN_PER_DAY, 'allday')],
      legs: [eleg(null, 30), eleg('b', 30)],
    })
    expect(edgeTimes(day)).toEqual({ leave: null, back: null })
  })

  it('当天窗口 = 跨度两头接上出门、回到住处；没有通勤时就是跨度', () => {
    expect(dayWindow(commuteDay)).toEqual({ from: 630, to: 880 })
    const plain = makeDay({ events: [tev('a', 700, 745)] })
    expect(dayWindow(plain)).toEqual(daySpan(plain))
    expect(dayWindow(makeDay({ events: [], legs: [eleg(null, 30)] }))).toBeNull()
  })

  it('首页竖条的跨度从出门算到回到住处', () => {
    expect(dayComposition(commuteDay).span).toBe(880 - 630)
  })

  it('时间点事件的名义时长按用途给，表在一处', () => {
    expect(POINT_MIN).toEqual({ composition: 15, calendar: 30, constraint: 15 })
  })
})

describe('时段叫什么', () => {
  it('解析时记下时段；全角、大小写都认，不再拿原文重新解析', () => {
    const trip = parse(doc(day1(
      event('A', 'time: ＰＭ', 'category: sight'),
      event('B', 'time: allday', 'category: sight'),
      event('C', 'time: "18:25-18:55"', 'category: sight'),
    ))).trip!
    expect(trip.days[0]!.events.map(timeLabel)).toEqual(['下午', '全天', '18:25'])
  })
})

describe('预订状态只判一处', () => {
  const states = (md: string): string[] => parse(md).trip!.days[0]!.events.map(bookingState)

  it('写了预订块以它为准，没写才看标记', () => {
    const md = doc(day1(
      event('只有标记', 'time: "09:00"', 'category: food', 'flags: [needs-booking]'),
      event('需预订', 'time: "10:00"', 'category: food', 'booking: {status: required}'),
      event('已订', 'time: "11:00"', 'category: food', 'flags: [needs-booking]', 'booking: {status: booked}'),
      event('都没有', 'time: "12:00"', 'category: food'),
      event('也需预订', 'time: "13:00"', 'category: food', 'booking: {status: 需预订}'),
    ))
    expect(states(md)).toEqual(['todo', 'todo', 'booked', 'none', 'todo'])
    // 只看标记的旧口径数出 2（还把已订的算了进去）
    expect(summarize(parse(md).trip!).bookingCount).toBe(3)
  })

  it('标记与预订块打架时警告；两边一致不报', () => {
    const conflict = doc(day1(event('已订', 'time: "11:00"', 'category: food', 'flags: [needs-booking]', 'booking: {status: booked}')))
    const [w] = parse(conflict).diagnostics.filter((d) => d.message.includes('needs-booking'))
    expect(w).toMatchObject({ severity: 'warning', line: conflict.split('\n').indexOf('flags: [needs-booking]') + 1 })

    const agree = doc(day1(event('需预订', 'time: "11:00"', 'category: food', 'flags: [needs-booking]', 'booking: {status: required}')))
    expect(parse(agree).diagnostics.filter((d) => d.message.includes('needs-booking'))).toEqual([])
  })

  it('待定：标记，或时段事件（日历 App 里没有确定时刻）', () => {
    expect(isTentative(makeEvent({ id: 'e', flags: ['tentative'] }))).toBe(true)
    expect(isTentative(makeEvent({ id: 'e', timeKind: 'period', startMin: 780, endMin: 1080 }))).toBe(true)
    expect(isTentative(makeEvent({ id: 'e' }))).toBe(false)
  })
})

describe('票面', () => {
  const md = doc(
    '```trip-transports\n- what: 去程\n  transport: {mode: flight, from: 甲, to: 乙}\n```\n' +
      day1(
        event('起飞', 'time: "09:00"', 'category: flight', 'detail: 去程'),
        event('再提一次', 'time: "12:00"', 'category: flight', 'detail: 去程'),
        event('没写 detail 的航班', 'time: "15:00"', 'category: flight'),
        event('火车', 'time: "18:00"', 'category: rail'),
      ),
  )
  it('首次引用画票面；后续提及不画空票；航班没写 detail 画待填骨架；别的不画', () => {
    const trip = parse(md).trip!
    const { journeyOf } = resolveDetails(trip)
    const tickets = trip.days[0]!.events.map((e) => ticketOf(e, journeyOf.get(e.id)))
    expect(tickets[0]).toEqual(trip.journeys[0]!.transports)
    expect(tickets.slice(1)).toEqual([null, 'todo', null])
  })
})

describe('前置记录', () => {
  const trip = (body: string): Trip => parse(doc(body)).trip!
  const stays = '```trip-stays\n- what: 旅馆\n  from: "2026-10-01 16:00"\n  to: "2026-10-02 10:00"\n```\n'
  const rentals = '```trip-rentals\n- what: 车\n  from: "2026-10-01 09:00"\n  to: "2026-10-01 18:00"\n```\n'

  it('晚数按日历日，同一天的也算 1', () => {
    const t = trip(stays + rentals + day1(event('入住', 'time: "16:00"', 'category: hotel', 'detail: 旅馆'), event('取车', 'time: "09:00"', 'category: drive', 'detail: 车')))
    expect(nightsOf(t.stays[0]!)).toBe(1)
    expect(nightsOf(t.rentals[0]!)).toBe(1)
  })

  it('长途的主方式取第一段，没有交通记录按航班；方式归哪个类目', () => {
    expect(journeyMode({ transports: [] })).toBe('flight')
    expect(categoryOfMode('ferry')).toBe('ferry')
    expect(categoryOfMode('walk')).toBe('transit')
  })
})

describe('时间工具', () => {
  it('跨日的分钟拆成天数 + 当天分钟；钟点按它显示', () => {
    expect(splitMinute(1500)).toEqual({ dayOffset: 1, minute: 60 })
    expect(splitMinute(-30)).toEqual({ dayOffset: -1, minute: 1410 })
    expect(formatMinutes(1500)).toBe('01:00')
  })
  it('时刻先比日期再比分钟', () => {
    expect(compareMoment({ date: '2026-10-01', minute: 600 }, { date: '2026-10-02', minute: 0 })).toBeLessThan(0)
    expect(compareMoment({ date: '2026-10-01', minute: 600 }, { date: '2026-10-01', minute: 600 })).toBe(0)
    expect(compareMoment({ date: '2026-10-01', minute: 600 }, { date: '2026-10-01', minute: 660 })).toBeLessThan(0)
  })
  it('星期一张表（周一起）', () => {
    expect(WEEKDAY_ZH).toEqual(['一', '二', '三', '四', '五', '六', '日'])
    expect(weekdayOf('2026-10-04')).toBe('周日')
  })
  it('时长的中文说法：网页和日历导出同一个', () => {
    expect(formatDurationZh(45)).toBe('45 分钟')
    expect(formatDurationZh(120)).toBe('2 小时')
    expect(formatDurationZh(90)).toBe('1 小时 30 分钟')
  })
})
