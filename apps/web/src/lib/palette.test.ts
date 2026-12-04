import { describe, expect, it } from 'vitest'
import { GROUPS, KINDS } from '@jjj/schema'
import { PALETTE_ROWS } from './palette.ts'
import { PALETTE_TOKENS } from './settings.ts'

describe('PALETTE_ROWS：设置面板的配色行从族表生成', () => {
  const rows = [...PALETTE_ROWS.kinds, ...PALETTE_ROWS.semantic]

  it('每个可改的令牌恰好一行，不多不少', () => {
    expect(rows.map((r) => r.token).sort()).toEqual([...PALETTE_TOKENS].sort())
  })

  it('标签取族名；「其他」说清它给哪些族上色（曾只写了事务）', () => {
    expect(PALETTE_ROWS.kinds.map((r) => r.label)).toEqual([KINDS.play.zh, KINDS.food.zh, KINDS.stay.zh, KINDS.move.zh, GROUPS.other.zh])
    const other = PALETTE_ROWS.kinds.find((r) => r.token === 'other')!
    for (const k of ['stay', 'move', 'misc'] as const) expect(other.hint).toContain(KINDS[k].zh)
  })
})
