import type { CategoryKey, Day, Journey, Leg, Place, Rental, Stay, Transport, TransportMode, Trip, TripEvent } from '@jjj/schema'
import { daysBetween } from './values.ts'

/**
 * 一天的起止点：早上从哪儿出门（`from_stay` 的起点）、晚上回哪儿（`to_stay` 的终点）。
 * 住宿区间，或住宿之外回落到 frontmatter 的 `home:`。
 */
export interface DayAnchor {
  placeId: string | null
  /** 诊断与列表里怎么称呼：住宿名，或家的地点名 */
  name: string
  /** 回落到家时为 null */
  stay: Stay | null
  /**
   * 没写这段路要不要提醒。住处、整趟没有住宿时的家、行程第一天早上与最后一天晚上的家要；
   * 其余认到家的早晚可写可不写 —— 去程 / 回程红眼那一夜人在天上，光看日期推不出来，提醒了作者也消不掉
   */
  expected: boolean
}

/** 认起止点要的素材：住宿区间 + 行程的家（地点 id 与名字）+ 行程首尾日期 */
export interface AnchorBase {
  stays: readonly Stay[]
  home: { id: string; name: string } | null
  dates: { start: string; end: string }
}

export function anchorBase(trip: Pick<Trip, 'stays' | 'home' | 'places' | 'dates'>): AnchorBase {
  const home = trip.home === null ? undefined : trip.places.find((p) => p.id === trip.home)
  return { stays: trip.stays, home: home ? { id: home.id, name: home.name } : null, dates: trip.dates }
}

const stayAnchor = (s: Stay): DayAnchor => ({ placeId: s.placeId, name: s.what, stay: s, expected: true })

/** 住宿之外认家：第一段住宿之前（`before`）或最后一段之后（`after`）；两段住宿之间的空档不认 */
function homeAnchor(base: AnchorBase, before: boolean, after: boolean, edge: boolean): DayAnchor | null {
  if (!base.home || !(before || after)) return null
  return { placeId: base.home.id, name: base.home.name, stay: null, expected: edge || base.stays.length === 0 }
}

/**
 * 这一天在哪儿醒来。
 *
 * 判据只比**日期**不比时刻：`from.date < date ≤ to.date`。
 * 时刻在这里一点用没有 —— 「几点入住」说的是当天傍晚的事，
 * 拿它和第二天早上的出发时刻比大小，得跨时区、跨午夜地推，全是坑。
 * 而按日期判就自带两个正确的边界：
 *
 * - **入住当天不算**（`from.date < date` 不成立）—— 那天早上你还没到，
 *   落地日不该凭空长出「从酒店出发」，例外不用作者手工标；
 * - **退房当天算**（`≤ to.date`）—— 早上人确实还在房里，这一天照样从住处出发。
 *
 * 没有住宿覆盖时，第一段入住当天及之前、最后一段退房之后（或整趟没有住宿）→ 从家出门。
 * 行程中间两段住宿之间的空档（红眼航班那一夜）不回落到家：那天早上人在路上。
 */
export function morningAnchor(base: AnchorBase, date: string): DayAnchor | null {
  const stay = base.stays.find((s) => s.from.date < date && date <= s.to.date)
  if (stay) return stayAnchor(stay)
  const before = base.stays.every((s) => date <= s.from.date)
  const after = base.stays.every((s) => s.to.date < date)
  return homeAnchor(base, before, after, date === base.dates.start)
}

/**
 * 这一天晚上回哪儿：`from.date ≤ date < to.date` —— 入住当天算、退房当天不算，与早上的边界正好互补。
 * 没有住宿覆盖时，第一段入住之前、最后一段退房当天及之后（或整趟没有住宿）→ 回家。空档夜同样不回落
 */
export function nightAnchor(base: AnchorBase, date: string): DayAnchor | null {
  const stay = base.stays.find((s) => s.from.date <= date && date < s.to.date)
  if (stay) return stayAnchor(stay)
  const before = base.stays.every((s) => date < s.from.date)
  const after = base.stays.every((s) => s.to.date <= date)
  return homeAnchor(base, before, after, date === base.dates.end)
}

/**
 * 这个事件就在起止点上 —— 那就不需要开场 / 收尾那段路。解析器（写了是错）与提醒（没写要报）用同一个判断。
 * 按地点 id 比：两个不同地点恰好坐标重合，在行程里仍是两处，照样要交代怎么过去
 */
export function atAnchor(anchor: Pick<DayAnchor, 'placeId'>, ev: Pick<TripEvent, 'placeId'>): boolean {
  return anchor.placeId !== null && anchor.placeId === ev.placeId
}

/**
 * 一天的开场 / 收尾那段，连同它落在的起止点（`anchor`：开场段是早上，收尾段是当晚）
 * 和同一天另一头的起止点（`other`：开场段是当晚，收尾段是早上）。
 * 公开版按 `anchor` 认私密那一端，`homeLegs` 按两头认远途
 */
export interface EdgeLeg {
  leg: Leg
  anchor: DayAnchor
  other: DayAnchor | null
}

export function edgeLegs(trip: Trip, day: Day): EdgeLeg[] {
  const base = anchorBase(trip)
  const { opening, closing } = legsOf(day)
  const morning = morningAnchor(base, day.date)
  const night = nightAnchor(base, day.date)
  const out: EdgeLeg[] = []
  if (opening && morning) out.push({ leg: opening, anchor: morning, other: night })
  if (closing && night) out.push({ leg: closing, anchor: night, other: morning })
  return out
}

/** 家那段：一头落在行程的家（`home:`）的开场 / 收尾段。away = 远途 */
export interface HomeLeg {
  leg: Leg
  away: boolean
}

/**
 * 一天里的家那段，以及哪些是远途。**远途 = 离家过夜**，不看交通方式 —— 开车、坐火车出远门一样算（Harley 2026-12-10）：
 *
 * - 出门段是远途 ⇔ 早上从家出门、当晚不住家；
 * - 回家段是远途 ⇔ 晚上回家、这天早上不是从家出门。
 *
 * 住宿就是家（每天回家的本地行程）、整趟没有住宿的一日游，家那段都不是远途。
 * 「家」只认 `home:` 那个地点 —— 朋友家、民宿不算。
 * 已知局限：红眼航班那一夜人在天上，按日期仍算在家（`morningAnchor` / `nightAnchor` 的规则）——
 * 去程红眼那天当晚算家，出门段不算远途；回程红眼落地那天早上算家，回家段也不算远途。
 * 首页设置「家」的「只藏远途」只认这一份判断
 */
export function homeLegs(trip: Trip, day: Day): HomeLeg[] {
  if (trip.home === null) return []
  return edgeLegs(trip, day)
    .filter((e) => e.anchor.placeId === trip.home)
    .map((e) => ({ leg: e.leg, away: e.other?.placeId !== trip.home }))
}

/** 住几晚、租几天：按日历日数，同一天进出也算 1 —— 卡片上「共 N 晚」「共 N 天」 */
export function nightsOf(r: Pick<Stay | Rental, 'from' | 'to'>): number {
  return Math.max(1, daysBetween(r.from.date, r.to.date))
}

/**
 * 一天里的路：开场通勤（早上的住处 → 第一站，`from_stay`）、每个事件出发的那段（`to_next`）、
 * 收尾通勤（最后一站 → 当晚的住处，`to_stay`）。
 *
 * 路按 `afterEventId` 挂在出发的事件上，开场段的 afterEventId 是 null，收尾段挂在最后一个事件上
 * （解析器保证最后一个事件的 to_next 不成路，所以挂在那儿的只可能是收尾段）。全仓按事件找路只走这里 ——
 * 曾经序列化、日历导出、余量检查、公开版、列表、地图各写一遍「先滤掉 null 再建表」，漏滤一处就把开场段挂错。
 */
export interface DayLegs {
  /** 开场通勤；这天不从住处出发时没有 */
  opening: Leg | undefined
  /** 收尾通勤；挂在最后一个事件上，不进 after */
  closing: Leg | undefined
  /** eventId → 从这个事件出发、到下一个事件的那段路（不含收尾段） */
  after: ReadonlyMap<string, Leg>
}

export function legsOf(day: { readonly events: readonly { id: string }[]; readonly legs: readonly Leg[] }): DayLegs {
  const lastId = day.events.at(-1)?.id
  let opening: Leg | undefined
  let closing: Leg | undefined
  const after = new Map<string, Leg>()
  for (const leg of day.legs) {
    if (leg.afterEventId === null) opening ??= leg
    else if (leg.afterEventId === lastId) closing ??= leg
    else after.set(leg.afterEventId, leg)
  }
  return { opening, closing, after }
}

/**
 * 第 i 个事件的进出两段路：进来的是前一个事件的 to_next（第一个事件则是开场通勤），
 * 出去的是它自己的 to_next（最后一个事件则是收尾通勤）。
 * i 等于事件数（插到末尾的位置）时，进来的是收尾通勤 —— 末卡一换，它就不再是那天的收尾
 */
export function adjacentLegs(
  day: { readonly events: readonly { id: string }[]; readonly legs: readonly Leg[] },
  i: number,
): { incoming: Leg | undefined; outgoing: Leg | undefined } {
  const { opening, closing, after } = legsOf(day)
  const last = day.events.length - 1
  const prev = day.events[i - 1]
  const self = day.events[i]
  return {
    incoming: i === 0 ? opening : i > last ? closing : prev && after.get(prev.id),
    outgoing: i === last ? closing : self && after.get(self.id),
  }
}

/** 被行程引用的地点 id：事件、通勤两端、住宿、租车取还。没人引用的地点不上地图、不上列表，也不进公开版 */
export function referencedPlaceIds(trip: Pick<Trip, 'days' | 'stays' | 'rentals'>): Set<string> {
  const ids = new Set<string>()
  const add = (id: string | null | undefined): void => {
    if (id) ids.add(id)
  }
  for (const day of trip.days) {
    for (const ev of day.events) add(ev.placeId)
    for (const leg of day.legs) {
      add(leg.from)
      add(leg.to)
    }
  }
  for (const s of trip.stays) add(s.placeId)
  for (const r of trip.rentals) {
    add(r.pickupPlaceId)
    add(r.dropoffPlaceId)
  }
  return ids
}

/**
 * 被行程引用（referencedPlaceIds）但没有坐标的地点。
 *
 * 一份答案，两处消费：地图右下角那枚「N 个地点缺坐标」的 chip，
 * 和 `tools/enrich.ts` 要去地理编码的工作清单。两边口径必须一致 ——
 * chip 说 7 个而工具只查 5 个，是那种查起来很久的 bug。
 *
 * 未被引用的无坐标地点不算：它们本来就不上地图，也不值得去查。
 * 住宅不算：私人住址永远不送去地理编码，作者不写坐标是有意的。
 */
export function missingCoords(trip: Trip): Place[] {
  const referenced = referencedPlaceIds(trip)
  return trip.places.filter((p) => p.coord === null && !isHome(p) && referenced.has(p.id))
}

/** 住宅 = 自己家或朋友家（`home`）。民宿是别人对外出租的房子，不算 */
export function isHome(p: Pick<Place, 'category'>): boolean {
  return p.category === 'home'
}

/** 这段住宿是不是住在自己家 / 朋友家 —— 是的话没有订房那一套（平台、房型、早餐、退改） */
export function stayAtHome(stay: Pick<Stay, 'placeId'>, places: ReadonlyMap<string, Place>): boolean {
  const place = stay.placeId === null ? undefined : places.get(stay.placeId)
  return place !== undefined && isHome(place)
}

/**
 * `detail:` 引用的归属 —— 全仓唯一的一份「首次引用」扫描。
 *
 * 首次引用按**日期序**判定，不是书写序：若 Day 2 写在 Day 1 前面，
 * 往返一次后首卡不能换人 —— 语义幂等踩在这条规则上。
 * 它同时决定两件事，消费方必须同一口径：
 *
 * - 票面 / 住宿 / 租车模块挂到哪张卡、哪些卡是该去重的简单提及（`resolveDetails`）
 * - 预算把长途的钱记到哪一天
 *
 * 曾经是三份各自的扫描（parse / derive / budget），漂移一处就是
 * 「时间轴挂 A 卡、钱记 B 天」。现在只有这一份。
 */
export interface DetailIndex {
  /** what → 首次引用它的 eventId */
  firstRef: Map<string, string>
  /** what → 首次引用所在日期 (ISO)。预算的「长途记哪天」从这里取 */
  firstRefDate: Map<string, string>
  /** 非首次引用的 eventId —— 住/行筛选视图里去重隐藏 */
  dup: Set<string>
}

/** days 必须已按日期排序 —— parse 在 days.sort 之后才调它，别的调用方拿到的 Trip 天生有序 */
export function detailIndex(days: readonly Day[]): DetailIndex {
  const firstRef = new Map<string, string>()
  const firstRefDate = new Map<string, string>()
  const dup = new Set<string>()

  for (const day of days) {
    for (const ev of day.events) {
      if (!ev.detailRef) continue
      if (firstRef.has(ev.detailRef)) {
        dup.add(ev.id)
        continue
      }
      firstRef.set(ev.detailRef, ev.id)
      firstRefDate.set(ev.detailRef, day.date)
    }
  }
  return { firstRef, firstRefDate, dup }
}

/**
 * `detail:` 的对号入座 —— 首次引用的事件挂上它指向的那条前置记录（长途票面、住宿区间、租车区间），
 * 之后的引用是简单提及（回酒店、还车），住 / 行筛选视图里去重。
 *
 * 三种记录一个口径，全仓只在这里查：列表的信息模块、月历的换乘图标、公开版找端点卡都读它。
 * 事件上不存副本 —— 曾经长途明细被复制进首次引用的事件，序列化不写那份，改了就静默丢。
 */
export interface ResolvedDetails {
  /** eventId → 长途（只含首次引用：票面时间轴长在这张卡上） */
  journeyOf: Map<string, Journey>
  /** eventId → 住宿（只含首次引用：入住卡） */
  stayOf: Map<string, Stay>
  /** eventId → 租车（只含首次引用：取车卡） */
  rentalOf: Map<string, Rental>
  /** 非首次引用的 eventId */
  dup: Set<string>
}

export function resolveDetails(trip: Pick<Trip, 'days' | 'journeys' | 'stays' | 'rentals'>): ResolvedDetails {
  const { firstRef, dup } = detailIndex(trip.days)
  const byEvent = <T extends { what: string }>(records: readonly T[]): Map<string, T> =>
    new Map(records.flatMap((r) => {
      const evId = firstRef.get(r.what)
      return evId === undefined ? [] : [[evId, r] as const]
    }))
  return { journeyOf: byEvent(trip.journeys), stayOf: byEvent(trip.stays), rentalOf: byEvent(trip.rentals), dup }
}

/** 长途的主交通方式 = 第一段；一条交通记录都还没写时按航班算（长途块最常见的就是机票） */
export function journeyMode(j: Pick<Journey, 'transports'>): TransportMode {
  return j.transports[0]?.mode ?? 'flight'
}

/** 交通方式归哪个类目：长途方式各有类目，短途（步行 / 打车 / 电车……）都归 transit */
const MODE_CATEGORY: Partial<Record<TransportMode, CategoryKey>> = {
  flight: 'flight',
  rail: 'rail',
  hsr: 'hsr',
  ferry: 'ferry',
  drive: 'drive',
  bus: 'bus',
}

export function categoryOfMode(mode: TransportMode): CategoryKey {
  return MODE_CATEGORY[mode] ?? 'transit'
}

/**
 * 这张卡画什么票面：
 * - 首次引用一条长途（`journey` = resolveDetails 的 journeyOf）且写了交通记录：画时间轴
 * - 航班卡还没有票可画（首次引用的长途一条交通都没写，或者根本没写 `detail:`）：待填 ——
 *   完整版画空骨架提醒作者，公开版不画，由调用方决定。骨架是机票的样子，所以只给航班卡
 * - 其余（同一趟长途的后续提及、没有长途的火车卡……）：不画。后续提及曾画出一张全是「待填」的空票，与首张矛盾
 */
export function ticketOf(ev: Pick<TripEvent, 'category' | 'detailRef'>, journey: Journey | undefined): Transport[] | 'todo' | null {
  if (journey && journey.transports.length > 0) return journey.transports
  if (ev.category === 'flight' && (journey !== undefined || ev.detailRef === undefined)) return 'todo'
  return null
}

