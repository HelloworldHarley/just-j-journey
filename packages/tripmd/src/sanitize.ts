import {
  DaySchema,
  EventSchema,
  JourneySchema,
  LegSchema,
  PlaceSchema,
  RentalSchema,
  StaySchema,
  TransportSchema,
  TripSchema,
  type Cost,
  type Day,
  type Journey,
  type Leg,
  type Moment,
  type Place,
  type Reference,
  type Rental,
  type Stay,
  type Transport,
  type TransportEnd,
  type Trip,
  type TripEvent,
  type Variant,
} from '@jjj/schema'
import { isFuzzyTime } from './event.ts'
import { adjacentLegs, anchorBase, detailIndex, isHome, legsOf, morningAnchor, nightAnchor, referencedPlaceIds, type DayAnchor } from './resolve.ts'
import { timelineDates, type TimelineDates } from './transport-dates.ts'
import { daysBetween, MIN_PER_DAY, parseClock } from './values.ts'

/**
 * 公开版抹除 —— 一张逐字段的策略表，构建期跑一次，纯函数。
 *
 * 每种记录、每个字段都写明进不进公开版：`keep` 原样、`omit` 拿掉、或一个改写函数。
 * 表是 `Policy<T>`：schema 加了字段而这里没写，typecheck 直接失败 —— 新字段默认不会悄悄公开。
 * 拿掉的敏感值（票价、班次、座位、备注、民宿门牌与精确坐标、被藏起来的那一端……）在同一张表里报进黑名单，
 * findLeaks 拿它去扫重新解析出来的公开版：黑名单与抹除规则是同一份，不会再各写各的。
 *
 * 规则（Harley 的裁定）：
 * - **长途两端按作者写的 `hide` 藏**：被藏那端的地点、时刻、日期都不发；没写就两端公开。工具不猜哪端是家 ——
 *   旅伴晚一天到、单程、往返写成一条，猜错的都是家门口的机场
 * - 引用了带 hide 长途的事件卡是作者自己的接驳：正文、注意条目、变体清空，前后两段路的说明也清（同一个开关）。
 *   卡在被藏那一端（家门口）时，它的地点、费用与前后两段路的时长、距离也不发 —— 哪端由作者的 hide 和时刻推（connectionCards）
 * - **钱照发**（Harley 2026-10-20）：住宿、租车、行程中间的长途、当场散项都是照着走一遍的人也要花的真实成本；
 *   只有接驳长途（带 hide 的去程、返程）的 cost 与票价不发 —— 从哪出发、买的什么票，每个人都不一样
 * - 私密住宅（民宿 homestay、自己家或朋友家 home，`isPrivatePlace`）那条住宿的备注抹掉（入住说明、门锁密码最常写在那里）
 * - 私密住宅坐标模糊（民宿约 1 公里、家城市级，`publicDecimals`），英文名 / 备注 / 链接 / 地图 id 全抹（en 常常就是门牌）；
 *   进出它的那几段路、住在那里的早上出门那段路去掉时长、距离与说明 —— 否则「步行 3 分钟到某咖啡馆」把模糊过的位置又算回来
 * - 没人引用的地点与长途不发：界面永远不画它们，留着只是多一份风险。地点按公开版自己的引用算
 * - **预订信息整个不进公开版**：booking 块与 needs-booking 标记是作者的订票进度，不是给读者的攻略
 * - **硬约束整块不进公开版**：从不渲染，写的却正是班次号、确认号这类排期脚手架
 * - 正文（标题、摘要、全文、变体、附录）不抹 —— 那是作者写给读者的话，命中黑名单只提醒
 */

/** sanitize 拿掉的值 —— 公开版里任何地方再出现它就是泄漏 */
export type Secret =
  /**
   * code = 班次号、座位这类编号（复合写法「DL281 · DL167」拆开逐段找）；text = 备注、门牌、被藏的那端地点；
   * money = 票价房费的原文（连同里面的数字一起找）。loose = 自由文本、常与地点同名，命中只提醒
   */
  | { kind: 'code' | 'text' | 'money'; value: string; source: string; loose?: boolean }
  /** 民宿的精确坐标（[lng, lat]），模糊后真的变了才算 */
  | { kind: 'coord'; coord: [number, number]; source: string }

export interface Sanitized {
  trip: Trip
  secrets: Secret[]
}

// ── 策略表的形状 ────────────────────────────────────────────────

interface Ctx {
  /** 这条记录在完整版里的位置，写进 Secret.source，报泄漏时告诉作者值从哪来 */
  where: string
  secrets: Secret[]
}

/** 一个字段怎么进公开版：原样、拿掉、或改写（返回 undefined = 拿掉；拿掉的敏感值自己报进 ctx.secrets） */
type Rule<V, C> = 'keep' | 'omit' | ((value: V, ctx: C, key: string) => V | undefined)

/** 每个字段都得有一条规则 —— 少一个，typecheck 失败（导出只为让测试钉住这一点） */
export type Policy<T, C> = { readonly [K in keyof Required<T>]: Rule<T[K], C> }

function apply<T extends object, C extends Ctx>(record: T, policy: Policy<T, C>, ctx: C): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(policy) as (keyof T & string)[]) {
    const rule = policy[key] as Rule<unknown, C>
    if (rule === 'omit') continue
    const kept = rule === 'keep' ? record[key] : rule(record[key], ctx, key)
    if (kept !== undefined) out[key] = kept
  }
  return out
}

/** 嵌套记录同样逐字段过表 —— 子 schema（费用、变体、时刻……）加了字段也编译不过，不会被整块原样带出去 */
function sub<T extends object, C extends Ctx>(policy: Policy<T, C>) {
  return <V extends T | undefined>(value: V, ctx: C): V => (value === undefined ? value : (apply(value, policy, ctx) as V))
}
function subs<T extends object, C extends Ctx>(policy: Policy<T, C>) {
  return (values: T[], ctx: C): T[] => values.map((v) => apply(v, policy, ctx) as T)
}

const COST: Policy<Cost, Ctx> = { raw: 'keep', amount: 'keep', currency: 'keep', optional: 'keep' }
const MOMENT: Policy<Moment, Ctx> = { raw: 'keep', date: 'keep', minute: 'keep' }
const VARIANT: Policy<Variant, Ctx> = { when: 'keep', body: 'keep' }
const REFERENCE: Policy<Reference, Ctx> = { id: 'keep', icon: 'keep', title: 'keep', markdown: 'keep' }
const DATES: Policy<Trip['dates'], Ctx> = { start: 'keep', end: 'keep' }

/** 拿掉，原文按 kind 进黑名单 */
const secretOf =
  (kind: 'code' | 'text' | 'money') =>
  <C extends Ctx>(value: string | undefined, ctx: C, key: string): undefined => {
    if (value) ctx.secrets.push({ kind, value, source: `${ctx.where} · ${key}` })
    return undefined
  }
const secret = secretOf('text')
const secretCode = secretOf('code')
const secretMoney = secretOf('money')
const secretCost = <C extends Ctx>(cost: Cost | undefined, ctx: C, key: string): undefined =>
  secretMoney(cost?.raw, ctx, key)

/** 坐标四舍五入到小数点后 `decimals` 位 */
export function blurCoord(c: [number, number], decimals: number): [number, number] {
  const f = 10 ** decimals
  return [Math.round(c[0] * f) / f, Math.round(c[1] * f) / f]
}

/**
 * 公开版里这个地点的坐标留几位小数；null = 公开的商业地址，原样。
 * - 民宿（别人的家）两位，约 1 公里：门口不该上公开地图，但「大概在哪片」对读者有用；
 * - 住宅（自己家或朋友家）一位，约 10 公里，城市级（Harley 2026-12-09）：家在哪片街区与读者无关。
 */
export function publicDecimals(p: Pick<Place, 'category'>): number | null {
  return isHome(p) ? 1 : p.category === 'homestay' ? 2 : null
}

/** 私密住宅：位置模糊、能反查到门口的字段全抹。其他类别（酒店 / 景点 / 餐厅）是公开的商业地址 */
export function isPrivatePlace(p: Pick<Place, 'category'>): boolean {
  return publicDecimals(p) !== null
}

// ── 长途 ────────────────────────────────────────────────────────

interface TransportCtx extends JourneyCtx {
  hide: ReadonlySet<TransportEnd>
  /** 完整版推出来的各节点日期 —— 出发端被藏后「钟点回卷」没了锚点，到达日要写成显式日期 */
  dates: TimelineDates
}

const unlessHidden =
  (end: TransportEnd) =>
  <V>(value: V, ctx: TransportCtx): V | undefined =>
    ctx.hide.has(end) ? undefined : value

const TRANSPORT: Policy<Transport, TransportCtx> = {
  traveler: 'keep',
  mode: 'keep',
  // 被藏那端的地点就是家门口：进黑名单。时刻与日期只是拿掉（「10:10」到处都撞，不当黑名单）
  from: (v, c, k) => (c.hide.has('from') ? secret(v, c, k) : v),
  depTime: unlessHidden('from'),
  // 出发日只在它不是事件那天时写（夜行车、挂在到达日的航班）；否则公开版按事件日推，免得先到后发
  depDate: (_, c) => (c.hide.has('from') || c.dates.dep === c.eventDate ? undefined : c.dates.dep),
  to: (v, c, k) => (c.hide.has('to') ? secret(v, c, k) : v),
  arrTime: unlessHidden('to'),
  arrDate: (_, c) => (c.hide.has('to') ? undefined : c.dates.arr),
  arrDayOffset: 'omit', // 到达日已经写成显式 arr_date
  hide: 'omit', // 公开版里已经没有可藏的了
  carrier: 'omit', // 「达美」这种通用词正文里到处合法出现，不进黑名单
  number: secretCode,
  price: (v, c, k) => (c.connection ? secretMoney(v, c, k) : v), // 接驳长途的票价因人而异，不发
  durationMin: 'omit',
  cabin: 'omit',
  seat: secretCode,
  baggage: 'omit',
  refund: 'omit',
  stops: 'omit',
  legs: (legs, c, k) => {
    legs.forEach((l, i) => {
      secretCode(l.number, c, `${k}[${i}].number`)
      secretCode(l.seat, c, `${k}[${i}].seat`)
    })
    return undefined
  },
  note: secret,
}

interface JourneyCtx extends Ctx {
  eventDate: string | undefined
  /** 带 hide 的长途（去程、返程）：作者自己的接驳，钱不发 */
  connection: boolean
}

const JOURNEY: Policy<Journey, JourneyCtx> = {
  what: 'keep',
  cost: (v, c, k) => (c.connection ? secretCost(v, c, k) : sub(COST)(v, c)),
  transports: (ts, c) =>
    ts.map((t, i) =>
      TransportSchema.parse(
        apply(t, TRANSPORT, {
          ...c,
          where: `${c.where} · 第 ${i + 1} 条交通`,
          hide: new Set(t.hide),
          dates: timelineDates(t, c.eventDate),
        }),
      ),
    ),
}

// ── 住宿 / 租车 / 地点 ─────────────────────────────────────────

interface PrivacyCtx extends Ctx {
  /** 私密住宅（民宿 / 家，`isPrivatePlace`），或指向它的记录 */
  private: boolean
}

const privateSecret = <C extends PrivacyCtx>(v: string | undefined, c: C, k: string): string | undefined =>
  c.private ? secret(v, c, k) : v

const STAY: Policy<Stay, PrivacyCtx> = {
  what: 'keep',
  platform: 'keep',
  from: sub(MOMENT),
  to: sub(MOMENT),
  cost: sub(COST),
  refund: 'keep',
  note: privateSecret, // 民宿的入住说明、门锁密码最常写在住宿备注里
  placeId: 'keep',
  stars: 'keep',
  room: 'keep',
  parking: 'keep',
  breakfast: 'keep',
}

const RENTAL: Policy<Rental, Ctx> = {
  what: 'keep',
  platform: 'keep',
  from: sub(MOMENT),
  to: sub(MOMENT),
  cost: sub(COST),
  refund: 'keep',
  note: 'keep',
  mileage: 'keep',
  insurance: 'keep',
  pickupPlaceId: 'keep',
  dropoffPlaceId: 'keep',
}

interface PlaceCtx extends PrivacyCtx {
  name: string
  /** `publicDecimals` */
  decimals: number | null
}

const PLACE: Policy<Place, PlaceCtx> = {
  id: 'keep',
  name: 'keep',
  nameEn: privateSecret, // en 常常就是门牌
  coord: (v, c) => {
    if (c.decimals === null || !v) return v
    const out = blurCoord(v, c.decimals)
    // 原值与两位小数写法都算敏感 —— 除非它就是公开出去的那个值（民宿的两位小数；一份本来就是公开版的行程再过一遍）
    const key = (x: [number, number]) => `${x[0]},${x[1]}`
    const forms = new Map([v, blurCoord(v, 2)].map((x) => [key(x), x]))
    forms.delete(key(out))
    for (const coord of forms.values()) c.secrets.push({ kind: 'coord', coord, source: `${c.where} · coord` })
    return out
  },
  category: 'keep',
  gmapsPlaceId: privateSecret,
  url: privateSecret,
  note: privateSecret, // 怎么找门
}

// ── 每一天 ──────────────────────────────────────────────────────

interface DayCtx extends TripCtx {
  day: Day
}

interface EventCtx extends Ctx {
  connection: boolean
  /** 接驳卡在被藏那一端（家门口） */
  home: boolean
}

/** 接驳卡上这些字段整段不发：票面抹了，正文里却原样复述谁几点落地、经哪里回 */
const unlessConnection = <V>(v: V, c: EventCtx): V | undefined => (c.connection ? undefined : v)

const EVENT: Policy<TripEvent, EventCtx> = {
  id: 'keep',
  idPinned: 'keep',
  title: 'keep',
  category: 'keep',
  startMin: 'keep',
  endMin: 'keep',
  timeKind: 'keep',
  period: 'keep',
  timeRaw: 'keep',
  placeId: (v, c) => (c.home ? null : v), // 家门口的机场不上公开地图
  flags: (f) => f.filter((x) => x !== 'needs-booking'),
  // 当场散项（门票、停车），不是作者的订单；家门口那头的（机场停车、打车回家）因人而异，不发
  cost: (v, c, k) => (c.home ? secretCost(v, c, k) : sub(COST)(v, c)),
  booking: (b, c, k) => secret(b?.note, c, `${k}.note`), // 整块不发；备注（取车码之类）进黑名单
  detailRef: 'keep',
  summary: unlessConnection,
  detail: unlessConnection,
  notes: unlessConnection,
  variants: (v, c) => (c.connection ? undefined : subs(VARIANT)(v, c)),
}

interface LegCtx extends PrivacyCtx {
  /** 挨着接驳卡：说明文字（「到达层走到 Link 站」）讲的是作者自己的接驳 */
  quiet: boolean
  /** 挨着家门口那头的接驳卡：那张卡的地点 —— 这段路不再指向它 */
  home: string | null
}

const unlessHome = (v: string | null, c: LegCtx): string | null => (v !== null && v === c.home ? null : v)

const LEG: Policy<Leg, LegCtx> = {
  id: 'keep',
  afterEventId: 'keep',
  from: unlessHome,
  to: unlessHome,
  mode: 'keep',
  // 一端是民宿或家门口：时长与距离会把位置算回来
  durationMin: (v, c) => (c.private ? null : v),
  distanceKm: (v, c) => (c.private ? null : v),
  label: (v, c) => (c.quiet || c.private ? undefined : v),
  note: (v, c) => (c.quiet || c.private ? undefined : v),
  geometry: (v, c) => (c.private ? null : v),
}

const DAY: Policy<Day, DayCtx> = {
  index: 'keep',
  date: 'keep',
  weekday: 'keep',
  theme: 'keep',
  sunrise: 'keep',
  sunset: 'keep',
  intro: 'keep',
  events: (events, c) =>
    events.map((e) =>
      EventSchema.parse(
        apply(e, EVENT, {
          ...c,
          where: `${c.where} ·「${e.title}」`,
          connection: e.detailRef !== undefined && c.connections.has(e.detailRef),
          home: c.homeCards.has(e.id),
        }),
      ),
    ),
  legs: (legs, c) => {
    // 接驳卡前后两段：进来的接驳在卡前、离开的在卡后，两边都清；卡在家门口那头的，这两段整段按私密处理
    const quiet = new Set<Leg>()
    const home = new Map<Leg, string | null>()
    c.day.events.forEach((e, i) => {
      if (!e.detailRef || !c.connections.has(e.detailRef)) return
      const { incoming, outgoing } = adjacentLegs(c.day, i)
      for (const leg of [incoming, outgoing]) {
        if (!leg) continue
        quiet.add(leg)
        if (c.homeCards.has(e.id)) home.set(leg, e.placeId)
      }
    })
    // 开场 / 收尾那段的一端是当天的起止点：回落到家的、落在民宿的（按住宿记录认 —— 住宿名与民宿名写得不一样时
    // 地点不是民宿）按私密路段处理；接着带 hide 长途卡的家那段整段不发（homeEdgeDropped）
    const privateEnd = new Set<Leg>()
    const dropped = new Set<Leg>()
    for (const e of edgeLegs(c.trip, c.day)) {
      if (homeEdgeDropped(e, c.connections)) dropped.add(e.leg)
      if (e.anchor.stay === null || c.privateStays.has(e.anchor.stay.what)) privateEnd.add(e.leg)
    }
    const isPrivate = (id: string | null): boolean => id !== null && c.privatePlaces.has(id)
    return legs
      .filter((l) => !dropped.has(l))
      .map((l, i) =>
        LegSchema.parse(
          apply(l, LEG, {
            ...c,
            where: `${c.where} · 第 ${i + 1} 段路`,
            quiet: quiet.has(l),
            private: isPrivate(l.from) || isPrivate(l.to) || privateEnd.has(l) || home.has(l),
            home: home.get(l) ?? null,
          }),
        ),
      )
  },
}

// ── 整份行程 ────────────────────────────────────────────────────

interface TripCtx extends Ctx {
  trip: Trip
  privatePlaces: ReadonlySet<string>
  /** 民宿那几条住宿的名字（privateStaysOf） */
  privateStays: ReadonlySet<string>
  /** 带 hide 的长途名：它们的钱不发，引用它们的事件卡是作者自己的接驳 */
  connections: ReadonlySet<string>
  /** 落在家门口那头的接驳卡（事件 id） */
  homeCards: ReadonlySet<string>
}

const TRIP: Policy<Trip, TripCtx> = {
  id: 'keep',
  title: 'keep',
  subtitle: 'keep',
  destination: 'keep',
  timezone: 'keep',
  dates: sub(DATES),
  travelers: 'keep',
  currency: 'keep',
  visibility: 'keep',
  home: 'keep', // 只是地点 id：那个地点照 places 的规则模糊；没人引用时由 sanitize() 末尾一并去掉
  // 整块不发；label / note 是自由文本，常与地点同名（「派克市场」），所以只按「提醒」级进黑名单
  constraints: (cs, c) => {
    for (const k of cs) {
      for (const value of [k.label, k.note]) {
        if (value) c.secrets.push({ kind: 'text', value, source: `硬约束「${k.label}」`, loose: true })
      }
    }
    return []
  },
  // 没被引用的长途也过一遍表 —— 它的班次、座位照样进黑名单 —— 然后不发
  journeys: (js, c) => {
    const { firstRefDate } = detailIndex(c.trip.days)
    return js.flatMap((j) => {
      const eventDate = firstRefDate.get(j.what)
      const out = JourneySchema.parse(apply(j, JOURNEY, { ...c, where: `长途「${j.what}」`, eventDate, connection: c.connections.has(j.what) }))
      return eventDate === undefined ? [] : [out]
    })
  },
  stays: (ss, c) => ss.map((s) => StaySchema.parse(apply(s, STAY, { ...c, where: `住宿「${s.what}」`, private: c.privateStays.has(s.what) }))),
  rentals: (rs, c) => rs.map((r) => RentalSchema.parse(apply(r, RENTAL, { ...c, where: `租车「${r.what}」` }))),
  // 每个地点都先过表（没人引用的民宿，门牌照样进黑名单）；哪些发出去，等整份抹完按公开版的引用定（sanitize）
  places: (ps, c) => ps.map((p) => PlaceSchema.parse(apply(p, PLACE, { ...c, where: `地点「${p.name}」`, private: isPrivatePlace(p), decimals: publicDecimals(p), name: p.name }))),
  days: (days, c) => days.map((d) => DaySchema.parse(apply(d, DAY, { ...c, where: `Day ${d.index}`, day: d }))),
  reference: subs(REFERENCE),
}

export function sanitize(trip: Trip): Sanitized {
  const secrets: Secret[] = []
  const privatePlaces = new Set(trip.places.filter(isPrivatePlace).map((p) => p.id))
  const out = TripSchema.parse(
    apply(trip, TRIP, {
      where: '行程',
      secrets,
      trip,
      privatePlaces,
      privateStays: privateStaysOf(trip, privatePlaces),
      connections: connectionNames(trip),
      homeCards: new Set(connectionCards(trip).flatMap((c) => (c.end === 'home' ? [c.event.id] : []))),
    }),
  )
  // 没人引用的地点不发 —— 按公开版自己的引用算：家门口的接驳卡不再指向那个机场，只被它们引用的地点也就不发了
  const shown = referencedPlaceIds(out)
  // 行程的家同理：出门 / 回家那两段都没发（接的是带 hide 的长途），家就不该再以 home: 的名义出现
  const home = out.home !== null && shown.has(out.home) ? out.home : null
  return { trip: { ...out, home, places: out.places.filter((p) => shown.has(p.id)) }, secrets }
}

/** 带 hide 的长途：作者自己的去程、返程 */
const isConnection = (j: Journey): boolean => j.transports.some((t) => t.hide.length > 0)
/** 带 hide 的长途名：引用它们的事件卡是作者自己的接驳 */
const connectionNames = (trip: Trip): Set<string> => new Set(trip.journeys.filter(isConnection).map((j) => j.what))

/** 一天的开场 / 收尾那段，连同它的起止点（住处或家）与另一头接着的事件卡 */
interface EdgeLeg {
  at: 'opening' | 'closing'
  leg: Leg
  anchor: DayAnchor
  card: TripEvent | undefined
}

function edgeLegs(trip: Trip, day: Day): EdgeLeg[] {
  const base = anchorBase(trip)
  const { opening, closing } = legsOf(day)
  const morning = morningAnchor(base, day.date)
  const night = nightAnchor(base, day.date)
  const out: EdgeLeg[] = []
  if (opening && morning) out.push({ at: 'opening', leg: opening, anchor: morning, card: day.events[0] })
  if (closing && night) out.push({ at: 'closing', leg: closing, anchor: night, card: day.events.at(-1) })
  return out
}

/**
 * 回落到家、另一头接着带 hide 的长途卡 —— 作者不想让人知道从哪儿来、回哪儿去，城市级的家点也会把出发城市露出来：
 * 这段在公开版整段不发（Harley 2026-12-09）
 */
const homeEdgeDropped = (e: EdgeLeg, connections: ReadonlySet<string>): boolean =>
  e.anchor.stay === null && e.card?.detailRef !== undefined && connections.has(e.card.detailRef)

/**
 * 民宿那几条住宿（名字）：记录指向民宿，或者入住卡就在民宿（住宿名与地点名写得不一样时 ——「Alice 的公寓」住在「Alice 家」）。
 * 住宿的备注与住在那儿的早上出门那段路共用这一份
 */
function privateStaysOf(trip: Trip, privatePlaces: ReadonlySet<string>): Set<string> {
  const atPrivatePlace = new Set(
    trip.days.flatMap((d) => d.events).flatMap((e) => (e.detailRef && e.placeId && privatePlaces.has(e.placeId) ? [e.detailRef] : [])),
  )
  return new Set(trip.stays.filter((s) => (s.placeId !== null && privatePlaces.has(s.placeId)) || atPrivatePlace.has(s.what)).map((s) => s.what))
}

// ── 接驳卡在哪一端 ──────────────────────────────────────────────

export interface ConnectionCard {
  day: Day
  event: TripEvent
  journey: Journey
  /** home = 家门口那头（被藏的一端）；away = 目的地那头；unknown = 分不清 */
  end: 'home' | 'away' | 'unknown'
}

/**
 * 接驳卡（引用了带 hide 长途的事件）各在长途的哪一端。
 *
 * 比的是**看得见那端**的时刻 —— 它和行程同一个时区；被藏那端的钟点是家里的时区，直接比会差出时差：
 * - hide: from（家在出发端）：卡在落地之前就结束 → 家门口那头
 * - hide: to（家在到达端）：卡在起飞之后才开始 → 家门口那头
 * 一条长途几条交通（旅伴各坐各的、往返写成一条）：按时刻离卡最近的那条判。
 * 两端都藏的交通没有看得见的那一端，不参与比较 —— 只在别的交通都判不出来时，卡算家门口那头
 * （旅伴整条都藏、我只藏出发端，我落地的那张卡仍在目的地这头）。
 * 卡只有「上午」「全天」，或交通没写看得见那端的时刻 → 分不清（照发，提醒作者）
 */
export function connectionCards(trip: Trip): ConnectionCard[] {
  const { firstRefDate } = detailIndex(trip.days)
  const journeys = new Map(trip.journeys.filter(isConnection).map((j) => [j.what, j]))
  /** 行程时间轴上的分钟数（从首日 00:00 起） */
  const at = (date: string | undefined, clock: number | null): number | null =>
    date === undefined || clock === null ? null : daysBetween(trip.dates.start, date) * MIN_PER_DAY + clock
  const clockOf = (t: string | undefined): number | null => (t === undefined ? null : parseClock(t))

  const endOf = (day: Day, e: TripEvent, j: Journey): ConnectionCard['end'] => {
    if (isFuzzyTime(e)) return 'unknown'
    const start = at(day.date, e.startMin)!
    const end = at(day.date, e.endMin)!
    let best: { gap: number; home: boolean } | null = null
    let bothHidden = false
    for (const t of j.transports) {
      if (t.hide.length === 0) continue
      if (t.hide.includes('from') && t.hide.includes('to')) {
        bothHidden = true
        continue
      }
      const dates = timelineDates(t, firstRefDate.get(j.what))
      let v: { gap: number; home: boolean }
      if (t.hide.includes('from')) {
        const arr = at(dates.arr, clockOf(t.arrTime))
        if (arr === null) continue
        v = end < arr ? { gap: arr - end, home: true } : { gap: Math.max(0, start - arr), home: false }
      } else {
        const dep = at(dates.dep, clockOf(t.depTime))
        if (dep === null) continue
        v = start > dep ? { gap: start - dep, home: true } : { gap: Math.max(0, dep - end), home: false }
      }
      if (!best || v.gap < best.gap) best = v
    }
    if (best) return best.home ? 'home' : 'away'
    return bothHidden ? 'home' : 'unknown'
  }

  return trip.days.flatMap((day) =>
    day.events.flatMap((event) => {
      const journey = event.detailRef ? journeys.get(event.detailRef) : undefined
      return journey ? [{ day, event, journey, end: endOf(day, event, journey) }] : []
    }),
  )
}

// ── 提醒：可能忘了写 hide 的地方 ───────────────────────────────

/**
 * 公开版构建时打印、不拦截 —— 家门口那端只有作者知道，这里只把最可能漏写、自动处理过的地方指出来：
 * - 首日或末日首次引用、两端都写了却一端都没藏的长途交通：几乎总是去程或返程。
 *   只写了一端的不算 —— 那一端多半是目的地，或者这本来就是抹过的公开副本（示范行程），再报只是噪音
 * - 家门口那头的接驳卡（connectionCards）：地点、费用、前后两段路的时长距离都没发，说一句；
 *   已经没东西可抹的（公开副本再过一遍）不说
 * - 分不清在哪一端的接驳卡挂着地点：照常公开，地图上可能钉出家门口的机场
 * - 从家出门 / 回家那段接着带 hide 的长途卡（homeEdgeDropped）：整段没发，说一句
 * 已知缺口：旅伴第二天才到的那班不在首末日，不会被提醒。
 */
export function hideReminders(trip: Trip): string[] {
  const { firstRefDate } = detailIndex(trip.days)
  const out: string[] = []
  for (const j of trip.journeys) {
    const date = firstRefDate.get(j.what)
    if (date !== trip.dates.start && date !== trip.dates.end) continue
    j.transports.forEach((t, i) => {
      if (t.hide.length > 0 || !t.from || !t.to) return
      const who = t.traveler ? `（${t.traveler}）` : ''
      const when = date === trip.dates.start ? '首日' : '末日'
      out.push(`长途「${j.what}」第 ${i + 1} 条交通${who}在${when}，两端都会公开 —— 家门口那端写 hide: from 或 hide: to`)
    })
  }
  const connections = connectionNames(trip)
  for (const day of trip.days) {
    for (const e of edgeLegs(trip, day)) {
      if (!homeEdgeDropped(e, connections)) continue
      const way = e.at === 'opening' ? `从「${e.anchor.name}」出门` : `回「${e.anchor.name}」`
      out.push(`Day ${day.index} ${way}那段接着带 hide 的长途卡「${e.card!.title}」：整段不发`)
    }
  }
  for (const { day, event: e, journey: j, end } of connectionCards(trip)) {
    if (end === 'home' && (e.placeId !== null || e.cost)) {
      out.push(`Day ${day.index}「${e.title}」在被藏的那一端（长途「${j.what}」）：地点、费用与前后两段路的时长、距离都不发`)
    } else if (end === 'unknown' && e.placeId !== null) {
      out.push(
        `Day ${day.index}「${e.title}」分不清在长途「${j.what}」的哪一端（卡或交通没有具体时刻），地点照常公开 —— 在家门口那头的话写上时刻，地点就不发了`,
      )
    }
  }
  return out
}
