import { describe, expect, it } from 'vitest'
import { shouldAutoReload } from './reload.ts'

describe('shouldAutoReload：分包取不到时自动刷新，但不陷入刷新循环', () => {
  it('没刷过 → 刷', () => {
    expect(shouldAutoReload(null, 1_000_000)).toBe(true)
  })

  it('几秒前刚自动刷过又失败 → 不刷了，交给错误边界', () => {
    expect(shouldAutoReload(1_000_000, 1_003_000)).toBe(false)
  })

  it('上次是很久以前（又发了一版）→ 再刷一次', () => {
    expect(shouldAutoReload(1_000_000, 1_000_000 + 60_000)).toBe(true)
  })
})
