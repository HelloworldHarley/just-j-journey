import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Globe, Lock, Pencil, Star, X } from 'lucide-react'
import type { TripSummary, Visibility } from '@jjj/schema'
import { useRepository, useSetVisibility, useSpace, useTripList } from '../../data/hooks.ts'
import type { TripListing } from '../../data/TripRepository.ts'
import { useTripTitle } from '../../data/useTripOverrides.ts'
import { useFavorites } from '../../data/useFavorites.ts'
import { dayLabel, shortDate } from '../../lib/format.ts'
import { daysUntil, todayIso } from '../../lib/time.ts'
import { homeSections } from '../../lib/home-sections.ts'
import { Loading, Problem } from '../../components/States.tsx'
import { CompositionBar } from '../../components/CompositionBar.tsx'
import { TodoBadge } from '../../components/TodoBadge.tsx'
import { dayBarHeights, dayBarLayout } from '../../lib/day-bars.ts'
import { useIsNarrow } from '../../lib/useMediaQuery.ts'
import { PUBLIC_BUILD } from '../../lib/public.ts'
import { SettingsSheet } from './SettingsSheet.tsx'
import { SpaceHeader } from './SpaceHeader.tsx'

export function HomePage() {
  const { data, isPending, error } = useTripList()
  const space = useSpace()
  const [settingsOpen, setSettingsOpen] = useState(false)

  // 两份数据都到齐再画，否则头部先画默认再闪成名片
  if (isPending || space.isPending) return <Loading />
  if (error) return <Problem title="行程列表加载失败" detail={error.message} />

  const { upcoming, past } = homeSections(data.trips, todayIso)

  return (
    <div className="mx-auto max-w-3xl px-4 pb-24 pt-12">
      {/* 名片写坏了：头部退回默认（设置按钮还在），错误摆在下面 —— 行程列表照常，曾经整页只剩一个错误框 */}
      <SpaceHeader space={space.data ?? null} onSettings={() => setSettingsOpen(true)} />
      {space.error && <Problem title="space.md 解析失败" detail={space.error.message} />}

      {settingsOpen && <SettingsSheet onClose={() => setSettingsOpen(false)} />}

      {data.failed.length > 0 && (
        <section className="mt-10">
          <h2 className="signage mb-3.5 text-[12px] text-graphite">打不开</h2>
          <div className="grid gap-3">
            {data.failed.map((f) => (
              <FailedCard key={f.id} failure={f} />
            ))}
          </div>
        </section>
      )}

      {data.trips.length === 0 && data.failed.length === 0 && (
        <Problem
          title="还没有行程"
          detail="在数据目录（默认 apps/web/public/data，或 JJJ_DATA_DIR）下建一个目录放 plan.md，然后运行 pnpm data:check"
        />
      )}

      <Section title="即将出发" trips={upcoming} />
      <Section title="已完成" trips={past} muted />
    </div>
  )
}

function Section({
  title,
  trips,
  muted,
}: {
  title: string
  trips: TripSummary[]
  muted?: boolean
}) {
  if (trips.length === 0) return null
  return (
    <section className="mt-10">
      <h2 className="signage mb-3.5 text-[12px] text-graphite">{title}</h2>
      <div className="grid gap-3">
        {trips.map((t) => (
          <TripCard key={t.id} trip={t} muted={muted} />
        ))}
      </div>
    </section>
  )
}

/**
 * 行程卡片。
 *
 * 竖条当「头像」用 —— 一个紧凑的行程指纹作左侧视觉锚点，文字排右边。
 * 之前竖条左对齐、结束日期右对齐，中间一大片空白，两边对不上；
 * 而且日期出现了两次（顶部一行 + 副标题里一份）。现在日期只说一次。
 *
 * 整卡可点用「拉伸链接」实现：卡片是 div，一个绝对定位的 Link 铺满作点击区，
 * 编辑/收藏这类控件叠在它上面。既保留整卡可点，又能放按钮。
 */
function TripCard({ trip, muted }: { trip: TripSummary; muted?: boolean }) {
  const { title, setTitle } = useTripTitle(trip.id, trip.title)
  const favorites = useFavorites(trip.id)
  // 只数这份行程里还在的事件：改了标题的事件 id 跟着变，旧收藏留在存储里，曾经照样算进星数（列表的「收藏」却是空的）
  const faved = trip.eventIds.filter(favorites.has).length
  const [editing, setEditing] = useState(false)

  const left = daysUntil(trip.dates.start, trip.timezone)
  const countdown =
    left > 0 ? `${left} 天后` : left === 0 ? '今天出发' : muted ? '已结束' : '进行中'

  const range = `${shortDate(trip.dates.start)} – ${shortDate(trip.dates.end)}`

  return (
    <div
      /*
        min-w-0 是必需的：grid 子项默认 min-width:auto，不会缩到内容宽度以下，
        窄屏上整张卡片会顶穿视口。
      */
      className={`group relative flex min-w-0 gap-4 rounded-2xl border border-[var(--hairline)]
                  bg-raised px-4 py-4 transition-all hover:border-ink/20
                  hover:shadow-[var(--shadow)] sm:gap-5 sm:px-5 sm:py-5
                  ${muted ? 'opacity-70' : ''}`}
    >
      {!editing && (
        <Link
          to={`/trip/${trip.id}`}
          className="absolute inset-0 rounded-2xl"
          aria-label={`打开 ${title}`}
        />
      )}

      <DayShapeBars shape={trip.dayShape} />

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          {editing ? (
            <TitleEditor
              initial={title}
              onCommit={(v) => {
                setTitle(v)
                setEditing(false)
              }}
              onCancel={() => setEditing(false)}
            />
          ) : (
            <h3 className="display min-w-0 truncate text-[20px] leading-8 tracking-[-0.02em] text-ink sm:text-[23px]">
              {title}
            </h3>
          )}

          {!editing && (
            <div className="relative z-10 flex shrink-0 items-center gap-2">
              <span className="tnum whitespace-nowrap text-[13px] text-soft">{countdown}</span>
              {/* 公开版不给改名：那是作者的行程，访客改了也只改在自己的浏览器里，只会让人以为改到了站上 */}
              {!PUBLIC_BUILD && (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  aria-label="重命名"
                  title="重命名"
                  /* 平时隐身、悬停浮现 —— 触屏没有悬停，那里常驻淡色，不然永远点不到 */
                  className="rounded-full p-1 text-graphite/0 transition-colors pointer-coarse:text-graphite/60
                             group-hover:text-graphite/60 hover:!text-ink focus-visible:text-ink"
                >
                  <Pencil size={14} aria-hidden />
                </button>
              )}
            </div>
          )}
        </div>

        <p className="mt-1 truncate text-[12.5px] text-graphite sm:text-[13px]">
          <span className="tnum">{range}</span>
          <span className="mx-1.5 text-[var(--fog)]">·</span>
          {trip.destination}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-graphite">
          {trip.travelers != null && <Stat n={trip.travelers} unit="人" />}
          <Stat n={trip.dayCount} unit="天" />
          <Stat n={trip.eventCount} unit="个安排" />
          <TodoBadge count={trip.bookingCount} className="px-2 py-[1.5px] text-[11px] font-medium" />
          {faved > 0 && (
            <span className="tint-faved-text inline-flex items-center gap-1">
              <Star size={11} className="fill-current" aria-hidden />
              <span className="tnum">{faved}</span>
            </span>
          )}
          <VisibilityControl trip={trip} />
        </div>
      </div>
    </div>
  )
}

/**
 * 清单里有、却打不开的行程（解析失败、文件不见了）—— 一张虚线卡，点开就是带行号的诊断。
 * 曾经从首页直接消失，控制台里一句话，dev 首页上连这句话都没有。
 */
function FailedCard({ failure }: { failure: TripListing['failed'][number] }) {
  return (
    <Link
      to={`/trip/${failure.id}`}
      className="block min-w-0 rounded-2xl border border-dashed border-ink/25 px-4 py-4 transition-colors
                 hover:border-ink/40 sm:px-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="display min-w-0 truncate text-[18px] leading-7 text-ink">{failure.id}</h3>
        <span className="tight-badge shrink-0 rounded-full px-2 py-[1.5px] text-[11px] font-medium">打不开</span>
      </div>
      <p className="mt-1 truncate font-mono text-[11.5px] text-graphite">{failure.message.split('\n')[0]}</p>
    </Link>
  )
}

/**
 * 卡片右下角的「公开 / 私有」。
 *
 * 数据源有写路径（本地 dev）时是一枚开关：点一下改 plan.md 的 frontmatter 那一行，
 * 标成公开的行程下次 `pnpm build:public` 就上架公开版、自动抹去敏感信息。
 * 没有写路径的构建（线上静态托管）只画一枚静态「公开」角标；公开版本身什么都不画。
 * `relative z-10` 是为了浮在整卡的拉伸链接之上，和收藏 / 重命名按钮同一层。
 */
function VisibilityControl({ trip }: { trip: TripSummary }) {
  const repo = useRepository()
  const set = useSetVisibility()
  if (PUBLIC_BUILD) return null
  const isPublic = trip.visibility === 'public'

  if (!repo.setVisibility) {
    return isPublic ? (
      <span
        className="ml-auto rounded-full border border-[var(--hairline)] px-2 py-[1.5px] text-[11px] text-graphite"
        title="visibility: public —— 会出现在公开版个人空间里"
      >
        公开
      </span>
    ) : null
  }

  const next: Visibility = isPublic ? 'private' : 'public'
  return (
    <span className="relative z-10 ml-auto inline-flex items-center gap-1.5">
      {set.error && (
        <span className="text-[11px] text-[var(--tight)]" title={set.error.message}>
          改不了
        </span>
      )}
      <button
        type="button"
        onClick={() => set.mutate({ id: trip.id, visibility: next })}
        disabled={set.isPending}
        aria-pressed={isPublic}
        title={
          isPublic
            ? '已公开：会出现在公开版个人空间里（抹过敏感信息）。点击改为私有'
            : '私有：只在完整版里。点击公开 —— 上架公开版时自动抹去敏感信息'
        }
        className={`inline-flex items-center gap-1 rounded-full border px-2 py-[1.5px] text-[11px]
                    transition-colors disabled:opacity-60 ${
                      isPublic
                        ? 'border-ink bg-ink text-paper'
                        : 'border-[var(--hairline)] text-graphite hover:border-ink/30 hover:text-ink'
                    }`}
      >
        {isPublic ? <Globe size={11} aria-hidden /> : <Lock size={11} aria-hidden />}
        {isPublic ? '公开' : '私有'}
      </button>
    </span>
  )
}

function Stat({ n, unit }: { n: number; unit: string }) {
  return (
    <span>
      <span className="tnum text-soft">{n}</span> {unit}
    </span>
  )
}

function TitleEditor({
  initial,
  onCommit,
  onCancel,
}: {
  initial: string
  onCommit: (v: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])

  return (
    <div className="relative z-10 flex min-w-0 flex-1 items-center gap-1.5">
      <input
        ref={ref}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          // 输入法正在选词：这一下回车 / Esc 是给输入法的。Safari 里选词那下回车的 isComposing 已经是 false，只能再认 keyCode 229
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Enter') onCommit(value)
          if (e.key === 'Escape') onCancel()
        }}
        onBlur={() => onCommit(value)}
        aria-label="行程名称"
        className="display min-w-0 flex-1 rounded-md border border-ink/25 bg-paper px-2 py-0.5
                   text-[23px] leading-8 tracking-[-0.02em] text-ink outline-none
                   focus:border-ink/50"
      />
      {/* onMouseDown 而非 onClick —— input 的 blur 会先触发并提交，onClick 根本轮不到 */}
      <button
        type="button"
        onMouseDown={(e) => {
          e.preventDefault()
          onCommit(value)
        }}
        aria-label="保存"
        className="rounded-full p-1 text-graphite transition-colors hover:text-ink"
      >
        <Check size={15} aria-hidden />
      </button>
      <button
        type="button"
        onMouseDown={(e) => {
          e.preventDefault()
          onCancel()
        }}
        aria-label="取消"
        className="rounded-full p-1 text-graphite transition-colors hover:text-ink"
      >
        <X size={15} aria-hidden />
      </button>
    </div>
  )
}

/**
 * 行程指纹：一天一根竖条。
 * 高度 = 当天跨度（哪天长哪天短），内部堆叠 = 玩/吃/其他的占比。
 * 条宽、条高的公式在 lib/day-bars.ts。
 */
function DayShapeBars({ shape }: { shape: TripSummary['dayShape'] }) {
  const { blockW, gap, barW } = dayBarLayout(shape.length, useIsNarrow())
  const heights = dayBarHeights(shape)

  return (
    /*
      self-stretch 让这一列跟着卡片内容一起长高，条高用百分比。
      写死像素高度的话，卡片比它高时底下会空出一截，
      而且文字多一行就得回来改数字。
    */
    <div
      className="flex shrink-0 items-end self-stretch"
      style={{ width: blockW, minHeight: 56, gap }}
      aria-hidden
    >
      {shape.map((d, i) => (
        <CompositionBar
          key={d.index}
          vertical
          comp={d}
          /*
            圆角压到 2px：overflow-hidden 只削最上和最下两端的角，
            而「玩」永远在底、「吃」多数时候夹在中间 —— 3px 时绿色被切掉缺口、
            桃红却是完整矩形，看上去就像桃红更宽。
            底色不能省：「其他」那段是半透明的，压在这层底上才是卡片上该有的灰。
          */
          className="shrink-0 rounded-[2px] bg-[var(--paper-sunken)]"
          style={{ width: barW, height: `${heights[i]}%` }}
          title={dayLabel(d.index)}
        />
      ))}
    </div>
  )
}


