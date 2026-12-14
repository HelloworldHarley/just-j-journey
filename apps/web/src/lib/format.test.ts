import { describe, expect, it } from 'vitest'
import { pageTitle, shortDate, spanLabel } from './format.ts'

describe('shortDate', () => {
  it('"2026-10-01" → "10/01"', () => {
    expect(shortDate('2026-10-01')).toBe('10/01')
    expect(shortDate('2026-01-31')).toBe('01/31')
  })
})

describe('spanLabel', () => {
  it('从几点到几点', () => {
    expect(spanLabel({ from: 9 * 60 + 20, to: 19 * 60 + 30 })).toBe('09:20–19:30')
  })

  it('一天只有一个时刻（几张卡同一时刻、都没写结束）→ 只写一个钟点，不写「19:05–19:05」', () => {
    expect(spanLabel({ from: 19 * 60 + 5, to: 19 * 60 + 5 })).toBe('19:05')
  })
})

describe('pageTitle', () => {
  it('行程页：浏览器标签页标题带上行程名 —— 手机上行程页头部放不下标题，标签页、历史记录、加到主屏都用它', () => {
    expect(pageTitle('演示行程 · 东京箱根京都')).toBe('演示行程 · 东京箱根京都 · Just J Journey')
  })

  it('还没有行程名（加载中）→ 站名本身，与 index.html 的 <title> 一致', () => {
    expect(pageTitle('')).toBe('Just J Journey')
  })
})
