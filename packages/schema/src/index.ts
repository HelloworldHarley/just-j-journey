/**
 * @jjj/schema 的入口：只列包外（tripmd、网页、tools）真正用到的名字，逐个写出，不用 `export *`。
 * 这个包只有形状（zod schema 与类型）、枚举键与中文名 —— 规则在 @jjj/tripmd，展示（颜色、图标）在网页层。
 * 只在包内拼装用的子 schema（坐标、费用、经停……）不对外。
 */

export {
  BOOKING_STATUSES,
  BOOKING_STATUS_KEYS,
  CATEGORIES,
  CATEGORY_KEYS,
  CONSTRAINTS,
  CONSTRAINT_KINDS,
  FLAGS,
  FLAG_KEYS,
  GROUPS,
  GROUP_KEYS,
  KINDS,
  KIND_KEYS,
  TRANSPORTS,
  TRANSPORT_MODES,
  type CategoryKey,
  type ConstraintKind,
  type FlagKey,
  type GroupKey,
  type KindKey,
  type TransportMode,
} from './categories.ts'
export { PERIOD_KEYS, PERIOD_ZH, type PeriodKey, type TimeKind } from './time.ts'
export {
  DaySchema,
  EventSchema,
  JourneySchema,
  LegSchema,
  PlaceSchema,
  RentalSchema,
  StaySchema,
  TRANSPORT_ENDS,
  TransportSchema,
  TripSchema,
  VISIBILITIES,
  type Constraint,
  type Cost,
  type Day,
  type Journey,
  type Leg,
  type Moment,
  type Place,
  type Reference,
  type Rental,
  type Reservation,
  type Stay,
  type Transport,
  type TransportEnd,
  type TransportStop,
  type Trip,
  type TripEvent,
  type TripSummary,
  type Variant,
  type Visibility,
} from './trip.ts'
export { TripPatchOpSchema, type TripPatchOp } from './patch.ts'
export { SpaceSchema, type Space, type SpaceTip } from './space.ts'
export { ProfilePlaceSchema, ProfileSchema, type Profile, type ProfilePlace } from './profile.ts'
