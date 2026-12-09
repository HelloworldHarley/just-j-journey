import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from '../src/parse.ts'
import { summarize } from '../src/summary.ts'
import { serialize } from '../src/serialize.ts'
import { applyPatch } from '../src/patch.ts'
import { resolveDetails } from '../src/resolve.ts'
import { DEFAULT_MINUTE, parseLatLng } from '../src/values.ts'

/**
 * 静默错误的回归测试。
 *
 * 这里每一条都对应一个**真实发生过、而且不报错**的缺陷 —— 解析照常通过、
 * 界面照常渲染，只是数字或语义悄悄错了。正因为不吭声，只能靠测试钉住。
 */

const wrap = (body: string): string => `---
id: t
title: T
destination: X
timezone: UTC
start: 2026-10-01
end: 2026-10-02
---
${body}`

const event = (title: string, time: string, extra = ''): string =>
  ['### ' + title, '```trip-event', `time: ${time}`, 'category: sight', extra, '```', ''].join('\n')

describe('坐标方向字母', () => {
  it('N/S/E/W 决定正负，不能只当噪声剥掉', () => {
    // 曾经：字母被丢弃 → 西经变东经，西雅图被画到中国境内，
    // 而且整份文件一致地错时坐标离群检测也抓不到
    expect(parseLatLng('47.6062°N, 122.3321°W')).toEqual([47.6062, -122.3321])
    expect(parseLatLng('33.8688°S, 151.2093°E')).toEqual([-33.8688, 151.2093])
  })

  it('原有的负号写法不受影响', () => {
    expect(parseLatLng('47.6062, -122.3321')).toEqual([47.6062, -122.3321])
    expect(parseLatLng([47.6062, -122.3321])).toEqual([47.6062, -122.3321])
    expect(parseLatLng({ lat: 47.6062, lng: -122.3321 })).toEqual([47.6062, -122.3321])
  })
})

describe('乱序书写的天', () => {
  // Day 2 故意写在 Day 1 前面（按天号取色的回归在 web 的 map-scene.test 里 —— 颜色是展示，不在数据模型上）
  const outOfOrder = wrap(
    `## Day 2 · 2026-10-02\n${event('B', '"10:00"')}## Day 1 · 2026-10-01\n${event('A', '"10:00"')}`,
  )

  it('乱序书写时仍然语义幂等', () => {
    // serialize 总按日期排序输出 —— 任何按书写顺序派生的东西往返一次就变了；
    // roundtrip 测试的 fixture 恰好都是顺序书写，测不到这个 case
    const once = parse(outOfOrder).trip
    expect(once).not.toBeNull()
    expect(parse(serialize(once!)).trip).toEqual(once)
  })
})

describe('transport.stops 的宽容度', () => {
  const journeyMd = (transport: string): string =>
    wrap(
      `## 长途\n\`\`\`trip-transports\n- what: 去程\n  ${transport}\n\`\`\`\n` +
        '## Day 1 · 2026-10-01\n' +
        ['### 航班', '```trip-event', 'time: "09:00"', 'category: flight', 'detail: 去程', '```', ''].join('\n'),
    )

  it('单个中转写成 map 而非列表也能解析', () => {
    // 曾经：非数组直接丢成 []，整个中转段静默消失且零诊断；
    // 而 transport 字段本身是支持「单对象或列表」的，宽容度不一致
    const trip = parse(
      journeyMd('transport: {mode: flight, from: A, to: B, stops: {airport: SEA, wait: 2h}}'),
    ).trip!
    expect(trip.journeys[0]!.transports[0]!.stops).toMatchObject([{ airport: 'SEA', waitMin: 120 }])
  })
})

describe('booking.status 拼错必须报错', () => {
  it('不能静默兜底成 required —— 那会把「已订」读成「待订」', () => {
    const md = wrap(`## Day 1 · 2026-10-01\n${event('X', '"09:00"', 'booking: {status: bookd}')}`)
    const { trip, diagnostics } = parse(md)
    expect(trip).toBeNull()
    const err = diagnostics.find((d) => d.severity === 'error')
    expect(err?.message).toContain('`status` 写的是 "bookd"')
    expect(err?.hint).toContain('booked') // 给出「是否想写」建议
  })

  it('合法值照常通过', () => {
    const md = wrap(`## Day 1 · 2026-10-01\n${event('X', '"09:00"', 'booking: {status: booked}')}`)
    expect(parse(md).trip?.days[0]?.events[0]?.booking?.status).toBe('booked')
  })
})

describe('时段重叠检查', () => {
  it('没有 to_next 的两个事件撞车时要出诊断', () => {
    // 曾经：余量检查只在有通勤段时触发，前端又把负空档钳成 0，
    // 于是「10:00–12:00」后面跟「11:00–13:00」全链路无人吭声
    const md = wrap(
      `## Day 1 · 2026-10-01\n${event('A', '10:00-12:00')}${event('B', '11:00-13:00')}`,
    )
    const warn = parse(md).diagnostics.find((d) => d.message.includes('时段重叠'))
    expect(warn).toBeDefined()
    expect(warn?.hint).toContain('60 分钟')
  })

  it('有 to_next 时交给余量检查，不重复报', () => {
    const md = wrap(
      '## Day 1 · 2026-10-01\n' +
        event('A', '10:00-12:00', 'to_next: {mode: walk, minutes: 10}') +
        event('B', '11:00-13:00'),
    )
    const diags = parse(md).diagnostics.filter((d) => d.message.includes('时段重叠'))
    expect(diags).toHaveLength(0)
  })

  it('模糊时段不参与重叠判定 —— 名义窗口不是排定时刻', () => {
    const md = wrap(`## Day 1 · 2026-10-01\n${event('A', 'afternoon')}${event('B', '14:00-15:00')}`)
    const diags = parse(md).diagnostics.filter((d) => d.message.includes('时段重叠'))
    expect(diags).toHaveLength(0)
  })
})

describe('删除/移动事件时的通勤段', () => {
  const threeEvents = wrap(
    '## Day 1 · 2026-10-01\n' +
      event('A', '09:00-10:00', 'to_next: {mode: walk, minutes: 5, label: A到B}') +
      event('B', '10:05-11:00', 'to_next: {mode: rail, minutes: 60, label: B到C}') +
      event('C', '12:00-13:00'),
  )

  it('删中间事件时前后两段通勤都要删掉', () => {
    // 曾经：只删被删事件自己的 leg，前一段静默改指到新后继却仍带原时长 ——
    // 「A 步行 5 分到 B」会变成「A 步行 5 分到 C」，而实际 A→C 要坐车 60 分
    const trip = parse(threeEvents).trip!
    const b = trip.days[0]!.events[1]!
    const r = applyPatch(trip, [{ op: 'remove_event', eventId: b.id }])
    expect(r.ok).toBe(true)
    expect(r.trip.days[0]!.legs).toEqual([])
    expect(r.markdown).not.toContain('A到B')
  })

  it('移动事件同理', () => {
    const trip = parse(threeEvents).trip!
    const b = trip.days[0]!.events[1]!
    const c = trip.days[0]!.events[2]!
    const r = applyPatch(trip, [
      { op: 'move_event', eventId: b.id, dayIndex: 1, afterEventId: c.id },
    ])
    expect(r.ok).toBe(true)
    expect(r.trip.days[0]!.legs).toEqual([])
  })

  it('删末尾事件不误伤更前面的通勤段', () => {
    const trip = parse(threeEvents).trip!
    const c = trip.days[0]!.events[2]!
    const r = applyPatch(trip, [{ op: 'remove_event', eventId: c.id }])
    expect(r.ok).toBe(true)
    // A→B 那段与被删的 C 无关，必须留下
    expect(r.trip.days[0]!.legs.map((l) => l.label)).toEqual(['A到B'])
  })
})

describe('住宿是一等区间，不靠名字合并', () => {
  const md = `---
id: t
title: T
destination: X
timezone: UTC
start: 2026-10-01
end: 2026-10-05
---

## 住宿

\`\`\`trip-stays
- what: Astra Hotel
  from: "2026-10-01 16:00"
  to: "2026-10-02 09:45"
- what: 山里木屋
  from: "2026-10-02 20:30"
  to: "2026-10-03 07:15"
- what: astra hotel
  from: "2026-10-03 18:00"
  to: "2026-10-05"
\`\`\`

## Day 1 · 2026-10-01
${event('入住', '"16:00"')}`

  it('先住 A、去别处、再回 A 产出三段独立区间', () => {
    // 曾经：区间靠「连续几天 lodging 名字相等」合并出来，
    // 大小写一漂就断成两截，续住那晚的信息直接从界面消失（code review F3）
    const stays = parse(md).trip!.stays
    expect(stays.map((s) => s.what)).toEqual(['Astra Hotel', '山里木屋', 'astra hotel'])
  })

  it('只写日期时按保底时刻算，但写回仍是日期，往返不长出时刻', () => {
    const once = parse(md).trip!
    const last = once.stays[2]!
    expect(last.to.minute).toBe(DEFAULT_MINUTE.checkOut)
    expect(last.to.raw).toBe('2026-10-05')

    const md2 = serialize(once)
    expect(md2).toContain('to: "2026-10-05"')
    expect(md2).not.toContain('to: "2026-10-05 10:00"')
    expect(parse(md2).trip).toEqual(once)
  })

  it('两端都有确定时刻 —— 区间带永远知道画到哪', () => {
    for (const st of parse(md).trip!.stays) {
      expect(Number.isInteger(st.from.minute)).toBe(true)
      expect(Number.isInteger(st.to.minute)).toBe(true)
    }
  })
})

describe('每天从住处出发', () => {
  /** 住 Astra 到 10-03 早上；Day 2 早上从酒店走去派克市场 */
  const base = (day2: string): string => `---
id: t
title: T
destination: X
timezone: UTC
start: 2026-10-01
end: 2026-10-02
---

## 住宿

\`\`\`trip-stays
- what: Astra Hotel
  from: "2026-10-01 16:00"
  to: "2026-10-03 09:45"
\`\`\`

## 地点表

\`\`\`trip-places
- name: Astra Hotel
  coord: 47.6211, -122.3368
  category: hotel
- name: 派克市场
  coord: 47.6097, -122.3422
  category: food
\`\`\`

## Day 1 · 2026-10-01
${event('入住', '"16:00"', 'place: Astra Hotel\ndetail: Astra Hotel')}
## Day 2 · 2026-10-02
${day2}`

  const declared = base(
    ['```trip-day', 'from_stay: {mode: walk, minutes: 20, label: 顺 Denny Way 下坡}', '```', '']
      .join('\n') + event('派克市场', '08:45–11:10', 'place: 派克市场'),
  )

  it('开场段挂在天上而不是事件后，起点自动认领当晚住处', () => {
    const { trip, diagnostics } = parse(declared)
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const d2 = trip!.days.find((d) => d.index === 2)!
    expect(d2.legs).toHaveLength(1)
    const leg = d2.legs[0]!
    expect(leg.afterEventId).toBeNull()
    expect(leg.from).toBe(trip!.places.find((p) => p.name === 'Astra Hotel')!.id)
    expect(leg.to).toBe(d2.events[0]!.placeId)
    expect(leg.durationMin).toBe(20)
    expect(leg.mode).toBe('walk')
  })

  it('写回 trip-day 块，往返幂等', () => {
    const once = parse(declared).trip!
    const md = serialize(once)
    expect(md).toContain('from_stay: {mode: walk, minutes: 20, label: 顺 Denny Way 下坡}')
    const twice = parse(md).trip!
    expect(twice.days[1]!.legs).toEqual(once.days[1]!.legs)
  })

  it('该有却没写 → 警告，不静默漏掉半天的路', () => {
    const { diagnostics } = parse(base(event('派克市场', '08:45–11:10', 'place: 派克市场')))
    const warn = diagnostics.find((d) => d.message.includes('这段路没有交代'))
    expect(warn?.severity).toBe('warning')
    expect(warn?.hint).toContain('from_stay')
  })

  it('第一个事件就在住处时不警告 —— 那天本来就从住处开始', () => {
    const { diagnostics } = parse(base(event('早餐 + 退房', '09:00–09:45', 'place: Astra Hotel')))
    expect(diagnostics.filter((d) => d.message.includes('这段路没有交代'))).toEqual([])
  })

  it('落地当天不警告 —— 入住当天早上你还没到', () => {
    const { diagnostics } = parse(base(event('派克市场', '08:45–11:10', 'place: 派克市场')))
    expect(diagnostics.filter((d) => d.message.startsWith('Day 1'))).toEqual([])
  })

  it('第一个事件就在住处却写了 from_stay → 报错，这段路不存在', () => {
    const md = base(
      ['```trip-day', 'from_stay: {mode: walk, minutes: 5}', '```', ''].join('\n') +
        event('早餐 + 退房', '09:00–09:45', 'place: Astra Hotel'),
    )
    const err = parse(md).diagnostics.find((d) => d.severity === 'error')
    expect(err?.message).toContain('就在住处')
  })

  it('当天没有住宿区间覆盖却写了 from_stay → 报错', () => {
    const md = `---
id: t
title: T
destination: X
timezone: UTC
start: 2026-10-01
end: 2026-10-01
---

## Day 1 · 2026-10-01

\`\`\`trip-day
from_stay: {mode: walk, minutes: 20}
\`\`\`
${event('派克市场', '08:45–11:10')}`
    const err = parse(md).diagnostics.find((d) => d.severity === 'error')
    expect(err?.message).toContain('没有住宿区间覆盖')
  })

  it('删掉当天第一个事件后，开场段一起删，并提醒补上', () => {
    // 曾经：开场段留下来、自动接到新的首站 —— 时长和说明讲的还是去旧首站的那条路（「步行 20 分钟」其实要坐车）。
    // 宁可空着让解析器提醒作者补，也不留一条看起来合理的错数据（与 to_next 同一条规矩，见 patch.ts 的 dropLegsAround）
    const md = base(
      ['```trip-day', 'from_stay: {mode: walk, minutes: 20}', '```', ''].join('\n') +
        event('派克市场', '08:45–11:10', 'place: 派克市场') +
        event('别处', '12:00–13:00'),
    )
    const trip = parse(md).trip!
    const first = trip.days[1]!.events[0]!
    const r = applyPatch(trip, [{ op: 'remove_event', eventId: first.id }])
    expect(r.ok).toBe(true)
    expect(r.trip.days[1]!.legs).toEqual([])
    expect(r.diagnostics.some((d) => d.message.includes('这段路没有交代'))).toBe(true)
  })

  it('mode 拼错的诊断与 to_next 同一套', () => {
    const md = base(
      ['```trip-day', 'from_stay: {mode: wlak, minutes: 20}', '```', ''].join('\n') +
        event('派克市场', '08:45–11:10', 'place: 派克市场'),
    )
    const err = parse(md).diagnostics.find((d) => d.severity === 'error')
    expect(err?.message).toContain('from_stay：`mode` 写的是 "wlak"')
    expect(err?.hint).toContain('walk')
  })
})

describe('相邻事件换了地点要交代怎么走', () => {
  // 曾经：漏写 to_next 时两张卡之间什么都不画，地图上那段路也没有 —— 解析照常通过，没人提醒
  const day = (...events: string[]): string =>
    wrap(
      '## 地点表\n```trip-places\n- name: 甲馆\n  category: sight\n- name: 乙馆\n  category: sight\n```\n' +
        '## Day 1 · 2026-10-01\n' +
        events.join(''),
    )
  const missingLeg = (md: string) => parse(md).diagnostics.filter((d) => d.message.includes('不在同一个地方'))

  it('两地不同、前一个没写 to_next → 一条警告，挂在前一个事件的标题行', () => {
    const md = day(event('看甲', '"10:00"', 'place: 甲馆'), event('看乙', '"14:00"', 'place: 乙馆'))
    const warns = missingLeg(md)
    expect(warns).toHaveLength(1)
    expect(warns[0]).toMatchObject({
      severity: 'warning',
      line: md.split('\n').indexOf('### 看甲') + 1,
      message: 'Day 1：「看甲」和「看乙」不在同一个地方，中间这段路没有交代',
    })
    expect(warns[0]!.hint).toContain('`to_next: {mode: walk, minutes: 10}`')
  })

  it('同一个地点 → 不警告', () => {
    const md = day(event('看甲', '"10:00"', 'place: 甲馆'), event('甲馆午饭', '"12:00"', 'place: 甲馆'))
    expect(missingLeg(md)).toHaveLength(0)
  })

  it('有一个没写地点 → 不警告（不知道在哪，无从判断）', () => {
    const md = day(event('看甲', '"10:00"', 'place: 甲馆'), event('自由活动', '"14:00"'))
    expect(missingLeg(md)).toHaveLength(0)
  })

  it('to_next 的 mode 写错 → 只报 mode 那条错，不再叠这条警告', () => {
    const md = day(
      event('看甲', '"10:00"', 'place: 甲馆\nto_next: {mode: teleport, minutes: 10}'),
      event('看乙', '"14:00"', 'place: 乙馆'),
    )
    expect(missingLeg(md)).toHaveLength(0)
    expect(parse(md).diagnostics.some((d) => d.severity === 'error' && d.message.includes('teleport'))).toBe(true)
  })

  it('写了 to_next → 不警告', () => {
    const md = day(
      event('看甲', '"10:00"', 'place: 甲馆\nto_next: {mode: walk, minutes: 10}'),
      event('看乙', '"14:00"', 'place: 乙馆'),
    )
    expect(missingLeg(md)).toHaveLength(0)
  })
})

describe('旧写法不静默丢数据', () => {
  it('事件上的 `stay:` 与天上的 `lodging:` 都报错', () => {
    // 迁移到 trip-stays 之后，这两个键不再被读取。
    // 不报错的话，作者的平台/星级/停车信息会无声消失
    const md = wrap(
      `## Day 1 · 2026-10-01\n\`\`\`trip-day\nlodging: Astra Hotel\n\`\`\`\n` +
        event('入住', '"16:00"', 'stay: {platform: 万豪, stars: 4}'),
    )
    const errors = parse(md).diagnostics.filter((d) => d.severity === 'error')
    expect(errors.map((d) => d.message)).toEqual([
      '`trip-day` 的 `lodging` 已不再使用',
      '`stay:` 已不再写在事件上',
    ])
  })
})

describe('构成条不被全天事件淹没', () => {
  it('allday 事件不计入 dayComposition 的分钟数与跨度', () => {
    // 曾经：一张周游券（allday，名义窗口 00:00–24:00）按 1440 分钟计入，
    // 独占构成条的八九成，密度条几乎全灰 —— 同一次改动里 daySpan 修了
    // 这个陷阱，dayComposition 却漏了，两个「同一件事」的口径分了叉
    const md = wrap(
      `## Day 1 · 2026-10-01\n### 周游券\n\`\`\`trip-event\ntime: allday\ncategory: logistics\n\`\`\`\n` +
        event('公园', '10:00–12:00'),
    )
    const shape = summarize(parse(md).trip!).dayShape[0]!
    expect(shape.other).toBe(0) // 周游券是 logistics（other 组），被排除后归零
    expect(shape.play).toBe(120)
    expect(shape.span).toBe(120)
  })
})

describe('trip-stays 不静默吞错', () => {
  const stays = (block: string): string =>
    wrap(`## 住宿\n\`\`\`trip-stays\n${block}\n\`\`\`\n## Day 1 · 2026-10-01\n${event('入住', '"16:00"')}`)

  it('漏写 what: 的裸字符串项报错，不是整条消失', () => {
    // 曾经：`- Astra Hotel` 被 asRecord 判 null 后静默跳过 → stays: []、零诊断
    const r = parse(stays('- Astra Hotel'))
    expect(r.diagnostics.some((d) => d.severity === 'error' && d.message.includes('不是键值对'))).toBe(true)
  })

  it('字段名拼错给出警告与建议，不是渲染「待填」骗人', () => {
    const r = parse(stays('- what: Astra\n  from: "2026-10-01 16:00"\n  to: "2026-10-02 10:00"\n  platfrom: 万豪'))
    const w = r.diagnostics.find((d) => d.message.includes('platfrom'))
    expect(w?.severity).toBe('warning')
    expect(w?.hint).toContain('platform')
  })

  it('stars 写歪只丢字段并警告，不让整趟行程解析失败', () => {
    // 曾经：stars: 0 → zod 裸英文报错、trip = null，整页打不开
    const r = parse(stays('- what: Astra\n  from: "2026-10-01 16:00"\n  to: "2026-10-02 10:00"\n  stars: 4.5'))
    expect(r.trip).not.toBeNull()
    expect(r.trip!.stays[0]!.stars).toBeUndefined()
    expect(r.diagnostics.some((d) => d.severity === 'warning' && d.message.includes('stars'))).toBe(true)
  })
})

describe('前置声明与 detail 引用', () => {
  const journeys = (block: string, evDetail: string): string =>
    wrap(
      `## 长途\n\`\`\`trip-transports\n${block}\n\`\`\`\n## Day 1 · 2026-10-01\n` +
        `### 抵达\n\`\`\`trip-event\ntime: "13:11"\ncategory: flight\ndetail: ${evDetail}\n\`\`\`\n`,
    )
  const GOOD = '- what: 去程\n  cost: $842\n  transport: {mode: flight, from: CAN, to: SEA, arr_time: "13:11"}'

  it('detail 引用让首个引用事件长出票面，detailRef 记住名字', () => {
    const trip = parse(journeys(GOOD, '去程')).trip!
    const ev = trip.days[0]!.events[0]!
    const ticket = resolveDetails(trip).journeyOf.get(ev.id)!.transports
    expect(ticket).toHaveLength(1)
    expect(ticket[0]!.from).toBe('CAN')
    expect(ev.detailRef).toBe('去程')
    expect(trip.journeys[0]!.cost?.amount).toBe(842)
  })

  it('写回的是 detail: 名字而非内联明细，且往返幂等', () => {
    const once = parse(journeys(GOOD, '去程')).trip!
    const md2 = serialize(once)
    const daysPart = md2.slice(md2.indexOf('## Day 1'))
    expect(daysPart).toContain('detail: 去程')
    expect(daysPart).not.toContain('transport:')
    expect(parse(md2).trip).toEqual(once)
  })

  it('票面只长在首次引用上（按日期序）—— 之后的引用是简单提及', () => {
    // Day 2 故意写在 Day 1 前面：首次引用按日期而非书写顺序判定，
    // 否则乱序书写的文件往返一次后首卡会换人，破坏语义幂等
    const md = wrap(
      `## 长途\n\`\`\`trip-transports\n${GOOD}\n\`\`\`\n` +
        `## Day 2 · 2026-10-02\n### 再提\n\`\`\`trip-event\ntime: "10:00"\ncategory: flight\ndetail: 去程\n\`\`\`\n` +
        `## Day 1 · 2026-10-01\n### 抵达\n\`\`\`trip-event\ntime: "13:11"\ncategory: flight\ndetail: 去程\n\`\`\`\n`,
    )
    const once = parse(md).trip!
    const [d1, d2] = once.days
    const { journeyOf } = resolveDetails(once)
    expect(journeyOf.has(d1!.events[0]!.id)).toBe(true)
    expect(journeyOf.has(d2!.events[0]!.id)).toBe(false)
    expect(parse(serialize(once)).trip).toEqual(once)
  })

  it('引用不存在的名字报错并给建议，不静默丢时间轴', () => {
    const r = parse(journeys(GOOD, '去呈'))
    const err = r.diagnostics.find((d) => d.severity === 'error' && d.message.includes('去呈'))
    expect(err?.hint).toContain('去程')
  })

  it('跨块重名报错 —— detail 会分不清指谁', () => {
    const md = wrap(
      `## 长途\n\`\`\`trip-transports\n${GOOD}\n\`\`\`\n` +
        `## 住宿\n\`\`\`trip-stays\n- what: 去程\n  from: "2026-10-01 16:00"\n  to: "2026-10-02 10:00"\n\`\`\`\n` +
        `## Day 1 · 2026-10-01\n### 抵达\n\`\`\`trip-event\ntime: "13:11"\ncategory: flight\ndetail: 去程\n\`\`\`\n`,
    )
    expect(
      parse(md).diagnostics.some((d) => d.severity === 'error' && d.message.includes('已经声明过')),
    ).toBe(true)
  })

  it('事件上的 transport: 已退役，报迁移错误', () => {
    const md = wrap(
      '## Day 1 · 2026-10-01\n### 航班\n\`\`\`trip-event\ntime: "09:00"\ncategory: flight\ntransport: {mode: flight, from: A, to: B}\n\`\`\`\n',
    )
    expect(
      parse(md).diagnostics.some(
        (d) => d.severity === 'error' && d.message.includes('不再写在事件上'),
      ),
    ).toBe(true)
  })

  it('没人引用的前置记录发警告', () => {
    const md = wrap(
      `## 长途\n\`\`\`trip-transports\n${GOOD}\n\`\`\`\n## Day 1 · 2026-10-01\n${event('闲逛', '"10:00"')}`,
    )
    const w = parse(md).diagnostics.find((d) => d.message.includes('没有任何事件'))
    expect(w?.severity).toBe('warning')
  })
})

describe('未知字段警告覆盖所有块（不只前置三块）', () => {
  // 曾经：checkKeys 只挂在 trip-transports / trip-stays / trip-rentals 上，
  // 事件里写 `flgs:` 会被静默吞掉 —— 卡片少个徽标，作者以为自己标了。
  // 级别跟着「最像的那个字段」：它是显示字段（flags、sunrise）就提醒；是时间、日期、坐标、结构字段就是错误 ——
  // 拼错的键等于那个值写了却没读到

  const diag = (md: string) => parse(md).diagnostics

  it('trip-event：flgs → 建议 flags', () => {
    const md = wrap(
      '## Day 1 · 2026-10-01\n### 逛\n```trip-event\ntime: "10:00"\ncategory: sight\nflgs: 待订\n```\n',
    )
    const w = diag(md).find((d) => d.message.includes('`flgs`'))
    expect(w?.severity).toBe('warning')
    expect(w?.hint).toContain('flags')
  })

  it('trip-day：sunries → 建议 sunrise', () => {
    const md = wrap(
      '## Day 1 · 2026-10-01\n```trip-day\nsunries: "07:07"\n```\n' + event('逛', '"10:00"'),
    )
    const w = diag(md).find((d) => d.message.includes('`sunries`'))
    expect(w?.severity).toBe('warning')
    expect(w?.hint).toContain('sunrise')
  })

  it('trip-places：cord → 建议 coord', () => {
    const md = wrap(
      '## 地点表\n```trip-places\n- name: 樱桃街\n  cord: 47.6, -122.3\n```\n## Day 1 · 2026-10-01\n' +
        event('逛', '"10:00"', 'place: 樱桃街'),
    )
    const w = diag(md).find((d) => d.message.includes('`cord`'))
    expect(w?.severity).toBe('error')
    expect(w?.hint).toContain('coord')
  })

  it('trip-constraints：lable → 建议 label', () => {
    const md = wrap(
      '## 硬约束\n```trip-constraints\n- kind: depart\n  at: 2026-10-02 11:20\n  label: 还车\n  lable: 重复写歪\n```\n## Day 1 · 2026-10-01\n' +
        event('逛', '"10:00"'),
    )
    const w = diag(md).find((d) => d.message.includes('`lable`'))
    expect(w?.severity).toBe('error')
    expect(w?.hint).toContain('label')
  })

  it('booking 子记录：deadlin → 建议 deadline', () => {
    const md = wrap(
      '## Day 1 · 2026-10-01\n### 门票\n```trip-event\ntime: "10:00"\ncategory: sight\nbooking: {status: required, deadlin: 2026-09-20}\n```\n',
    )
    const w = diag(md).find((d) => d.message.includes('`deadlin`'))
    expect(w?.severity).toBe('error')
    expect(w?.hint).toContain('deadline')
  })

  it('to_next 子记录：mins → 有建议', () => {
    const md = wrap(
      '## Day 1 · 2026-10-01\n### A\n```trip-event\ntime: "10:00"\ncategory: sight\nto_next: {mode: walk, mins: 15}\n```\n' +
        event('B', '"11:00"'),
    )
    const w = diag(md).find((d) => d.message.includes('`mins`'))
    expect(w?.severity).toBe('error')
    expect(w?.hint).toBeTruthy()
  })

  it('transport 记录：dep_tme → 建议 dep_time', () => {
    const md = wrap(
      '## 长途\n```trip-transports\n- what: 去程\n  transport: {mode: flight, dep_tme: "09:00"}\n```\n## Day 1 · 2026-10-01\n' +
        ['### 航班', '```trip-event', 'time: "09:00"', 'category: flight', 'detail: 去程', '```', ''].join('\n'),
    )
    const w = diag(md).find((d) => d.message.includes('`dep_tme`'))
    expect(w?.severity).toBe('error')
    expect(w?.hint).toContain('dep_time')
  })

  it('迁移错误键不叠加「无法识别」警告 —— 专门的迁移报错说话', () => {
    const md = wrap(
      '## Day 1 · 2026-10-01\n### 航班\n```trip-event\ntime: "09:00"\ncategory: flight\ntransport: {mode: flight}\n```\n',
    )
    const ds = diag(md)
    expect(ds.some((d) => d.message.includes('不再写在事件上'))).toBe(true)
    expect(ds.some((d) => d.message.includes('`transport` 无法识别'))).toBe(false)
  })
})

describe('_broken 示范：每种写错都被报出', () => {
  // data:check 只要求它「至少报一个错」—— 某一类诊断退化成静默，那条检查照样绿。
  // 这里逐条锁住：顺序、级别、行号、能认出是哪一条的关键词，以及给得出的修复建议。
  const md = readFileSync(join(import.meta.dirname, '../../../apps/web/public/data/_broken/plan.md'), 'utf8')
  // 行号指到具体那一项、那个字段：坐标离群报在那个地点，拼错的值报在它自己那一行，缺必填报在块的第一行
  const expected: [severity: string, line: number, inMessage: string, inHint: string | null][] = [
    ['error', 21, 'Kerry Park', '-122.3599'],
    ['error', 38, '`category`', 'sight /'],
    ['error', 48, 'sightseing', '`sight`'],
    ['error', 57, '下午三点半', '18:25'],
    ['warning', 64, '不在同一个地方', 'to_next'],
    ['warning', 70, '`flgs`', '`flags`'],
    ['warning', 80, 'Kery Park', 'Kerry Park'],
    ['warning', 85, '超出了行程的 3 天', '天号从 1 数到最后一天'],
    ['error', 85, '2026-10-09', null],
    ['error', 97, 'teleport', 'walk /'],
    ['warning', 97, '没有去处', 'to_next'],
  ]

  it('11 条诊断一条不少、一条不多，行程整体判失败', () => {
    const { trip, diagnostics } = parse(md)
    expect(trip).toBeNull()
    expect(diagnostics.map((d) => [d.severity, d.line])).toEqual(expected.map(([s, l]) => [s, l]))
    diagnostics.forEach((d, i) => {
      const [, , inMessage, inHint] = expected[i]!
      expect(d.message).toContain(inMessage)
      if (inHint === null) expect(d.hint).toBeUndefined()
      else expect(d.hint).toContain(inHint)
    })
  })
})
