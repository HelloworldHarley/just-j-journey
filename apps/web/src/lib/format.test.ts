import { describe, expect, it } from 'vitest'
import { fmtDurationZh, shortDate } from './format.ts'

describe('shortDate', () => {
  it('"2026-10-01" → "10/01"', () => {
    expect(shortDate('2026-10-01')).toBe('10/01')
    expect(shortDate('2026-01-31')).toBe('01/31')
  })
})

describe('fmtDurationZh', () => {
  it('不足一小时只报分', () => {
    expect(fmtDurationZh(45)).toBe('45 分')
  })
  it('整小时不带零分', () => {
    expect(fmtDurationZh(120)).toBe('2 小时')
  })
  it('小时 + 分', () => {
    expect(fmtDurationZh(170)).toBe('2 小时 50 分')
  })
})
