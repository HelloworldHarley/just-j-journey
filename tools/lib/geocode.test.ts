import { describe, expect, it } from 'vitest'
import { geocodeQueries, judgeHit, viewboxOf } from './geocode.ts'

describe('geocodeQueries：从最全到最短', () => {
  it('en 里有门牌：整串之后先按门牌查，再退回按店名查', () => {
    // 连锁店按店名查会落到同名的另一家分店，门牌才认得出是哪一家
    expect(geocodeQueries({ name: 'x', nameEn: 'Blue Door Noodle, 88 Harbor St' })).toEqual([
      'Blue Door Noodle, 88 Harbor St',
      '88 Harbor St',
      'Blue Door Noodle',
      'Blue Door',
    ])
  })

  it('门牌查询从门牌那段一直取到末尾（城市一起带上）', () => {
    expect(geocodeQueries({ name: 'x', nameEn: 'Lantern Cafe, 12 Pine Rd, Springfield' })[1]).toBe('12 Pine Rd, Springfield')
  })

  it('门牌只认紧跟店名的那一段：欧式地址（街名在前、邮编起头的段在后）不出门牌查询', () => {
    // 曾经：任何以数字起头的段都当门牌，「00153 Roma」这种邮编段总能查到个片区中心，店名再也轮不到
    expect(geocodeQueries({ name: 'x', nameEn: 'Trattoria Verde, Via Lunga 29, 00153 Roma' })).toEqual([
      'Trattoria Verde, Via Lunga 29, 00153 Roma',
      'Trattoria Verde',
    ])
  })

  it('没有逗号：与挪进 lib 之前的退让序列逐项相同', () => {
    // 期望值是挪动前 enrich.ts 的 candidates 跑出来的
    expect(geocodeQueries({ name: 'x', nameEn: 'Grand Harbor Oyster House Pier 9 Portland' })).toEqual([
      'Grand Harbor Oyster House Pier 9 Portland',
      'Grand Harbor Oyster House Pier 9',
      'Grand Harbor Oyster House Pier',
      'Grand Harbor Oyster House',
      'Grand Harbor Oyster',
      'Grand Harbor',
    ])
  })
})

describe('judgeHit：结果可不可信，说清理由', () => {
  const place = { nameEn: 'Blue Door Noodle, 88 Harbor St' }
  const queries = geocodeQueries({ name: 'x', ...place })

  it('有门牌却是按店名查到的 → 提醒可能是另一家分店', () => {
    const doubt = judgeHit({ place, query: 'Blue Door Noodle', queries, inBox: true })
    expect(doubt).toContain('可能是同名的另一家分店')
  })

  it('按门牌查到的 → 不提分店，也不算砍词', () => {
    expect(judgeHit({ place, query: '88 Harbor St', queries, inBox: true })).toBe('')
  })

  it('店名本身以数字起头，按店名查到的照样提醒分店', () => {
    // 曾经：「数字起头」既用来认门牌又用来判落点，以数字起头的连锁店名被当成门牌，提醒丢了
    const chain = { nameEn: '7 Lanterns Bakery, 410 Elm Ave, Fairview' }
    const doubt = judgeHit({ place: chain, query: '7 Lanterns Bakery', queries: geocodeQueries({ name: 'x', ...chain }), inBox: true })
    expect(doubt).toContain('可能是同名的另一家分店')
  })

  it('en 里没有门牌 → 退到店名也不提分店（没有更准的可查）', () => {
    const plain = { nameEn: 'Grand Harbor Oyster House Pier 9 Portland' }
    const doubt = judgeHit({ place: plain, query: 'Grand Harbor Oyster House', queries: geocodeQueries({ name: 'x', ...plain }), inBox: true })
    expect(doubt).not.toContain('分店')
  })
})

describe('viewboxOf：给 Nominatim 的软偏置窗口', () => {
  it('不用住宅和民宿的坐标 —— 框的边减 0.5 就是它的精确位置', () => {
    const box = viewboxOf([
      { coord: [-120, 40], category: 'sight' },
      { coord: [-100, 30], category: 'home' },
      { coord: [-90, 50], category: 'homestay' },
    ])
    expect(box).toEqual([-120.5, 39.5, -119.5, 40.5])
  })

  it('只剩私密地点时不给 viewbox', () => {
    expect(viewboxOf([{ coord: [-100, 30], category: 'home' }])).toBeNull()
  })

  it('没坐标的地点不参与', () => {
    expect(viewboxOf([{ coord: null, category: 'sight' }])).toBeNull()
  })
})
