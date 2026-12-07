import { describe, expect, it } from 'vitest'
import { TripNotFoundError, retryWorthy } from './TripRepository.ts'

describe('retryWorthy', () => {
  it('网络没通（fetch 抛 TypeError）值得再试一次', () => {
    expect(retryWorthy(new TypeError('Failed to fetch'))).toBe(true)
  })

  it('确定的答案不重试：找不到、解析失败 —— 曾经未知 id 要等一秒的重试才显示「找不到」', () => {
    expect(retryWorthy(new TripNotFoundError('nope'))).toBe(false)
    expect(retryWorthy(new Error('plan.md 第 3 行：…'))).toBe(false)
  })
})
