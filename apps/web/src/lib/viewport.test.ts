import { describe, expect, it } from 'vitest'
import { placeMenu, revealScroll } from './viewport.ts'

const view = { width: 390, height: 844 }
const menu = { width: 208, height: 110 }
/** 一枚 60×22 的按钮，右缘在 x=350 */
const button = (top: number) => ({ top, bottom: top + 22, left: 290, right: 350 })

describe('placeMenu', () => {
  it('下面放得下：贴着按钮下沿往下开，右缘对齐按钮右缘', () => {
    expect(placeMenu(button(300), menu, view)).toEqual({ top: 300 + 22 + 4, left: 350 - 208 })
  })

  it('下面放不下、上面放得下：往上开 —— 地图小卡贴着屏幕底，菜单曾经整个开到屏幕外', () => {
    const b = button(780)
    expect(placeMenu(b, menu, view)).toEqual({ top: 780 - 4 - 110, left: 142 })
  })

  it('上下都放不下：开向空间大的那边，再夹进视口', () => {
    const tall = { width: 208, height: 600 }
    expect(placeMenu(button(300), tall, view).top).toBe(view.height - 8 - 600)
    expect(placeMenu(button(500), tall, view).top).toBe(8)
  })

  it('左右夹进视口：按钮贴着左边时不从左边出屏', () => {
    expect(placeMenu({ top: 300, bottom: 322, left: 10, right: 70 }, menu, view).left).toBe(8)
  })

  it('比视口还大：贴着左上的边距放，不给负坐标', () => {
    expect(placeMenu(button(300), { width: 500, height: 900 }, view)).toEqual({ top: 8, left: 8 })
  })
})

describe('revealScroll', () => {
  it('已经整个看得见：不动 —— 用户自己滚到的位置不抢', () => {
    expect(revealScroll(100, 400, 200, 58)).toBe(100)
  })

  it('在下面看不见：滚到它的下沿刚好露出来（加上留白）', () => {
    expect(revealScroll(0, 400, 1780, 58, 16)).toBe(1780 + 58 + 16 - 400)
  })

  it('在上面看不见：滚到它的上沿（减去留白），不滚出负数', () => {
    expect(revealScroll(900, 400, 300, 58, 16)).toBe(284)
    expect(revealScroll(900, 400, 4, 58, 16)).toBe(0)
  })

  it('比可视区还高：先保上沿', () => {
    expect(revealScroll(0, 100, 300, 200)).toBe(300)
  })
})
