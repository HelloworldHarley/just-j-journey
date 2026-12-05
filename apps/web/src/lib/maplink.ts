import type { Place, TransportMode } from '@jjj/schema'
import { formatLatLng, placeQuery } from '@jjj/tripmd'

/**
 * 地图深链。
 *
 * 关键点：**没有坐标也能工作。** 用地名查询对有名号的商家往往比坐标更准
 * （Google 会解析到真正的 POI，而坐标只会落在一个点上）。
 * 所以坐标是锦上添花，不是前置条件。
 *
 * Apple 的 `daddr=<纯经纬度>` 在新版 iOS 上有回归报告，
 * 一律用「地名 + ll 坐标」组合，两者互为保险。
 * https://developer.apple.com/forums/thread/784030
 */

export type MapProvider = 'google' | 'apple'

/**
 * iOS / iPadOS / macOS 默认 Apple 地图，其余默认 Google。两者始终都给，不锁死。
 * 结果模块级缓存 —— UA 在页面生命周期内不变，不必每次 render 重新嗅探。
 */
let cachedProvider: MapProvider | null = null
export function preferredProvider(): MapProvider {
  if (cachedProvider) return cachedProvider
  if (typeof navigator === 'undefined') return 'google'
  const ua = navigator.userAgent
  const isApple =
    /iPhone|iPad|iPod|Macintosh/.test(ua) ||
    // iPadOS 13+ 的 UA 伪装成 Mac，靠触点数区分
    (navigator.maxTouchPoints > 1 && /Mac/.test(ua))
  cachedProvider = isApple ? 'apple' : 'google'
  return cachedProvider
}

export const PROVIDER_LABEL: Record<MapProvider, string> = {
  google: 'Google 地图',
  apple: 'Apple 地图',
}

/**
 * 打开一个地点。
 *
 * **永远带地名，坐标只用来定位，不用来代替地名。**
 * 人打开地图想看到的是「Space Needle」，不是「47.6205, -122.3493」——
 * 后者既读不出是哪，也拿不到营业时间、评价、照片这些真正有用的东西。
 */
export function placeUrl(place: Place, provider: MapProvider): string {
  const q = placeQuery(place)

  if (provider === 'apple') {
    // Apple 支持 q（地名）+ ll（坐标）并存：显示地名，定位到坐标
    const p = new URLSearchParams({ q })
    if (place.coord) p.set('ll', formatLatLng(place.coord, ','))
    return `https://maps.apple.com/?${p.toString()}`
  }

  // 有 place_id 最理想：官方 API 形式，既精确又显示商家面板
  if (place.gmapsPlaceId) {
    const p = new URLSearchParams({ api: '1', query: q, query_place_id: place.gmapsPlaceId })
    return `https://www.google.com/maps/search/?${p.toString()}`
  }

  // 没有 place_id 时，官方的 ?api=1&query= 只能二选一（地名 或 坐标）。
  // 改用 Google 自己地址栏那套路径形式：/search/<地名>/@<坐标>,<缩放>
  // —— 按地名搜索、同时把地图中心钉在坐标上，两者都保住。
  if (place.coord) {
    return (
      `https://www.google.com/maps/search/${encodeURIComponent(q)}` +
      `/@${formatLatLng(place.coord, ',')},16z`
    )
  }

  return `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: q })}`
}

/**
 * 每种交通方式在两家地图导航里对应的出行方式参数（Google 的 travelmode、Apple 的 dirflg）。
 * 按键写全：schema 加一种交通方式，这里不补就编译不过
 */
const TRAVEL_MODE: Record<TransportMode, { gmaps: 'walking' | 'driving' | 'transit' | 'bicycling'; apple: 'w' | 'd' | 'r' }> = {
  walk: { gmaps: 'walking', apple: 'w' },
  drive: { gmaps: 'driving', apple: 'd' },
  rideshare: { gmaps: 'driving', apple: 'd' },
  rail: { gmaps: 'transit', apple: 'r' },
  hsr: { gmaps: 'transit', apple: 'r' },
  bus: { gmaps: 'transit', apple: 'r' },
  monorail: { gmaps: 'transit', apple: 'r' },
  streetcar: { gmaps: 'transit', apple: 'r' },
  ferry: { gmaps: 'transit', apple: 'r' },
  flight: { gmaps: 'transit', apple: 'r' },
  // Apple 没有骑行这一档，退到步行
  bike: { gmaps: 'bicycling', apple: 'w' },
}

export function directionsUrl(
  from: Place | null,
  to: Place,
  mode: TransportMode,
  provider: MapProvider,
): string {
  const t = TRAVEL_MODE[mode]
  if (provider === 'apple') {
    const p = new URLSearchParams({ daddr: placeQuery(to), dirflg: t.apple })
    if (to.coord) p.set('ll', formatLatLng(to.coord, ','))
    if (from) p.set('saddr', placeQuery(from))
    return `https://maps.apple.com/?${p.toString()}`
  }
  const p = new URLSearchParams({
    api: '1',
    destination: placeQuery(to),
    travelmode: t.gmaps,
  })
  if (from) p.set('origin', placeQuery(from))
  return `https://www.google.com/maps/dir/?${p.toString()}`
}
