import { z } from 'zod'
import { CoordSchema } from './trip.ts'

/**
 * 个人信息库 —— 数据目录根下一份 `profile.md`，只给本人与做行程的 agent 看，永不上线。
 * 本期只有「常用住址」一节：住址写一次，行程按名字引用（`home: 家`），解析时补成一个 `home` 地点。
 * 以后的节（狗、无障碍、车……）各是一种新块，加在这里。
 */
export const ProfilePlaceSchema = z.object({
  /** 唯一；行程按它引用 */
  name: z.string().min(1),
  /** 门牌：只由本人写，只用来查坐标，永不进任何行程 */
  address: z.string().optional(),
  /** 城市名：补出来的地点名字带上它 —— `家（甲城）` */
  city: z.string().optional(),
  /** 门口的精确坐标 [lng, lat]：完整版用，也是算路的端点 */
  coord: CoordSchema.nullable(),
  /** 城市中心 [lng, lat]：公开版把家钉在这里 */
  cityCoord: CoordSchema.nullable(),
})

export const ProfileSchema = z.object({
  places: z.array(ProfilePlaceSchema),
})

export type Profile = z.infer<typeof ProfileSchema>
export type ProfilePlace = z.infer<typeof ProfilePlaceSchema>
