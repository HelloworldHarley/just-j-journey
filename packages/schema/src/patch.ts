import { z } from 'zod'
import { CATEGORY_KEYS, FLAG_KEYS } from './categories.ts'
import { TRANSPORT_ENDS, TransportSchema } from './trip.ts'

/**
 * TripPatch —— 修改行程的唯一入口。
 *
 * UI 编辑模式（保存时批量提交）和未来的 chat agent（propose_patch 工具）
 * 都只能发出这里定义的操作。应用逻辑在 @jjj/tripmd 的 applyPatch：
 * 结构化应用 → serialize → re-parse，让解析器成为唯一校验器 ——
 * 手动编辑、agent 修改与文件导入享受完全相同的语义检查。
 *
 * 五种操作都已实现并有测试，但还没有任何生产调用方 —— 编辑模式与 agent 都建在它上面。
 * 今天真实的写入（首页公开 / 私有开关、enrich 写回坐标）各自只改一行，不经过这里。
 */

/** 传 null 表示清除该字段；不传表示不动 */
export const UpdateEventFieldsSchema = z
  .object({
    title: z.string().min(1).optional(),
    /** 作者格式时间："18:25–18:55" / "13:11" / "afternoon" */
    timeRaw: z.string().min(1).optional(),
    /** 费用原文（自然语言，金额由解析器抽取）；null 清除 */
    costRaw: z.string().nullable().optional(),
    /** 地点名（不存在则自动建档）；null 摘掉地点 */
    placeName: z.string().nullable().optional(),
    category: z.enum(CATEGORY_KEYS).optional(),
    summary: z.string().optional(),
  })
  .strict()

export const NewEventSchema = z
  .object({
    title: z.string().min(1),
    category: z.enum(CATEGORY_KEYS),
    timeRaw: z.string().min(1),
    placeName: z.string().optional(),
    costRaw: z.string().optional(),
    flags: z.array(z.enum(FLAG_KEYS)).default([]),
    summary: z.string().default(''),
  })
  .strict()

export const TripPatchOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('set_transports'),
    eventId: z.string().min(1),
    /**
     * 整组替换。`hide` 不写 = 沿用原值（按 traveler 对上，再按顺序）—— agent 只想补个座位号、没回传 hide，
     * 不能因此把作者藏起的那一端重新发进公开版；明写 `hide: []` 才是要清掉
     */
    transports: z.array(TransportSchema.extend({ hide: z.array(z.enum(TRANSPORT_ENDS)).optional() })),
  }),
  z.object({
    op: z.literal('update_event'),
    eventId: z.string().min(1),
    fields: UpdateEventFieldsSchema,
  }),
  z.object({
    op: z.literal('add_event'),
    dayIndex: z.number().int().positive(),
    /** null = 插到当天最前 */
    afterEventId: z.string().nullable(),
    event: NewEventSchema,
  }),
  z.object({ op: z.literal('remove_event'), eventId: z.string().min(1) }),
  z.object({
    op: z.literal('move_event'),
    eventId: z.string().min(1),
    dayIndex: z.number().int().positive(),
    afterEventId: z.string().nullable(),
  }),
])

export type TripPatchOp = z.infer<typeof TripPatchOpSchema>
export type UpdateEventFields = z.infer<typeof UpdateEventFieldsSchema>
export type NewEvent = z.infer<typeof NewEventSchema>
