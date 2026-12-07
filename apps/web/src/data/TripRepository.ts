import type { Space, Trip, TripSummary, Visibility } from '@jjj/schema'

/**
 * 数据访问的唯一切换点。
 *
 * 现在：MarkdownTripRepository 直接 fetch plan.md 在浏览器里解析（单工件，无 JSON 中间层）
 * 将来：HttpTripRepository 读 /api/*（Agent 上线后行程需要可写）
 *
 * 视图层永远只认这个接口，不知道数据从哪来。换实现 = 改 main.tsx 一行。
 */
export interface TripRepository {
  listTrips(): Promise<TripListing>
  getTrip(id: string): Promise<Trip>
  /** 个人空间名片；数据目录里没有 space.md 时为 null（首页退回工具默认头部） */
  getSpace(): Promise<Space | null>
  /**
   * 名片引用的文件（头像、打赏二维码）的地址。路径是相对数据目录写的，只有数据源知道数据目录在哪 ——
   * 组件自己拼 `data/` 前缀等于绕开这道接缝，换成 HTTP 数据源那天两张图就裂了。绝对 URL 原样放行
   */
  assetUrl(rel: string): string
  /**
   * 一份行程的日历订阅文件路径，相对站点根（BASE_URL）。订阅文件放在哪是数据源的事：
   * 完整站挡在登录后面，日历 App 进不去，所以它那里是一条带钥匙的路径（@jjj/tripmd 的 layout.ts）
   */
  calendarFeed(tripId: string): Promise<string>
  /**
   * 首页开关：改一份行程的 visibility —— 只动 plan.md 的 frontmatter 一行，
   * 浏览器到数据源的第一条写路径，也是最窄的一条。没有写路径的实现（线上静态托管）
   * 不提供这个方法，视图据此决定画开关还是静态角标。
   */
  setVisibility?(id: string, visibility: Visibility): Promise<void>
}

/** 首页的清单：能打开的行程，加上清单里有、却打不开的（解析失败、文件不见了）—— 后者首页画成「打不开」的卡，不让它悄悄消失 */
export interface TripListing {
  trips: TripSummary[]
  failed: { id: string; message: string }[]
}

export class TripNotFoundError extends Error {
  constructor(readonly id: string) {
    super(`找不到行程「${id}」`)
    this.name = 'TripNotFoundError'
  }
}

/**
 * 读失败了值不值得再试一次：只有网络没通（fetch 抛 TypeError）值得。找不到、解析失败、HTTP 错误码都是确定的答案，
 * 再试一次只是让人多等 —— 曾经未知 id 要等一秒的重试才显示「找不到」
 */
export function retryWorthy(error: unknown): boolean {
  return error instanceof TypeError
}
