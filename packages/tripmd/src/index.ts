/**
 * @jjj/tripmd 的入口：只列包外（网页、vite 插件、tools、datadir）真正用到的名字，逐个写出，不用 `export *`。
 * 包内模块之间直接 import 源文件；测试也直接 import 源文件。新加一个对外用的名字，就在这里加一行 ——
 * 入口上的每个名字都有包外的读者，读这份清单就知道这个包对外承诺了什么。
 */

// 读写 TripMD
export { parse, type ParseResult } from './parse.ts'
export { serialize } from './serialize.ts'
export { formatDiagnostics } from './diagnostics.ts'
export { setFrontmatterScalar, setPlaceCoords, setProfileGeo, type ProfileGeo } from './edits.ts'

// 一份行程的派生量
export { summarize, dayComposition } from './summary.ts'
export { bookingState, BOOKING_LABEL, dayWindow, daySpan, edgeTimes, eventGap, isAllDay, isPeriod, isPoint, isTimeRange, timeLabel, todoCount } from './event.ts'
export { adjacentLegs, homeLegs, journeyMode, legsOf, missingCoords, nightsOf, resolveDetails, stayAtHome, ticketOf, type HomeLeg, type ResolvedDetails } from './resolve.ts'
export { timelineDates, dayOffsetOf } from './transport-dates.ts'
export { buildBudget, groupKeyOf } from './budget.ts'
export { toIcs } from './ics.ts'

// 钱、时间、坐标的读法与写法
export { CURRENCIES, CURRENCY_CODES, currencyName, formatMoney, isCurrencyCode, parenParts, roundMoneyText, type CurrencyCode, type ParenPart } from './cost.ts'
export {
  addDays,
  daysBetween,
  formatDurationCompact,
  formatDurationZh,
  formatLatLng,
  formatMinutes,
  MIN_PER_DAY,
  mondayIndex,
  placeQuery,
  WEEKDAY_ZH,
} from './values.ts'

// 路网缓存
export {
  decodePolyline,
  filterGeometry,
  mergeGeometry,
  routableLegs,
  ROUTE_PROFILE,
  sameCoord,
  serializeGeometry,
  type GeometryRecord,
} from './geometry.ts'

// 数据目录的布局与清单
export {
  CALENDAR_FILE,
  CALENDAR_INDEX_FILE,
  GEOMETRY_FILE,
  isSecretFeed,
  MANIFEST_FILE,
  PLAN_FILE,
  planLabel,
  PROFILE_FILE,
  secretFeedPath,
  SITE_DATA_DIR,
  SPACE_FILE,
  tripFile,
  type CalendarIndex,
} from './layout.ts'
export {
  buildManifest,
  devHomeEntries,
  isFixtureId,
  isTripId,
  manifestIds,
  mustFailToParse,
  publicEntries,
  SHOWCASE_ID,
  type Manifest,
  type ManifestEntry,
} from './manifest.ts'
export { isAbsoluteUrl, parseSpace, spaceAssets, type SpaceParseResult } from './space.ts'
export { parseProfile, type ProfileParseResult } from './profile.ts'

// 公开版
export { publicNotices, publicPlan } from './public.ts'
export { isPrivatePlace } from './sanitize.ts'
