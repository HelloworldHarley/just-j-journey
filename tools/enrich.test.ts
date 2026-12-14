import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TOOL_ROOT } from '@jjj/datadir'
import { removeTrees, tempTree } from '@jjj/datadir/test-support'

/**
 * `pnpm enrich --profile` 的隐私合同，跑真正的 CLI（子进程）：Nominatim 换成假的（test/fake-nominatim.ts 替掉全局 fetch），
 * 门牌在屏幕上、过目清单里一处都不能出现；过目清单按数据目录分开存（`.geocode/profile.md.<数据目录真实路径摘要>.json`）——
 * 换个数据目录跑一次删不掉、盖不了别人的那份，不然 --apply 只能重查，门牌再送一次 Nominatim；
 * 手写了城市的住址，城市中心按手写的城市查。全部虚构值
 */
const ADDRESS = '虚构路 1 号'
const PARENTS = '虚构街 2 号'
const LOST = '查无此路 9 号'
const STREETS = /虚构路|虚构街|查无此路/
const FAKE = {
  // 结果里没有门牌号：顺带走一遍「可能只落在街道上」那条疑点
  [ADDRESS]: [{ lat: '30.5678', lon: '120.1234', display_name: `${ADDRESS}，甲城`, addresstype: 'road', address: { road: '虚构路', city: '甲城', state: '某省', country: '某国' } }],
  // Nominatim 说在甲城，作者手写的是乙城：城市中心要乙城的
  [PARENTS]: [{ lat: '31.2', lon: '121.5', display_name: `${PARENTS}，甲城`, addresstype: 'building', address: { house_number: '2', road: '虚构街', city: '甲城', state: '某省', country: '某国' } }],
  '甲城, 某省, 某国': [{ lat: '30.4871', lon: '120.0512', display_name: '甲城', addresstype: 'city' }],
  '乙城, 某省, 某国': [{ lat: '31.1', lon: '121.1', display_name: '乙城', addresstype: 'city' }],
}
const FAKE_MODULE = pathToFileURL(join(import.meta.dirname, 'test/fake-nominatim.ts')).href

const profileOf = (...lines: string[]): string => ['```profile-places', ...lines, '```', ''].join('\n')
/** 这个数据目录的过目清单 —— 只认、只清这两个测试目录的，不碰 .geocode/ 里别人的 */
const listOf = (dataDir: string): string =>
  join(TOOL_ROOT, '.geocode', `profile.md.${createHash('sha256').update(realpathSync(dataDir)).digest('hex').slice(0, 12)}.json`)
const enrich = (dataDir: string, ...args: string[]): { status: number | null; out: string } => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--import', FAKE_MODULE, 'tools/enrich.ts', '--profile', ...args], {
    cwd: TOOL_ROOT,
    encoding: 'utf8',
    env: { ...process.env, JJJ_DATA_DIR: dataDir, FAKE_NOMINATIM: JSON.stringify(FAKE) },
  })
  return { status: r.status, out: r.stdout + r.stderr }
}

describe('enrich --profile（子进程，假的 Nominatim）', () => {
  let todo: string
  let done: string
  beforeAll(() => {
    todo = tempTree('enrich-todo', {
      'profile.md': profileOf('- name: 家', `  address: ${ADDRESS}`, '- name: 爸妈家', `  address: ${PARENTS}`, '  city: 乙城', '- name: 远方', `  address: ${LOST}`),
    })
    done = tempTree('enrich-done', { 'profile.md': profileOf('- name: 家', '  coord: 1, 2', '  city_coord: 1, 2') })
  })
  afterAll(() => {
    for (const d of [todo, done]) rmSync(listOf(d), { force: true }) // 中途失败时留下的测试清单
    removeTrees(todo, done)
  })

  it('查 → 换个数据目录跑一次 → 写回：屏幕与清单上都没有门牌，清单不被别的数据目录删掉', () => {
    const look = enrich(todo)
    expect(look.status, look.out).toBe(0)
    expect(look.out).toContain('家')
    expect(look.out).toContain('远方')
    expect(look.out).not.toMatch(STREETS)
    expect(readFileSync(listOf(todo), 'utf8')).not.toMatch(STREETS)

    const other = enrich(done)
    expect(other.out).toContain('没有缺坐标的条目')
    expect(existsSync(listOf(todo))).toBe(true)

    const apply = enrich(todo, '--apply')
    expect(apply.status, apply.out).toBe(0)
    expect(apply.out).not.toMatch(STREETS)
    const written = readFileSync(join(todo, 'profile.md'), 'utf8')
    expect(written).toContain('  coord: 30.5678, 120.1234\n  city_coord: 30.4871, 120.0512\n')
    expect(written).toContain(`  address: ${PARENTS}\n  coord: 31.2, 121.5\n  city_coord: 31.1, 121.1\n  city: 乙城\n`)
    expect(existsSync(listOf(todo))).toBe(false)
  }, 30_000)
})
