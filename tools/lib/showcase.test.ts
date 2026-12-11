import { describe, expect, it } from 'vitest'
import { parse, serialize } from '@jjj/tripmd'
import { makeDay, makePlace, makeTrip } from '@jjj/tripmd/test-support'
import { anonymizeHome, dropParagraphs } from './showcase.ts'

/** 演示版对来源做的两件事。合成数据 */

const HOME = makePlace({
  id: 'p-home',
  name: '家（甲城）',
  nameEn: 'Jiacheng Home',
  coord: [20.12, 10.34],
  category: 'home',
  note: '甲城某路 1 号',
  url: 'https://example.com/jia',
})
const STATION = makePlace({ id: 'p-b', name: '乙站', coord: [21.5, 11.5] })
const withHome = () => makeTrip({ home: 'p-home', places: [HOME, STATION], days: [makeDay()] })

describe('anonymizeHome：演示版的家只叫「家」', () => {
  it('英文名、坐标、备注、链接都不带；别的地点原样', () => {
    const trip = withHome()
    const out = anonymizeHome(trip)
    expect(out.places[0]).toEqual({ id: 'p-home', name: '家', coord: null, category: 'home' })
    expect(out.places[1]).toBe(trip.places[1])
    expect(out.home).toBe('p-home')
  })

  it('写回文本后原来的名字、坐标、链接一个都不剩，重新解析家仍是 home: 指的那个地点', () => {
    const md = serialize(anonymizeHome(withHome()))
    for (const s of ['甲城', 'Jiacheng', '20.12', '10.34', 'example.com']) expect(md).not.toContain(s)
    const { trip } = parse(md)
    expect(trip!.places.find((p) => p.id === trip!.home)).toMatchObject({ name: '家', coord: null, category: 'home' })
  })

  it('从个人信息库补全出来的「家（甲城）」同样只剩「家」', () => {
    const md = serialize(makeTrip({ places: [STATION], days: [makeDay()] })).replace('\n---\n', '\nhome: 家\n---\n')
    const r = parse(md, { profile: { places: [{ name: '家', address: '甲城某路 1 号', city: '甲城', coord: [20.12, 10.34], cityCoord: null }] } })
    const home = r.trip!.places.find((p) => p.id === r.trip!.home)!
    expect(home.name).toBe('家（甲城）')
    expect(anonymizeHome(r.trip!).places.find((p) => p.id === home.id)).toEqual({ id: home.id, name: '家', coord: null, category: 'home' })
  })

  it('没写 home: 的行程原样返回', () => {
    const trip = makeTrip({ places: [STATION] })
    expect(anonymizeHome(trip)).toBe(trip)
  })
})

describe('dropParagraphs：正文里提到抹掉的值的段落整段不要', () => {
  const MD = [
    '---',
    'id: t',
    'title: 甲 DL7',
    '---',
    '',
    '# 甲 DL7',
    '',
    '开头一段，没提到。',
    '',
    '**机票：** 去程 DL7 已出票。',
    '',
    '```trip-event',
    'notes:',
    '  - DL7 行李',
    '```',
    '',
    '```trip-ref',
    'id: a',
    '',
    'x: DL7 围栏里隔了两个空行',
    '',
    'y: 1',
    '```',
    '',
    '1. 第一条',
    '2. 第二条提到 DL7',
    '',
    '结尾一段。',
    '',
  ].join('\n')
  const mentions = (text: string): boolean => text.includes('DL7')

  it('只删围栏外、不是标题的段落（列表算一段），列出删掉的原文', () => {
    const { dropped } = dropParagraphs(MD, mentions)
    expect(dropped).toEqual(['**机票：** 去程 DL7 已出票。', '1. 第一条\n2. 第二条提到 DL7'])
  })

  it('frontmatter、标题、围栏块（中间有空行也算）原样留下，删完不留多余空行', () => {
    const { md } = dropParagraphs(MD, mentions)
    expect(md).toBe(
      [
        '---',
        'id: t',
        'title: 甲 DL7',
        '---',
        '',
        '# 甲 DL7',
        '',
        '开头一段，没提到。',
        '',
        '```trip-event',
        'notes:',
        '  - DL7 行李',
        '```',
        '',
        '```trip-ref',
        'id: a',
        '',
        'x: DL7 围栏里隔了两个空行',
        '',
        'y: 1',
        '```',
        '',
        '结尾一段。',
        '',
      ].join('\n'),
    )
  })

  it('一段都没提到：文本原样', () => {
    expect(dropParagraphs(MD, () => false)).toEqual({ md: MD, dropped: [] })
  })
})
