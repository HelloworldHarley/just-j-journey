import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseArgs } from './cli.ts'

/** die 会退出进程 —— 测试里换成抛错 */
const exits = (): void => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('exit')
  })
}
afterEach(() => vi.restoreAllMocks())

describe('parseArgs', () => {
  const spec = { flags: ['--public'], options: ['--dir', '--base'] } as const

  it('选项两种写法都认，开关与位置参数各归各', () => {
    const a = parseArgs(spec, ['trip-a', '--public', '--dir', 'apps/web/dist-public', '--base=/x/'])
    expect([a.flag('--public'), a.opt('--dir'), a.opt('--base'), a.positional]).toEqual([true, 'apps/web/dist-public', '/x/', ['trip-a']])
    expect(parseArgs(spec, []).flag('--public')).toBe(false)
  })

  it('不认识的选项、缺值的选项、带值的开关：退出并说明，不悄悄忽略', () => {
    for (const argv of [['--dri=x'], ['--dir'], ['--dir', '--public'], ['--public=1']]) {
      exits()
      expect(() => parseArgs(spec, argv), argv.join(' ')).toThrow('exit')
      vi.restoreAllMocks()
    }
  })
})
