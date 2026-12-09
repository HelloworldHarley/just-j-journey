import { CATEGORIES, KINDS, type CategoryKey, type KindKey } from '@jjj/schema'
import { CATEGORY_ICON } from '../lib/icons.tsx'
import { KIND_TOKEN, tokenVar } from '../lib/colors.ts'

/**
 * 类型圆片：**族色**圆底 + **类型**图标。
 *
 * 两层各管一件事 —— 颜色只有四种（玩/吃/住/行），扫一眼就知道今天的构成；
 * 图标有十九种，告诉你具体是景点还是高铁。颜色不够分十九类，图标够。
 *
 * 「事务」族透明底（无圆片、无着色）：杂务是必要的，但不该抢注意力。
 *
 * 这个形状会原样复用到地图 marker，两个视图共用一套视觉语言。
 */
export function CategoryChip({
  category,
  size = 22,
  className = '',
}: {
  category: CategoryKey
  size?: number
  className?: string
}) {
  const cat = CATEGORIES[category]
  const kind = KINDS[cat.kind]
  const Icon = CATEGORY_ICON[category]

  if (!KIND_TOKEN[cat.kind]) {
    // 事务：透明底，只有图标
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center text-graphite ${className}`}
        style={{ width: size, height: size }}
        title={`${kind.zh} · ${cat.zh}`}
      >
        <Icon size={Math.round(size * 0.64)} strokeWidth={2} aria-hidden />
        <span className="sr-only">
          {kind.zh} · {cat.zh}
        </span>
      </span>
    )
  }

  return (
    <span
      className={`grp-chip inline-flex shrink-0 items-center justify-center rounded-full ${className}`}
      style={{ width: size, height: size, ...kindVars(category) }}
      title={`${kind.zh} · ${cat.zh}`}
    >
      <Icon size={Math.round(size * 0.56)} strokeWidth={2.25} aria-hidden />
      <span className="sr-only">
        {kind.zh} · {cat.zh}
      </span>
    </span>
  )
}

/**
 * 类别 → 颜色，全站只有这两个入口：元素级用 kindVars，单个色值用 kindColor。
 *
 * kindVars 把族色成对注入 CSS 变量（--grp / --grp-dark，由 .grp-* / .cal-block 的 --grp-cur 挑深浅档），
 * 供圆片、卡片左边条、日历方块共用。指向 :root 上的可覆盖变量而非写死色值 —— 用户自定义配色时组件零改动。
 * 事务族没有族色：落到中性的 --fog（深浅两档都合适），实色底上的字改用墨色 —— 白字压在米灰上看不清。
 */
export function kindVars(category: CategoryKey): React.CSSProperties {
  const token = KIND_TOKEN[CATEGORIES[category].kind]
  if (!token) return { '--grp': 'var(--fog)', '--grp-dark': 'var(--fog)', '--grp-ink': 'var(--ink)' } as React.CSSProperties
  const v = tokenVar(token)
  return { '--grp': `var(${v})`, '--grp-dark': `var(${v}-dark)` } as React.CSSProperties
}

/**
 * 族的实色，直接当 background / color 用（成对的 --t-* 令牌，深色模式自己换档）。
 * 事务没有族色，退到「其他」组的灰 —— 预算条这类必须有颜色的地方用它
 */
export function kindColor(kind: KindKey): string {
  return `var(--t-${KIND_TOKEN[kind] ?? 'other'})`
}
