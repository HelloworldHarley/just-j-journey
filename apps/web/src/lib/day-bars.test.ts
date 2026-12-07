import { describe, expect, it } from 'vitest'
import { BAR_MIN_PCT, dayBarHeights, dayBarLayout } from './day-bars.ts'

describe('dayBarLayout', () => {
  it('短行程条宽触顶 20px', () => {
    expect(dayBarLayout(3, false).barW).toBe(20)
  })
  it('5 天正常算：(104 − 3×4) / 5', () => {
    const { barW, gap } = dayBarLayout(5, false)
    expect(gap).toBe(3)
    expect(barW).toBeCloseTo((104 - 3 * 4) / 5)
  })
  it('超过 12 天缝隙收窄到 1px', () => {
    expect(dayBarLayout(13, false).gap).toBe(1)
  })
  it('长行程条宽触底 3px：宽屏一个月，窄屏 25 天', () => {
    expect(dayBarLayout(31, false).barW).toBe(3)
    expect(dayBarLayout(25, true).barW).toBe(3)
  })
  it('窄屏块宽 80，宽屏 104', () => {
    expect(dayBarLayout(5, true).blockW).toBe(80)
    expect(dayBarLayout(5, false).blockW).toBe(104)
  })

  it('条宽 + 缝隙永远放得下：放不下时块变宽，而不是让 flex 把条压到 3px 以下（#40）', () => {
    // 曾经块宽写死：一个月的行程在窄屏上需要 31×3 + 30 = 123px，块只有 80px，条被挤到 1.6px
    for (const narrow of [true, false]) {
      for (let n = 1; n <= 100; n++) {
        const { blockW, gap, barW } = dayBarLayout(n, narrow)
        expect(n * barW + (n - 1) * gap).toBeLessThanOrEqual(blockW + 1e-9)
        if (n * 3 + (n - 1) * gap <= (narrow ? 100 : 208)) expect(barW).toBeGreaterThanOrEqual(3)
      }
    }
    expect(dayBarLayout(25, true).blockW).toBe(25 * 3 + 24)
  })

  it('块的加宽有上限：窄屏 100px、宽屏 208px，再长的行程条才变细，不把标题那一栏挤没', () => {
    // 窄屏曾经也能加宽到两倍（160px）：35 天的行程在 390 宽的卡片上只给标题留下两个字
    expect(dayBarLayout(35, true).blockW).toBe(100)
    expect(dayBarLayout(78, true).blockW).toBe(100)
    expect(dayBarLayout(78, false).blockW).toBe(208)
    expect(dayBarLayout(35, true).barW).toBeLessThan(3)
  })
})

describe('dayBarHeights', () => {
  it('最长的一天顶满；最短也有 BAR_MIN_PCT，不缩成看不清的线', () => {
    expect(dayBarHeights([{ span: 600 }, { span: 300 }, { span: 0 }])).toEqual([
      100,
      BAR_MIN_PCT + (100 - BAR_MIN_PCT) / 2,
      BAR_MIN_PCT,
    ])
  })

  it('一天都没有安排：全部落在下限，不除以零', () => {
    expect(dayBarHeights([{ span: 0 }, { span: 0 }])).toEqual([BAR_MIN_PCT, BAR_MIN_PCT])
  })
})
