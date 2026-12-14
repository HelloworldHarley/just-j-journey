import { describe, expect, it } from 'vitest'
import type { Day, Rental, TripEvent } from '@jjj/schema'
import {
  nowLinePct,
  weekPageCount,
  weekPageDays,
  weekPageOf,
  POINT_H,
  POINT_SPAN_MIN,
  PX_PER_HOUR,
  axisHeightPx,
  computeWeekAxis,
  hourTicks,
  dayColumnMinPx,
  laneSlot,
  minuteToPct,
  rentalBandForColumn,
  rentalBandsForWeek,
  visualSpan,
  type WeekAxis,
} from './week-axis.ts'
import { makeDay, makeEvent } from '@jjj/tripmd/test-support'
import { packLanes } from './lanes.ts'

let evSeq = 0
const ev = (startMin: number, endMin: number): TripEvent => makeEvent({ id: `e${++evSeq}`, startMin, endMin })

const day = (date: string, ...events: TripEvent[]): Day => makeDay({ date, events })

const rental = (from: string, fromMin: number, to: string, toMin: number): Rental =>
  ({
    what: '车',
    from: { raw: from, date: from, minute: fromMin },
    to: { raw: to, date: to, minute: toMin },
  }) as Rental

const axis: WeekAxis = { from: 7 * 60, to: 23 * 60 }

describe('computeWeekAxis', () => {
  it('取全页最早/最晚并向整点外扩', () => {
    const a = computeWeekAxis([
      day('2026-10-01', ev(7 * 60 + 15, 9 * 60)),
      day('2026-10-02', ev(10 * 60, 22 * 60 + 40)),
    ])
    expect(a).toEqual({ from: 7 * 60, to: 23 * 60 })
  })

  it('内容很少时撑到 8 小时下限', () => {
    const a = computeWeekAxis([day('2026-10-01', ev(10 * 60, 11 * 60))])
    expect(a.to - a.from).toBe(8 * 60)
    expect(a.from).toBe(10 * 60)
  })

  it('深夜事件顶到上限时改为往上补，仍是 8 小时', () => {
    const a = computeWeekAxis([day('2026-10-01', ev(25 * 60, 25 * 60 + 30))])
    expect(a.to - a.from).toBe(8 * 60)
    expect(a.to).toBeLessThanOrEqual(30 * 60)
  })

  it('一页全是空天时给一个可用的默认轴，不返回 Infinity', () => {
    const a = computeWeekAxis([day('2026-10-01')])
    expect(Number.isFinite(a.from) && Number.isFinite(a.to)).toBe(true)
    expect(a.to).toBeGreaterThan(a.from)
  })

  it('跨午夜的事件把轴往后延，而不是回卷到 01:00', () => {
    const a = computeWeekAxis([day('2026-10-01', ev(20 * 60, 25 * 60))])
    expect(a.to).toBeGreaterThanOrEqual(25 * 60)
    expect(a.from).toBe(20 * 60)
  })
})

describe('minuteToPct', () => {
  it('轴内线性换算', () => {
    expect(minuteToPct(15 * 60, axis)).toBeCloseTo(50, 6)
  })

  it('恰好等于两端得 0 与 100（防差 1）', () => {
    expect(minuteToPct(axis.from, axis)).toBe(0)
    expect(minuteToPct(axis.to, axis)).toBe(100)
  })

  it('超出两端钳住', () => {
    expect(minuteToPct(0, axis)).toBe(0)
    expect(minuteToPct(48 * 60, axis)).toBe(100)
  })
})

describe('rentalBandForColumn', () => {
  const r = rental('2026-10-02', 11 * 60 + 30, '2026-10-05', 11 * 60 + 20)

  it('取车日从取车时刻铺到列底', () => {
    const b = rentalBandForColumn(r, '2026-10-02', axis)!
    expect(b.topPct).toBeCloseTo(minuteToPct(11 * 60 + 30, axis), 6)
    expect(b.bottomPct).toBe(100)
  })

  it('中间日铺满整列', () => {
    expect(rentalBandForColumn(r, '2026-10-03', axis)).toMatchObject({
      topPct: 0,
      bottomPct: 100,
    })
  })

  it('还车日从列顶铺到还车时刻', () => {
    const b = rentalBandForColumn(r, '2026-10-05', axis)!
    expect(b.topPct).toBe(0)
    expect(b.bottomPct).toBeCloseTo(minuteToPct(11 * 60 + 20, axis), 6)
  })

  it('不在租期内返回 null', () => {
    expect(rentalBandForColumn(r, '2026-10-01', axis)).toBeNull()
    expect(rentalBandForColumn(r, '2026-10-06', axis)).toBeNull()
  })

  it('轴跨午夜时中间日与取车日铺到轴底，不在 24:00 停', () => {
    // 夜游行程的轴可以到 25:00+。带只铺到 1440 的话，午夜之后
    // 那一小时没有底色 —— 而那段时间人明明还有车
    const lateAxis: WeekAxis = { from: 18 * 60, to: 26 * 60 }
    expect(rentalBandForColumn(r, '2026-10-03', lateAxis)!.bottomPct).toBe(100)
    expect(rentalBandForColumn(r, '2026-10-02', lateAxis)!.bottomPct).toBe(100)
  })

  it('单日租车只有中段', () => {
    const one = rental('2026-10-02', 9 * 60, '2026-10-02', 18 * 60)
    const b = rentalBandForColumn(one, '2026-10-02', axis)!
    expect(b.topPct).toBeGreaterThan(0)
    expect(b.bottomPct).toBeLessThan(100)
  })

  it('整段落在轴外：不产出带（曾产出一条零高度的带，照样渲染一个空 div）', () => {
    const night = rental('2026-10-02', 2 * 60, '2026-10-02', 5 * 60)
    expect(rentalBandForColumn(night, '2026-10-02', axis)).toBeNull()
  })

  it('轴跨午夜、凌晨还车：前一天那列只铺到还车时刻，不铺到轴底（#41）', () => {
    // 轴 20:00–28:00，10-03 01:00 还车 → 10-02 那列铺到 25:00 =（25−20）/ 8 = 62.5%
    const lateAxis: WeekAxis = { from: 20 * 60, to: 28 * 60 }
    const r2 = rental('2026-10-01', 10 * 60, '2026-10-03', 60)
    expect(rentalBandForColumn(r2, '2026-10-02', lateAxis)!.bottomPct).toBeCloseTo(62.5, 6)
    // 还车那天的列从 20:00 起，01:00 早已过去 —— 没有带，而不是一条零高度的带
    expect(rentalBandForColumn(r2, '2026-10-03', lateAxis)).toBeNull()
  })

  it('轴跨午夜、凌晨取车：取车日前一天那列的午夜之后照样有车', () => {
    const lateAxis: WeekAxis = { from: 20 * 60, to: 28 * 60 }
    const r3 = rental('2026-10-03', 2 * 60, '2026-10-04', 12 * 60)
    const b = rentalBandForColumn(r3, '2026-10-02', lateAxis)!
    expect(b.topPct).toBeCloseTo(((26 - 20) / 8) * 100, 6)
    expect(b.bottomPct).toBe(100)
  })

  it('取车即还车的零长度区间不产出带', () => {
    const zero = rental('2026-10-02', 600, '2026-10-02', 600)
    expect(rentalBandForColumn(zero, '2026-10-02', axis)).toBeNull()
  })
})

describe('rentalBandsForWeek', () => {
  it('只在租期覆盖的列上产出，列号对得上', () => {
    const r = rental('2026-10-02', 11 * 60 + 30, '2026-10-05', 11 * 60 + 20)
    const cols = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05']
    expect(rentalBandsForWeek(r, cols, axis).map((b) => b.col)).toEqual([1, 2, 3, 4])
  })
})

describe('像素换算层', () => {
  it('轴高 = 小时数 × PX_PER_HOUR', () => {
    expect(axisHeightPx({ from: 8 * 60, to: 22 * 60 })).toBe(14 * PX_PER_HOUR)
  })

  it('整点刻度首尾都含', () => {
    const ticks = hourTicks({ from: 480, to: 660 })
    expect(ticks).toEqual([480, 540, 600, 660])
  })

  it('时间点事件按 POINT_H 折算的分钟数占道 —— 不占道会被邻块盖住', () => {
    const span = visualSpan({ startMin: 600, endMin: 600 })
    expect(span.to - span.from).toBe(POINT_SPAN_MIN)
    expect(POINT_SPAN_MIN).toBe(Math.round((POINT_H / PX_PER_HOUR) * 60))
  })

  it('并排分道的横向位置', () => {
    expect(laneSlot(0, 2)).toEqual({ leftPct: 0, widthPct: 50 })
    expect(laneSlot(1, 2)).toEqual({ leftPct: 50, widthPct: 50 })
    expect(laneSlot(0, 1)).toEqual({ leftPct: 0, widthPct: 100 })
  })
})

describe('nowLinePct：「现在」那条线画在哪一列的哪', () => {
  const day: WeekAxis = { from: 8 * 60, to: 22 * 60 }
  const late: WeekAxis = { from: 18 * 60, to: 26 * 60 }

  it('今天那一列、在轴内 → 按分钟换算；轴外 → 不画', () => {
    expect(nowLinePct('2026-10-02', '2026-10-02', 15 * 60, day)).toBeCloseTo(50, 6)
    expect(nowLinePct('2026-10-02', '2026-10-02', 7 * 60, day)).toBeNull()
    expect(nowLinePct('2026-10-01', '2026-10-02', 15 * 60, day)).toBeNull()
  })

  it('轴跨午夜、此刻是凌晨：画在前一天那一列的 24 点之后（曾只看今天那列，过了午夜线就没了）', () => {
    // 10-03 00:30 → 10-02 列的 24:30 =（24.5 − 18）/ 8
    expect(nowLinePct('2026-10-02', '2026-10-03', 30, late)).toBeCloseTo((6.5 / 8) * 100, 6)
    expect(nowLinePct('2026-10-03', '2026-10-03', 30, late)).toBeNull()
  })
})

describe('周视图分页：按行程顺序 7 天一页', () => {
  const days = Array.from({ length: 9 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, '0')}` }))

  it('页数、某天在第几页（不在行程里为 null）', () => {
    expect(weekPageCount(9)).toBe(2)
    expect(weekPageCount(0)).toBe(1)
    expect(weekPageOf(days, '2026-10-07')).toBe(0)
    expect(weekPageOf(days, '2026-10-08')).toBe(1)
    expect(weekPageOf(days, '2026-11-01')).toBeNull()
  })

  it('第几页的那几天；页码越界钳到两头（行程变短后留下的旧页码）', () => {
    expect(weekPageDays(days, 1).map((d) => d.date)).toEqual(['2026-10-08', '2026-10-09'])
    expect(weekPageDays(days, 5)).toEqual(weekPageDays(days, 1))
    expect(weekPageDays(days, -1)).toEqual(weekPageDays(days, 0))
  })
})

describe('dayColumnMinPx', () => {
  it('没有事件、或谁也不撞谁 → 原来的最小列宽 88px', () => {
    expect(dayColumnMinPx([])).toBe(88)
    expect(dayColumnMinPx(packLanes([{ from: 600, to: 660 }, { from: 700, to: 760 }]))).toBe(88)
  })

  it('撞成四道 → 这一列按道数加宽，每道至少 52px（10.5px 的字一行放得下三个），由最宽的那一簇决定', () => {
    const lanes = packLanes([
      { from: 690, to: 840 },
      { from: 720, to: 780 },
      { from: 735, to: 810 },
      { from: 750, to: 825 },
      { from: 1000, to: 1060 },
    ])
    expect(dayColumnMinPx(lanes)).toBe(4 * 52)
  })

  it('两道 → 104px：88px 劈成两半每道只放得下两个字', () => {
    expect(dayColumnMinPx(packLanes([{ from: 600, to: 700 }, { from: 650, to: 720 }]))).toBe(104)
  })
})
