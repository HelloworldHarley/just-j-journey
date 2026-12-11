import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { removeTrees, tempTree } from '@jjj/datadir/test-support'
import { isPrivatePlace, parse, publicPlan, routableLegs, setFrontmatterScalar } from '@jjj/tripmd'
import { edit } from '@jjj/tripmd/test-support'
import { stagePublic } from './stage-public.ts'

/**
 * 公开版暂存目录的生成 —— 拿合成 fixture 拼一个数据目录：一份 public（带路网缓存）、一份 private、一份 `_` 示范、名片 + 头像。
 * 路网缓存里三条记录：一条两端都不私密、对得上公开版 trip（留）、一条按完整版民宿 id 与精确坐标算的（丢 —— 这就是门牌从旁路泄漏的那条）、一条无人认领（丢）。
 * fixture 里的自驾段都通到民宿（公开版一律不带），所以把一段公交改成步行，得到那条该留的。
 */
const FIXTURE = edit(
  readFileSync(join(import.meta.dirname, '../../packages/tripmd/test/fixtures/sanitize-full.md'), 'utf8'),
  'to_next: {mode: bus, minutes: 20, label: 206 路到五条坂}',
  'to_next: {mode: walk, minutes: 20}',
)
/** 只含两个点的一小段 polyline5，够画一条线 */
const GEOM = '_p~iF~ps|U_ulLnnqC'
let src: string
let stage: string

beforeAll(() => {
  const full = parse(FIXTURE).trip!
  const pub = publicPlan(full).trip!
  const kept = routableLegs(pub).find((n) => !isPrivatePlace(n.from) && !isPrivatePlace(n.to))!
  const leaked = routableLegs(full).find((n) => n.key !== kept.key) ?? routableLegs(full)[0]!
  const doc = {
    version: 1,
    routes: {
      [kept.key]: { poly: GEOM, from: kept.from.coord, to: kept.to.coord },
      [leaked.key]: { poly: GEOM, from: leaked.from.coord, to: leaked.to.coord },
      'drive|p-nobody|p-nowhere': { poly: GEOM, from: [0, 0], to: [1, 1] },
    },
  }
  // 行程 id 必须等于目录名：同一份 fixture 放进三个目录，各自改 id
  const at = (id: string): string => setFrontmatterScalar(FIXTURE, 'id', id)
  src = tempTree('stage-src', {
    'pub/plan.md': at('pub'), // fixture 自带 visibility: public
    'pub/geometry.json': JSON.stringify(doc),
    'pub/calendar.ics': 'BEGIN:VCALENDAR',
    'priv/plan.md': setFrontmatterScalar(at('priv'), 'visibility', null),
    '_demo/plan.md': at('_demo'),
    'space.md': '---\nname: 测试\navatar: avatar.png\ntips:\n  - {label: 微信, image: tips/wx.png}\n---\n',
    'avatar.png': 'png',
    'tips/wx.png': 'png',
    'stray.txt': 'not yours',
  })
  stage = join(tempTree('stage-out'), 'public')
})
afterAll(() => removeTrees(src, dirname(stage)))

describe('stagePublic', () => {
  it('只收 public 且非示范的行程；manifest 只有它；名片与引用的文件随行；ics 与杂物不带', () => {
    const r = stagePublic(src, stage)
    expect(r.staged.map((t) => t.id)).toEqual(['pub'])
    expect(r.skipped).toEqual(['priv'])
    expect(JSON.parse(readFileSync(join(stage, 'manifest.json'), 'utf8'))).toEqual({ trips: [{ id: 'pub', visibility: 'public' }] })
    // 点开头的暂存标记只给公开构建认，copyDataTree 不把它拷进产物
    expect(readdirSync(stage).sort()).toEqual(['.jjj-public-stage', 'avatar.png', 'manifest.json', 'pub', 'space.md', 'tips'])
    expect(readdirSync(join(stage, 'pub')).sort()).toEqual(['geometry.json', 'plan.md'])
    expect(existsSync(join(stage, 'tips', 'wx.png'))).toBe(true)
  })
  it('plan.md 是抹过的；geometry.json 只剩对得上公开版的那一条，民宿那条与孤儿都没了', () => {
    stagePublic(src, stage)
    const md = readFileSync(join(stage, 'pub', 'plan.md'), 'utf8')
    // 班次、座位、硬约束不发；接驳长途（去程 $842、返程 $715）的票价也不发 —— 行程中间的长途票价照发
    expect(md).not.toMatch(/number:|seat:|trip-constraints|\$842|\$715/)
    expect(md).toContain('price: "¥11,220"')
    const geo = JSON.parse(readFileSync(join(stage, 'pub', 'geometry.json'), 'utf8')) as { routes: Record<string, unknown> }
    const [staged] = stagePublic(src, stage).staged
    expect(Object.keys(geo.routes)).toHaveLength(1)
    expect(staged!.routes).toEqual({ kept: 1, total: 3 })
    // 完整版民宿的英文名（门牌形态）不能出现在任何暂存文件里
    for (const f of ['pub/plan.md', 'pub/geometry.json']) {
      expect(readFileSync(join(stage, f), 'utf8'), f).not.toMatch(/777 Made Up Road|made-up-road/i)
    }
  })
  it('数据目录里有 profile.md：暂存目录里没有它；引用它的公开行程，家钉在城市中心，门牌与精确坐标都不在', () => {
    const fixture = (f: string): string => readFileSync(join(import.meta.dirname, '../../packages/tripmd/test/fixtures', f), 'utf8')
    const tree = tempTree('stage-profile', { 'profile.md': fixture('profile.md'), 't/plan.md': fixture('profile-home.md') })
    const out = join(tempTree('stage-profile-out'), 'public')
    expect(stagePublic(tree, out).staged.map((t) => t.id)).toEqual(['t'])
    expect(readdirSync(out).sort()).toEqual(['.jjj-public-stage', 'manifest.json', 't'])
    const md = readFileSync(join(out, 't', 'plan.md'), 'utf8')
    expect(md).toContain('家（甲城）')
    expect(md).toContain('coord: 30.5, 120.1')
    expect(md).not.toMatch(/虚构路 1 号|30\.5678|120\.1234|30\.57|120\.12\b/)
    removeTrees(tree, dirname(out))
  })
  it('名片引用行程目录里的文件：抛错，什么都不发 —— 私密行程的原文、目录名都不能随名片出去', () => {
    const tree = tempTree('stage-asset', {
      'priv/plan.md': setFrontmatterScalar(setFrontmatterScalar(FIXTURE, 'id', 'priv'), 'visibility', null),
      'priv/cover.png': 'png',
      'space.md': '---\nname: 测试\navatar: priv/cover.png\n---\n',
    })
    expect(() => stagePublic(tree, stage)).toThrow('行程目录')
    removeTrees(tree)
  })
  it('数据目录不存在：抛可读的错', () => {
    expect(() => stagePublic(join(src, 'nope'), stage)).toThrow('数据目录不存在')
  })
})
