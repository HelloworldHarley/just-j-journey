import { describe, expect, it } from 'vitest'
import { makePlace } from '@jjj/tripmd/test-support'
import { directionsUrl, placeUrl } from './maplink.ts'

/**
 * 地图深链。坐标在数据里是 [lng, lat]（GeoJSON 顺序），链接里一律写「纬度,经度」——
 * 写反了点开就是另一个半球。合成地点，不用真实行程的值
 */
const shop = makePlace({ id: 'p-shop', name: '甲店', nameEn: 'Shop Alpha', coord: [135.76, 35.005] })
const station = makePlace({ id: 'p-station', name: '乙站', coord: [135.758, 34.985] })
const bare = makePlace({ id: 'p-bare', name: '丙山', coord: null })

const params = (url: string): URLSearchParams => new URL(url).searchParams

describe('placeUrl', () => {
  it('Apple：地名 + ll（纬度,经度）', () => {
    const p = params(placeUrl(shop, 'apple'))
    expect(p.get('q')).toBe('Shop Alpha')
    expect(p.get('ll')).toBe('35.005,135.76')
  })

  it('Google：有 place_id 走官方 API 形式', () => {
    const p = params(placeUrl({ ...shop, gmapsPlaceId: 'ChIJabc' }, 'google'))
    expect(p.get('query')).toBe('Shop Alpha')
    expect(p.get('query_place_id')).toBe('ChIJabc')
  })

  it('Google：没有 place_id、有坐标 → 按地名搜、地图中心钉在「纬度,经度」', () => {
    expect(placeUrl(shop, 'google')).toBe('https://www.google.com/maps/search/Shop%20Alpha/@35.005,135.76,16z')
  })

  it('没有坐标也能用：只按地名搜', () => {
    expect(params(placeUrl(bare, 'google')).get('query')).toBe('丙山')
    expect(params(placeUrl(bare, 'apple')).has('ll')).toBe(false)
  })
})

describe('directionsUrl', () => {
  it('Apple：终点地名 + ll（纬度,经度），起点地名，出行方式按交通方式换', () => {
    const p = params(directionsUrl(station, shop, 'walk', 'apple'))
    expect(p.get('daddr')).toBe('Shop Alpha')
    expect(p.get('ll')).toBe('35.005,135.76')
    expect(p.get('saddr')).toBe('乙站')
    expect(p.get('dirflg')).toBe('w')
    expect(params(directionsUrl(null, shop, 'rail', 'apple')).get('dirflg')).toBe('r')
  })

  it('Google：travelmode 按交通方式换；没有起点就不写 origin', () => {
    const p = params(directionsUrl(station, shop, 'bike', 'google'))
    expect(p.get('travelmode')).toBe('bicycling')
    expect(p.get('origin')).toBe('乙站')
    expect(params(directionsUrl(null, shop, 'rideshare', 'google')).get('travelmode')).toBe('driving')
    expect(params(directionsUrl(null, shop, 'flight', 'google')).has('origin')).toBe(false)
  })
})
