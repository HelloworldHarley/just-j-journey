/**
 * 视口里的几何 —— 弹出菜单放哪、滚动容器滚多少才露出某一项。纯函数，组件只量尺寸。
 */

export interface Box {
  top: number
  bottom: number
  left: number
  right: number
}

interface Size {
  width: number
  height: number
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(v, hi))

/**
 * 弹出菜单的视口坐标（菜单在顶层弹层里，按视口定位）：右缘对齐按钮右缘 —— 按钮多在卡片右侧，往左展开不出屏；
 * 下面放得下就往下开，放不下而上面放得下就往上开，两边都放不下开向空间大的那边。最后上下左右都夹进视口（留 margin）。
 * 曾经固定往下开：地图小卡贴着屏幕底，「导航」菜单整个开到了屏幕外。
 */
export function placeMenu(anchor: Box, menu: Size, view: Size, gap = 4, margin = 8): { top: number; left: number } {
  const below = view.height - margin - (anchor.bottom + gap)
  const above = anchor.top - gap - margin
  const down = menu.height <= below || (menu.height > above && below >= above)
  return {
    top: clamp(down ? anchor.bottom + gap : anchor.top - gap - menu.height, margin, view.height - margin - menu.height),
    left: clamp(anchor.right - menu.width, margin, view.width - margin - menu.width),
  }
}

/**
 * 滚动容器要滚到哪，某一项才完整露出来（上下各留 pad）。已经看得见就不动 —— 用户自己滚到的位置不抢；
 * 比可视区还高时先保上沿。itemTop 是这一项在滚动内容里的位置（不是视口坐标）
 */
export function revealScroll(scrollTop: number, viewH: number, itemTop: number, itemH: number, pad = 0): number {
  const top = Math.max(0, itemTop - pad)
  if (top < scrollTop) return top
  const bottom = itemTop + itemH + pad - viewH
  return bottom > scrollTop ? Math.min(top, bottom) : scrollTop
}
