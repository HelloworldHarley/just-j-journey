import { describe, expect, it } from 'vitest'
import type { Profile, Trip } from '@jjj/schema'
import { parse } from '../src/parse.ts'
import { profilePlaceName } from '../src/profile.ts'
import { serialize } from '../src/serialize.ts'

/**
 * 行程按名字引用个人信息库里的住址：`home: 家` / `place: 家`。地点表里找不到才去信息库找，
 * 补出来的地点名字带城市、类别 home、精确坐标；门牌永不进行程。全部虚构值。
 */

const ADDRESS = '虚构路 1 号'
const PROFILE: Profile = {
  places: [
    { name: '家', address: ADDRESS, city: '甲城', coord: [120.1234, 30.5678], cityCoord: [120.1, 30.5] },
    { name: '爸妈家（乙城）', city: '乙城', coord: [121.5, 31.2], cityCoord: [121.4, 31.2] },
    { name: '空家', coord: null, cityCoord: null },
    { name: '没用到', address: '虚构街 9 号', coord: [1, 2], cityCoord: null },
  ],
}

const plan = (opts: { home?: string; places?: string; events?: string } = {}): string => `---
id: t
title: T
destination: X
timezone: UTC
start: 2026-10-01
end: 2026-10-01
home: ${opts.home ?? '家'}
---

## 地点表

\`\`\`trip-places
- name: 早饭铺
  coord: 30.6, 120.2
  category: food
${opts.places ?? ''}
\`\`\`

## Day 1 · 2026-10-01

### 早饭

\`\`\`trip-event
time: "09:00"
category: food
place: 早饭铺
\`\`\`
${opts.events ?? ''}`

const ok = (r: ReturnType<typeof parse>): Trip => {
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  expect(r.trip).not.toBeNull()
  return r.trip!
}
const undeclared = (r: ReturnType<typeof parse>) => r.diagnostics.filter((d) => d.message.includes('未在'))
const named = (t: Trip, prefix: string) => t.places.filter((p) => p.name.startsWith(prefix))

describe('从个人信息库补全住址', () => {
  it('home: 家 从信息库补全：地点名「家（甲城）」、类别 home、精确坐标；trip.home 指向它；没有「未声明」警告；fromProfile 含这个 id', () => {
    const r = parse(plan(), { profile: PROFILE })
    const t = ok(r)
    const home = t.places.find((p) => p.id === t.home)
    expect(home).toEqual({ id: home!.id, name: '家（甲城）', coord: [120.1234, 30.5678], category: 'home' })
    expect(undeclared(r)).toEqual([])
    expect([...r.fromProfile.keys()]).toEqual([home!.id])
    expect(r.fromProfile.get(home!.id)).toBe(PROFILE.places[0])
  })

  it('事件 place: 家 同样补全，与 home 是同一个地点（只补一次）', () => {
    const events = ['### 回家', '', '```trip-event', 'time: "20:00"', 'category: home', 'place: 家', '```', ''].join('\n')
    const r = parse(plan({ events }), { profile: PROFILE })
    const t = ok(r)
    expect(named(t, '家')).toHaveLength(1)
    expect(t.days[0]!.events.find((e) => e.title === '回家')!.placeId).toBe(t.home)
    expect(r.fromProfile.size).toBe(1)
  })

  it('行程地点表里有「家」：用行程的，fromProfile 为空', () => {
    const r = parse(plan({ places: '- name: 家\n  coord: 30.61, 120.21\n  category: home' }), { profile: PROFILE })
    const t = ok(r)
    expect(t.places.find((p) => p.id === t.home)).toMatchObject({ name: '家', coord: [120.21, 30.61] })
    expect(r.fromProfile.size).toBe(0)
  })

  it('地点表里留着旧写法的「家（甲城）」（与补出来的名字相同）：用地点表那条，但在 home: 那行提醒 —— 不能悄悄不用信息库', () => {
    const r = parse(plan({ places: '- name: 家（甲城）\n  category: home' }), { profile: PROFILE })
    const t = ok(r)
    expect(t.places.find((p) => p.id === t.home)).toMatchObject({ name: '家（甲城）', coord: null })
    expect(named(t, '家')).toHaveLength(1)
    expect(r.fromProfile.size).toBe(0)
    const warned = r.diagnostics.filter((d) => d.severity === 'warning' && d.message.includes('信息库'))
    expect(warned.map((d) => d.line)).toEqual([8]) // frontmatter 的 home: 行
    expect(warned[0]!.message).toContain('家（甲城）')
  })

  it('条目还没查（无 city / coord）：名字「空家」、coord null、不警告', () => {
    const r = parse(plan({ home: '空家' }), { profile: PROFILE })
    const t = ok(r)
    expect(t.places.find((p) => p.id === t.home)).toMatchObject({ name: '空家', coord: null, category: 'home' })
    expect(undeclared(r)).toEqual([])
    expect(r.fromProfile.size).toBe(1)
  })

  it('名字已含城市：「爸妈家（乙城）」+ city 乙城 → 名字不变', () => {
    const t = ok(parse(plan({ home: '爸妈家（乙城）' }), { profile: PROFILE }))
    expect(t.places.find((p) => p.id === t.home)!.name).toBe('爸妈家（乙城）')
    expect(profilePlaceName({ name: 'Home (springfield)', city: 'Springfield', coord: null, cityCoord: null })).toBe('Home (springfield)')
    expect(profilePlaceName({ name: '家', city: '甲城', coord: null, cityCoord: null })).toBe('家（甲城）')
    expect(profilePlaceName({ name: '家', coord: null, cityCoord: null })).toBe('家')
  })

  it('门牌不进行程：serialize(trip) 不含「虚构路 1 号」', () => {
    const t = ok(parse(plan(), { profile: PROFILE }))
    expect(serialize(t)).not.toContain(ADDRESS)
    expect(JSON.stringify(t)).not.toContain(ADDRESS)
  })

  it('没被引用的条目不进行程', () => {
    const t = ok(parse(plan(), { profile: PROFILE }))
    expect(t.places.map((p) => p.name).sort()).toEqual(['家（甲城）', '早饭铺'].sort())
  })

  it('不带信息库再解析补全后的文本：parse(serialize(t)).trip 与 t 深相等', () => {
    const events = ['### 回家', '', '```trip-event', 'time: "20:00"', 'category: home', 'place: 家', '```', ''].join('\n')
    const t = ok(parse(plan({ events }), { profile: PROFILE }))
    const again = parse(serialize(t))
    expect(again.trip).toEqual(t)
    expect(again.fromProfile.size).toBe(0)
  })

  it('不传 profile 时行为与现在一致：home: 家 → 自动建档 + 「未声明」警告', () => {
    const r = parse(plan())
    const t = ok(r)
    expect(t.places.find((p) => p.id === t.home)).toMatchObject({ name: '家', coord: null, category: 'home' })
    expect(undeclared(r)).toHaveLength(1)
    expect(r.fromProfile.size).toBe(0)
  })

  it('直接写补出来的名字「家（甲城）」：还是同一个地点，不另建一个同名的', () => {
    const events = ['### 回家', '', '```trip-event', 'time: "20:00"', 'category: home', 'place: 家（甲城）', '```', ''].join('\n')
    const r = parse(plan({ events }), { profile: PROFILE })
    const t = ok(r)
    expect(named(t, '家')).toHaveLength(1)
    expect(t.days[0]!.events.find((e) => e.title === '回家')!.placeId).toBe(t.home)
    expect(parse(serialize(t)).trip).toEqual(t)
  })

  it('先写补出来的名字（home: 家（甲城））、后写「家」：都是信息库那一条 —— 与先后无关，不建空地点、不误报「用的是地点表里的」', () => {
    const events = ['### 回家', '', '```trip-event', 'time: "20:00"', 'category: home', 'place: 家', '```', ''].join('\n')
    const r = parse(plan({ home: '家（甲城）', events }), { profile: PROFILE })
    const t = ok(r)
    const home = t.places.find((p) => p.id === t.home)
    expect(home).toEqual({ id: home!.id, name: '家（甲城）', coord: [120.1234, 30.5678], category: 'home' })
    expect(t.days[0]!.events.find((e) => e.title === '回家')!.placeId).toBe(t.home)
    expect(r.fromProfile.get(home!.id)).toBe(PROFILE.places[0])
    expect(undeclared(r)).toEqual([])
    expect(r.diagnostics.filter((d) => d.message.includes('用的是地点表里'))).toEqual([])
  })

  // 信息库的住址往往离行程很远（家在甲城，行程在千里之外）：离群检查不该拿它报到 frontmatter 或第 1 行
  it('补出来的地点不进离群检查', () => {
    const far = { places: [{ name: '家', city: '甲城', coord: [-80, -40] as [number, number], cityCoord: null }] }
    const places = '- name: 码头\n  coord: 30.61, 120.21\n  category: sight\n- name: 塔\n  coord: 30.62, 120.22\n  category: sight'
    const events = ['### 回家', '', '```trip-event', 'time: "20:00"', 'category: home', 'place: 家', '```', ''].join('\n')
    const r = parse(plan({ places, events, home: '甲' }), { profile: far })
    expect(r.diagnostics.filter((d) => d.message.includes('离其余地点都很远'))).toEqual([])
  })
})
