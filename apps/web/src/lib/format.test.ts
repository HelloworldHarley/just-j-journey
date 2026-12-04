import { describe, expect, it } from 'vitest'
import { shortDate } from './format.ts'

describe('shortDate', () => {
  it('"2026-10-01" → "10/01"', () => {
    expect(shortDate('2026-10-01')).toBe('10/01')
    expect(shortDate('2026-01-31')).toBe('01/31')
  })
})
