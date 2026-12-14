#!/usr/bin/env tsx
/**
 * enrich 管道 —— 补两样地图自己算不出来的东西：真实路网 polyline、缺失的地点坐标。
 *
 *   pnpm enrich <dir>                    算路线，写 <dir>/geometry.json（需 ORS_API_KEY）
 *   pnpm enrich <dir> --geocode          查缺坐标，打印清单、存一份待过目的清单，**不写 plan.md**
 *   pnpm enrich <dir> --geocode --apply  你过目之后，把**那份清单**写回 plan.md（不再重新查）
 *   pnpm enrich --profile                按门牌查个人信息库（profile.md）里缺坐标的住址：门口坐标、城市名、城市中心，存清单待过目
 *   pnpm enrich --profile --apply        把过目过的那份写回 profile.md（不再重新查）
 *
 * 信息库与行程分开查：行程的 --geocode 永远不碰 profile.md（它不按行程范围找，门牌也只在你点头时才发出去）。
 * 两条硬规矩：
 *
 * 1. **plan.md 是唯一真相**，geometry.json 只是派生缓存。每条路线记录都带上算它时
 *    用的起终点坐标，浏览器加载时一比对不上就整条丢弃 —— 那一段回到直线。
 *    地点坐标一改，旧路线自动失效，绝不会出现「线还连着旧位置」。
 * 2. **运行时零 API 调用**是地图的硬约束。所有网络请求只发生在这个离线工具里。
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { TRANSPORTS, type Place, type TransportMode, type Trip } from '@jjj/schema'
import {
  GEOMETRY_FILE,
  PLAN_FILE,
  PROFILE_FILE,
  ROUTE_PROFILE,
  filterGeometry,
  formatDiagnostics,
  formatLatLng,
  missingCoords,
  parse,
  parseProfile,
  planLabel,
  routableLegs,
  serializeGeometry,
  setPlaceCoords,
  setProfileGeo,
  type GeometryRecord,
  type ProfileGeo,
} from '@jjj/tripmd'
import { TOOL_ROOT, dataDir, insideDir, isDefaultDataDir, planFile, profileProblem, readGeometry, readProfile, readTrip, writeDataFile } from '@jjj/datadir'
import { bold, die, dim, green, parseArgs, red, sleep, yellow } from './lib/cli.ts'
import { cityOf, geocodeQueries, judgeAddressHit, judgeHit, viewboxOf } from './lib/geocode.ts'

const DATA = dataDir()
if (!isDefaultDataDir(DATA)) console.log(dim(`数据目录 ${DATA}`))

/**
 * key 从仓库根的 `.env` 读（已在 .gitignore 里，不进仓库）。
 * 显式 export 的环境变量优先 —— 临时换一个 key 时不用去改文件。
 * 这里用的是工具仓库根，不是数据目录：.env 跟着代码走，不跟着数据仓库走。
 */
function secret(name: string): string | undefined {
  const exported = process.env[name]
  if (exported) return exported
  try {
    process.loadEnvFile(join(TOOL_ROOT, '.env'))
  } catch {
    return undefined // 没有 .env 是常态
  }
  return process.env[name]
}

// geometry.json 的形状与写法、键的算法、「该算哪些段」「哪些还能复用」、哪些方式能算路网（ROUTE_PROFILE）
// 全在 `@jjj/tripmd/geometry.ts` —— 浏览器合并、这个工具、data:check、公开版共用一份。

// ── 入口 ────────────────────────────────────────────────────────

const args = parseArgs({ flags: ['--geocode', '--apply', '--profile'] })
const dir = args.positional[0]

/** 坐标取四位小数（约 10 米）—— 打印给人看的与写进 plan.md / profile.md 的是同一个值 */
const coordOf = (h: { lat: number; lng: number }): [number, number] => [Number(h.lng.toFixed(4)), Number(h.lat.toFixed(4))]

/**
 * 过目清单：--geocode / --profile 查完存在这里，--apply 只读它、不再查 —— 写进去的必须是你看过的那份
 * （隔一会儿再查，Nominatim 给的可以不一样）。放在工具仓库的 `.geocode/` 里、不进 git；写完就删，下次写之前必须重新查、重新过目。
 * 按数据目录分开存（文件名带数据目录真实路径的摘要）：换个 JJJ_DATA_DIR 跑一次，既删不掉、也盖不了别的数据目录那份 ——
 * 信息库那份被冲掉，--apply 只能重查，门牌再送一次 Nominatim。`name` 是行程 id（里面不会有 `.`）或 profile.md，撞不上
 */
function reviewFile(name: string): string {
  const dataKey = createHash('sha256').update(realpathSync(DATA)).digest('hex').slice(0, 12)
  return join(TOOL_ROOT, '.geocode', `${name}.${dataKey}.json`)
}

/** 查询失败的原因里会带着查询词（就是门牌）—— 只说是哪一类 */
const safeWhy = (why: string): string => (why.startsWith('HTTP') ? why : why.startsWith('没查到') ? '没查到' : '网络出错')

// 个人信息库走自己的一条路，不读任何行程；放在行程的加载之前（它会因为没给目录而退出）。
// 它用到的 const 都在这一行之上（顶层 await 先于下方的 const 初始化）
if (args.flag('--profile')) {
  if (dir !== undefined) die('--profile 查的是数据目录根的个人信息库，不带行程目录：pnpm enrich --profile [--apply]')
  if (args.flag('--geocode')) die('--profile 本身就是查坐标，不和 --geocode 连用：pnpm enrich --profile [--apply]')
  if (args.flag('--apply')) applyProfile()
  else await geocodeProfile()
  process.exit(0)
}

if (!dir) die('用法：pnpm enrich <行程目录> [--geocode] [--apply]　或　pnpm enrich --profile [--apply]')
if (args.flag('--apply') && !args.flag('--geocode')) {
  die('--apply 只跟 --geocode 一起用（路线本来就直接写 geometry.json）')
}

// 读与 --apply 写回用同一个路径：planFile 查过它真的在数据目录里。
// `?? die()` 而不是 if 收窄 —— 下面的函数声明会提升，看不到顶层 if 的收窄
const mdPath = planFile(DATA, dir!) ?? die(`找不到 ${planLabel(dir!)}`)
const read = readTrip(DATA, dir!) ?? die(`找不到 ${planLabel(dir!)}`)
const { trip, diagnostics, label } = read
if (!trip) {
  console.error(formatDiagnostics(label, diagnostics))
  die(`${dir} 解析失败 —— 先把 plan.md 修好（pnpm data:check ${dir}）`)
}

// ── 路线 ────────────────────────────────────────────────────────

interface Want {
  mode: TransportMode
  from: [number, number]
  to: [number, number]
  label: string
}

async function routes(trip: Trip): Promise<void> {
  const apiKey = secret('ORS_API_KEY')
  if (!apiKey) {
    die(
      'ORS_API_KEY 没设。去 https://openrouteservice.org 注册一个免费 key（邮箱即可），\n' +
        '写进仓库根的 .env（`ORS_API_KEY=...`，已在 .gitignore 里）或直接 export。\n' +
        `补坐标那一半不需要它：pnpm enrich ${dir} --geocode`,
    )
  }

  // 该算哪些段是 tripmd 说了算（与 data:check 的分母同一个口径）；
  // 这里只按键去重 —— 同一对地点同一方式在别的天重复出现时只请求一次
  const needs = routableLegs(trip)
  const wanted = new Map<string, Want>()
  for (const n of needs) {
    wanted.set(n.key, {
      mode: n.mode,
      from: n.from.coord!,
      to: n.to.coord!,
      label: `${n.from.name} → ${n.to.name}`,
    })
  }
  const legCount = trip.days.reduce((n, d) => n + d.legs.length, 0)

  // 复用上一次的成果：还被需要、两端坐标对得上、poly 解得开的才留（与浏览器合并同一份判定）。
  // 重跑不白烧配额；坐标改过的、写坏了的会自然掉队，下面重算
  const raw = readGeometry(DATA, dir!)
  if (raw === null) console.log(yellow('现有 geometry.json 不是合法 JSON，整份重算'))
  const previous = filterGeometry(trip, raw)?.routes ?? {}
  const kept = Object.fromEntries(Object.entries(previous).filter(([k]) => wanted.has(k)))
  const todo = [...wanted].filter(([k]) => !kept[k])

  console.log(
    dim(
      `${legCount} 段路里 ${needs.length} 段可算（${wanted.size} 条不同路线）· ` +
        `复用 ${Object.keys(kept).length} 条 · 待请求 ${todo.length} 条\n` +
        `其余走轨道 / 公交 / 轮渡 / 飞行或端点缺坐标，没有公开线路几何，继续画虚线`,
    ),
  )

  const routesOut: Record<string, GeometryRecord> = { ...kept }
  let failed = 0
  for (const [i, [key, want]] of todo.entries()) {
    if (i > 0) await sleep(1500) // ORS 免费档约 40 次/分
    const poly = await orsRoute(apiKey, want)
    if (!poly) {
      failed++
      continue
    }
    routesOut[key] = { poly, from: want.from, to: want.to }
    console.log(`  ${green('✓')} ${want.label} ${dim(`${TRANSPORTS[want.mode].zh} · ${poly.length}B`)}`)
  }

  const n = Object.keys(routesOut).length
  if (n === 0) {
    console.log(yellow('一条都没算出来，不写文件（保留现状总好过写个空壳）'))
    process.exit(failed > 0 ? 1 : 0)
  }
  writeDataFile(DATA, join(dir!, GEOMETRY_FILE), serializeGeometry({ version: 1, routes: routesOut }))
  console.log(
    `${green('✓')} ${bold(`${dir}/${GEOMETRY_FILE}`)} ${dim(`${n} 条路线`)}` +
      (failed > 0 ? yellow(`  ${failed} 条失败，那几段仍画虚线`) : ''),
  )
}

/** 一次 ORS 请求。任何失败都只是「这一段没有真路」，不中断整轮。 */
async function orsRoute(apiKey: string, want: Want): Promise<string | null> {
  const profile = ROUTE_PROFILE[want.mode]!
  try {
    // 旧地址 api.openrouteservice.org 2026-11-24 起停用（410）；同一个 key 在新地址照用
    const res = await fetch(`https://api.heigit.org/openrouteservice/v2/directions/${profile}`, {
      method: 'POST',
      headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ coordinates: [want.from, want.to] }),
    })
    if (!res.ok) {
      console.log(`  ${yellow('⚠')} ${want.label} ${dim(`HTTP ${res.status}：${(await res.text()).slice(0, 120)}`)}`)
      return null
    }
    const body = (await res.json()) as { routes?: { geometry?: string }[] }
    const poly = body.routes?.[0]?.geometry
    if (!poly) {
      console.log(`  ${yellow('⚠')} ${want.label} ${dim('返回里没有 geometry')}`)
      return null
    }
    return poly
  } catch (e) {
    console.log(`  ${yellow('⚠')} ${want.label} ${dim(String(e))}`)
    return null
  }
}

// ── 地理编码 ────────────────────────────────────────────────────

interface Hit {
  place: Place
  query: string
  lat: number
  lng: number
  display: string
  /** 有理由怀疑时写下原因；空串 = 看着可信 */
  doubt: string
}

/** 存下来待过目的一条：地点按名字认（plan.md 里的写法），坐标原样 */
type Reviewed = Omit<Hit, 'place'> & { name: string }


async function geocode(trip: Trip): Promise<void> {
  const missing = missingCoords(trip)
  if (missing.length === 0) {
    rmSync(reviewFile(dir!), { force: true })
    console.log(`${green('✓')} ${dir} 没有缺坐标的地点`)
    return
  }

  // 用行程已有坐标框出的范围做软偏置 —— 同名地点满世界都是，
  // 「Capitol Hill」在华盛顿特区也有一个。不做硬裁剪：范围外的照样返回，只是标出来。
  const box = viewboxOf(trip.places)
  console.log(dim(`${missing.length} 个地点缺坐标，向 Nominatim 逐个查（每次间隔 1.2s）…\n`))

  const hits: Hit[] = []
  let first = true
  for (const place of missing) {
    const tries = geocodeQueries(place)
    let result: Awaited<ReturnType<typeof search>> | null = null
    for (const q of tries) {
      if (!first) await sleep(1200) // Nominatim 硬性限速 1 次/秒
      first = false
      result = await search(q, box)
      if (result.top) break
    }
    if (!result?.top) {
      console.log(`${red('✗')} ${bold(place.name)} ${dim(result?.why ?? '没查到')}`)
      continue
    }

    const hit = hitOf(place, result.top, result.query, tries, box)
    hits.push(hit)
    const mark = hit.doubt ? yellow('⚠') : green('✓')
    console.log(
      `${mark} ${bold(place.name)} ${dim(`← ${hit.query}`)}\n` +
        `    ${hit.display}\n` +
        `    ${bold(formatLatLng(coordOf(hit)))}` +
        (hit.doubt ? yellow(`   ${hit.doubt}`) : ''),
    )
  }

  const reviewed: Reviewed[] = hits.map(({ place, ...h }) => ({ ...h, name: place.name }))
  mkdirSync(join(TOOL_ROOT, '.geocode'), { recursive: true })
  writeFileSync(reviewFile(dir!), JSON.stringify({ hits: reviewed }, null, 2) + '\n')
  console.log(
    dim(
      `\nplan.md 没动。核对无误后：pnpm enrich ${dir} --geocode --apply —— 写的就是上面这份，不再重新查\n` +
        '（带 ⚠ 的建议先在地图上确认 —— 偏 20 公里的点比没有点更糟）',
    ),
  )
}

/** 把过目过的那份清单写回 plan.md。不联网 */
function applyReviewed(): void {
  let saved: { hits?: Reviewed[] } | null = null
  try {
    saved = JSON.parse(readFileSync(reviewFile(dir!), 'utf8'))
  } catch {
    saved = null
  }
  if (!saved || !Array.isArray(saved.hits)) {
    die(`没有这份行程过目过的清单 —— 先跑 pnpm enrich ${dir} --geocode，看过结果再 --apply`)
  }
  // 落在行程范围外的几乎必然是同名的另一个地方（Asadero Sinaloa 匹配到了墨西哥）。
  // 工具既然已经知道它不对，就不该把它写进 plan.md —— 剩下的 ⚠ 是判断题，交给人。
  const ok = saved.hits.filter((h) => !h.doubt.includes('落在行程范围之外'))
  for (const h of saved.hits) {
    if (!ok.includes(h)) {
      console.log(yellow(`\n跳过 ${bold(h.name)}：${h.display.split(',').slice(-2).join(',').trim()}`))
      console.log(dim('    离行程太远，几乎肯定是同名的另一个地方。要用就自己在 plan.md 里填'))
    }
  }
  if (ok.length === 0) die('没有可写入的结果')
  writeCoords(ok)
  rmSync(reviewFile(dir!))
}

interface NominatimHit {
  lat: string
  lon: string
  display_name: string
  addresstype?: string
  category?: string
  type?: string
  /** addressdetails=1 时才有：门牌号、街道、城市…… */
  address?: Record<string, string>
}

/** 一次 Nominatim 查询。失败原因随结果带回来，由调用方统一打印 —— 免得报两遍。`details` = 要地址明细（信息库查城市名用） */
async function search(
  query: string,
  box: [number, number, number, number] | null,
  details = false,
): Promise<{ query: string; top: NominatimHit | null; why: string }> {
  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.searchParams.set('q', query)
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('limit', '1')
  if (box) url.searchParams.set('viewbox', box.join(','))
  if (details) url.searchParams.set('addressdetails', '1')

  try {
    const res = await fetch(url, {
      // Nominatim 的使用条款要求可识别的 User-Agent，默认那个会被拒
      headers: { 'User-Agent': 'just-j-journey-enrich/0.1 (github.com/HelloworldHarley/just-j-journey)' },
    })
    if (!res.ok) return { query, top: null, why: `HTTP ${res.status}` }
    const [top] = (await res.json()) as NominatimHit[]
    return { query, top: top ?? null, why: `没查到（${query}）` }
  } catch (e) {
    return { query, top: null, why: String(e) }
  }
}

/** Nominatim 的一条结果 → 待过目的一条：坐标、显示名在这里取，可不可信交给 judgeHit */
function hitOf(place: Place, top: NominatimHit, query: string, queries: string[], box: [number, number, number, number] | null): Hit {
  const lat = Number(top.lat)
  const lng = Number(top.lon)
  const inBox = box && lng >= box[0] && lng <= box[2] && lat >= box[1] && lat <= box[3]
  return {
    place,
    query,
    lat,
    lng,
    display: top.display_name,
    doubt: judgeHit({ place, query, queries, addresstype: top.addresstype, inBox }),
  }
}

/**
 * 把坐标写回 plan.md —— **定点文本编辑，不是整份重写**。
 *
 * 不能走 `applyPatch` → `serialize`：serialize 不是逐字节忠实的（YAML 字符串会被
 * 重新加引号），对 seattle 那份跑一遍有 95 行无关变动，7 处真实改动会被淹没。
 * 在哪条记录、哪一行插 `coord:` 由 tripmd 的 `setPlaceCoords` 按解析器的读法定位（附录里的代码示例不会被误改）。
 * 写完立刻重新 parse 验证 —— 解析器是唯一的验证器；不通过就一个字节都不落盘。
 */
function writeCoords(hits: Reviewed[]): void {
  const before = readFileSync(mdPath, 'utf8')
  const wanted = hits.map((h) => ({ name: h.name, coord: coordOf(h) }))
  const { md: after, skipped } = setPlaceCoords(before, wanted)
  for (const s of skipped) console.log(yellow(`⚠ ${s.name}：${s.why}，跳过`))
  const written = wanted.filter((w) => !skipped.some((s) => s.name === w.name))
  if (written.length === 0) die('没有一条可写')

  // 解析器是唯一的验证器：过不了就不落盘
  const check = parse(after)
  const bad = check.diagnostics.filter((d) => d.severity === 'error')
  if (!check.trip || bad.length > 0) {
    console.error(formatDiagnostics(label, bad))
    die('写入后解析不过，已放弃（文件未改动）')
  }

  writeDataFile(DATA, join(dir!, PLAN_FILE), after)
  console.log(`\n${green('✓')} ${bold(label)} ${dim(`写入 ${written.length} 个 coord`)}`)
  for (const w of written) console.log(dim(`    ${w.name} coord: ${formatLatLng(w.coord)}`))
  console.log(dim(`\n接着算路线：pnpm enrich ${dir}`))
}

// ── 个人信息库（--profile）────────────────────────────────────────
//
// 范围是信息库里所有写了 address、还没有 coord 的住址，与哪份行程无关；不带地点框（从外地行程查自己的家，
// 框只会把它判成「范围之外」）。每条查两次：门牌 → 门口坐标与地址明细里的城市名；「城市, 州, 国家」→ 城市中心。
// 门牌只发给 Nominatim，不打印、不进清单：屏幕上只有条目名、城市和坐标。

interface ProfileHit {
  name: string
  lat: number
  lng: number
  city: string | null
  /** 城市中心；城市名没查到、或按城市名没查到时为 null */
  cityLat: number | null
  cityLng: number | null
  doubt: string
}

async function geocodeProfile(): Promise<void> {
  const file = readProfile(DATA) ?? die(profileProblem(DATA) ?? `数据目录里没有 ${PROFILE_FILE} —— 个人信息库放在数据目录根（与 space.md 同级）`)
  if (!file.profile || file.diagnostics.some((d) => d.severity === 'error')) {
    console.error(formatDiagnostics(PROFILE_FILE, file.diagnostics))
    die(`${PROFILE_FILE} 有错 —— 先修好（pnpm data:check 也会报）`)
  }
  const todo = file.profile.places.filter((e) => e.address !== undefined && e.coord === null)
  if (todo.length === 0) {
    rmSync(reviewFile(PROFILE_FILE), { force: true })
    console.log(`${green('✓')} ${PROFILE_FILE} 没有缺坐标的条目`)
    return
  }
  console.log(dim(`${todo.length} 条住址缺坐标，按门牌向 Nominatim 逐个查（不带地点框；每次间隔 1.2s；门牌不打印）…\n`))

  const hits: ProfileHit[] = []
  let first = true
  for (const entry of todo) {
    if (!first) await sleep(1200) // Nominatim 硬性限速 1 次/秒
    first = false
    const got = await search(entry.address!, null, true)
    if (!got.top) {
      console.log(`${red('✗')} ${bold(entry.name)} ${dim(safeWhy(got.why))}`)
      continue
    }
    const details = got.top.address
    // 城市是作者写的就按他的查城市中心（城市名是他的决定，不能名字写乙城、钉子钉在甲城）；没写才用 Nominatim 认的
    const city = entry.city ?? cityOf(details)
    let center: NominatimHit | null = null
    if (city) {
      await sleep(1200)
      const cityQuery = [city, details?.['state'], details?.['country']].filter(Boolean).join(', ')
      center = (await search(cityQuery, null)).top
    }
    const hit: ProfileHit = {
      name: entry.name,
      lat: Number(got.top.lat),
      lng: Number(got.top.lon),
      city,
      cityLat: center ? Number(center.lat) : null,
      cityLng: center ? Number(center.lon) : null,
      doubt: judgeAddressHit(entry.address!, { addresstype: got.top.addresstype, houseNumber: Boolean(details?.['house_number']) }),
    }
    hits.push(hit)
    const cityCoord = hit.cityLat !== null && hit.cityLng !== null ? coordOf({ lat: hit.cityLat, lng: hit.cityLng }) : null
    console.log(
      `${hit.doubt ? yellow('⚠') : green('✓')} ${bold(entry.name)} ${dim(`城市 ${city ?? '没查到 —— 在 profile.md 里手填 city 与 city_coord'}`)}\n` +
        `    门口 ${bold(formatLatLng(coordOf(hit)))}` +
        (cityCoord ? dim(`   城市中心 ${formatLatLng(cityCoord)}`) : city ? yellow('   城市中心没查到') : '') +
        (hit.doubt ? yellow(`   ${hit.doubt}`) : ''),
    )
  }

  mkdirSync(join(TOOL_ROOT, '.geocode'), { recursive: true })
  writeFileSync(reviewFile(PROFILE_FILE), JSON.stringify({ hits }, null, 2) + '\n')
  console.log(
    dim(
      `\n${PROFILE_FILE} 没动。在地图上核对门口坐标后：pnpm enrich --profile --apply —— 写的就是上面这份，不再重新查\n` +
        '（带 ⚠ 的多半偏了一条街或只落到城市中心，确认不了就自己在 profile.md 里填）',
    ),
  )
}

/** 把过目过的那份清单写回 profile.md。不联网 */
function applyProfile(): void {
  const path = insideDir(DATA, PROFILE_FILE)
  let saved: { hits?: ProfileHit[] } | null = null
  try {
    saved = JSON.parse(readFileSync(reviewFile(PROFILE_FILE), 'utf8'))
  } catch {
    saved = null
  }
  if (!path || !saved || !Array.isArray(saved.hits) || saved.hits.length === 0) {
    die('没有这份 profile.md 过目过的清单 —— 先跑 pnpm enrich --profile，看过结果再 --apply')
  }
  const wanted: ProfileGeo[] = saved.hits.map((h) => ({
    name: h.name,
    coord: coordOf(h),
    city: h.city,
    cityCoord: h.cityLat !== null && h.cityLng !== null ? coordOf({ lat: h.cityLat, lng: h.cityLng }) : null,
  }))
  const before = readFileSync(path, 'utf8')
  const { md: after, written, skipped } = setProfileGeo(before, wanted)
  for (const s of skipped) console.log(yellow(`⚠ ${s.name}：${s.why}`))
  if (written.length === 0) die('没有一处可写')

  // 解析器是唯一的验证器：过不了就不落盘
  const check = parseProfile(after)
  const bad = check.diagnostics.filter((d) => d.severity === 'error')
  if (!check.profile || bad.length > 0) {
    console.error(formatDiagnostics(PROFILE_FILE, bad))
    die('写入后解析不过，已放弃（文件未改动）')
  }
  writeDataFile(DATA, PROFILE_FILE, after)
  rmSync(reviewFile(PROFILE_FILE))
  console.log(`\n${green('✓')} ${bold(PROFILE_FILE)} ${dim(`写回 ${written.length} 条住址`)}`)
  for (const w of wanted.filter((w) => written.includes(w.name))) console.log(dim(`    ${w.name}：${w.city ?? '（城市没查到）'} · 门口 ${formatLatLng(w.coord)}`))
  console.log(dim('\n用到它的行程，家那几段可以算路了：pnpm enrich <行程目录>'))
}

// ── 派活 ────────────────────────────────────────────────────────
//
// 放在文件末尾是必须的，不是风格：顶层 await 会在上方那些模块级 `const`
// 初始化之前就跑完，写在前面必然撞 TDZ。

if (args.flag('--geocode')) {
  if (args.flag('--apply')) applyReviewed()
  else await geocode(trip)
} else {
  await routes(trip)
}
