import { describe, expect, it } from 'vitest'
import type { Day, Leg, Stay, Trip } from '@jjj/schema'
import { legsOf } from '@jjj/tripmd'
import { makeDay, makeEvent, makeLeg, makePlace, makeTrip } from '@jjj/tripmd/test-support'
import { withHomeDisplay } from './home-display.ts'

/** 家 h、酒店、两个景点 a / b。地名与日期全是合成的 */
const places = [
  makePlace({ id: 'h', category: 'home' }),
  makePlace({ id: 'hotel', category: 'hotel' }),
  makePlace({ id: 'a' }),
  makePlace({ id: 'b' }),
]

/** 酒店：10-01 入住 → 10-03 退房 */
const hotel: Stay = {
  what: '酒店',
  placeId: 'hotel',
  from: { raw: '2026-10-01 16:00', date: '2026-10-01', minute: 960 },
  to: { raw: '2026-10-03 10:00', date: '2026-10-03', minute: 600 },
}

const opening = (to: string, from = 'h'): Leg => makeLeg({ id: `open-${to}`, afterEventId: null, from, to, mode: 'flight' })
const closing = (afterEventId: string, from: string): Leg => makeLeg({ id: `close-${afterEventId}`, afterEventId, from, to: 'h', mode: 'drive' })

const day = (index: number, eventPlaces: string[], legs: Leg[]): Day =>
  makeDay({
    index,
    date: `2026-10-0${index}`,
    events: eventPlaces.map((p, i) => makeEvent({ id: `d${index}e${i}`, placeId: p })),
    legs,
  })

/** 远途：Day 1 从家飞去（当晚住酒店），Day 3 退房后开车回家（前一晚住酒店） */
const farTrip = (): Trip =>
  makeTrip({
    home: 'h',
    places,
    stays: [hotel],
    dates: { start: '2026-10-01', end: '2026-10-03' },
    days: [day(1, ['a', 'hotel'], [opening('a')]), day(2, ['a'], []), day(3, ['b'], [closing('d3e0', 'b')])],
  })

/** 一日游：没有住宿，早上从家开车出门，晚上开车回家 */
const dayTrip = (eventPlaces = ['a', 'b'], extra: Leg[] = []): Trip =>
  makeTrip({
    home: 'h',
    places,
    stays: [],
    dates: { start: '2026-10-01', end: '2026-10-01' },
    days: [day(1, eventPlaces, [opening('a'), ...extra, closing(`d1e${eventPlaces.length - 1}`, 'b')])],
  })

describe('withHomeDisplay', () => {
  it('显示：原样返回同一对象', () => {
    const t = farTrip()
    const v = withHomeDisplay(t, 'show')
    expect(v.trip).toBe(t)
    expect(v.unpinned.size).toBe(0)
  })

  it('没写 home: 的行程，隐藏也原样返回', () => {
    const t = { ...farTrip(), home: null }
    const v = withHomeDisplay(t, 'hide')
    expect(v.trip).toBe(t)
    expect(v.unpinned.size).toBe(0)
  })

  it('只藏远途：去掉离家过夜的出门段、回家段；没去掉段的那天保留原对象', () => {
    const t = farTrip()
    const v = withHomeDisplay(t, 'far')
    expect(legsOf(v.trip.days[0]!).opening).toBeUndefined()
    expect(legsOf(v.trip.days[2]!).closing).toBeUndefined()
    expect(v.trip.days[1]).toBe(t.days[1])
    expect(v.unpinned.size).toBe(0)
  })

  it('结果没变就交回同一个 trip、同一个 unpinned —— 地图按这两样决定要不要重算', () => {
    const t = dayTrip()
    const [show, far] = [withHomeDisplay(t, 'show'), withHomeDisplay(t, 'far')]
    expect(far.trip).toBe(show.trip)
    expect(far.unpinned).toBe(show.unpinned)
  })

  it('只藏远途：没住宿的一日游，家那两段照留', () => {
    const t = dayTrip()
    const v = withHomeDisplay(t, 'far')
    expect(v.trip).toBe(t)
    const { opening: o, closing: c } = legsOf(v.trip.days[0]!)
    expect([o?.from, c?.to]).toEqual(['h', 'h'])
  })

  it('隐藏：家那段全去，to_next 与事件不动，家进 unpinned', () => {
    const toNext = [
      makeLeg({ id: 'n0', afterEventId: 'd1e0', from: 'a', to: 'h' }),
      makeLeg({ id: 'n1', afterEventId: 'd1e1', from: 'h', to: 'b' }),
    ]
    const t = dayTrip(['a', 'h', 'b'], toNext)
    const v = withHomeDisplay(t, 'hide')
    const legs = legsOf(v.trip.days[0]!)
    expect(legs.opening).toBeUndefined()
    expect(legs.closing).toBeUndefined()
    expect(legs.after.size).toBe(2)
    expect(v.trip.days[0]!.events).toEqual(t.days[0]!.events)
    expect([...v.unpinned]).toEqual(['h'])
  })

  it('不改入参', () => {
    const t = farTrip()
    withHomeDisplay(t, 'hide')
    expect(t.days[0]!.legs.length).toBe(1)
    expect(t.days[2]!.legs.length).toBe(1)
  })
})
