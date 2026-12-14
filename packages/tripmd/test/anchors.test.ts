import { describe, expect, it } from 'vitest'
import type { Trip } from '@jjj/schema'
import { parse } from '../src/parse.ts'
import { applyPatch } from '../src/patch.ts'
import { homeLegs, legsOf } from '../src/resolve.ts'
import { serialize } from '../src/serialize.ts'

/**
 * 一天的起止点：早上从哪儿出门（`from_stay`）、晚上回哪儿（`to_stay`）。
 * 住宿区间优先；行程首尾那一早一晚没有住宿时，回落到 frontmatter 的 `home:`。
 * 地名与坐标全是合成的。
 */

const event = (title: string, time: string, extra = ''): string =>
  ['### ' + title, '```trip-event', `time: ${time}`, 'category: sight', extra, '```', ''].join('\n')
const dayBlock = (...lines: string[]): string => ['```trip-day', ...lines, '```', ''].join('\n')

/** 默认海湾酒店住 10-01 16:00 → 10-03 09:45（`stays` 可换）；家在 frontmatter（`home` 行可换掉） */
const plan = (opts: { home?: string | null; places?: string; stays?: string; days: string[] }): string => `---
id: t
title: T
destination: X
timezone: UTC
start: 2026-10-01
end: 2026-10-0${opts.days.length}
${opts.home === null ? '' : `home: ${opts.home ?? '家'}\n`}---

## 住宿

\`\`\`trip-stays
${
  opts.stays ??
  `- what: 海湾酒店
  from: "2026-10-01 16:00"
  to: "2026-10-03 09:45"`
}
\`\`\`

## 地点表

\`\`\`trip-places
${
  opts.places ??
  `- name: 家
  coord: 10.1234, 20.5678
  category: home
- name: 海湾酒店
  coord: 11.1111, 21.1111
  category: hotel
- name: 旧码头市场
  coord: 11.1222, 21.1222
  category: food
- name: 示例机场
  coord: 11.2, 21.3
  category: transit`
}
\`\`\`

${opts.days.map((d, i) => `## Day ${i + 1} · 2026-10-0${i + 1}\n${d}`).join('\n')}`

const ok = (md: string): Trip => {
  const r = parse(md)
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  return r.trip!
}
const idOf = (t: Trip, name: string): string => t.places.find((p) => p.name === name)!.id

const day1 =
  dayBlock('from_stay: {mode: flight, minutes: 300, label: 开车去机场，早班机}') +
  event('抵达示例机场', '"11:00"', 'place: 示例机场') +
  event('入住', '"16:00"', 'place: 海湾酒店\nto_next: {mode: walk, minutes: 10}') +
  event('晚饭', '"18:00"', 'place: 旧码头市场')
const day2 = dayBlock('from_stay: {mode: walk, minutes: 10}') + event('旧码头市场', '09:00–11:00', 'place: 旧码头市场')

describe('行程的家（frontmatter `home:`）', () => {
  it('第一天早上没有住宿区间，from_stay 从家出发', () => {
    const t = ok(plan({ days: [day1, day2] }))
    expect(t.home).toBe(idOf(t, '家'))
    expect(t.days[0]!.legs[0]).toMatchObject({ afterEventId: null, from: idOf(t, '家'), to: idOf(t, '示例机场'), mode: 'flight', durationMin: 300 })
  })

  it('home 写回 frontmatter，往返幂等', () => {
    const t = ok(plan({ days: [day1, day2] }))
    const md = serialize(t)
    expect(md).toContain('\nhome: 家\n')
    expect(parse(md).trip).toEqual(t)
  })

  it('没写 home 的行程：第一天的 from_stay 照旧报错，trip.home 为 null', () => {
    const r = parse(plan({ home: null, days: [day1, day2] }))
    expect(r.diagnostics.find((d) => d.severity === 'error')?.message).toContain('没有住宿区间覆盖')
    expect(ok(plan({ home: null, days: [event('入住', '"16:00"', 'place: 海湾酒店'), day2] })).home).toBeNull()
  })

  it('home 指向非住宅类别 → 警告（公开版靠类别认出私人住址）', () => {
    const r = parse(plan({ home: '旧码头市场', days: [event('入住', '"16:00"', 'place: 海湾酒店'), day2] }))
    const warn = r.diagnostics.find((d) => d.message.includes('`home`'))
    expect(warn?.severity).toBe('warning')
    expect(warn?.message).toContain('类别不是 home')
    expect(warn?.hint).toContain('category')
  })

  it('home 指向没声明的地点 → 自动建档为 home 类别并警告', () => {
    const r = parse(plan({ home: '老家', days: [event('入住', '"16:00"', 'place: 海湾酒店'), day2] }))
    expect(r.diagnostics.some((d) => d.severity === 'warning' && d.message.includes('"老家" 未在 `trip-places` 中声明'))).toBe(true)
    const t = r.trip!
    expect(t.places.find((p) => p.id === t.home)).toMatchObject({ name: '老家', category: 'home' })
  })

  it('第一天写了 home、没写 from_stay、第一站不在家 → 提醒这段路没有交代', () => {
    const r = parse(plan({ days: [event('抵达示例机场', '"11:00"', 'place: 示例机场') + event('入住', '"16:00"', 'place: 海湾酒店'), day2] }))
    const warn = r.diagnostics.find((d) => d.message.startsWith('Day 1') && d.message.includes('这段路没有交代'))
    expect(warn?.severity).toBe('warning')
    expect(warn?.message).toContain('「家」')
  })
})

describe('to_stay：当天最后一站回住处', () => {
  /** Day 1 晚饭后走回酒店；Day 2 逛完没写回程；Day 3 退房、去机场，飞回家 */
  const d1 = (toStay = 'to_stay: {mode: walk, minutes: 15}') =>
    dayBlock('from_stay: {mode: flight, minutes: 300}', toStay) +
    event('抵达示例机场', '"11:00"', 'place: 示例机场\nto_next: {mode: drive, minutes: 40}') +
    event('入住', '"16:00"', 'place: 海湾酒店\nto_next: {mode: walk, minutes: 10}') +
    event('晚饭', '"18:00"', 'place: 旧码头市场')
  const d2 = dayBlock('from_stay: {mode: walk, minutes: 10}') + event('旧码头市场', '09:00–11:00', 'place: 旧码头市场')
  const d3 =
    dayBlock('to_stay: {mode: flight, minutes: 240, label: 落地后开回家}') +
    event('退房', '"09:00"', 'place: 海湾酒店\nto_next: {mode: drive, minutes: 40}') +
    event('起飞', '"12:00"', 'place: 示例机场')
  const md = plan({ days: [d1(), d2, d3] })

  it('落成最后一个事件出发的那段，终点认当晚住处；不进 after', () => {
    const t = parse(md).trip!
    const day = t.days[0]!
    const last = day.events.at(-1)!
    expect(legsOf(day).closing).toMatchObject({ afterEventId: last.id, from: idOf(t, '旧码头市场'), to: idOf(t, '海湾酒店'), mode: 'walk', durationMin: 15 })
    expect(legsOf(day).after.has(last.id)).toBe(false)
  })

  it('写回 trip-day 的 to_stay，不写成末卡的 to_next；往返幂等', () => {
    const t = parse(md).trip!
    const out = serialize(t)
    expect(out).toContain('to_stay: {mode: walk, minutes: 15}')
    expect(out).not.toContain('to_next: {mode: walk, minutes: 15}')
    expect(parse(out).trip).toEqual(t)
  })

  it('最后一天晚上回落到家：to_stay 回家', () => {
    const t = parse(md).trip!
    expect(legsOf(t.days[2]!).closing).toMatchObject({ from: idOf(t, '示例机场'), to: idOf(t, '家'), mode: 'flight', label: '落地后开回家' })
  })

  it('该有却没写 → 警告「这段路没有交代」，hint 提 to_stay', () => {
    const warn = parse(md).diagnostics.find((d) => d.message.startsWith('Day 2') && d.message.includes('这段路没有交代'))
    expect(warn?.severity).toBe('warning')
    expect(warn?.message).toContain('晚上回「海湾酒店」')
    expect(warn?.hint).toContain('to_stay')
    expect(warn?.hint).toContain('终点自动认领当晚住处')
  })

  it('最后一站没写地点时不提醒 —— 不知道从哪儿回', () => {
    const r = parse(plan({ days: [d1(), dayBlock('from_stay: {mode: walk, minutes: 10}') + event('自由活动', '09:00–11:00'), d3] }))
    expect(r.diagnostics.filter((d) => d.message.startsWith('Day 2') && d.message.includes('晚上回'))).toEqual([])
  })

  it('最后一个事件就在当晚住处却写了 to_stay → 报错', () => {
    const atStay = dayBlock('to_stay: {mode: walk, minutes: 5}') + event('早饭', '"08:00"', 'place: 海湾酒店')
    const err = parse(plan({ days: [d1(), atStay, d3] })).diagnostics.find((d) => d.severity === 'error')
    expect(err?.message).toContain('就在住处「海湾酒店」')
    expect(err?.hint).toContain('to_stay')
  })

  it('当晚没有住处（也没写 home）却写了 to_stay → 报错', () => {
    const err = parse(plan({ home: null, days: [d1().replace('from_stay: {mode: flight, minutes: 300}\n', ''), d2, d3] })).diagnostics.find(
      (d) => d.severity === 'error',
    )
    expect(err?.message).toContain('Day 3 写了 `to_stay`，但当晚没有住宿区间覆盖')
  })

  it('当天没有事件却写了 to_stay → 警告', () => {
    const r = parse(plan({ days: [d1(), dayBlock('to_stay: {mode: walk, minutes: 5}'), d3] }))
    expect(r.diagnostics.find((d) => d.message.includes('`to_stay` 没有来处'))?.severity).toBe('warning')
  })

  it('整趟没有住宿、写了 home 的一日游：早晚都认家，该写没写两头都提醒', () => {
    const dayTrip = `---
id: t
title: T
destination: X
timezone: UTC
start: 2026-10-01
end: 2026-10-01
home: 家
---

\`\`\`trip-places
- name: 家
  coord: 10.1234, 20.5678
  category: home
- name: 旧码头市场
  coord: 11.1222, 21.1222
  category: food
\`\`\`

## Day 1 · 2026-10-01
${event('旧码头市场', '09:00–11:00', 'place: 旧码头市场')}`
    const r = parse(dayTrip)
    const warns = r.diagnostics.filter((d) => d.message.includes('这段路没有交代')).map((d) => d.hint)
    expect(warns).toEqual([expect.stringContaining('from_stay'), expect.stringContaining('to_stay')])
    const declared = parse(
      dayTrip.replace('## Day 1 · 2026-10-01\n', `## Day 1 · 2026-10-01\n${dayBlock('from_stay: {mode: drive, minutes: 30}', 'to_stay: {mode: drive, minutes: 30}')}`),
    ).trip!
    const { opening, closing } = legsOf(declared.days[0]!)
    expect([opening?.from, closing?.to]).toEqual([declared.home, declared.home])
  })

  describe('编辑模式（applyPatch）', () => {
    it('删掉最后一个事件：to_stay 那段一起删，不接到新的末卡上，并提醒补上', () => {
      const t = parse(md).trip!
      // Day 3：退房（酒店）→ 起飞（机场）→ to_stay 飞回家。删掉起飞，退房成了末卡
      const r = applyPatch(t, [{ op: 'remove_event', eventId: t.days[2]!.events.at(-1)!.id }])
      expect(r.ok).toBe(true)
      expect(legsOf(r.trip.days[2]!).closing).toBeUndefined()
      expect(r.trip.days[2]!.legs).toEqual([])
      expect(r.diagnostics.some((d) => d.message.startsWith('Day 3 晚上回「家」'))).toBe(true)
    })

    it('在末尾追加事件：原来的 to_stay 删掉', () => {
      const t = parse(md).trip!
      const event = { title: '夜宵', category: 'food' as const, timeRaw: '21:00', placeName: '旧码头市场', flags: [], summary: '' }
      const r = applyPatch(t, [{ op: 'add_event', dayIndex: 1, afterEventId: t.days[0]!.events.at(-1)!.id, event }])
      expect(r.ok).toBe(true)
      expect(legsOf(r.trip.days[0]!).closing).toBeUndefined()
      // 也不能悄悄变成晚饭 → 夜宵的 to_next（走回酒店的 15 分钟讲的是另一条路）
      expect(r.trip.days[0]!.legs.some((l) => l.durationMin === 15)).toBe(false)
    })
  })
})

describe('行程的家与坐标离群检查', () => {
  /** 目的地三处挨在一起，家在两千公里外 —— 远途从家出发的常态 */
  const far = (homeCoord: string) =>
    parse(
      plan({
        places: `- name: 家
  coord: ${homeCoord}
  category: home
- name: 海湾酒店
  coord: 47.61, -122.33
  category: hotel
- name: 旧码头市场
  coord: 47.60, -122.34
  category: food
- name: 示例机场
  coord: 47.45, -122.30
  category: transit`,
        days: [event('入住', '"16:00"', 'place: 海湾酒店'), event('逛市场', '09:00–11:00', 'place: 旧码头市场')],
      }),
    ).diagnostics.filter((d) => d.message.includes('离其余地点都很远'))

  it('家远在别处不提醒 —— 远途从家出发本来就远', () => {
    expect(far('33.70, -117.90')).toEqual([])
  })

  it('家的坐标手误照报（经度漏了负号）', () => {
    expect(far('47.50, 122.30')).toMatchObject([{ severity: 'error' }])
  })
})

describe('住宿之外的早晚：都能认家，只有行程首尾那一早一晚必须交代（长途红眼、出发前在家）', () => {
  const stay = (from: string, to: string, what = '海湾酒店'): string => `- what: ${what}\n  from: "${from}"\n  to: "${to}"`
  /** 只看开场 / 收尾那两条提醒（相邻事件漏 to_next 是另一条规则） */
  const unexplained = (md: string): string[] =>
    parse(md)
      .diagnostics.filter((d) => /醒来|晚上回/.test(d.message))
      .map((d) => d.message)
  /** 落地日：飞过来、进酒店，末站就在酒店 */
  const arrive =
    dayBlock('from_stay: {mode: flight, minutes: 300}') +
    event('抵达示例机场', '"11:00"', 'place: 示例机场\nto_next: {mode: drive, minutes: 40}') +
    event('入住', '"16:00"', 'place: 海湾酒店')

  it('去程红眼、出发日有卡：出发那晚与落地那早都在天上，不提醒', () => {
    const md = plan({
      stays: stay('2026-10-02 08:00', '2026-10-03 09:45'),
      days: [
        dayBlock('from_stay: {mode: drive, minutes: 40}') + event('起飞', '"23:30"', 'place: 示例机场'),
        event('抵达', '"05:00"', 'place: 示例机场\nto_next: {mode: drive, minutes: 40}') + event('入住', '"08:00"', 'place: 海湾酒店'),
        dayBlock('to_stay: {mode: flight, minutes: 240}') + event('退房', '"09:00"', 'place: 海湾酒店\nto_next: {mode: drive, minutes: 40}') + event('返程', '"12:00"', 'place: 示例机场'),
      ],
    })
    ok(md)
    expect(unexplained(md)).toEqual([])
  })

  it('回程红眼、落地日有卡：起飞那晚与落地那早不提醒，最后一晚到家照常要写', () => {
    const days = (lastDay: string): string[] => [
      arrive,
      event('退房', '"09:00"', 'place: 海湾酒店\nto_next: {mode: drive, minutes: 40}') + event('起飞', '"23:00"', 'place: 示例机场'),
      lastDay + event('抵达', '"07:00"', 'place: 示例机场'),
    ]
    const stays = stay('2026-10-01 16:00', '2026-10-02 09:45')
    expect(unexplained(plan({ stays, days: days(dayBlock('to_stay: {mode: drive, minutes: 40}')) }))).toEqual([])
    expect(unexplained(plan({ stays, days: days('') }))).toEqual([expect.stringMatching(/^Day 3 晚上回「家」/)])
  })

  it('锚点是家时，hint 说「自动认领家」而不是「当晚住处」', () => {
    // 没有住宿的一日游：早上从家出门、晚上回家，两头都没写
    const hints = parse(plan({ stays: '', days: [event('逛市场', '09:00–11:00', 'place: 旧码头市场')] }))
      .diagnostics.filter((d) => /醒来|晚上回/.test(d.message))
      .map((d) => d.hint)
    expect(hints).toEqual([expect.stringContaining('起点自动认领家）'), expect.stringContaining('终点自动认领家）')])
  })

  it('第一段住宿之前在家过一天：当晚 to_stay 回家照收，不报错', () => {
    const t = ok(
      plan({
        stays: stay('2026-10-02 16:00', '2026-10-03 09:45'),
        days: [
          dayBlock('from_stay: {mode: drive, minutes: 20}', 'to_stay: {mode: drive, minutes: 20}') + event('旧码头市场', '09:00–11:00', 'place: 旧码头市场'),
          dayBlock('from_stay: {mode: drive, minutes: 60}') + event('入住', '"16:00"', 'place: 海湾酒店'),
          dayBlock('to_stay: {mode: drive, minutes: 60}') + event('退房', '"09:00"', 'place: 海湾酒店'),
        ],
      }),
    )
    expect(legsOf(t.days[0]!).closing).toMatchObject({ from: idOf(t, '旧码头市场'), to: t.home, mode: 'drive' })
  })

  it('写了 home 的行程，两段住宿之间的空档夜写了 to_stay：报错，hint 不再叫人去写 home', () => {
    const r = parse(
      plan({
        stays: `${stay('2026-10-01 16:00', '2026-10-02 09:00')}\n${stay('2026-10-03 16:00', '2026-10-04 09:00', '山顶旅馆')}`,
        places: `- name: 家
  coord: 10.1234, 20.5678
  category: home
- name: 海湾酒店
  coord: 11.1111, 21.1111
  category: hotel
- name: 山顶旅馆
  coord: 11.3333, 21.3333
  category: hotel
- name: 旧码头市场
  coord: 11.1222, 21.1222
  category: food
- name: 示例机场
  coord: 11.2, 21.3
  category: transit`,
        days: [
          arrive,
          dayBlock('to_stay: {mode: walk, minutes: 5}') + event('退房', '"09:00"', 'place: 海湾酒店\nto_next: {mode: walk, minutes: 10}') + event('旧码头市场', '"12:00"', 'place: 旧码头市场'),
          event('入住', '"16:00"', 'place: 山顶旅馆'),
          dayBlock('to_stay: {mode: flight, minutes: 240}') + event('退房', '"09:00"', 'place: 山顶旅馆'),
        ],
      }),
    )
    const err = r.diagnostics.find((d) => d.severity === 'error')
    expect(err?.message).toContain('Day 2 写了 `to_stay`，但当晚没有住宿区间覆盖')
    expect(err?.hint).not.toContain('frontmatter')
    expect(err?.hint).toContain('空档')
  })
})

describe('homeLegs：家那段，哪些是远途（离家过夜）', () => {
  /** 早上从家出门、晚上回家，中间逛一趟市场 */
  const roundTrip = dayBlock('from_stay: {mode: drive, minutes: 30}', 'to_stay: {mode: drive, minutes: 30}') + event('旧码头市场', '09:00–11:00', 'place: 旧码头市场')
  /** 末日：退房、去机场，飞回家 */
  const flyHome =
    dayBlock('to_stay: {mode: flight, minutes: 240}') +
    event('退房', '"09:00"', 'place: 海湾酒店\nto_next: {mode: drive, minutes: 40}') +
    event('起飞', '"12:00"', 'place: 示例机场')

  it('出门当晚住酒店：出门段是远途', () => {
    const t = ok(plan({ days: [day1, day2] }))
    expect(homeLegs(t, t.days[0]!)).toEqual([{ leg: legsOf(t.days[0]!).opening, away: true }])
  })

  it('开车出远门也是远途 —— 不看交通方式', () => {
    const t = ok(plan({ days: [day1.replace('mode: flight, minutes: 300', 'mode: drive, minutes: 300'), day2] }))
    expect(homeLegs(t, t.days[0]!)).toEqual([{ leg: legsOf(t.days[0]!).opening, away: true }])
  })

  it('最后一天前一晚住酒店、晚上回家：回家段是远途', () => {
    const t = ok(plan({ days: [day1, day2, flyHome] }))
    expect(homeLegs(t, t.days[2]!)).toEqual([{ leg: legsOf(t.days[2]!).closing, away: true }])
  })

  it('住宿就是家：出门、回家都不是远途', () => {
    const atHome = `- what: 家
  from: "2026-10-01 20:00"
  to: "2026-10-03 09:00"`
    const t = ok(plan({ stays: atHome, days: [roundTrip, roundTrip, roundTrip] }))
    for (const day of t.days) {
      const { opening, closing } = legsOf(day)
      expect(homeLegs(t, day)).toEqual([
        { leg: opening, away: false },
        { leg: closing, away: false },
      ])
    }
  })

  it('整趟没有住宿的一日游：家那两段都不是远途', () => {
    const t = ok(plan({ stays: '', days: [roundTrip] }))
    expect(homeLegs(t, t.days[0]!).map((h) => h.away)).toEqual([false, false])
  })

  it('从酒店出门的开场段不是家那段', () => {
    const t = ok(plan({ days: [day1, day2] }))
    expect(homeLegs(t, t.days[1]!)).toEqual([])
  })

  it('没写 home 的行程：一段都没有', () => {
    const t = ok(plan({ home: null, days: [event('入住', '"16:00"', 'place: 海湾酒店'), day2] }))
    expect(t.days.map((d) => homeLegs(t, d))).toEqual([[], []])
  })
})
