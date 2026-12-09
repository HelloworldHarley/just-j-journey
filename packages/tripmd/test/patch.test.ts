import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Trip } from '@jjj/schema'
import { applyPatch } from '../src/patch.ts'
import { SHOWCASE_ID } from '../src/manifest.ts'
import { parse } from '../src/parse.ts'
import { resolveDetails } from '../src/resolve.ts'
import { makeTransport } from './support/index.ts'

/**
 * TripPatch 阀门测试。
 * 五种 op 都要过：前两种是当前 UI 用的，后三种是增删移与 agent 的预留接口。
 */

// 吃示范行程 showcase-seattle-2026-10（真行程抹除后的公开版副本）：真行程住在数据仓库里，工具仓库没有它，
// 而 patch 只动事件 —— 抹除不碰事件，所以锚点（抵达航班 / 午餐）在两份里一样
const md = readFileSync(join(__dirname, '../../../apps/web/public/data', SHOWCASE_ID, 'plan.md'), 'utf8')

let trip: Trip
beforeEach(() => {
  trip = parse(md).trip!
})

const day1 = () => trip.days[0]!
const arrival = () => day1().events.find((e) => e.category === 'flight')!
const meal = () => day1().events.find((e) => e.title.includes('午餐'))!

describe('set_transports', () => {
  it('填入多人换乘段并出现在写回文本里', () => {
    const r = applyPatch(trip, [
      {
        op: 'set_transports',
        eventId: arrival().id,
        transports: [
          makeTransport({
            traveler: '她',
            carrier: '达美',
            number: 'DL281',
            from: 'CAN T1',
            to: 'SEA',
            depTime: '10:15',
            arrTime: '13:11',
            durationMin: 715,
            baggage: '2 件 23kg',
            stops: [{ airport: 'TPE', legMin: null, waitMin: 130 }],
          }),
          makeTransport({ traveler: '我', from: 'BOS', to: 'SEA' }),
        ],
      },
    ])
    expect(r.ok).toBe(true)
    const flight = r.trip.days[0]!.events.find((e) => e.category === 'flight')!
    const ts = resolveDetails(r.trip).journeyOf.get(flight.id)!.transports
    expect(ts).toHaveLength(2)
    expect(ts[0]!.number).toBe('DL281')
    expect(ts[0]!.durationMin).toBe(715)
    expect(ts[0]!.stops).toMatchObject([{ airport: 'TPE', waitMin: 130, legMin: null }])
    expect(ts[1]!.traveler).toBe('我')
    expect(r.markdown).toContain('number: DL281')
    expect(r.markdown).toContain('duration: "11h55m"')
    // 写回文本再导入，深等 —— 编辑结果与文件真相一致
    expect(parse(r.markdown!).trip).toEqual(r.trip)
  })

  it('非 flight 类别的事件也可以挂换乘段（火车抵达等）', () => {
    const r = applyPatch(trip, [
      {
        op: 'set_transports',
        eventId: meal().id,
        transports: [
          makeTransport({ mode: 'rail', carrier: 'Amtrak', number: 'Cascades 504' }),
        ],
      },
    ])
    expect(r.ok).toBe(true)
    expect(r.markdown).toContain('mode: rail')
  })
})

describe('update_event', () => {
  it('改餐厅：标题+地点一起换，id 不变（收藏不丢）', () => {
    const before = meal()
    const r = applyPatch(trip, [
      {
        op: 'update_event',
        eventId: before.id,
        fields: { title: '晚餐 · Ivar’s', placeName: "Ivar's Acres of Clams" },
      },
    ])
    expect(r.ok).toBe(true)
    const after = r.trip.days[0]!.events.find((e) => e.id === before.id)
    expect(after?.title).toContain('Ivar')
    // 新地点自动建档
    expect(r.trip.places.some((p) => p.name === "Ivar's Acres of Clams")).toBe(true)
  })

  it('非法时间被阀门拦下，返回带行号诊断', () => {
    const r = applyPatch(trip, [
      { op: 'update_event', eventId: meal().id, fields: { timeRaw: '下午三点半' } },
    ])
    expect(r.ok).toBe(false)
    expect(r.trip).toBe(trip)
    const err = r.diagnostics.find((d) => d.severity === 'error')
    expect(err?.message).toContain('`time` 写的是 "下午三点半"')
    expect(err?.line).toBeGreaterThan(0) // 行号指向 serialize 产物中的位置
  })

  it('清除费用', () => {
    const withCost = day1().events.find((e) => e.cost)!
    const r = applyPatch(trip, [
      { op: 'update_event', eventId: withCost.id, fields: { costRaw: null } },
    ])
    expect(r.ok).toBe(true)
    expect(r.trip.days[0]!.events.find((e) => e.id === withCost.id)?.cost).toBeUndefined()
  })
})

describe('预留接口：add / remove / move', () => {
  it('add_event 插入指定位置并由 re-parse 分配 id', () => {
    const anchor = arrival()
    const r = applyPatch(trip, [
      {
        op: 'add_event',
        dayIndex: 1,
        afterEventId: anchor.id,
        event: { title: '机场买咖啡', category: 'cafe', timeRaw: '15:00', flags: [], summary: '' },
      },
    ])
    expect(r.ok).toBe(true)
    const events = r.trip.days[0]!.events
    const i = events.findIndex((e) => e.title === '机场买咖啡')
    expect(i).toBe(events.findIndex((e) => e.category === 'flight') + 1)
    expect(events[i]!.id).not.toBe('pending')
  })

  it('remove_event 删事件并带走它的通勤段', () => {
    const victim = day1().events[2]!
    const legCountBefore = day1().legs.length
    const r = applyPatch(trip, [{ op: 'remove_event', eventId: victim.id }])
    expect(r.ok).toBe(true)
    expect(r.trip.days[0]!.events.some((e) => e.title === victim.title)).toBe(false)
    expect(r.trip.days[0]!.legs.length).toBeLessThan(legCountBefore)
  })

  it('move_event 跨天移动', () => {
    const victim = meal()
    const r = applyPatch(trip, [
      { op: 'move_event', eventId: victim.id, dayIndex: 2, afterEventId: null },
    ])
    expect(r.ok).toBe(true)
    expect(r.trip.days[0]!.events.some((e) => e.title === victim.title)).toBe(false)
    expect(r.trip.days[1]!.events[0]!.title).toBe(victim.title)
  })

  it('找不到事件 → 整批拒绝（原子性）', () => {
    const r = applyPatch(trip, [
      { op: 'update_event', eventId: meal().id, fields: { title: '改了' } },
      { op: 'remove_event', eventId: 'no-such-id' },
    ])
    expect(r.ok).toBe(false)
    expect(r.trip).toBe(trip) // 第一条也没生效
  })
})

describe('全仓审查（2026-12）', () => {
  // 一段往返写成一条：去程藏出发端、返程藏到达端。合成数据
  const HIDDEN = [
    '---', 'id: t', 'title: T', 'destination: X', 'timezone: UTC', 'start: 2026-11-20', 'end: 2026-11-20', '---', '',
    '## 长途', '', '```trip-transports', '- what: 往返', '  transports:',
    '    - {mode: flight, number: AA1, from: 甲, to: 乙, hide: from, dep_time: "08:00", arr_time: "11:00"}',
    '    - {mode: flight, number: AA2, from: 乙, to: 甲, hide: to, dep_time: "18:00", arr_time: "21:00"}',
    '```', '', '## Day 1 · 2026-11-20', '', '### 出发', '', '```trip-event', 'time: "08:00"', 'category: flight', 'detail: 往返', '```', '',
  ].join('\n')
  const hidden = parse(HIDDEN).trip!
  const event = hidden.days[0]!.events[0]!.id
  const [go, back] = hidden.journeys[0]!.transports as [Trip['journeys'][number]['transports'][number], Trip['journeys'][number]['transports'][number]]
  const unhidden = (t: typeof go) => ({ ...t, hide: undefined })

  it('set_transports 没回传 hide：按是不是同一条交通沿用，调换顺序也跟着各自的交通走', () => {
    const r = applyPatch(hidden, [{ op: 'set_transports', eventId: event, transports: [unhidden({ ...back, seat: '1A' }), unhidden(go)] }])
    expect(r.ok).toBe(true)
    expect(r.trip.journeys[0]!.transports.map((t) => [t.number, t.hide])).toEqual([['AA2', ['to']], ['AA1', ['from']]])
  })

  it('set_transports 没回传 hide、又对不上原来任何一条：拒绝，要求写明 —— 不能把藏起的那一端挪到别的交通上', () => {
    const r = applyPatch(hidden, [{ op: 'set_transports', eventId: event, transports: [unhidden({ ...back, number: 'BB9', from: '丙' })] }])
    expect(r.ok).toBe(false)
    expect(r.diagnostics[0]!.message).toContain('写明 hide')
  })

  it('文字改不了结构：标题里的换行、正文里 # 开头的行会被读成新的事件 —— 整批拒绝', () => {
    const block = '```trip-event\ntime: "13:00"\ncategory: food\n```'
    // 标题后面紧跟着它自己的块，所以夹带的是「块 + 新标题」；正文在块后面，夹带的是「新标题 + 块」
    for (const fields of [{ title: `午餐\n${block}\n### 偷渡` }, { summary: `好吃\n\n### 偷渡\n${block}` }]) {
      const r = applyPatch(trip, [{ op: 'update_event', eventId: meal().id, fields }])
      expect(r.ok, JSON.stringify(fields)).toBe(false)
      expect(r.diagnostics[0]!.message, JSON.stringify(fields)).toContain('结构')
    }
  })
})
