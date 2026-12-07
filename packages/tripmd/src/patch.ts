import type { Day, Transport, Trip, TripEvent, TripPatchOp } from '@jjj/schema'
import { stubPlace } from './blocks.ts'
import type { Diagnostic } from './diagnostics.ts'
import { parse } from './parse.ts'
import { adjacentLegs } from './resolve.ts'
import { serialize } from './serialize.ts'
import { derivedEventIds, freshEventId, placeKey } from './values.ts'

/**
 * applyPatch —— 结构化改行程的阀门：编辑模式与 agent 都走这里。
 * （今天两处真实写入各自只改一行、不经过它：首页的公开 / 私有开关改 frontmatter，enrich 写回坐标。）
 *
 * 流程：结构化应用 ops → serialize → re-parse。
 * 最终返回的 trip 永远来自 re-parse —— 这意味着：
 * 1. 解析器的全部语义检查（时间格式、冲突、坐标离群）对编辑同样生效
 * 2. 中间态的派生字段（startMin、事件 id、legs）不需要手工维护，重算即可
 * 3. re-parse 出 error 级诊断 → 整批拒绝，返回原 trip 和带行号的诊断
 *
 * ops 是原子批次：要么全部生效，要么全部不生效 —— 编辑模式「保存」
 * 语义就是一批，agent 的一次 propose_patch 也是一批。
 */

export interface PatchResult {
  ok: boolean
  /** ok 时是 re-parse 后的新 trip；失败时是原 trip（未动） */
  trip: Trip
  /** re-parse 的诊断（ok 时可能有警告）；op 级错误也以 Diagnostic 形式出现在这里（line 0） */
  diagnostics: Diagnostic[]
  /** ok 时：应用后的规范 TripMD 文本，直接可写回 plan.md */
  markdown: string | null
}

interface Located {
  day: Day
  index: number
  event: TripEvent
}

function locate(trip: Trip, eventId: string): Located | null {
  for (const day of trip.days) {
    const index = day.events.findIndex((e) => e.id === eventId)
    if (index >= 0) return { day, index, event: day.events[index] as TripEvent }
  }
  return null
}

/** 地点名 → placeId。不存在则建档（坐标留空，等 enrich 或人工补；id 与解析器同一个分配，不会撞） */
function ensurePlace(trip: Trip, name: string, category: TripEvent['category']): string {
  const key = placeKey(name)
  const hit = trip.places.find((p) => placeKey(p.name) === key)
  if (hit) return hit.id
  const created = stubPlace(name, category, trip.places)
  trip.places.push(created)
  return created.id
}

/** add_event 新建的事件在重新派生之前用的占位 id */
const NEW_EVENT = '(new)'

function opError(message: string): Diagnostic {
  return { severity: 'error', line: 0, message }
}

/**
 * 事件被移走前，把它**进出两段**路都删掉 —— 进来的是前一个事件的 to_next（当天第一个事件则是开场通勤），出去的是它自己的。
 *
 * 进来那段必须一起删：`to_next` 与开场通勤都按**位置**决定去向（见 serialize），
 * 不删的话它会静默改指到新的后继，却仍带着原来那段路的时长与说明 ——
 * A(步行5分→B) B(坐车60分→C) 删掉 B 之后，会变成「A 步行 5 分到 C」；删掉当天第一个事件，开场的公交会接到第二个事件上。
 * 宁可留空让校验提示作者补，也不能留一条看起来合理的错数据。必须在 events.splice 之前调用
 */
function dropLegsAround(day: Day, index: number): void {
  const { incoming, outgoing } = adjacentLegs(day, index)
  day.legs = day.legs.filter((l) => l !== incoming && l !== outgoing)
}

/** 在位置 at 插入事件之前：原来通向那个位置的路（前一个事件的 to_next，或开场通勤）会改指到新事件，同理删掉 */
function dropLegInto(day: Day, at: number): void {
  const { incoming } = adjacentLegs(day, at)
  day.legs = day.legs.filter((l) => l !== incoming)
}

type OpTransports = Extract<TripPatchOp, { op: 'set_transports' }>['transports']

/**
 * 操作里没写 `hide` 的交通沿用原来那一条的 —— agent 只想补个座位号、没回传 hide 时，
 * 不能把作者藏起的家门口那一端重新放进公开版。明写的（含 `[]`）照办。
 *
 * 「原来那一条」按是不是同一条交通认（sameTransport），不按位置：调换顺序、删掉一条，hide 会挪到别的交通上。
 * 原来有 hide、这一条又对不上任何一条：返回错误，让调用方写明
 */
function keepHide(next: OpTransports, prev: readonly Transport[]): Transport[] | string {
  const guarded = prev.some((p) => p.hide.length > 0)
  const out: Transport[] = []
  for (const [i, t] of next.entries()) {
    if (t.hide !== undefined) {
      out.push({ ...t, hide: t.hide })
      continue
    }
    const same = sameTransport(t, prev)
    if (!same && guarded) return `set_transports: 第 ${i + 1} 条交通对不上原来的任何一条，写明 hide（家门口那端；不藏写 []）`
    out.push({ ...t, hide: same?.hide ?? [] })
  }
  return out
}

/** 同一条交通：起止地一样，或者班次号一样，或者乘客一样 —— 依次试，只认恰好对上一条的 */
function sameTransport(t: OpTransports[number], prev: readonly Transport[]): Transport | undefined {
  const only = (pick: (p: Transport) => boolean): Transport | undefined => {
    const hits = prev.filter(pick)
    return hits.length === 1 ? hits[0] : undefined
  }
  return (
    (t.from !== undefined || t.to !== undefined ? only((p) => p.from === t.from && p.to === t.to) : undefined) ??
    (t.number !== undefined ? only((p) => p.number === t.number) : undefined) ??
    (t.traveler !== undefined ? only((p) => p.traveler === t.traveler) : undefined)
  )
}

/**
 * 写回后的天与事件是不是这批操作想要的那些。文字只能是文字：标题里的换行、正文里 `#` 开头的行与围栏，
 * serialize 原样写出，再解析就成了新的天或事件 —— 那是合法的 TripMD，解析器不会报错，只能对一下形状
 */
function shapeDrift(intended: Trip, got: Trip): string | null {
  if (got.days.length !== intended.days.length) return `写回后读出 ${got.days.length} 天，应为 ${intended.days.length} 天`
  for (const [i, day] of intended.days.entries()) {
    const want = day.events.map((e) => e.title.trim())
    const have = got.days[i]!.events.map((e) => e.title)
    if (want.length !== have.length || want.some((t, j) => t !== have[j])) {
      return `Day ${day.index} 写回后读出的事件是「${have.join('、')}」，应为「${want.join('、')}」`
    }
  }
  return null
}

/**
 * 已有事件的 id 不许因为这批操作漂掉：改名、挪天、前面同名的被删，派生 id（天号 + 标题 + 同名序号）都会变 ——
 * 那就把原 id 钉住（serialize 写回成 `id:`），收藏星标和日历 UID 才跟得上。
 * 新事件按派生 id 走；派生出来撞上了某个被钉住的旧 id，就另派一个并钉住
 */
function keepEventIds(trip: Trip): void {
  for (const day of trip.days) {
    const derived = derivedEventIds(day.index, day.events.map((e) => e.title))
    day.events.forEach((ev, i) => {
      if (!ev.idPinned && ev.id !== NEW_EVENT && ev.id !== derived[i]) ev.idPinned = true
    })
  }
  const pinned = new Set(trip.days.flatMap((d) => d.events.filter((e) => e.idPinned).map((e) => e.id)))
  for (const day of trip.days) {
    const derived = derivedEventIds(day.index, day.events.map((e) => e.title))
    day.events.forEach((ev, i) => {
      if (ev.idPinned) return
      ev.id = derived[i]!
      if (!pinned.has(ev.id)) return
      ev.id = freshEventId(day.index, ev.id, pinned)
      ev.idPinned = true
    })
  }
}

export function applyPatch(original: Trip, ops: TripPatchOp[]): PatchResult {
  if (ops.length === 0) {
    return { ok: true, trip: original, diagnostics: [], markdown: serialize(original) }
  }

  const trip = structuredClone(original)
  const errors: Diagnostic[] = []

  for (const op of ops) {
    switch (op.op) {
      case 'set_transports': {
        const loc = locate(trip, op.eventId)
        if (!loc) {
          errors.push(opError(`set_transports: 找不到事件 ${op.eventId}`))
          break
        }
        // 明细的家在顶层 trip-transports —— 事件引用了哪段就更新哪段；
        // 还没有引用（agent 给一个裸事件填票）就新建一段并挂上引用。
        {
          const journey = loc.event.detailRef
            ? trip.journeys.find((j) => j.what === loc.event.detailRef)
            : undefined
          const transports = keepHide(op.transports, journey?.transports ?? [])
          if (typeof transports === 'string') {
            errors.push(opError(transports))
          } else if (journey) {
            journey.transports = transports
          } else {
            const what = loc.event.detailRef ?? loc.event.title
            trip.journeys.push({ what, transports })
            loc.event.detailRef = what
          }
        }
        break
      }

      case 'update_event': {
        const loc = locate(trip, op.eventId)
        if (!loc) {
          errors.push(opError(`update_event: 找不到事件 ${op.eventId}`))
          break
        }
        const { fields } = op
        const ev = loc.event
        if (fields.title !== undefined) ev.title = fields.title
        if (fields.timeRaw !== undefined) ev.timeRaw = fields.timeRaw
        if (fields.category !== undefined) ev.category = fields.category
        if (fields.summary !== undefined) ev.summary = fields.summary
        if (fields.costRaw !== undefined) {
          // 只设 raw —— 金额抽取是 re-parse 的事，中间态不手工算
          ev.cost =
            fields.costRaw === null
              ? undefined
              : { raw: fields.costRaw, amount: null, currency: undefined, optional: false }
        }
        if (fields.placeName !== undefined) {
          ev.placeId = fields.placeName === null ? null : ensurePlace(trip, fields.placeName, ev.category)
        }
        break
      }

      case 'add_event': {
        const day = trip.days.find((d) => d.index === op.dayIndex)
        if (!day) {
          errors.push(opError(`add_event: 找不到 Day ${op.dayIndex}`))
          break
        }
        const at =
          op.afterEventId === null
            ? 0
            : day.events.findIndex((e) => e.id === op.afterEventId) + 1
        if (op.afterEventId !== null && at === 0) {
          errors.push(opError(`add_event: Day ${op.dayIndex} 里找不到锚点事件 ${op.afterEventId}`))
          break
        }
        const e = op.event
        const created: TripEvent = {
          id: NEW_EVENT, // keepEventIds 派生
          idPinned: false,
          title: e.title,
          category: e.category,
          startMin: 0,
          endMin: 0,
          timeKind: 'point',
          timeRaw: e.timeRaw,
          placeId: e.placeName ? ensurePlace(trip, e.placeName, e.category) : null,
          flags: e.flags,
          cost: e.costRaw
            ? { raw: e.costRaw, amount: null, currency: undefined, optional: false }
            : undefined,
          booking: undefined,
          summary: e.summary,
          detail: '',
          notes: [],
          variants: [],
        }
        dropLegInto(day, at)
        day.events.splice(at, 0, created)
        break
      }

      case 'remove_event': {
        const loc = locate(trip, op.eventId)
        if (!loc) {
          errors.push(opError(`remove_event: 找不到事件 ${op.eventId}`))
          break
        }
        dropLegsAround(loc.day, loc.index)
        loc.day.events.splice(loc.index, 1)
        break
      }

      case 'move_event': {
        const loc = locate(trip, op.eventId)
        if (!loc) {
          errors.push(opError(`move_event: 找不到事件 ${op.eventId}`))
          break
        }
        const target = trip.days.find((d) => d.index === op.dayIndex)
        if (!target) {
          errors.push(opError(`move_event: 找不到 Day ${op.dayIndex}`))
          break
        }
        dropLegsAround(loc.day, loc.index)
        loc.day.events.splice(loc.index, 1)
        const at =
          op.afterEventId === null
            ? 0
            : target.events.findIndex((e) => e.id === op.afterEventId) + 1
        if (op.afterEventId !== null && at === 0) {
          errors.push(opError(`move_event: Day ${op.dayIndex} 里找不到锚点事件 ${op.afterEventId}`))
          break
        }
        dropLegInto(target, at)
        target.events.splice(at, 0, loc.event)
        break
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, trip: original, diagnostics: errors, markdown: null }
  }

  keepEventIds(trip)

  // 阀门：serialize → re-parse，解析器说了算
  const markdown = serialize(trip)
  const reparsed = parse(markdown)
  const hasError = reparsed.diagnostics.some((d) => d.severity === 'error')

  if (hasError || !reparsed.trip) {
    return { ok: false, trip: original, diagnostics: reparsed.diagnostics, markdown: null }
  }
  const drift = shapeDrift(trip, reparsed.trip)
  if (drift) {
    const message = `补丁里的文字改变了文件结构：${drift} —— 标题不能换行，正文里 # 开头的行、\`\`\` 围栏会被读成结构`
    return { ok: false, trip: original, diagnostics: [opError(message)], markdown: null }
  }
  return { ok: true, trip: reparsed.trip, diagnostics: reparsed.diagnostics, markdown }
}
