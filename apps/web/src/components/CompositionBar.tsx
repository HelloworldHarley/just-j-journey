import type { CSSProperties } from 'react'
import { GROUP_KEYS, type GroupKey } from '@jjj/schema'

/**
 * 玩/吃/其他 构成条 —— 全站唯一的一份渲染。
 *
 * 数据公式在 `@jjj/tripmd` 的 `dayComposition`（那边的注释说「公式只能有一份」），
 * 渲染公式曾经有四份：首页竖条 0.22、日程轨 0.3、月视图 0.3、预算页 0.45 ——
 * 同一个「其他」在四个视图里三种深浅。现在压暗系数只有下面这一个。
 *
 * 包装（高度 / 圆角 / 外边距 / 底色）各视图自带 —— 条的形状是视图的事，
 * 分段的画法是这里的事。
 */
export const OTHER_DIM = 0.3

/**
 * 空的一天（三段都是 0）画多长：满条的三分之一，中性色。
 * 意思是「这天在行程里，但没安排」—— 曾经首页画一块灰底、日导航留一段看不见的空位、
 * 月历什么都不画，同一个空日三种画法。不画满：满条的灰会被读成「全是其他」。
 */
export const EMPTY_STUB = 1 / 3

export function CompositionBar({
  comp,
  scale,
  vertical = false,
  gapPx = 0,
  className = '',
  style,
  title,
  segmentTitle,
}: {
  comp: Record<GroupKey, number>
  /**
   * 按比例画的图表才传：分母。预算页的按天条传全局 maxDay ——
   * 行与行之间要按同一把尺子比长短，那根条**故意**不撑满 100%；那里 0 就是 0，不画空日短条。
   * 不传 = 三段之和，条撑满
   */
  scale?: number
  /** 首页行程指纹是竖条：自下而上 玩→吃→其他 */
  vertical?: boolean
  /** 预算页分段之间留 2px 表面缝 */
  gapPx?: number
  className?: string
  style?: CSSProperties
  /** 整条的 title 提示（首页竖条标 Day N） */
  title?: string
  /** 分段的 title 提示（预算页标注金额用） */
  segmentTitle?: (g: GroupKey) => string
}) {
  const sum = GROUP_KEYS.reduce((n, g) => n + comp[g], 0)
  const total = scale ?? sum
  const size = vertical ? 'height' : 'width'
  return (
    <span
      aria-hidden
      title={title}
      className={`flex ${vertical ? 'flex-col-reverse' : ''} overflow-hidden ${className}`}
      style={gapPx > 0 ? { ...style, gap: gapPx } : style}
    >
      {/* 0 的时候外壳照样画：它在调用方的网格里占着一列（预算页按天那一行没了它，金额会滑进条的那一列） */}
      {sum <= 0 ? (
        scale === undefined && <span style={{ [size]: `${EMPTY_STUB * 100}%`, background: 'var(--fog)' }} />
      ) : (
        GROUP_KEYS.map((g) =>
          comp[g] > 0 ? (
            <span
              key={g}
              style={{
                [size]: `${(comp[g] / total) * 100}%`,
                background: `var(--t-${g})`,
                // 「其他」压暗，让玩/吃在条里也是主角
                opacity: g === 'other' ? OTHER_DIM : 1,
              }}
              title={segmentTitle?.(g)}
            />
          ) : null,
        )
      )}
    </span>
  )
}
