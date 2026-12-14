import { describe, expect, it } from 'vitest'
import { parseProfile } from '../src/profile.ts'

// 全部虚构：工具仓库是公开的
const TWO = [
  '# 个人信息',
  '',
  '## 常用住址',
  '',
  '```profile-places',
  '- name: 家',
  '  address: 虚构路 1 号',
  '  city: 甲城',
  '  coord: 30.5678, 120.1234',
  '  city_coord: 30.5, 120.1',
  '- name: 爸妈家',
  '  address: 虚构街 2 号',
  '```',
  '',
].join('\n')

const fence = (...lines: string[]): string => ['```profile-places', ...lines, '```', ''].join('\n')

describe('parseProfile', () => {
  it('读出住址：name / address / city / coord / city_coord（作者写纬度在前，读出 [lng, lat]）', () => {
    const { profile, diagnostics } = parseProfile(TWO)
    expect(diagnostics).toEqual([])
    expect(profile).toEqual({
      places: [
        { name: '家', address: '虚构路 1 号', city: '甲城', coord: [120.1234, 30.5678], cityCoord: [120.1, 30.5] },
        { name: '爸妈家', address: '虚构街 2 号', coord: null, cityCoord: null },
      ],
    })
  })

  it('没有 profile-places 块：places 为空数组，不报错', () => {
    const { profile, diagnostics } = parseProfile('# 个人信息\n\n以后再写。\n')
    expect(diagnostics).toEqual([])
    expect(profile).toEqual({ places: [] })
  })

  it('重名：error 指向第二条的行号，保留第一条', () => {
    const src = fence('- name: 家', '  address: 虚构路 1 号', '- name: 家', '  coord: 3, 4')
    const { profile, diagnostics } = parseProfile(src)
    expect(diagnostics).toEqual([expect.objectContaining({ severity: 'error', line: 4 })])
    expect(diagnostics[0]!.message).toContain('家')
    expect(profile?.places).toEqual([{ name: '家', address: '虚构路 1 号', coord: null, cityCoord: null }])
  })

  it('拼错的键（adress）：error，提示最近的字段 address', () => {
    const { diagnostics } = parseProfile(fence('- name: 家', '  adress: 虚构路 1 号', '  coord: 1, 2', '  city_coord: 1, 2'))
    expect(diagnostics).toEqual([expect.objectContaining({ severity: 'error', line: 3, hint: '是否想写 `address`？' })])
  })

  it('坐标写坏：error；这一条照样读出，coord 为 null', () => {
    const { profile, diagnostics } = parseProfile(fence('- name: 家', '  address: 虚构路 1 号', '  coord: 北边一点'))
    expect(diagnostics).toEqual([expect.objectContaining({ severity: 'error', line: 4 })])
    expect(profile?.places).toEqual([{ name: '家', address: '虚构路 1 号', coord: null, cityCoord: null }])
  })

  it('认不出的块类型（profile-pets）：warning，不影响 places', () => {
    const src = TWO + '\n```profile-pets\n- name: 小黑\n```\n'
    const { profile, diagnostics } = parseProfile(src)
    expect(diagnostics).toEqual([expect.objectContaining({ severity: 'warning', line: 15 })])
    expect(profile?.places).toHaveLength(2)
  })

  it('正文段落、标题随便写，不报', () => {
    const src = '# 我\n\n随便写点什么。\n\n## 偏好\n\n- 早起\n- 不吃辣\n\n```js\nconst x = 1\n```\n\n' + TWO
    const { profile, diagnostics } = parseProfile(src)
    expect(diagnostics).toEqual([])
    expect(profile?.places).toHaveLength(2)
  })

  // 规格 §5.1：查不了、也画不了的条目要提醒
  it('既没有 address 也没有 coord：warning 在这一条的行，照样读出', () => {
    const { profile, diagnostics } = parseProfile(fence('- name: 家', '  city: 甲城'))
    expect(diagnostics).toEqual([expect.objectContaining({ severity: 'warning', line: 2 })])
    expect(profile?.places).toEqual([{ name: '家', city: '甲城', coord: null, cityCoord: null }])
  })

  it('有门口坐标、没有 city_coord：warning 在这一条的行 —— 公开版没有城市中心可钉，只能退回模糊后的门口', () => {
    const { diagnostics } = parseProfile(fence('- name: 家', '  city: 甲城', '  coord: 30.5678, 120.1234'))
    expect(diagnostics).toEqual([expect.objectContaining({ severity: 'warning', line: 2, message: expect.stringContaining('city_coord') })])
    // 还没查（没有 coord）的不报：enrich --profile 会把两样一起补上
    expect(parseProfile(fence('- name: 家', '  address: 虚构路 1 号')).diagnostics).toEqual([])
  })

  it('块不是列表：error', () => {
    const { diagnostics } = parseProfile(fence('name: 家'))
    expect(diagnostics).toEqual([expect.objectContaining({ severity: 'error', line: 1 })])
  })

  it('没闭合的块：error', () => {
    const { diagnostics } = parseProfile('```profile-places\n- name: 家\n  address: 虚构路 1 号\n')
    expect(diagnostics).toEqual([expect.objectContaining({ severity: 'error', line: 1 })])
  })
})
