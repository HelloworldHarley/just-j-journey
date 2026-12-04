import { describe, expect, it } from 'vitest'
import { storedOverrides } from './useTripOverrides.ts'
import { storedIds } from './useFavorites.ts'

/** 收藏与改名从本地存储读出来的样子：坏数据只丢坏的那部分，绝不抛 */
describe('storedOverrides', () => {
  it('存进去一个 null 不再让首页白屏（曾在组件初始化时 null[tripId] 抛错）', () => {
    expect(storedOverrides('null')).toEqual({})
    expect(storedOverrides('[1]')).toEqual({})
  })

  it('只收「行程 id → 非空字符串标题」', () => {
    const all = storedOverrides(JSON.stringify({ a: { title: '新名字' }, b: null, c: { title: 3 }, d: { title: '' }, e: 'x' }))
    expect(all).toEqual({ a: { title: '新名字' } })
  })
})

describe('storedIds', () => {
  it('不是数组 → 空；混进来的非字符串丢掉', () => {
    expect(storedIds('5').size).toBe(0)
    expect(storedIds('{"a":1}').size).toBe(0)
    expect([...storedIds(JSON.stringify(['d1e', 2, null, 'd2e']))]).toEqual(['d1e', 'd2e'])
  })
})
