import { describe, expect, it } from 'vitest'
import { cityOf, geocodeQueries, judgeAddressHit, judgeHit, viewboxOf } from './geocode.ts'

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

  it('只匹配到行政区划中心：具体的店要提醒，区域地点（area）要的就是中心，不提', () => {
    const town = { nameEn: 'Lakeview, Fairview' }
    const qs = geocodeQueries({ name: 'x', ...town })
    expect(judgeHit({ place: town, query: qs[0]!, queries: qs, addresstype: 'suburb', inBox: true })).toContain('只匹配到 suburb 中心')
    expect(judgeHit({ place: { ...town, area: true }, query: qs[0]!, queries: qs, addresstype: 'suburb', inBox: true })).toBe('')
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

describe('cityOf：Nominatim 地址明细里的城市名', () => {
  it('依次取 city、town、village、hamlet、municipality', () => {
    expect(cityOf({ city: '甲城', town: '乙镇', county: '丙县' })).toBe('甲城')
    expect(cityOf({ town: '乙镇', village: '丁村' })).toBe('乙镇')
    expect(cityOf({ village: '丁村', hamlet: '戊屯' })).toBe('丁村')
    expect(cityOf({ hamlet: '戊屯', municipality: '己市' })).toBe('戊屯')
    expect(cityOf({ municipality: '己市', county: '丙县' })).toBe('己市')
  })
  it('都没有、或没有明细：null', () => {
    expect(cityOf({ county: '丙县', state: '庚省' })).toBeNull()
    expect(cityOf(undefined)).toBeNull()
  })
})

// 信息库住址按门牌查：不报「没有 en」、不报「按店名查到」、没有地点框 —— 只剩落点粗不粗
describe('judgeAddressHit：按门牌查到的结果可不可信', () => {
  const ADDRESS = '1 Example Rd, Springfield'
  it('落到门牌（结果带门牌号）：可信', () => {
    expect(judgeAddressHit(ADDRESS, { addresstype: 'building', houseNumber: true })).toBe('')
  })
  it('只匹配到行政区划中心：提醒', () => {
    expect(judgeAddressHit(ADDRESS, { addresstype: 'city', houseNumber: false })).toBe('⚠ 只匹配到 city 中心')
  })
  it('结果里没有门牌号（只落在街道上）：提醒', () => {
    expect(judgeAddressHit(ADDRESS, { addresstype: 'road', houseNumber: false })).toBe('⚠ 结果里没有门牌号，可能只落在街道上')
  })
  it('与 judgeHit 的口径一致：这组入参下 judgeHit 只会报行政区划那一条', () => {
    for (const addresstype of ['building', 'city', 'road', undefined]) {
      expect(judgeHit({ place: { nameEn: ADDRESS }, query: ADDRESS, queries: [ADDRESS], addresstype, inBox: null })).toBe(addresstype === 'city' ? '⚠ 只匹配到 city 中心' : '')
    }
  })
})
