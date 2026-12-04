import { describe, expect, it } from 'vitest'
import { makeDay, makeEvent } from '@jjj/tripmd/test-support'
import { eventMatches, jumpTarget, visibleEvents, type FilterContext } from './list-filter.ts'

const ctx = (over: Partial<FilterContext> = {}): FilterContext => ({ isFaved: () => false, dup: new Set(), ...over })

const sight = makeEvent({ id: 'd1e', title: '看海', category: 'sight' })
const hotel = makeEvent({ id: 'd1e-2', title: '入住', category: 'hotel' })
const back = makeEvent({ id: 'd2e', title: '回酒店', category: 'hotel' })

describe('eventMatches', () => {
  it('全部 → 都留；收藏只看星；其余按族', () => {
    expect(eventMatches('all', sight, ctx())).toBe(true)
    expect(eventMatches('faved', sight, ctx({ isFaved: (id) => id === 'd1e' }))).toBe(true)
    expect(eventMatches('faved', hotel, ctx({ isFaved: (id) => id === 'd1e' }))).toBe(false)
    expect(eventMatches('play', sight, ctx())).toBe(true)
    expect(eventMatches('food', sight, ctx())).toBe(false)
  })

  it('住 / 行视图去掉首次引用之后的简单提及；玩 / 吃不去', () => {
    expect(eventMatches('stay', back, ctx({ dup: new Set(['d2e']) }))).toBe(false)
    expect(eventMatches('stay', hotel, ctx({ dup: new Set(['d2e']) }))).toBe(true)
    const sightAgain = makeEvent({ id: 'd2e-2', title: '再看海', category: 'sight' })
    expect(eventMatches('play', sightAgain, ctx({ dup: new Set(['d2e-2']) }))).toBe(true)
  })
})

describe('visibleEvents', () => {
  const days = [makeDay({ index: 1, events: [sight, hotel] }), makeDay({ index: 2, date: '2026-10-02', events: [sight] })]

  it('住 / 行视图里没货的天是 null（整节不画），玩 / 吃视图里只是空数组（天的骨架还在）', () => {
    expect(visibleEvents(days, 'stay', ctx()).map((v) => v?.length ?? null)).toEqual([1, null])
    expect(visibleEvents(days, 'food', ctx()).map((v) => v?.length ?? null)).toEqual([0, 0])
  })
})

describe('jumpTarget（D9：点被筛掉的天）', () => {
  it('那天在：就是它', () => {
    expect(jumpTarget(1, [true, true, true])).toBe(1)
  })

  it('那天被藏起来了：去后面最近的一节', () => {
    expect(jumpTarget(1, [true, false, false, true])).toBe(3)
  })

  it('后面都藏了：退到前面最近的一节；一节都不剩为 null', () => {
    expect(jumpTarget(2, [true, true, false])).toBe(1)
    expect(jumpTarget(0, [false, false])).toBeNull()
  })
})
