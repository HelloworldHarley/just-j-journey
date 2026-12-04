import type { GeoJSONSource, GeoJSONSourceSpecification, Map as LibreMap } from 'maplibre-gl'
import type { DayPath } from '../../lib/map-scene.ts'

/**
 * 动线图层的名字、数据形状与淡化档 —— 建层（MapView 的 addSceneLayers）和之后的更新共用这一份。
 *
 * 每天一个 source（maplibre 内部的名字，不是页面锚点），上面四层线 + 一层箭头：
 * 描边（实 / 虚）在下、天色线（实 / 虚）在上。各层在「当天 / 别的天」两档下的不透明度只在 LINE_OPACITY 里。
 */

/** 每天动线的 source id；各层 id 在它后面加后缀 */
export const routeSource = (dayIndex: number): string => `route-${dayIndex}`

/**
 * 非选中天的淡化程度。压得比「看得见」更狠一档是故意的 ——
 * 选中某天后镜头会收到当天范围，别的日子多半已经飞出视野，
 * 只有边缘那几个还在画面里；它们必须一眼就是背景，否则等于没淡化。
 */
export const DIM_LINE = 0.07

/** 四层线在「当天」档的不透明度，键是层 id 的后缀 */
export const LINE_OPACITY = { '': 0.9, '-est': 0.85, '-casing': 0.9, '-est-casing': 0.9 } as const

export const lineOpacity = (suffix: keyof typeof LINE_OPACITY, active: boolean): number =>
  active ? LINE_OPACITY[suffix] : DIM_LINE

/**
 * 一天的动线喂给 source 的形状：**一段一个 Feature**，带 `real` 属性。
 * 分段而不是一条整线，是因为实线与虚线要按段过滤成不同图层。
 * 建层时与切换画法时共用一份 —— 两处形状必须一样，否则切一次就变形。
 */
export function sceneData(p: DayPath): Extract<GeoJSONSourceSpecification['data'], { type: 'FeatureCollection' }> {
  return {
    type: 'FeatureCollection',
    features: p.segments.map((s) => ({
      type: 'Feature',
      properties: { real: s.real },
      geometry: { type: 'LineString', coordinates: s.coords },
    })),
  }
}

/**
 * 下面两个更新只看「这一层 / 这个数据源在不在」，**不问 isStyleLoaded()**：
 * maplibre 在任何瓦片加载期间都报 false，而切天后的 fitBounds 动画正好触发加载 ——
 * 曾因此把刚打开时、或连点时的那一下切换整个吞掉，之后也不补（#12）。
 * 图层还没挂上（样式本身还在加载）时什么都不做：style.load 挂层时读的就是当前的天和当前的画法。
 */
type SceneMap = Pick<LibreMap, 'getLayer' | 'getSource' | 'setPaintProperty'>

/** 切天：选中那天照常、别的天淡化。只调透明度，不重建层 */
export function applyDay(map: SceneMap, paths: readonly DayPath[], day: number | null): void {
  for (const p of paths) {
    const id = routeSource(p.dayIndex)
    if (!map.getLayer(id)) continue
    const active = day === null || day === p.dayIndex
    for (const suffix of Object.keys(LINE_OPACITY) as (keyof typeof LINE_OPACITY)[]) {
      map.setPaintProperty(`${id}${suffix}`, 'line-opacity', lineOpacity(suffix, active))
    }
    // 箭头与线同档淡化 —— 留着不淡就成了「淡线上飘着一排亮箭头」
    if (map.getLayer(`${id}-arrow`)) map.setPaintProperty(`${id}-arrow`, 'icon-opacity', active ? 1 : DIM_LINE)
  }
}

/** 切动线画法：只换 source 的数据 —— 不重建图层（会闪），也不重新取框（镜头每点一次跳一下，很晕） */
export function applyRoutes(map: SceneMap, scene: readonly DayPath[]): void {
  for (const p of scene) {
    const src = map.getSource(routeSource(p.dayIndex))
    if (src?.type === 'geojson') (src as GeoJSONSource).setData(sceneData(p))
  }
}
