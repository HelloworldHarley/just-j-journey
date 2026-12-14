import type { Place, Trip } from '@jjj/schema'
import { DiagnosticBag } from './diagnostics.ts'
import type { DayFlow } from './days.ts'
import { eventGap, isAllDay, isPoint } from './event.ts'
import { atAnchor, isHome, legsOf, type DayAnchor } from './resolve.ts'
import { formatLatLng, placeKey } from './values.ts'

/**
 * 语义 lint —— 在**已建好的结构**上跑的检查，不参与产出 Trip。
 *
 * 这些是 TripMD 的「吵闹诊断」里最值钱的部分：时间倒退、装不下的通勤、
 * 没人引用的预订、飞到别的大洲的坐标 —— 每一条都是作者自己极难看出来、
 * 出了错整天崩盘的东西。规则集中在这里，单独可测、单独可扩。
 */

/**
 * 时间倒退 / 时段重叠 / 通勤余量 —— 排行程最容易犯、最难自己看出来的错。
 * 空档、余量、重叠怎么算只在 `eventGap` 一处（列表的冲突徽标用同一份）；这里只决定报哪一条：
 * 有路程分钟数就报余量（报得更准），没有就报重叠。
 */
export function lintDayFlow(bag: DiagnosticBag, flows: DayFlow[]): void {
  for (const flow of flows) {
    const { events, toNext } = flow
    const { after } = legsOf(flow)
    for (let i = 1; i < events.length; i++) {
      const prev = events[i - 1]!
      const cur = events[i]!
      if (isAllDay(prev) || isAllDay(cur)) continue
      if (cur.startMin < prev.startMin) {
        bag.warn(
          flow.line,
          `Day ${flow.index}：「${cur.title}」(${cur.timeRaw}) 早于上一个事件「${prev.title}」(${prev.timeRaw})`,
          '事件应按时间先后书写；确实跨午夜的话忽略此条',
        )
        continue
      }
      const leg = after.get(prev.id)
      const gap = eventGap(prev, cur, leg?.durationMin)
      if (!gap) continue
      if (gap.slackMin !== null) {
        // 余量检查：两个事件之间的空档，装不装得下中间那段路？
        // 这正是原始 MD 逼着人在脑子里算的东西 —— 算错了整天崩盘，而且自己极难看出来
        if (gap.slackMin < 0) {
          bag.warn(
            toNext.get(i - 1) ?? flow.line,
            `Day ${flow.index} 时间冲突：「${prev.title}」${isPoint(prev) ? '' : '结束'}` +
              `到「${cur.title}」开始只有 ${gap.gapMin} 分钟，但这段路要 ${leg!.durationMin} 分钟`,
            `差 ${-gap.slackMin} 分钟。把前一个事件提早结束，或把后一个推后`,
          )
        }
      } else if (gap.overlapMin !== null) {
        // 「10:00–12:00」后面跟「11:00–13:00」这种手滑：没有路程分钟数，余量轮不到，这里要吭声
        bag.warn(
          flow.line,
          `Day ${flow.index} 时段重叠：「${prev.title}」(${prev.timeRaw}) 还没结束，` +
            `「${cur.title}」(${cur.timeRaw}) 就开始了`,
          `重叠 ${gap.overlapMin} 分钟。改掉其中一个时段，或补上 to_next 说明这段路怎么走`,
        )
      }
    }
  }
}

/** frontmatter 的 `home` 指向的地点不是住宅类别 —— 公开版靠类别认出私人住址（isPrivatePlace），类别不对就按商业地址原样发出去 */
export function lintHome(bag: DiagnosticBag, place: Place, line: number): void {
  if (isHome(place)) return
  bag.warn(
    line,
    `frontmatter 的 \`home\` 指向「${place.name}」，它的类别不是 home`,
    '把地点表里它的 `category` 改成 `home` —— 公开版靠类别认出私人住址',
  )
}

/** hint 里起点 / 终点认领的是什么：住宿区间里是当晚住处，之外是家 */
const anchorWord = (anchor: DayAnchor): string => (anchor.stay ? '当晚住处' : '家')

/**
 * 少了开场那一段路：当天在住处醒来，第一个事件却在别处，也没写 `from_stay`。
 *
 * 这是「静默丢数据」的一种 —— 一天凭空从半路开始，列表和地图都看不出
 * 你是怎么到那儿的。作者自己极难发现，因为缺的东西本来就不在纸上。
 *
 * 该不该有全从 `trip-stays` 与 frontmatter 的 `home` 推（见 `morningAnchor` 与它的 `expected`）：落地当天没有住宿区间覆盖
 * （也没写家）、红眼航班落地那天早上，首个事件就在住处的日子也不需要 —— 例外不用作者手工标，所以这条警告不会误伤。
 */
export function lintDayOpening(bag: DiagnosticBag, flows: DayFlow[]): void {
  for (const flow of flows) {
    const { anchor, declared } = flow.opening
    const first = flow.events[0]
    if (declared || !anchor?.expected || !first) continue
    if (atAnchor(anchor, first)) continue
    bag.warn(
      flow.line,
      `Day ${flow.index} 在「${anchor.name}」醒来，第一个事件却是「${first.title}」—— 中间这段路没有交代`,
      `在 \`\`\`trip-day 里加 \`from_stay: {mode: walk, minutes: 20}\`（起点自动认领${anchorWord(anchor)}）`,
    )
  }
}

/**
 * 少了收尾那一段路：当晚回住处（或家），最后一个事件却在别处，也没写 `to_stay`。与 `lintDayOpening` 对称；
 * 该不该有从 `nightAnchor` 与它的 `expected` 推（离开当天、红眼航班那一夜不提醒）。最后一站没写地点就不管 —— 不知道从哪儿回
 */
export function lintDayClosing(bag: DiagnosticBag, flows: DayFlow[]): void {
  for (const flow of flows) {
    const { anchor, declared } = flow.closing
    const last = flow.events.at(-1)
    if (declared || !anchor?.expected || !last || last.placeId === null) continue
    if (atAnchor(anchor, last)) continue
    bag.warn(
      flow.line,
      `Day ${flow.index} 晚上回「${anchor.name}」，最后一个事件「${last.title}」在别处 —— 中间这段路没有交代`,
      `在 \`\`\`trip-day 里加 \`to_stay: {mode: drive, minutes: 30}\`（终点自动认领${anchorWord(anchor)}）`,
    )
  }
}

/**
 * 同一天相邻两个事件在不同地点，前一个却没写 `to_next`：两张卡之间什么都不画，地图上也没有这段路。
 * 有一个没写地点就不管（不知道在哪）；写了 to_next 但 mode 无效的已经报过错，不再叠一条
 */
export function lintMissingLegs(bag: DiagnosticBag, flows: DayFlow[]): void {
  for (const flow of flows) {
    flow.events.forEach((cur, i) => {
      const prev = flow.events[i - 1]
      if (!prev || prev.placeId === null || cur.placeId === null || prev.placeId === cur.placeId) return
      if (flow.toNext.has(i - 1)) return
      bag.warn(
        flow.eventLines[i - 1]!,
        `Day ${flow.index}：「${prev.title}」和「${cur.title}」不在同一个地方，中间这段路没有交代`,
        `在「${prev.title}」的 trip-event 里加 \`to_next: {mode: walk, minutes: 10}\``,
      )
    })
  }
}

/** 没人引用的前置记录：信息模块不会出现在行程里，大概率是漏了 detail: —— 提醒指到那条记录自己 */
export function lintUnreferenced(
  bag: DiagnosticBag,
  blocks: { journeys: Trip['journeys']; stays: Trip['stays']; rentals: Trip['rentals'] },
  referenced: ReadonlyMap<string, unknown>,
  lines: ReadonlyMap<string, number>,
): void {
  for (const list of [blocks.journeys, blocks.stays, blocks.rentals] as const) {
    for (const item of list) {
      if (!referenced.has(item.what)) {
        bag.warn(
          lines.get(item.what) ?? 1,
          `前置记录「${item.what}」没有任何事件用 \`detail:\` 引用`,
          '它的信息模块不会出现在行程里；在对应事件上加 `detail: ' + item.what + '`',
        )
      }
    }
  }
}

/** 一趟旅行里，离最近的地点超过这么多度（纬度或经度，≈1100km）就值得看一眼 */
const OUTLIER_DEG = 10

type Located = Place & { coord: [number, number] }

/** 两点在纬度、经度上差得较多的那一维（度）—— 只用来判「远不远」，不是距离。经度绕一圈：-179.99 与 179.9 只隔零点几度 */
const degreesApart = (a: readonly [number, number], b: readonly [number, number]): number => {
  const dLng = Math.abs(a[0] - b[0])
  return Math.max(Math.min(dLng, 360 - dLng), Math.abs(a[1] - b[1]))
}

/** 大圆距离（km），只用在提示文字里 */
function kmApart(a: readonly [number, number], b: readonly [number, number]): number {
  const rad = Math.PI / 180
  const dLat = (b[1] - a[1]) * rad
  const dLng = (b[0] - a[0]) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * 坐标离群检测（无需联网）。
 * 西经漏负号会把西雅图画到中国境内，而且完全静默。不做 geocoding 也能抓到它：
 * 地点按「彼此相距不超过 10 度」连成几团，最大的那团是行程的主体，其余每一团试三种常见手误 ——
 * 经度符号、纬度符号、经纬写反：改完整团都落进主体了，那几乎肯定是手误，逐个报错误并给出改法。
 *
 * 按「团」而不是按单个点判：两个点犯了同样的错会互为邻居，只看最近邻就放过了它们；
 * 也不按全体中位数判：两座城市各占一半的行程（东京两处 + 檀香山两处）会被整半边报错。
 * 怎么改都落不进主体的：单独一个点只提醒（可能真是远处的一站），成团的是另一座城市，不报。
 * 行程的家（frontmatter `home`）不提醒 —— 远途从家出发，家本来就在两千公里外；手误照报
 */
export function checkCoordOutliers(
  bag: DiagnosticBag,
  places: Place[],
  lines: Map<string, number>,
  homeId: string | null = null,
): void {
  const withCoord = places.filter((p): p is Located => p.coord !== null)
  // 两个点分不出谁错了
  if (withCoord.length < 3) return

  const near = (a: readonly [number, number], b: readonly [number, number]): boolean => degreesApart(a, b) <= OUTLIER_DEG

  // 单链接聚团：挨着的点归同一团
  const groups: Located[][] = []
  const seen = new Set<Located>()
  for (const start of withCoord) {
    if (seen.has(start)) continue
    const group = [start]
    seen.add(start)
    for (let i = 0; i < group.length; i++) {
      for (const other of withCoord) {
        if (!seen.has(other) && near(group[i]!.coord, other.coord)) {
          seen.add(other)
          group.push(other)
        }
      }
    }
    groups.push(group)
  }
  const main = groups.reduce((a, b) => (b.length > a.length ? b : a))

  const fixes: { apply: (c: [number, number]) => [number, number]; hint: (c: [number, number]) => string }[] = [
    { apply: ([lng, lat]) => [-lng, lat], hint: ([lng]) => `经度符号反了 —— 应为 ${(-lng).toFixed(4)}（西经是负数）` },
    { apply: ([lng, lat]) => [lng, -lat], hint: ([, lat]) => `纬度符号反了 —— 应为 ${(-lat).toFixed(4)}（南纬是负数）` },
    { apply: ([lng, lat]) => [lat, lng], hint: ([lng, lat]) => `纬度和经度写反了 —— 应为 \`coord: ${lng}, ${lat}\`（纬度在前）` },
  ]
  const intoMain = (c: [number, number]): boolean => Math.abs(c[1]) <= 90 && main.some((m) => near(c, m.coord))

  for (const group of groups) {
    if (group === main) continue
    const fix = fixes.find((f) => group.every((p) => intoMain(f.apply(p.coord))))
    if (!fix && group.length > 1) continue
    for (const p of group) {
      const line = lines.get(placeKey(p.name)) ?? 1
      const message = `地点 "${p.name}" 的坐标 ${formatLatLng(p.coord)} 离其余地点都很远`
      if (fix) {
        bag.error(line, message, fix.hint(p.coord))
      } else if (p.id !== homeId) {
        const closest = withCoord.filter((o) => o !== p).reduce((a, b) => (degreesApart(p.coord, b.coord) < degreesApart(p.coord, a.coord) ? b : a))
        const km = Math.round(kmApart(p.coord, closest.coord))
        bag.warn(line, message, `最近的「${closest.name}」也在约 ${km} km 外；确实要去那么远的话忽略此条`)
      }
    }
  }
}
