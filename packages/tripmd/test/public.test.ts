import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ProfilePlace, Trip } from '@jjj/schema'
import { parse } from '../src/parse.ts'
import { mergeGeometry, routableLegs, routeKey } from '../src/geometry.ts'
import { publicPlan } from '../src/public.ts'
import { isPrivatePlace, sanitize } from '../src/sanitize.ts'
import { serialize } from '../src/serialize.ts'
import { edit } from './support/index.ts'

const md = readFileSync(join(__dirname, 'fixtures/sanitize-full.md'), 'utf8')
const trip = (src = md) => parse(src).trip!

/** 去程 hide: from、返程 hide: to；家门口那头的两张接驳卡挂着地点和费用，挨着它们的路写了时长距离。合成数据 */
const CONNECTION = `---
id: t
title: T
destination: X
timezone: UTC
start: 2026-11-20
end: 2026-11-21
currency: USD
visibility: public
---

## 长途

\`\`\`trip-transports
- what: 去程
  transport: {mode: flight, from: 甲机场, to: 乙机场, hide: from, dep_time: "08:00", arr_time: "11:00"}
- what: 返程
  transport: {mode: flight, from: 乙机场, to: 甲机场, hide: to, dep_time: "18:00", arr_time: "21:00"}
\`\`\`

## 地点表

\`\`\`trip-places
- name: 甲机场
  coord: 10.12345, 20.12345
  category: flight
- name: 乙机场
  coord: 30.5, 40.5
  category: flight
- name: 酒店
  coord: 30.6, 40.6
  category: hotel
\`\`\`

## Day 1 · 2026-11-20

### 去机场

\`\`\`trip-event
time: 06:00–07:30
category: flight
place: 甲机场
detail: 去程
cost: 停车 $40
to_next: {mode: walk, minutes: 12, km: 0.9, label: 900 米到登机口}
\`\`\`

### 落地

\`\`\`trip-event
time: "11:00"
category: flight
place: 乙机场
detail: 去程
to_next: {mode: rail, minutes: 40, km: 30}
\`\`\`

### 入住

\`\`\`trip-event
time: "13:00"
category: hotel
place: 酒店
\`\`\`

## Day 2 · 2026-11-21

### 还车去机场

\`\`\`trip-event
time: 16:00–17:30
category: flight
place: 乙机场
detail: 返程
cost: 加油 $15
to_next: {mode: flight, minutes: 180, km: 1500}
\`\`\`

### 到家

\`\`\`trip-event
time: "21:30"
category: flight
place: 甲机场
detail: 返程
cost: 打车 $60
\`\`\`
`

describe('publicPlan', () => {
  it('一条链走完：文本 = serialize(sanitize)，再解析零错误，零致命命中，可以发', () => {
    const p = publicPlan(trip())
    expect(p.md).toBe(serialize(sanitize(trip()).trip))
    expect(p.trip).not.toBeNull()
    expect(p.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(p.fatal).toEqual([])
    expect(p.problem).toBeNull()
  })

  it('mentions：一段文字提没提到抹掉的值 —— 和泄漏扫描同一套比法（编号去分隔符再比、数字按边界、票价里的数单独找）', () => {
    const { mentions } = publicPlan(trip())
    expect(mentions('去程坐 DL 7，行李牌别丢')).toBe(true)
    expect(mentions('座位号 36c')).toBe(true)
    expect(mentions('机票 842 美元')).toBe(true)
    expect(mentions('DL77 是另一班')).toBe(false)
    expect(mentions('下雨就去美术馆')).toBe(false)
  })

  it('对已经公开的行程幂等：公开版再走一遍链，文本不变、零致命命中 —— 示范行程就是这样被 build:public 再处理一次的', () => {
    const once = publicPlan(trip())
    const twice = publicPlan(once.trip!)
    expect(twice.fatal).toEqual([])
    expect(twice.md).toBe(once.md)
    // 公开副本里去程只剩到达端、返程只剩出发端：只写了一端，不再提醒（否则演示站每次构建都报一遍）
    expect(twice.reminders).toEqual([])
  })

  it('私密地点在公开版里成了区域（area）：通到民宿门口的路线不算路，不随公开版发出去', () => {
    // 没写 en 的民宿：地点 id 按中文名派生，公开版里不变 —— 路线的键照样对得上，挡它的是 area
    const full = trip(edit(md, '  en: 777 Made Up Road\n', ''))
    const cabin = full.places.find((p) => p.category === 'homestay')!.id
    const route = routableLegs(full).find((n) => n.from.id === cabin || n.to.id === cabin)!
    const pub = publicPlan(full).trip!
    expect(full.places.some((p) => p.area)).toBe(false)
    expect(pub.places.filter((p) => p.area).map((p) => p.id)).toEqual(full.places.filter(isPrivatePlace).map((p) => p.id))
    expect(routableLegs(pub).map((n) => n.key)).not.toContain(route.key)
    const geometry = { version: 1, routes: { [route.key]: { poly: '_p~iF~ps|U_ulLnnqC', from: route.from.coord, to: route.to.coord } } }
    expect(publicPlan(full, { geometry }).geometry).toBeNull()
  })

  it('被模糊的地点（民宿、家）那一端的路线一律不进公开版 —— 坐标本来就只写到公开精度、模糊后端点照样对得上也一样', () => {
    // 对照：把一段公交改成步行，得到一条两端都不私密的路线 —— 它必须照发
    const walk = edit(md, 'to_next: {mode: bus, minutes: 20, label: 206 路到五条坂}', 'to_next: {mode: walk, minutes: 20}')
    const full = trip(edit(edit(walk, '  en: 777 Made Up Road\n', ''), 'coord: 35.65432, 139.12345', 'coord: 35.65, 139.12'))
    const cabin = full.places.find((p) => p.category === 'homestay')!.id
    const pub = publicPlan(full).trip!
    // 两位小数模糊不动这个坐标：端点对得上，挡它的只能是这条规则
    expect(pub.places.find((p) => p.id === cabin)!.coord).toEqual(full.places.find((p) => p.id === cabin)!.coord)
    const needs = routableLegs(full)
    const toCabin = needs.find((n) => n.from.id === cabin || n.to.id === cabin)!
    const plain = needs.find((n) => !isPrivatePlace(n.from) && !isPrivatePlace(n.to))!
    const rec = (n: typeof plain) => ({ poly: '_p~iF~ps|U_ulLnnqC', from: n.from.coord, to: n.to.coord })
    const geometry = { version: 1, routes: { [toCabin.key]: rec(toCabin), [plain.key]: rec(plain) } }
    expect(Object.keys(publicPlan(full, { geometry }).geometry?.routes ?? {})).toEqual([plain.key])
  })

  it('作者在结构字段里重复写了抹掉的值：不能发，problem 写明公开版里的位置和完整版里的出处', () => {
    const repeated = edit(md, '指定席选右侧', '指定席选右侧（座位号跟去程一样 36C）')
    const inNotes = edit(repeated, 'to_next: {mode: bus, minutes: 20, label: 206 路到五条坂}', 'notes:\n  - 去程 DL7 的行李牌别丢\nto_next: {mode: bus, minutes: 20, label: 206 路到五条坂}')
    const p = publicPlan(trip(inNotes), { label: 'x' })
    expect(p.fatal.map((l) => l.where)).toEqual(['Day 2 · 「新干线去京都」 · notes[0]'])
    expect(p.problem).toContain('Day 2 · 「新干线去京都」 · notes[0]：「DL7」（完整版里在 长途「去程」 · 第 1 条交通 · number）')
    // 正文里的那一处只提醒
    expect(p.warnings.map((l) => l.where)).toContain('Day 2 · 「新干线去京都」 · summary')
  })

  it('提醒：首日或末日的长途两端都写了却没藏 —— 写了 hide 就安静', () => {
    expect(publicPlan(trip()).reminders).toEqual([])
    const bare = trip(edit(edit(md, 'to: HND T3, hide: from,', 'to: HND T3,'), 'to: SFO, hide: to,', 'to: SFO,'))
    const r = publicPlan(bare).reminders
    expect(r).toHaveLength(2)
    expect(r[0]).toContain('长途「去程」第 1 条交通（我）在首日')
    expect(r[1]).toContain('长途「返程」第 1 条交通在末日')
  })

  it('接驳卡在被藏那一端：地点、费用、前后两段路的时长距离都不发，说明一句；目的地那端的卡照发', () => {
    const p = publicPlan(trip(CONNECTION))
    expect(p.problem).toBeNull()
    const events = p.trip!.days.flatMap((d) => d.events)
    const card = (title: string) => events.find((e) => e.title === title)!
    // 去程 hide: from，卡在落地之前结束 → 在家那头；返程 hide: to，卡在起飞之后才开始 → 也在家那头
    for (const t of ['去机场', '到家']) expect(card(t), t).toMatchObject({ placeId: null, cost: undefined })
    expect(card('落地').placeId).not.toBeNull()
    expect(card('还车去机场').cost?.amount).toBe(15)
    // 只被它们引用的地点整条不发；挨着它们的两段路不再指向它，时长与距离也不发
    expect(p.trip!.places.map((x) => x.name).sort()).toEqual(['乙机场', '酒店'])
    expect(p.md).not.toMatch(/10\.12345|\$40|\$60|900 米|1500/)
    const [d1, d2] = p.trip!.days
    expect(d1!.legs[0]).toMatchObject({ from: null, durationMin: null, distanceKm: null })
    expect(d2!.legs.at(-1)).toMatchObject({ to: null, durationMin: null, distanceKm: null })
    expect(d1!.legs[1]).toMatchObject({ durationMin: 40, distanceKm: 30 }) // 落地 → 入住，目的地那头的路照发
    expect(p.reminders.filter((r) => r.includes('在被藏的那一端'))).toHaveLength(2)
    // 公开版再走一遍：没东西可抹了，不再说明
    expect(publicPlan(p.trip!).reminders).toEqual([])
  })

  it('一条长途几条交通（旅伴各坐各的）：按时刻离卡最近的那条判 —— 落地后等旅伴的卡仍在目的地这头', () => {
    const waiting = edit(
      edit(CONNECTION, '  transport: {mode: flight, from: 甲机场, to: 乙机场, hide: from, dep_time: "08:00", arr_time: "11:00"}',
        // 她那条写在前面：取第一条的话，卡在她落地（12:00）之前结束，会被错当成家门口那头
        '  transports:\n    - {traveler: 她, mode: flight, from: 丙机场, to: 乙机场, hide: from, dep_time: "07:00", arr_time: "12:00"}\n    - {traveler: 我, mode: flight, from: 甲机场, to: 乙机场, hide: from, dep_time: "08:00", arr_time: "11:00"}'),
      'time: "11:00"\ncategory: flight\nplace: 乙机场', 'time: 11:00–11:50\ncategory: flight\nplace: 乙机场',
    )
    const events = publicPlan(trip(waiting)).trip!.days.flatMap((d) => d.events)
    expect(events.find((e) => e.title === '落地')!.placeId).not.toBeNull()
    expect(events.find((e) => e.title === '去机场')!.placeId).toBeNull()
  })

  it('两端都藏的交通没有看得见的那一端：只在别的交通判不出来时，卡才算家门口那头', () => {
    const go = '  transport: {mode: flight, from: 甲机场, to: 乙机场, hide: from, dep_time: "08:00", arr_time: "11:00"}'
    // 旅伴整条都藏、我只藏出发端：落地卡按我那条判，仍在目的地这头
    const mixed = edit(CONNECTION, go, '  transports:\n    - {traveler: 她, mode: flight, from: 丙机场, to: 乙机场, hide: [from, to]}\n    - {traveler: 我, mode: flight, from: 甲机场, to: 乙机场, hide: from, dep_time: "08:00", arr_time: "11:00"}')
    expect(publicPlan(trip(mixed)).trip!.days[0]!.events.find((e) => e.title === '落地')!.placeId).not.toBeNull()
    // 只有两端都藏的那条：引用它的卡都在家门口那头
    const hidden = edit(CONNECTION, go, '  transport: {mode: flight, from: 甲机场, to: 乙机场, hide: [from, to]}')
    expect(publicPlan(trip(hidden)).trip!.days[0]!.events.find((e) => e.title === '落地')!.placeId).toBeNull()
  })

  it('提醒：接驳卡没有具体时刻（上午、全天）又挂着地点 —— 分不清在哪一端，照发并提醒', () => {
    const fuzzy = edit(CONNECTION, 'time: 06:00–07:30', 'time: 上午')
    const p = publicPlan(trip(fuzzy))
    expect(p.trip!.days[0]!.events[0]!.placeId).not.toBeNull()
    expect(p.reminders).toContainEqual(expect.stringContaining('Day 1「去机场」分不清在长途「去程」的哪一端'))
  })
})

/**
 * 个人信息库补出来的住址（`home: 家` → 「家（甲城）」）：公开版钉在城市中心（city_coord 取 1 位小数），
 * 精确坐标与门牌进黑名单，家那几段的真实路线被过滤。全部虚构值
 */
describe('publicPlan：信息库住址', () => {
  const ADDRESS = '虚构路 1 号'
  const ENTRY: ProfilePlace = { name: '家', address: ADDRESS, city: '甲城', coord: [120.1234, 30.5678], cityCoord: [120.0512, 30.4871] }
  const HOME_TRIP = readFileSync(join(__dirname, 'fixtures/profile-home.md'), 'utf8')
  const read = (src = HOME_TRIP, entry = ENTRY) => {
    const r = parse(src, { profile: { places: [entry] } })
    expect(r.trip, JSON.stringify(r.diagnostics)).not.toBeNull()
    return r
  }
  const homeOf = (t: Trip) => t.places.find((p) => p.id === t.home)

  it('公开版坐标 = city_coord 取 1 位小数；名字「家（甲城）」照发；精确坐标两种写法进黑名单', () => {
    const r = read()
    const out = publicPlan(r.trip!, { fromProfile: r.fromProfile })
    expect(out.problem).toBeNull()
    expect(homeOf(out.trip!)).toMatchObject({ name: '家（甲城）', coord: [120.1, 30.5], category: 'home' })
    const { secrets } = sanitize(r.trip!, r.fromProfile)
    const coords = secrets.flatMap((s) => (s.kind === 'coord' ? [s.coord] : []))
    expect(coords).toEqual(expect.arrayContaining([[120.1234, 30.5678], [120.12, 30.57]]))
    expect(out.md).not.toContain('30.5678')
  })

  it('没有 city_coord：退回精确坐标取 1 位小数', () => {
    const r = read(HOME_TRIP, { ...ENTRY, cityCoord: null })
    expect(homeOf(publicPlan(r.trip!, { fromProfile: r.fromProfile }).trip!)!.coord).toEqual([120.1, 30.6])
  })

  it('门牌进黑名单：正文写了门牌 → warning；结构字段写了 → fatal', () => {
    const inProse = read(HOME_TRIP + `\n早上从${ADDRESS}出门。\n`)
    const prose = publicPlan(inProse.trip!, { fromProfile: inProse.fromProfile })
    expect(prose.problem).toBeNull()
    expect(prose.warnings.map((l) => l.value)).toContain(ADDRESS)
    const inField = read(edit(HOME_TRIP, 'place: 码头\n', `place: 码头\nnotes:\n  - 门口是${ADDRESS}\n`))
    const field = publicPlan(inField.trip!, { fromProfile: inField.fromProfile })
    expect(field.fatal.map((l) => l.value)).toContain(ADDRESS)
    expect(field.problem).not.toBeNull()
  })

  it('幂等：publicPlan(publicPlan(x).trip) 文本不变，城市中心不再漂移', () => {
    const r = read()
    const once = publicPlan(r.trip!, { fromProfile: r.fromProfile })
    const twice = publicPlan(once.trip!)
    expect(twice.fatal).toEqual([])
    expect(twice.md).toBe(once.md)
  })

  it('条目还没查：公开版照发「家」，无坐标，problem 为 null', () => {
    const r = read(HOME_TRIP, { name: '家', address: ADDRESS, coord: null, cityCoord: null })
    const out = publicPlan(r.trip!, { fromProfile: r.fromProfile })
    expect(out.problem).toBeNull()
    expect(homeOf(out.trip!)).toMatchObject({ name: '家', coord: null })
  })

  it('家那几段的路网完整版画、公开版不带：被模糊的地点那一端一律丢掉', () => {
    const r = read()
    const t = r.trip!
    const home = homeOf(t)!
    const leg = t.days[0]!.legs.find((l) => l.from === home.id)!
    const dock = t.places.find((p) => p.name === '码头')!
    const key = routeKey(leg.mode, leg.from!, leg.to!)
    const geometry = { version: 1, routes: { [key]: { poly: '_p~iF~ps|U_ulLnnqC', from: home.coord, to: dock.coord } } }
    // 对照：完整版里这条对得上、会画
    expect(mergeGeometry(structuredClone(t), geometry)).toMatchObject({ used: 1 })
    expect(publicPlan(t, { geometry, fromProfile: r.fromProfile }).geometry).toBeNull()
  })
})
