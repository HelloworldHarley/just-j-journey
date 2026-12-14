import { describe, expect, it } from 'vitest'
import { setFrontmatterScalar, setPlaceCoords, setProfileGeo } from '../src/edits.ts'
import { parse } from '../src/parse.ts'
import { parseProfile } from '../src/profile.ts'

/**
 * 定点改写 plan.md：只动要改的那一行，作者手写的其余字节不动。
 * 改哪一行由解析器自己的读法定位 —— 解析器读哪条记录，就改哪条记录。样例全是合成数据。
 */

const head = '---\nid: t\ntitle: T\ndestination: X\ntimezone: UTC\nstart: 2026-10-01\nend: 2026-10-01\n---\n'
const places = (body: string, fence = '```'): string => `${fence}trip-places\n${body}${fence}\n`
const day = '## Day 1 · 2026-10-01\n### A\n```trip-event\ntime: "09:00"\ncategory: sight\nplace: 甲\n```\n'
const coordOf = (md: string, name: string) => parse(md).trip!.places.find((p) => p.name === name)?.coord

describe('setPlaceCoords', () => {
  it('插在 en 之后，没有 en 就插在 name 之后；缩进跟着记录走；其余字节不动', () => {
    const md = head + places('- name: 甲\n  en: Jia Place\n  note: 一段备注\n- name: 乙\n') + day
    const { md: out, skipped } = setPlaceCoords(md, [
      { name: '甲', coord: [135.785, 34.9949] },
      { name: '乙', coord: [135.7, 35] },
    ])
    expect(skipped).toEqual([])
    expect(out).toBe(md.replace('  en: Jia Place\n', '  en: Jia Place\n  coord: 34.9949, 135.785\n').replace('- name: 乙\n', '- name: 乙\n  coord: 35, 135.7\n'))
    expect(coordOf(out, '甲')).toEqual([135.785, 34.9949])
  })

  it('真正的地点块之前的代码示例不会被误改（曾按字面找第一个 ```trip-places 行）', () => {
    const sample = '## 写法说明\n````markdown\n```trip-places\n- name: 甲\n```\n````\n## 地点\n'
    const md = head + sample + places('- name: 甲\n') + day
    const { md: out } = setPlaceCoords(md, [{ name: '甲', coord: [1, 2] }])
    expect(out.indexOf('coord:')).toBeGreaterThan(out.lastIndexOf('```trip-places'))
    expect(out.slice(0, out.lastIndexOf('```trip-places'))).toBe(md.slice(0, md.lastIndexOf('```trip-places')))
    expect(coordOf(out, '甲')).toEqual([1, 2])
  })

  it('~~~ 围栏、name 不在第一个键的记录也找得到', () => {
    const md = head + places('- en: Jia\n  name: 甲\n', '~~~') + day
    const { md: out, skipped } = setPlaceCoords(md, [{ name: '甲', coord: [1, 2] }])
    expect(skipped).toEqual([])
    expect(coordOf(out, '甲')).toEqual([1, 2])
  })

  it('已有坐标、找不到、一行写完的 {…}：跳过并说明原因', () => {
    const md = head + places('- name: 甲\n  coord: 1, 2\n- {name: 乙, en: Yi}\n') + day
    const { md: out, skipped } = setPlaceCoords(md, [
      { name: '甲', coord: [3, 4] },
      { name: '乙', coord: [3, 4] },
      { name: '丙', coord: [3, 4] },
    ])
    expect(out).toBe(md)
    expect(skipped.map((s) => s.name)).toEqual(['甲', '乙', '丙'])
  })

  it('多行的 en（折行的普通写法、> 块）：插在值的最后一行之后 —— 名字与地点 id 一个字不变', () => {
    for (const en of ['  en: Some Very Long\n    Place Name\n', '  en: >-\n    Some Very Long\n    Place Name\n']) {
      const md = head + places(`- name: 甲\n${en}  category: sight\n`) + day
      const before = parse(md).trip!.places[0]!
      const { md: out, skipped } = setPlaceCoords(md, [{ name: '甲', coord: [1, 2] }])
      expect(skipped, en).toEqual([])
      const after = parse(out)
      expect(after.diagnostics, en).toEqual(parse(md).diagnostics)
      expect(after.trip!.places[0], en).toEqual({ ...before, coord: [1, 2] })
    }
  })

  it('数字形态的地名（0812）按作者写的认，不按 YAML 读出来的 812', () => {
    const md = head + places('- name: 0812\n') + day.replace('place: 甲', 'place: "0812"')
    const { md: out, skipped } = setPlaceCoords(md, [{ name: '0812', coord: [1, 2] }])
    expect(skipped).toEqual([])
    expect(coordOf(out, '0812')).toEqual([1, 2])
  })

  it('CRLF 的文件改出来还是 CRLF', () => {
    const md = (head + places('- name: 甲\n') + day).replace(/\n/g, '\r\n')
    const { md: out } = setPlaceCoords(md, [{ name: '甲', coord: [1, 2] }])
    expect(out).toContain('- name: 甲\r\n  coord: 2, 1\r\n')
    expect(out.replace(/\r\n/g, '')).not.toContain('\n')
  })
})

describe('setFrontmatterScalar 与解析器认同一段 frontmatter', () => {
  it('只用 \\r 换行的文件：解析器认得，改写也认得（曾抛「缺少 frontmatter」）', () => {
    const md = (head + day).replace(/\n/g, '\r')
    expect(parse(md).trip).not.toBeNull()
    expect(setFrontmatterScalar(md, 'visibility', 'public')).toContain('visibility: public\r---\r')
  })
})

/** 个人信息库：`enrich --profile --apply` 把查到的城市、门口坐标、城市中心写回 profile.md。全部虚构值 */
describe('setProfileGeo', () => {
  const PROFILE = [
    '# 个人信息',
    '',
    '常用住址写在这里。',
    '',
    '```profile-places',
    '  - name: 家',
    '    address: 虚构路 1 号',
    '  - name: 爸妈家',
    '    address: 虚构街 2 号',
    '    coord: 31.2, 121.5',
    '  - name: 空家',
    '  - {name: 一行家, address: 虚构巷 3 号}',
    '```',
    '',
  ].join('\n')
  const geo = (name: string) => ({ name, coord: [120.1234, 30.5678] as [number, number], city: '甲城', cityCoord: [120.0512, 30.4871] as [number, number] })

  it('插三行：在 address 之后、缩进同记录、只改目标记录；写完 parseProfile 零 error', () => {
    const { md, skipped } = setProfileGeo(PROFILE, [geo('家')])
    expect(skipped).toEqual([])
    expect(md).toBe(PROFILE.replace('    address: 虚构路 1 号\n', '    address: 虚构路 1 号\n    city: 甲城\n    coord: 30.5678, 120.1234\n    city_coord: 30.4871, 120.0512\n'))
    const { profile, diagnostics } = parseProfile(md)
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(profile!.places[0]).toEqual({ name: '家', address: '虚构路 1 号', city: '甲城', coord: [120.1234, 30.5678], cityCoord: [120.0512, 30.4871] })
  })

  it('没有 address：插在 name 之后', () => {
    const { md } = setProfileGeo(PROFILE, [geo('空家')])
    expect(md).toContain('  - name: 空家\n    city: 甲城\n    coord: 30.5678, 120.1234\n    city_coord: 30.4871, 120.0512\n')
  })

  it('已有的字段跳过并说明（已有 coord 不覆盖），缺的照插', () => {
    const { md, skipped } = setProfileGeo(PROFILE, [geo('爸妈家')])
    expect(skipped).toEqual([{ name: '爸妈家', why: '已经有 coord 了，保留原值' }])
    expect(md).toContain('    address: 虚构街 2 号\n    city: 甲城\n    city_coord: 30.4871, 120.0512\n    coord: 31.2, 121.5\n')
    expect(parseProfile(md).profile!.places[1]!.coord).toEqual([121.5, 31.2])
  })

  it('找不到记录、一行写完的 {…}：跳过并说明，文本不动', () => {
    const { md, skipped } = setProfileGeo(PROFILE, [geo('不存在'), geo('一行家')])
    expect(md).toBe(PROFILE)
    expect(skipped.map((s) => s.name)).toEqual(['不存在', '一行家'])
  })

  it('城市没查到（city / cityCoord 为 null）：只写 coord', () => {
    const { md, skipped } = setProfileGeo(PROFILE, [{ ...geo('家'), city: null, cityCoord: null }])
    expect(skipped).toEqual([])
    expect(md).toBe(PROFILE.replace('    address: 虚构路 1 号\n', '    address: 虚构路 1 号\n    coord: 30.5678, 120.1234\n'))
  })

  it('written 只列真插了行的记录：整条跳过的、字段全有的不算', () => {
    const full = PROFILE.replace('    address: 虚构街 2 号\n    coord: 31.2, 121.5\n', '    address: 虚构街 2 号\n    city: 甲城\n    coord: 31.2, 121.5\n    city_coord: 30.4871, 120.0512\n')
    const { written } = setProfileGeo(full, [geo('家'), geo('爸妈家'), geo('不存在'), geo('一行家')])
    expect(written).toEqual(['家'])
  })

  it('城市名要引号时加引号（YAML 会把 `a: b` 读成键值）', () => {
    const { md } = setProfileGeo(PROFILE, [{ ...geo('家'), city: 'St. Louis: Downtown' }])
    expect(parseProfile(md).profile!.places[0]!.city).toBe('St. Louis: Downtown')
  })
})
