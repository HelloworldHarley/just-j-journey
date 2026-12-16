import { useState } from 'react'
import { ChevronDown, ChevronRight, Split, Star, TriangleAlert } from 'lucide-react'
import {
  CATEGORIES,
  FLAGS,
  TRANSPORTS,
  type Day,
  type Journey,
  type Place,
  type Rental,
  type Stay,
  type Transport,
  type TripEvent,
} from '@jjj/schema'
import { buildTimeline, isConflict, type LegRow } from '../../lib/layout.ts'
import {
  BOOKING_LABEL,
  bookingState,
  isTimeRange,
  placeQuery,
  stayAtHome,
  ticketOf,
  timeLabel,
  type ResolvedDetails,
} from '@jjj/tripmd'
import type { Favorites } from '../../data/useFavorites.ts'
import { TRANSPORT_ICON } from '../../lib/icons.tsx'
import { CategoryChip, kindVars } from '../../components/CategoryChip.tsx'
import { TransportTimeline } from './TransportTimeline.tsx'
import { formatDurationZh, formatMinutes, shortDate } from '../../lib/format.ts'
import { CostText, RentalModule, StayModule } from './modules.tsx'
import { MapLinkButton } from '../../components/MapLinkButton.tsx'
import { Markdown } from '../../components/Markdown.tsx'
import { PUBLIC_BUILD } from '../../lib/public.ts'

/** flight 事件没写 transport 块时的空骨架 —— 所有槽位都显示「待填」（公开版不画：整张都是给作者的提醒） */
const EMPTY_TRANSPORT: Transport = { mode: 'flight', hide: [], arrDayOffset: null, durationMin: null, stops: [], legs: [] }

/** 时间列宽度。卡片内外共用，保证通勤条的竖线对得上卡片里的时间列。 */
const TIME_COL = '3.5rem'

export function DayTimeline({
  day,
  places,
  favorites,
  connectors = true,
  showTime = true,
  detail = false,
  details,
}: {
  day: Day
  places: Map<string, Place>
  favorites: Favorites
  /** 筛选态（玩/吃/住/行/收藏）只看卡片本身 —— 通勤和空档在断章取义的子集里没有意义 */
  connectors?: boolean
  /** 住/行视图去掉最左边的时间列，其余与「全部」里同一张卡 */
  showTime?: boolean
  /** 全局详略：详 = 简介/注意/如果全部展开；简 = 折叠，卡上留「详情」按钮 */
  detail?: boolean
  /** 票面 / 住宿 / 租车模块挂在哪张卡上（首次引用），见 tripmd 的 resolveDetails */
  details: ResolvedDetails
}) {
  const rows = buildTimeline(day)
  const card = (event: TripEvent) => (
    <EventCard
      key={event.id}
      event={event}
      date={day.date}
      places={places}
      favorites={favorites}
      showTime={showTime}
      detail={detail}
      journey={details.journeyOf.get(event.id)}
      stay={details.stayOf.get(event.id)}
      rental={details.rentalOf.get(event.id)}
    />
  )
  if (!connectors) {
    return (
      <div className="space-y-3">
        {rows.flatMap((r) => (r.kind === 'event' ? [card(r.event)] : []))}
      </div>
    )
  }
  return (
    <div>
      {rows.map((row) =>
        row.kind === 'event' ? (
          card(row.event)
        ) : row.kind === 'leg' ? (
          <LegConnector key={row.key} row={row} places={places} />
        ) : (
          <IdleConnector
            key={row.key}
            minutes={row.minutes}
            labelled={row.labelled}
            overlapMin={row.overlapMin}
          />
        ),
      )}
    </div>
  )
}

/**
 * 统一事件卡。玩/吃/住/行/事务共用这一个模板，只有内部模块不同：
 *
 *   [时间] | [图标][类型][名称][待定]        …右上: [收藏]
 *          | [英文地址][地图]           …右侧: [金色预算]
 *          | [信息模块: 换乘时间轴 / 住宿区间 / 租车区间 / 预订]
 *          | [简要介绍] [注意条目] [如果条目]   ← 详略开关控制
 *
 * 可选行程不写文字标签 —— 左边条变虚线即是提示。
 */
function EventCard({
  event,
  date,
  places,
  favorites,
  showTime,
  detail,
  journey,
  stay,
  rental,
}: {
  event: TripEvent
  /** 事件所在天的日期，换乘时间轴推算出发/到达日期用 */
  date: string
  places: Map<string, Place>
  favorites: Favorites
  showTime: boolean
  detail: boolean
  journey?: Journey
  stay?: Stay
  rental?: Rental
}) {
  const [zoneOpen, setZoneOpen] = useState(false)
  const place = event.placeId ? places.get(event.placeId) : undefined
  const cat = CATEGORIES[event.category]
  const accented = cat.kind !== 'misc'
  const faved = favorites.has(event.id)
  const tentative = event.flags.includes('tentative')
  const optional = event.flags.includes('optional')
  // 预订角标（待订 / 已预订）在公开版里不出现：sanitize 把 booking 块与 needs-booking 标记都去掉了，这里不用分支
  const booking = bookingState(event)
  const ticket = ticketOf(event, journey)

  // 预订状态并进标题角标后，booking 块里的截止/备注下沉到注意条目盒 —— 不静默丢数据
  const bookingNotes =
    event.booking && event.booking.status !== 'none'
      ? [
          event.booking.deadline ? `预订截止 ${shortDate(event.booking.deadline)}` : undefined,
          event.booking.note,
        ].filter((n): n is string => Boolean(n))
      : []
  const noteItems = [...bookingNotes, ...event.notes]

  const zoneHasContent =
    Boolean(event.summary) ||
    Boolean(event.detail) ||
    noteItems.length > 0 ||
    event.variants.length > 0
  const zoneOpened = detail || zoneOpen

  return (
    <article
      id={event.id}
      className={`grid scroll-mt-[var(--chrome-h)] overflow-hidden rounded-xl border px-4 py-3.5 transition-colors ${
        /*
          事务卡也走 grp-card：misc 没注入 --grp，底色落到 --fog 兜底 ——
          正好是「白与米黄的中间色」。纯白反而比彩色粉彩更扎眼。
        */
        accented ? 'grp-card border-l-[3px]' : 'grp-card'
      } ${faved ? 'border-ink/30 shadow-[var(--shadow)]' : 'border-[var(--hairline)]'}`}
      style={{
        gridTemplateColumns: showTime ? `${TIME_COL} minmax(0,1fr)` : 'minmax(0,1fr)',
        ...kindVars(event.category),
        // 可选行程：不写文字，左边条改虚线即是提示（事务卡没有色条，补一根中性虚线）
        ...(optional
          ? accented
            ? { borderLeftStyle: 'dashed' as const }
            : {
                borderLeftWidth: 3,
                borderLeftStyle: 'dashed' as const,
                borderLeftColor: 'var(--graphite)',
              }
          : null),
      }}
    >
      {/* 时间放卡片内部，与标题共用行高 —— 对齐是结构保证的，不靠手调。
          精确时刻显示起止；上午/下午这类模糊时段显示中文时段词 */}
      {showTime && (
        <div className="pr-3 pt-px">
          <div
            className={`tnum text-[13.5px] leading-7 ${faved ? 'font-medium text-ink' : 'text-soft'}`}
          >
            {timeLabel(event)}
          </div>
          {isTimeRange(event) && (
            <div className="tnum -mt-1 text-[11px] leading-5 text-graphite">
              {formatMinutes(event.endMin)}
            </div>
          )}
        </div>
      )}

      <div className="min-w-0">
        {/* 第一行：图标 · 类型 · 名称 · 待定 ……收藏 */}
        <div className="flex items-start justify-between gap-2">
          {/* items-start + 圆片微调：标题换行时圆片钉在第一行，而不是漂到两行中间 */}
          <h4 className="display flex min-w-0 items-start gap-2 text-[17px] leading-7 text-ink">
            <CategoryChip category={event.category} className="mt-[3px]" />
            <span className="min-w-0">
              <span className="mr-1.5 text-[12px] font-normal text-graphite">{cat.zh}</span>
              {event.title}
              {tentative && <InlineBadge tone="muted">{FLAGS.tentative.zh}</InlineBadge>}
              {booking === 'todo' && <InlineBadge tone="todo">{BOOKING_LABEL.todo}</InlineBadge>}
              {booking === 'booked' && <InlineBadge tone="muted">{BOOKING_LABEL.booked}</InlineBadge>}
            </span>
          </h4>
          <div className="flex shrink-0 items-center gap-1.5">
            {place && <MapLinkButton place={place} />}
            <FavoriteButton
              active={faved}
              onToggle={() => favorites.toggle(event.id)}
              title={event.title}
            />
          </div>
        </div>

        {/* 第二行：英文地址 ……金色预算（租车卡、入住卡的钱在各自模块的头部，这里不重复 —— D6） */}
        {(place || (event.cost && !rental)) && (
          <div className="mt-0.5 flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-[12px] text-graphite">
              {place ? placeQuery(place) : ''}
            </span>
            {event.cost && !rental && <CostText cost={event.cost} />}
          </div>
        )}

        {/* 信息模块：换乘时间轴（画不画、画什么由 ticketOf 定；待填骨架是给作者的提醒，公开版不画）、
            住宿区间（只在区间首晚的入住卡上）、租车区间（取车卡上）、预订 */}
        {Array.isArray(ticket) ? (
          <TransportTimeline transports={ticket} date={date} />
        ) : ticket === 'todo' && !PUBLIC_BUILD ? (
          <TransportTimeline transports={[EMPTY_TRANSPORT]} date={date} />
        ) : null}
        {stay && <StayModule stay={stay} home={stayAtHome(stay, places)} />}
        {rental && <RentalModule rental={rental} places={places} eventCost={event.cost} />}

        {/* 折叠区：简要介绍 / 正文 / 注意条目 / 如果条目。
            全局「详」= 全部展开，不再要求二次点击；
            「简」= 整块收起，留一颗「详情」把这里的全部内容一次展开 */}
        {zoneOpened && (
          <>
            {event.summary && <Markdown className="compact mt-2">{event.summary}</Markdown>}
            {event.detail && <Markdown className="compact mt-2">{event.detail}</Markdown>}
            {noteItems.length > 0 && <NotesBox notes={noteItems} />}
            {event.variants.length > 0 && <VariantList variants={event.variants} />}
          </>
        )}
        {zoneHasContent && !detail && (
          <button
            type="button"
            onClick={() => setZoneOpen((v) => !v)}
            aria-expanded={zoneOpened}
            className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] text-graphite
                       transition-colors hover:text-ink"
          >
            <ChevronDown
              size={12}
              className={`transition-transform ${zoneOpened ? 'rotate-180' : ''}`}
              aria-hidden
            />
            {zoneOpened ? '收起' : '详情'}
          </button>
        )}
      </div>
    </article>
  )
}


/**
 * 注意条目 —— 一张卡只有一个「注意」框：单条直接一行，
 * 多条在同一个框里用数字序号，不拆成多个框。
 */
function NotesBox({ notes }: { notes: string[] }) {
  return (
    <div
      className="mt-2.5 rounded-md border-l-2 border-[var(--tight)]
                 bg-[var(--paper-sunken)] px-2.5 py-2 text-[12.5px]"
    >
      <div className="flex items-start gap-1.5">
        <TriangleAlert size={12} className="mt-[4px] shrink-0 text-[var(--tight)]" aria-hidden />
        <span className="shrink-0 text-graphite">注意</span>
        {notes.length === 1 ? (
          <span className="min-w-0 flex-1 text-soft">{notes[0]}</span>
        ) : (
          <ol className="min-w-0 flex-1 list-decimal space-y-1 pl-[1.2em] text-soft marker:text-graphite">
            {notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ol>
        )}
      </div>
    </div>
  )
}

function VariantList({ variants }: { variants: TripEvent['variants'] }) {
  const [open, setOpen] = useState<number | null>(null)
  return (
    <div className="mt-2.5 space-y-1">
      {variants.map((v, i) => (
        <div
          key={i}
          className="overflow-hidden rounded-md border-l-2 bg-[var(--paper-sunken)]"
          style={{ borderLeftColor: 'var(--grp-cur)' }}
        >
          <button
            type="button"
            onClick={() => setOpen(open === i ? null : i)}
            aria-expanded={open === i}
            className="flex w-full items-center gap-1.5 px-2.5 py-2 text-left text-[12.5px]
                       transition-colors hover:bg-[var(--fog)]/40"
          >
            <Split size={12} className="shrink-0 text-graphite" aria-hidden />
            <span className="text-graphite">如果</span>
            <span className="min-w-0 flex-1 font-medium text-ink">{v.when}</span>
            <ChevronRight
              size={13}
              className={`shrink-0 text-graphite transition-transform ${
                open === i ? 'rotate-90' : ''
              }`}
              aria-hidden
            />
          </button>
          {open === i && <Markdown className="compact px-2.5 pb-2.5 pl-[28px]">{v.body}</Markdown>}
        </div>
      ))}
    </div>
  )
}

// ── 信息模块 ────────────────────────────────────────────────────

// ── 连接件 ──────────────────────────────────────────────────────

/**
 * 两张卡片之间的通勤条：一段虚线 + 交通方式 + 时长 + 导航。
 *
 * 当天的开场段（早上的住处 → 第一站）与收尾段（最后一站 → 当晚住处）也走这里，
 * 只是多说一句起点 / 终点是谁、几点出门 / 几点到 —— 它前面 / 后面没有卡片，不说就不知道人从哪儿、几点出门，回哪儿去、几点到。
 */
function LegConnector({ row, places }: { row: LegRow; places: Map<string, Place> }) {
  const { leg, edge, at, slackMin } = row
  const t = TRANSPORTS[leg.mode]
  const Icon = TRANSPORT_ICON[leg.mode]
  const to = leg.to ? places.get(leg.to) : undefined
  const from = leg.from ? places.get(leg.from) : undefined
  const conflict = isConflict(slackMin)

  return (
    <div className="grid" style={{ gridTemplateColumns: `${TIME_COL} minmax(0,1fr)` }}>
      <div className="flex justify-center py-1.5">
        <span aria-hidden className="w-px border-l border-dashed border-[var(--fog)]" />
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 pl-1 text-[12px] text-graphite">
        {/* 几点出门、几点到：出门的钟点写在前头；到的钟点写在后头并说「到」——「20:50 回家」会被读成 20:50 才动身 */}
        {edge === 'opening' && (from || at !== null) && (
          <span className="min-w-0 truncate text-soft">
            {at !== null && <span className="tnum mr-1.5 font-medium text-ink">{formatMinutes(at)}</span>}
            {from ? `${from.name} 出发` : '出发'}
          </span>
        )}
        {edge === 'closing' && to && <span className="min-w-0 truncate text-soft">回{to.name}</span>}
        {edge === 'closing' && at !== null && (
          <span className="shrink-0 whitespace-nowrap text-soft">
            <span className="tnum font-medium text-ink">{formatMinutes(at)}</span> 到
          </span>
        )}
        <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          <Icon size={13} aria-hidden />
          {t.zh}
          {leg.durationMin !== null && <span className="tnum">{formatDurationZh(leg.durationMin)}</span>}
          {leg.distanceKm !== null && <span className="tnum">{leg.distanceKm} km</span>}
        </span>
        {leg.label && <span className="min-w-0 truncate">{leg.label}</span>}
        {conflict && (
          <span
            className="tight-badge tnum whitespace-nowrap rounded-sm px-1.5 py-px text-[10.5px] font-medium"
            title={`${(row.gapMin ?? 0) < 0 ? `两个事件重叠 ${-(row.gapMin ?? 0)} 分钟` : `空档 ${row.gapMin} 分钟`}，这段路还要 ${leg.durationMin} 分钟`}
          >
            差 {formatDurationZh(-(slackMin as number))}
          </span>
        )}
        {to && <MapLinkButton place={to} from={from ?? null} mode={leg.mode} label="导航" />}
      </div>
    </div>
  )
}

/**
 * 没有通勤的空档。短的只画一小段线保持先后关系，长的标出分钟数。
 * 两个事件真的撞车（后一个早于前一个结束）时必须报出来 —— 这种手写时段
 * 错误在别处没有任何提示：没有通勤段，余量检查就轮不到。
 */
function IdleConnector({
  minutes,
  labelled,
  overlapMin,
}: {
  minutes: number
  labelled: boolean
  overlapMin: number | null
}) {
  const showRow = labelled || overlapMin !== null
  return (
    <div className="grid" style={{ gridTemplateColumns: `${TIME_COL} minmax(0,1fr)` }}>
      <div className={`flex justify-center ${showRow ? 'py-1.5' : 'py-1'}`}>
        <span
          aria-hidden
          className={`w-px border-l border-dotted ${
            overlapMin !== null ? 'border-[var(--tight)]' : 'border-[var(--fog)]'
          }`}
        />
      </div>
      <div className={showRow ? 'py-2.5 pl-1 text-[11.5px] text-graphite' : 'py-1'}>
        {overlapMin !== null ? (
          <span
            className="tight-badge tnum whitespace-nowrap rounded-sm px-1.5 py-px text-[10.5px] font-medium"
            title="后一个事件早于前一个结束 —— 时段写重叠了"
          >
            时间重叠 {formatDurationZh(overlapMin)}
          </span>
        ) : (
          labelled && (
            <>
              <span className="tnum">{formatDurationZh(minutes)}</span> 空档
            </>
          )
        )}
      </div>
    </div>
  )
}

// ── 小件 ────────────────────────────────────────────────────────

const BADGE_TONES = {
  todo: 'todo-badge',
  muted: 'bg-[var(--paper-sunken)] text-graphite',
} as const

/** 标题行内的状态角标（待定/待订）。行内元素，跟着标题换行 */
function InlineBadge({
  tone,
  children,
}: {
  tone: keyof typeof BADGE_TONES
  children: React.ReactNode
}) {
  return (
    <span
      className={`ml-1.5 inline-block -translate-y-[2px] rounded-full px-2 py-[1.5px]
                  text-[10.5px] font-medium leading-tight ${BADGE_TONES[tone]}`}
    >
      {children}
    </span>
  )
}

/**
 * 收藏按钮。这颗星表示**你的**意思，不是作者预先标的重点。
 * 将来 Agent 改行程时读这份清单，就知道哪些不该随便动。
 */
function FavoriteButton({
  active,
  onToggle,
  title,
}: {
  active: boolean
  onToggle: () => void
  title: string
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      aria-label={active ? `取消收藏「${title}」` : `收藏「${title}」`}
      title={active ? '取消收藏' : '收藏 —— 修改行程时会重点保留'}
      className={`rounded-full p-1 transition-colors ${
        active ? 'tint-faved' : 'text-graphite/45 hover:text-graphite'
      }`}
    >
      <Star size={15} className={active ? 'fill-current' : ''} aria-hidden />
    </button>
  )
}

