import { describe, expect, it } from 'vitest'
import type { Day, Leg, Place, Trip } from '@jjj/schema'
import { makeDay, makeLeg, makePlace, makeTrip } from './support/index.ts'
import { ROUTE_PROFILE, decodePolyline, filterGeometry, mergeGeometry, routableLegs, routeKey, serializeGeometry } from '../src/geometry.ts'
import { TRANSPORT_MODES } from '@jjj/schema'

/** Google 官方文档的样例：(38.5,-120.2) (40.7,-120.95) (43.252,-126.453) */
const SAMPLE = '_p~iF~ps|U_ulLnnqC_mqNvxq`@'
/** 只含两个点的一小段，够画一条线 */
const GEOM = '_p~iF~ps|U_ulLnnqC'

describe('decodePolyline', () => {
  it('解出已知样例，且是 [lng, lat] 的 GeoJSON 顺序', () => {
    expect(decodePolyline(SAMPLE)).toEqual([
      [-120.2, 38.5],
      [-120.95, 40.7],
      [-126.453, 43.252],
    ])
  })

  it('空串给空数组', () => {
    expect(decodePolyline('')).toEqual([])
  })

  it('非法字符整条作废，不交出半条路线', () => {
    // 半条路线会在图上画成断在半路的实线，比回退直连更糟 —— 它看起来像是真的
    expect(decodePolyline(SAMPLE + '"')).toEqual([])
    expect(decodePolyline('中文也不行')).toEqual([])
  })

  it('被截断同样整条作废', () => {
    expect(decodePolyline(SAMPLE.slice(0, -1))).toEqual([])
    // 有 lat 没 lng 的半个点对也不行
    expect(decodePolyline('_p~iF')).toEqual([])
  })

  it('精度可调 —— 按 polyline6 解同一串，数值是 1/10', () => {
    expect(decodePolyline(SAMPLE, 6)[0]).toEqual([-12.02, 3.85])
  })
})

// ── 工厂 ────────────────────────────────────────────────────────

const A: [number, number] = [-122.33, 47.6]
const B: [number, number] = [-122.3, 47.65]

const place = (id: string, coord: [number, number] | null): Place => makePlace({ id, coord })
const leg = (from: string | null, to: string | null, mode: Leg['mode'] = 'drive'): Leg =>
  makeLeg({ id: `l-${from}-${to}`, afterEventId: `e-${from}`, from, to, mode })
const day = (legs: Leg[]): Day => makeDay({ legs })
const trip = (days: Day[], places: Place[]): Trip => makeTrip({ days, places })

const doc = (routes: Record<string, { poly: string; from: [number, number]; to: [number, number] }>) => ({
  version: 1,
  routes,
})

describe('routableLegs', () => {
  const places = [place('a', A), place('b', B), place('nc', null)]

  it('可路由模式 + 两端有坐标才算数', () => {
    const t = trip([day([leg('a', 'b')])], places)
    expect(routableLegs(t).map((n) => n.key)).toEqual(['drive|a|b'])
  })

  it('轨道 / 公交 / 轮渡 / 飞行没有公开线路几何，不算', () => {
    const t = trip([day([leg('a', 'b', 'rail'), leg('a', 'b', 'monorail'), leg('a', 'b', 'flight')])], places)
    expect(routableLegs(t)).toEqual([])
  })

  it('端点缺坐标、缺 placeId、首尾同点都不算', () => {
    const t = trip(
      [day([leg('a', 'nc'), leg('a', null), leg(null, 'b'), leg('a', 'a')])],
      [...places, place('a2', A)],
    )
    expect(routableLegs(t)).toEqual([])
  })

  it('一段 leg 一条 —— 同一对地点在不同天重复出现会重复计数', () => {
    const t = trip([day([leg('a', 'b')]), day([leg('a', 'b')])], places)
    const needs = routableLegs(t)
    expect(needs).toHaveLength(2)
    expect(new Set(needs.map((n) => n.key)).size).toBe(1) // 但键相同，请求前去重
  })

  it('住宅那一端和别处一样算路：自己家、行程里写的朋友家都画真实道路（完整版自己看；公开版另由 publicPlan 丢掉）', () => {
    const own = makePlace({ id: 'h', coord: [-122.2, 47.7], category: 'home' })
    const friend = makePlace({ id: 'f', coord: [-122.3, 47.6], category: 'home' })
    const t = trip([day([leg('h', 'a'), leg('a', 'f'), leg('f', 'h')])], [...places, own, friend])
    expect(routableLegs(t).map((n) => n.key)).toEqual(['drive|h|a', 'drive|a|f', 'drive|f|h'])
  })

  it('区域地点（area）那一端不算路：只知道在哪一片，没有真实道路可画', () => {
    const area = makePlace({ id: 'r', coord: [-122.31, 47.62], area: true })
    const t = trip([day([leg('a', 'r'), leg('r', 'b'), leg('a', 'b')])], [...places, area])
    expect(routableLegs(t).map((n) => n.key)).toEqual(['drive|a|b'])
  })

  it('步行与自驾是两条不同的路 —— mode 进键', () => {
    const t = trip([day([leg('a', 'b', 'walk'), leg('a', 'b', 'drive')])], places)
    expect(routableLegs(t).map((n) => n.key)).toEqual(['walk|a|b', 'drive|a|b'])
  })
})

describe('mergeGeometry', () => {
  const places = [place('a', A), place('b', B)]
  const good = doc({ [routeKey('drive', 'a', 'b')]: { poly: GEOM, from: A, to: B } })

  it('端点对得上就填进 leg.geometry', () => {
    const t = trip([day([leg('a', 'b')])], places)
    const r = mergeGeometry(t, good)
    expect(r).toEqual({ needed: 1, used: 1, stale: 0, broken: 0, orphan: 0 })
    expect(t.days[0]!.legs[0]!.geometry).toBe(GEOM)
  })

  it('住宅那一端的路线照样填进去，也进分母（data:check 的「路线 x/y」不会 x > y）', () => {
    const home = makePlace({ id: 'h', coord: [-122.2, 47.7], category: 'home' })
    const withHome = doc({ [routeKey('drive', 'h', 'a')]: { poly: GEOM, from: [-122.2, 47.7], to: A } })
    const t = trip([day([leg('h', 'a')])], [...places, home])
    expect(mergeGeometry(t, withHome)).toEqual({ needed: 1, used: 1, stale: 0, broken: 0, orphan: 0 })
    expect(t.days[0]!.legs[0]!.geometry).toBe(GEOM)
  })

  it('地点坐标改过之后旧路线失效 —— 绝不让线连着旧位置', () => {
    const t = trip([day([leg('a', 'b')])], [place('a', [-122.4, 47.6]), place('b', B)])
    expect(mergeGeometry(t, good)).toMatchObject({ used: 0, stale: 1 })
    expect(t.days[0]!.legs[0]!.geometry).toBeNull()
  })

  it('容差之内的抖动不算改动（约 1 米）', () => {
    const t = trip([day([leg('a', 'b')])], [place('a', [A[0] + 1e-7, A[1]]), place('b', B)])
    expect(mergeGeometry(t, good)).toMatchObject({ used: 1, stale: 0 })
  })

  it('poly 解不开的整条丢弃', () => {
    const t = trip([day([leg('a', 'b')])], places)
    const bad = doc({ [routeKey('drive', 'a', 'b')]: { poly: '坏掉的串', from: A, to: B } })
    expect(mergeGeometry(t, bad)).toMatchObject({ used: 0, broken: 1 })
    expect(t.days[0]!.legs[0]!.geometry).toBeNull()
  })

  it('没人认领的记录记进 orphan —— 派生文件与 plan.md 脱节的信号', () => {
    const t = trip([day([leg('a', 'b')])], places)
    const extra = doc({
      [routeKey('drive', 'a', 'b')]: { poly: GEOM, from: A, to: B },
      [routeKey('drive', 'a', 'gone')]: { poly: GEOM, from: A, to: B },
    })
    expect(mergeGeometry(t, extra)).toMatchObject({ used: 1, orphan: 1 })
  })

  it('mode 不同的记录不会串用', () => {
    const t = trip([day([leg('a', 'b', 'walk')])], places)
    expect(mergeGeometry(t, good)).toMatchObject({ used: 0, orphan: 1 })
    expect(t.days[0]!.legs[0]!.geometry).toBeNull()
  })

  it('文档整份不可用时返回 null，且一个字节都不改 trip', () => {
    const t = trip([day([leg('a', 'b')])], places)
    for (const raw of [null, undefined, 'nope', {}, { version: 2, routes: {} }, { version: 1, routes: null }]) {
      expect(mergeGeometry(t, raw)).toBeNull()
    }
    expect(t.days[0]!.legs[0]!.geometry).toBeNull()
  })

  it('区域地点那一端即使文档里有记录也不填、不进分母 —— 记录没人认领，下次 enrich 会把它清掉', () => {
    const R: [number, number] = [-122.31, 47.62]
    const t = trip([day([leg('a', 'r')])], [...places, makePlace({ id: 'r', coord: R, area: true })])
    const toArea = doc({ [routeKey('drive', 'a', 'r')]: { poly: GEOM, from: A, to: R } })
    expect(mergeGeometry(t, toArea)).toEqual({ needed: 0, used: 0, stale: 0, broken: 0, orphan: 1 })
    expect(t.days[0]!.legs[0]!.geometry).toBeNull()
    expect(filterGeometry(t, toArea)).toBeNull()
  })

  it('needed 是分母：轨道段不进，即使文档里有它的记录', () => {
    const t = trip([day([leg('a', 'b'), leg('a', 'b', 'rail')])], places)
    expect(mergeGeometry(t, good)).toMatchObject({ needed: 1, used: 1 })
  })
})

describe('坏记录只丢弃，绝不抛（派生缓存不能让行程加载失败）', () => {
  const places = [place('a', A), place('b', B)]
  const key = routeKey('drive', 'a', 'b')

  it('poly 不是字符串、端点不是两个数：算解不开，不抛（曾因 charCodeAt 让行程页崩溃）', () => {
    for (const rec of [
      { poly: ['x', 'y'], from: A, to: B },
      { poly: { length: 3 }, from: A, to: B },
      { poly: 42, from: A, to: B },
      { poly: GEOM, from: 'a', to: B },
      { poly: GEOM, from: [1], to: B },
      { poly: GEOM, to: B },
      'nope',
    ]) {
      const t = trip([day([leg('a', 'b')])], places)
      expect(mergeGeometry(t, doc({ [key]: rec as never })), JSON.stringify(rec)).toMatchObject({ used: 0, broken: 1 })
      expect(filterGeometry(t, doc({ [key]: rec as never }))).toBeNull()
    }
  })
})

describe('serializeGeometry', () => {
  it('按键排序、两格缩进、末尾换行 —— 重跑的 diff 只反映真实变化', () => {
    const out = serializeGeometry({ version: 1, routes: { 'walk|b|c': { poly: GEOM, from: A, to: B }, 'drive|a|b': { poly: GEOM, from: A, to: B } } })
    expect(Object.keys(JSON.parse(out).routes)).toEqual(['drive|a|b', 'walk|b|c'])
    expect(out.endsWith('}\n')).toBe(true)
    expect(out).toContain('\n  "routes"')
  })
})

describe('能算路网的交通方式只有一张表', () => {
  it('表里的方式进 routableLegs，表外的不进', () => {
    const places = [place('a', A), place('b', B)]
    for (const mode of TRANSPORT_MODES) {
      const n = routableLegs(trip([day([leg('a', 'b', mode)])], places)).length
      expect(n, mode).toBe(mode in ROUTE_PROFILE ? 1 : 0)
    }
    expect(Object.keys(ROUTE_PROFILE).sort()).toEqual(['bike', 'drive', 'rideshare', 'walk'])
  })
})
