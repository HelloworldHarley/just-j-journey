import { BOOKING_LABEL } from '@jjj/tripmd'

/**
 * 「N 项待订」—— 全站唯一表示「你得做点什么」的数字。首页卡片与月历格子各一枚，口径（todoCount）在 tripmd。
 * 尺寸跟着所在的地方走（className），颜色与措辞只在这里：琥珀色的 .todo-badge、「待订」二字跟卡片角标同一个词。
 * 公开版里数据已经没有预订状态（sanitize 去掉了），数字自然是 0，不画。
 */
export function TodoBadge({ count, className = '' }: { count: number; className?: string }) {
  if (count <= 0) return null
  return (
    <span className={`todo-badge tnum rounded-full ${className}`}>
      {count} 项{BOOKING_LABEL.todo}
    </span>
  )
}
