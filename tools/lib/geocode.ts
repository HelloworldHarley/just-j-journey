import type { Place } from '@jjj/schema'
import { isPrivatePlace, placeQuery } from '@jjj/tripmd'

/**
 * 查坐标（`pnpm enrich --geocode`）里不碰网络的那一半：试哪些查询词、查到的结果有什么可疑。
 * 真正的请求、限速、打印与写回留在 enrich.ts。
 */

/** 命中这些说明只匹配到了行政区划，不是那个具体地点 —— 一律标低置信度 */
const COARSE = new Set([
  'city',
  'town',
  'village',
  'hamlet',
  'county',
  'state',
  'country',
  'region',
  'province',
  'municipality',
  'administrative',
  'suburb',
  'neighbourhood',
  'postcode',
])

/**
 * en 里的门牌查询：店名后面紧跟的那一段以门牌号起头（`Blue Door Noodle, 88 Harbor St, Springfield`），
 * 从它取到末尾（`88 Harbor St, Springfield`）；没有就是 null。只认紧跟店名的第二段 ——
 * 欧式地址街名在前（`Via Lunga 29`），后面以数字起头的是邮编（`00153 Roma`），拿它查只会落到片区中心。
 * 生成查询序列与判落点共用这一个定义
 */
function addressQueryOf(full: string): string | null {
  const segments = full.split(',').map((s) => s.trim())
  return segments.length > 1 && /^\d/.test(segments[1]!) ? segments.slice(1).join(', ') : null
}

/**
 * 一个地点要试的查询词，从最全到最短。
 *
 * `en:` 字段的文档写着「geocoding 优先用它」—— 中文名字在 OSM 里基本查不到。
 * 但作者写的 en 往往是「主名 + 地标 + 城市」（`Elliott's Oyster House Pier 56 Seattle`），
 * 而 Nominatim 的自由文本搜索对这种拼串很挑，整串一个字都匹配不上。于是逐步退让：
 * 整串查不到，若店名后面写了门牌（`Blue Door Noodle, 88 Harbor St`）先只按门牌查 ——
 * 连锁店按店名查会落到同名的另一家分店；再去掉逗号后的后缀，一个个丢掉末尾的词，直到只剩两个词为止。
 * 越退越可能匹配到别的东西 —— 所以实际用了哪个词会打在清单上，由人过目。
 */
export function geocodeQueries(place: Pick<Place, 'name' | 'nameEn'>): string[] {
  const full = placeQuery(place)
  const out = [full]
  const address = addressQueryOf(full)
  if (address !== null) out.push(address)
  let words = full.split(',')[0]!.trim().split(/\s+/)
  while (words.length >= 2) {
    const q = words.join(' ')
    if (!out.includes(q)) out.push(q)
    words = words.slice(0, -1)
  }
  return out
}

/**
 * 结果可不可信 —— 由工具说清楚理由，由人拍板。偏 20 公里的点比没有点更糟。
 * `queries` 是 geocodeQueries 给的整个序列，`query` 是最后查到的那个；`inBox` 为 null = 行程还没有坐标可框。
 * 返回 `⚠ 理由；理由`，看着可信时是空串
 */
export function judgeHit(input: {
  place: Pick<Place, 'nameEn' | 'area'>
  query: string
  queries: string[]
  addresstype?: string
  inBox: boolean | null
}): string {
  const { place, query, queries, addresstype, inBox } = input
  const full = queries[0]!
  const words = (q: string): number => q.split(/\s+/).length
  const address = addressQueryOf(full)
  // 按整串或门牌查到的，位置由门牌定
  const byStreet = address !== null && (query === full || query === address)
  const doubts: string[] = []
  if (!place.nameEn) doubts.push('没有 en: 名，按中文名查的')
  // 丢一个词多半只是甩掉「Seattle」这类冗余；丢两个以上就开始丢掉限定信息了。按门牌查的不是砍词，不算
  const dropped = words(full) - words(query)
  if (!byStreet && dropped >= 2) doubts.push(`查询词从 ${words(full)} 个词砍到 ${words(query)} 个才查到`)
  if (address !== null && !byStreet) doubts.push('按店名查到的，可能是同名的另一家分店')
  // 区域地点（area）要的就是片区 / 城市的中心，那不是疑点
  if (addresstype && COARSE.has(addresstype) && !place.area) doubts.push(`只匹配到 ${addresstype} 中心`)
  if (inBox === false) doubts.push('落在行程范围之外')
  return doubts.length ? `⚠ ${doubts.join('；')}` : ''
}

/**
 * 行程已有坐标的包络框，四周放宽 0.5° 后当 Nominatim 的软偏置窗口。
 * 只用非私密地点（`isPrivatePlace`）的坐标 —— 家或民宿恰好在最外侧时，框的边减 0.5 就是它的精确位置，
 * 等于把私人住址发给了外部服务。只剩私密地点时不给框。
 */
export function viewboxOf(places: readonly Pick<Place, 'coord' | 'category'>[]): [number, number, number, number] | null {
  const pts = places.filter((p) => !isPrivatePlace(p)).flatMap((p) => (p.coord ? [p.coord] : []))
  if (pts.length === 0) return null
  const lngs = pts.map((c) => c[0])
  const lats = pts.map((c) => c[1])
  const pad = 0.5
  return [Math.min(...lngs) - pad, Math.min(...lats) - pad, Math.max(...lngs) + pad, Math.max(...lats) + pad]
}

/** Nominatim 地址明细（addressdetails=1）里能当「城市」的字段，从大到小 */
const CITY_KEYS = ['city', 'town', 'village', 'hamlet', 'municipality'] as const

/**
 * 信息库住址查到的结果 → 城市名（补出来的地点名字带它：`家（洛杉矶）`）。
 * 依次取 city、town、village、hamlet、municipality；都没有返回 null，由人在 profile.md 里手填
 */
export function cityOf(address: Readonly<Record<string, string>> | undefined): string | null {
  for (const key of CITY_KEYS) {
    const v = address?.[key]?.trim()
    if (v) return v
  }
  return null
}

/**
 * 信息库住址（`enrich --profile`）按门牌查到的结果可不可信。复用 judgeHit：门牌当 en、只有一个查询词、没有地点框 ——
 * 这组入参下它不报「没有 en」「按店名查到」「落在行程范围之外」，只剩「只匹配到行政区划中心」。
 * 另加一条门牌特有的：结果里没有门牌号，多半只落在了街道上（偏一整条街）
 */
export function judgeAddressHit(address: string, hit: { addresstype?: string; houseNumber: boolean }): string {
  const base = judgeHit({ place: { nameEn: address }, query: address, queries: [address], addresstype: hit.addresstype, inBox: null })
  const coarse = hit.addresstype !== undefined && COARSE.has(hit.addresstype)
  if (hit.houseNumber || coarse) return base
  const street = '结果里没有门牌号，可能只落在街道上'
  return base ? `${base}；${street}` : `⚠ ${street}`
}
