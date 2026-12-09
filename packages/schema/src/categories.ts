/**
 * 类别系统 · 两层分组 + 一层正交状态
 *
 *   第一层 族 (Kind)       → 决定颜色与筛选归属。五个：玩 / 吃 / 住 / 行 / 事务
 *   第二层 类型 (Category) → 决定图标与两字标签。19 个类型，挂在五族下
 *   正交层 状态 (Flag)     → 决定边框与角标，不占用颜色
 *
 * 为什么颜色只给到族而不给每个类型：
 * 十九个色相平级排在一屏里，谁都不突出，等于没有分类。
 * 收到五个之后，扫一眼颜色就知道「今天几件玩的、几顿饭、多少在赶路」。
 * 细分靠图标与两字类型标签承载，信息一点没丢。
 *
 * 这里只有**键与中文名**：颜色、图标、地图深链参数是展示，住在网页层
 * （apps/web 的 lib/colors.ts、icons.tsx、maplink.ts，都按键写全，加一个键那边不补就编译不过）；
 * 「哪一族并进哪一组」这类规则在 @jjj/tripmd。
 */

/** 构成占比的三分组：玩 / 吃 / 其他（住、行、事务并进其他） */
export const GROUP_KEYS = ['play', 'food', 'other'] as const
export type GroupKey = (typeof GROUP_KEYS)[number]

export const GROUPS: Record<GroupKey, { zh: string }> = {
  play: { zh: '玩' },
  food: { zh: '吃' },
  other: { zh: '其他' },
}

// ── 族：颜色与筛选的单位 ────────────────────────────────────────

export const KIND_KEYS = ['play', 'food', 'stay', 'move', 'misc'] as const
export type KindKey = (typeof KIND_KEYS)[number]

export const KINDS: Record<KindKey, { zh: string }> = {
  play: { zh: '玩' },
  food: { zh: '吃' },
  stay: { zh: '住' },
  move: { zh: '行' },
  misc: { zh: '事务' },
}

export const CATEGORY_KEYS = [
  // 玩
  'sight',
  'outdoor',
  'viewpoint',
  'experience',
  // 吃
  'food',
  'cafe',
  'snack',
  'bar',
  // 住
  'hotel',
  'homestay',
  'home',
  // 行
  'flight',
  'rail',
  'hsr',
  'ferry',
  'drive',
  'bus',
  'transit',
  // 事务
  'logistics',
] as const

export type CategoryKey = (typeof CATEGORY_KEYS)[number]

/** 两字类型标签（卡片第一行 [图标][类型][名称] 里的那个类型）与所属的族 */
export const CATEGORIES: Record<CategoryKey, { zh: string; kind: KindKey }> = {
  sight: { zh: '景点', kind: 'play' },
  outdoor: { zh: '户外', kind: 'play' },
  viewpoint: { zh: '观景', kind: 'play' },
  experience: { zh: '体验', kind: 'play' },

  food: { zh: '餐厅', kind: 'food' },
  cafe: { zh: '咖啡', kind: 'food' },
  snack: { zh: '小吃', kind: 'food' },
  bar: { zh: '酒吧', kind: 'food' },

  hotel: { zh: '酒店', kind: 'stay' },
  homestay: { zh: '民宿', kind: 'stay' },
  /** 自己家、朋友家 —— 私人住宅：公开版当私密地点，永不送去查坐标 */
  home: { zh: '住宅', kind: 'stay' },

  flight: { zh: '航班', kind: 'move' },
  rail: { zh: '火车', kind: 'move' },
  hsr: { zh: '高铁', kind: 'move' },
  ferry: { zh: '航运', kind: 'move' },
  drive: { zh: '自驾', kind: 'move' },
  bus: { zh: '巴士', kind: 'move' },
  transit: { zh: '通勤', kind: 'move' },

  logistics: { zh: '事务', kind: 'misc' },
}

// ── 正交层：状态 ────────────────────────────────────────────────

/**
 * 作者可写的状态。
 *
 * 注意这里**没有 starred**。「收藏」是用户自己在界面上点出来的，
 * 不由作者预先指定 —— 否则 Agent 读回来的"用户收藏"其实是它上次自己写的建议，
 * 这个信号就失去意义了。收藏单独存，见 web 端的 useFavorites。
 */
export const FLAG_KEYS = ['tentative', 'optional', 'needs-booking'] as const

export type FlagKey = (typeof FLAG_KEYS)[number]

export const FLAGS: Record<FlagKey, { zh: string }> = {
  tentative: { zh: '待定' },
  optional: { zh: '可砍' },
  'needs-booking': { zh: '待订' },
}

// ── 交通方式 ────────────────────────────────────────────────────

export const TRANSPORT_MODES = [
  'walk',
  'drive',
  'rideshare',
  'rail',
  'hsr',
  'bus',
  'monorail',
  'streetcar',
  'ferry',
  'flight',
  'bike',
] as const

export type TransportMode = (typeof TRANSPORT_MODES)[number]

export const TRANSPORTS: Record<TransportMode, { zh: string }> = {
  walk: { zh: '步行' },
  drive: { zh: '自驾' },
  rideshare: { zh: '打车' },
  rail: { zh: '轨道' },
  hsr: { zh: '高铁' },
  bus: { zh: '公交' },
  monorail: { zh: '单轨' },
  streetcar: { zh: '电车' },
  ferry: { zh: '轮渡' },
  flight: { zh: '飞行' },
  bike: { zh: '骑行' },
}

// ── 硬约束 ──────────────────────────────────────────────────────

export const CONSTRAINT_KINDS = [
  'arrive',
  'depart',
  'deadline',
  'checkin',
  'checkout',
  'reservation',
] as const

export type ConstraintKind = (typeof CONSTRAINT_KINDS)[number]

// ── 预订状态 ────────────────────────────────────────────────────

export const BOOKING_STATUS_KEYS = ['required', 'booked', 'none'] as const
export type BookingStatus = (typeof BOOKING_STATUS_KEYS)[number]

/** 预订块 `status` 的中文名：解析时认它，提醒里说它 */
export const BOOKING_STATUSES: Record<BookingStatus, { zh: string }> = {
  required: { zh: '待订' },
  booked: { zh: '已预订' },
  none: { zh: '无需预订' },
}

export const CONSTRAINTS: Record<ConstraintKind, { zh: string }> = {
  // 抵达/离开与交通方式无关 —— 坐火车/自驾进城同样是 arrive
  arrive: { zh: '抵达' },
  depart: { zh: '离开' },
  deadline: { zh: '截止' },
  checkin: { zh: '入住' },
  checkout: { zh: '退房' },
  reservation: { zh: '预订' },
}
