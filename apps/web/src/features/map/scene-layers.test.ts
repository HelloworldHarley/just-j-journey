import { describe, expect, it, vi } from 'vitest'
import type { DayPath } from '../../lib/map-scene.ts'
import { DIM_LINE, applyDay, applyRoutes, routeSource } from './scene-layers.ts'

const path = (dayIndex: number): DayPath => ({
  dayIndex,
  date: `2026-10-0${dayIndex}`,
  color: '#000000',
  stops: [],
  segments: [{ coords: [[0, 0], [1, 1]], real: true, flight: false }],
  loop: false,
  home: null,
})

/**
 * 一张瓦片还在加载的地图：图层与数据源都已经挂上（style.load 早就跑过），
 * 但 isStyleLoaded() 是 false —— maplibre 在任何瓦片加载期间都这么报，切天后的 fitBounds 动画正好会触发加载
 */
function loadingMap() {
  const layers = new Set([routeSource(1), `${routeSource(1)}-arrow`, routeSource(2)])
  const setData = vi.fn()
  return {
    setData,
    map: {
      isStyleLoaded: () => false,
      getLayer: (id: string) => (layers.has(id) ? { id } : undefined),
      getSource: (id: string) => (id === routeSource(1) ? { type: 'geojson', setData } : undefined),
      setPaintProperty: vi.fn(),
    },
  }
}

describe('切天 / 切画法落到已有图层上（#12）', () => {
  it('瓦片加载中切天：已有图层照样换档，不被吞掉', () => {
    const { map } = loadingMap()
    applyDay(map as never, [path(1), path(2)], 2)
    expect(map.setPaintProperty).toHaveBeenCalledWith(routeSource(1), 'line-opacity', DIM_LINE)
    expect(map.setPaintProperty).toHaveBeenCalledWith(`${routeSource(1)}-arrow`, 'icon-opacity', DIM_LINE)
    expect(map.setPaintProperty).toHaveBeenCalledWith(routeSource(2), 'line-opacity', 0.9)
  })

  it('瓦片加载中切画法：已有数据源照样换数据', () => {
    const { map, setData } = loadingMap()
    applyRoutes(map as never, [path(1), path(3)])
    expect(setData).toHaveBeenCalledTimes(1)
  })

  it('图层还没挂上（样式还在加载）：什么都不做 —— 挂层时读的就是当前的天和画法', () => {
    const map = { isStyleLoaded: () => false, getLayer: () => undefined, getSource: () => undefined, setPaintProperty: vi.fn() }
    applyDay(map as never, [path(1)], 1)
    applyRoutes(map as never, [path(1)])
    expect(map.setPaintProperty).not.toHaveBeenCalled()
  })
})
