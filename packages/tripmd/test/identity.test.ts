import { describe, expect, it } from 'vitest'
import { TripPatchOpSchema, type Trip } from '@jjj/schema'
import { applyPatch } from '../src/patch.ts'
import { parse } from '../src/parse.ts'
import { serialize } from '../src/serialize.ts'
import { placeQuery } from '../src/values.ts'
import type { Diagnostic } from '../src/diagnostics.ts'

/**
 * 身份：事件 id、地点 id 稳不稳、撞不撞，以及 applyPatch 改完之后它们和通勤段还对不对。
 * 收藏星标、日历 UID、地图的地点都按这些 id 认人 —— id 一漂，星标就静默挪到别的事件上。
 * 样例全是合成数据。
 */

const doc = (body: string, fm = ''): string => `---
id: t
title: T
destination: X
timezone: UTC
start: 2026-10-01
end: 2026-10-03
${fm}---
${body}`

const event = (title: string, ...lines: string[]): string =>
  ['### ' + title, '```trip-event', 'time: "09:00"', 'category: sight', ...lines, '```', ''].join('\n')

const day = (n: number, ...events: string[]): string => `## Day ${n} · 2026-10-0${n}\n${events.join('')}`

const lineOf = (md: string, needle: string): number => md.slice(0, md.indexOf(needle)).split('\n').length
const find = (ds: Diagnostic[], text: string): Diagnostic | undefined => ds.find((d) => d.message.includes(text))

const idOf = (trip: Trip, title: string): string => trip.days.flatMap((d) => d.events).find((e) => e.title === title)!.id
const ok = (trip: Trip, ops: unknown[]): Trip => {
  const r = applyPatch(trip, ops.map((o) => TripPatchOpSchema.parse(o)))
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  expect(r.ok).toBe(true)
  return r.trip
}

describe('事件 id', () => {
  it('在前面插一个事件，后面事件的 id 不变（曾经按位置生成，星标会挪到别的事件上）', () => {
    const before = parse(doc(day(1, event('A'), event('B'), event('C')))).trip!
    const after = parse(doc(day(1, event('A'), event('买咖啡'), event('B'), event('C')))).trip!
    for (const t of ['A', 'B', 'C']) expect(idOf(after, t), t).toBe(idOf(before, t))
  })

  it('同一天的同名事件各有各的 id', () => {
    const ids = parse(doc(day(1, event('步行'), event('步行')))).trip!.days[0]!.events.map((e) => e.id)
    expect(new Set(ids).size).toBe(2)
  })

  it('手写的 id: 原样用，serialize 写回，二次往返不变；没写的不写', () => {
    const trip = parse(doc(day(1, event('A', 'id: kiyomizu'), event('B')))).trip!
    expect(idOf(trip, 'A')).toBe('kiyomizu')
    const out = serialize(trip)
    expect(out.match(/^id: /gm)).toHaveLength(2) // frontmatter 一行 + 事件 A 一行
    expect(out).toContain('id: kiyomizu')
    expect(parse(out).trip!.days[0]!.events.map((e) => e.id)).toEqual(trip.days[0]!.events.map((e) => e.id))
  })

  it('手写的 id 写法不对是错误；全行程重复是错误，两处行号都报', () => {
    const bad = doc(day(1, event('A', 'id: 清水 寺')))
    expect(find(parse(bad).diagnostics, '`id`')).toMatchObject({ severity: 'error', line: lineOf(bad, 'id: 清水') })

    const dup = doc(day(1, event('A', 'id: x1')) + day(2, event('B', 'id: x1')))
    const e = find(parse(dup).diagnostics, '"x1"')
    expect(e).toMatchObject({ severity: 'error', line: dup.split('\n').lastIndexOf('id: x1') + 1 })
    expect(e?.message).toContain(`第 ${lineOf(dup, 'id: x1')} 行`)
  })
})

describe('applyPatch 保住已有事件的 id', () => {
  const base = (): Trip => parse(doc(day(1, event('A'), event('B')) + day(2, event('C')))).trip!

  it('改名不换 id：旧 id 写进文件成为 id:', () => {
    const trip = base()
    const r = applyPatch(trip, [{ op: 'update_event', eventId: idOf(trip, 'A'), fields: { title: '甲' } }])
    expect(r.ok).toBe(true)
    expect(idOf(r.trip, '甲')).toBe(idOf(trip, 'A'))
    expect(r.markdown).toContain(`id: ${idOf(trip, 'A')}`)
    expect(idOf(r.trip, 'B')).toBe(idOf(trip, 'B'))
  })

  it('挪到别的天不换 id', () => {
    const trip = base()
    const moved = ok(trip, [{ op: 'move_event', eventId: idOf(trip, 'B'), dayIndex: 2, afterEventId: idOf(trip, 'C') }])
    expect(idOf(moved, 'B')).toBe(idOf(trip, 'B'))
    expect(idOf(moved, 'C')).toBe(idOf(trip, 'C'))
  })

  it('删掉前面一个同名事件，后面那个同名的不换 id', () => {
    const trip = parse(doc(day(1, event('步行'), event('步行')))).trip!
    const second = trip.days[0]!.events[1]!.id
    const after = ok(trip, [{ op: 'remove_event', eventId: trip.days[0]!.events[0]!.id }])
    expect(after.days[0]!.events.map((e) => e.id)).toEqual([second])
  })

  it('改名之后再加一个叫旧名字的事件，两个不撞车', () => {
    const trip = base()
    const renamed = ok(trip, [{ op: 'update_event', eventId: idOf(trip, 'A'), fields: { title: '甲' } }])
    const added = ok(renamed, [{ op: 'add_event', dayIndex: 1, afterEventId: idOf(renamed, 'B'), event: { title: 'A', category: 'sight', timeRaw: '12:00' } }])
    const ids = added.days.flatMap((d) => d.events).map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(idOf(added, '甲')).toBe(idOf(trip, 'A'))
  })
})

describe('地点 id 不撞车', () => {
  const places = '```trip-places\n- name: 清水寺\n  en: Kiyomizu-dera\n  coord: 34.9949, 135.7850\n```\n'

  it('事件用了地点的英文名：建出来的桩不抢已声明地点的 id 和坐标，提示指向那个地点', () => {
    const md = doc(places + day(1, event('A', 'place: 清水寺'), event('B', 'place: Kiyomizu-dera')))
    const { trip, diagnostics } = parse(md)
    const ids = trip!.places.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    const a = trip!.days[0]!.events[0]!
    expect(trip!.places.find((p) => p.id === a.placeId)!.coord).toEqual([135.785, 34.9949])
    expect(find(diagnostics, '"Kiyomizu-dera"')?.hint).toContain('「清水寺」（en: Kiyomizu-dera）')
  })

  it('两个地点英文名一样：各自一个 id，并提醒', () => {
    const md = doc('```trip-places\n- name: 甲\n  en: Same Place\n  coord: 35.0, 135.7\n- name: 乙\n  en: same-place\n  coord: 35.1, 135.8\n```\n' + day(1, event('A', 'place: 甲'), event('B', 'place: 乙')))
    const { trip, diagnostics } = parse(md)
    expect(new Set(trip!.places.map((p) => p.id)).size).toBe(2)
    expect(find(diagnostics, '英文名')).toMatchObject({ severity: 'warning', line: lineOf(md, 'en: same-place') })
  })

  it('applyPatch 给事件写了一个英文名撞车的新地点，也不撞', () => {
    const trip = parse(doc(places + day(1, event('A', 'place: 清水寺'), event('B')))).trip!
    const r = applyPatch(trip, [{ op: 'update_event', eventId: idOf(trip, 'B'), fields: { placeName: 'Kiyomizu-dera' } }])
    const ids = r.trip.places.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    const a = r.trip.days[0]!.events[0]!
    expect(r.trip.places.find((p) => p.id === a.placeId)!.coord).not.toBeNull()
  })
})

describe('地点搜索名', () => {
  it('有英文名用英文名，没有就用名字', () => {
    expect(placeQuery({ name: '清水寺', nameEn: 'Kiyomizu-dera' })).toBe('Kiyomizu-dera')
    expect(placeQuery({ name: '清水寺' })).toBe('清水寺')
  })
})

describe('applyPatch 改完事件，通勤段不挂错地方', () => {
  // 住处 → A（开场通勤）→ B → C
  const md = doc(
    '```trip-stays\n- what: 旅馆\n  from: 2026-10-01\n  to: 2026-10-03\n```\n' +
      day(1, event('入住', 'detail: 旅馆')) +
      '## Day 2 · 2026-10-02\n```trip-day\nfrom_stay: {mode: bus, minutes: 15, label: 公交上山}\n```\n' +
      event('A', 'to_next: {mode: walk, minutes: 5, label: 下坡}') +
      event('B', 'to_next: {mode: rail, minutes: 80, label: 特急}') +
      event('C'),
  )
  const labels = (t: Trip): (string | undefined)[] => t.days[1]!.legs.map((l) => l.label)

  it('删掉当天第一个事件：开场通勤一起删，不接到下一个事件上', () => {
    const trip = parse(md).trip!
    const after = ok(trip, [{ op: 'remove_event', eventId: idOf(trip, 'A') }])
    expect(labels(after)).toEqual(['特急'])
  })

  it('在 B 后面插一个事件：B 原来的 to_next 删掉，不变成「坐 80 分钟特急到新事件」', () => {
    const trip = parse(md).trip!
    const after = ok(trip, [{ op: 'add_event', dayIndex: 2, afterEventId: idOf(trip, 'B'), event: { title: '早饭', category: 'food', timeRaw: '12:00' } }])
    expect(labels(after)).toEqual(['公交上山', '下坡'])
  })

  it('插到当天最前：开场通勤删掉', () => {
    const trip = parse(md).trip!
    const after = ok(trip, [{ op: 'add_event', dayIndex: 2, afterEventId: null, event: { title: '早饭', category: 'food', timeRaw: '08:00' } }])
    expect(labels(after)).toEqual(['下坡', '特急'])
  })

  it('把 B 挪走：进出 B 的两段都删', () => {
    const trip = parse(md).trip!
    const after = ok(trip, [{ op: 'move_event', eventId: idOf(trip, 'B'), dayIndex: 1, afterEventId: idOf(trip, '入住') }])
    expect(labels(after)).toEqual(['公交上山'])
  })
})

describe('set_transports 不清掉作者写的 hide', () => {
  const md = doc(
    '```trip-transports\n- what: 去程\n  transport:\n    - {traveler: 我, mode: flight, from: 甲, to: 乙, hide: from}\n    - {traveler: 她, mode: flight, from: 丙, to: 乙}\n```\n' +
      day(1, event('抵达', 'detail: 去程')),
  )

  it('操作里没写 hide 就沿用原值，按 traveler 对上（顺序换了也对）', () => {
    const trip = parse(md).trip!
    const after = ok(trip, [{
      op: 'set_transports',
      eventId: idOf(trip, '抵达'),
      transports: [
        { traveler: '她', mode: 'flight', from: '丙', to: '乙', seat: '2A' },
        { traveler: '我', mode: 'flight', from: '甲', to: '乙', seat: '1A' },
      ],
    }])
    const byWho = new Map(after.journeys[0]!.transports.map((t) => [t.traveler, t]))
    expect(byWho.get('我')).toMatchObject({ seat: '1A', hide: ['from'] })
    expect(byWho.get('她')).toMatchObject({ seat: '2A', hide: [] })
  })

  it('明写 hide: [] 是作者要清掉，照办', () => {
    const trip = parse(md).trip!
    const after = ok(trip, [{
      op: 'set_transports',
      eventId: idOf(trip, '抵达'),
      transports: [{ traveler: '我', mode: 'flight', from: '甲', to: '乙', hide: [] }],
    }])
    expect(after.journeys[0]!.transports[0]!.hide).toEqual([])
  })
})
