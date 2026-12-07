import { describe, expect, it } from 'vitest'
import { parse } from '@jjj/tripmd'
import { dayAnchor } from './nav.ts'

/** 只有一天、一个手写了 id 的事件 */
const planWithEventId = (id: string): string =>
  [
    '---',
    'id: t',
    'title: T',
    'destination: X',
    'timezone: Asia/Tokyo',
    'start: 2026-11-14',
    'end: 2026-11-14',
    '---',
    '',
    '## Day 1 · 2026-11-14',
    '',
    '### 看海',
    '',
    '```trip-event',
    'time: "10:00"',
    'category: sight',
    `id: ${id}`,
    '```',
    '',
  ].join('\n')

describe('dayAnchor', () => {
  it('作者手写的事件 id 写不出一天的锚点 —— 曾经 `id: day-2` 让「跳到 Day 2」落进了 Day 1 的一张卡', () => {
    const { trip } = parse(planWithEventId(dayAnchor(2)))
    expect(trip?.days[0]?.events[0]?.id).not.toBe(dayAnchor(2))
  })

  it('对照：合法的手写 id 原样生效（证明上面那条不是因为 id 根本没读）', () => {
    const { trip } = parse(planWithEventId('kiyomizu-dera'))
    expect(trip?.days[0]?.events[0]?.id).toBe('kiyomizu-dera')
  })
})
