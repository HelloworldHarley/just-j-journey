import { describe, expect, it } from 'vitest'
import { setFrontmatterScalar, setPlaceCoords } from '../src/edits.ts'
import { parse } from '../src/parse.ts'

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
