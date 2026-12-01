import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, coerceSettings } from './settings.ts'

/**
 * localStorage 里的设置是外部输入：手改过、旧版本写的、别的标签页写坏的都可能。
 * 它在 createRoot 之前就被拿去注入配色，一个坏值曾让每次刷新都白屏，直到清存储（#28）。
 * 坏的那一项回默认，好的照留。
 */
describe('coerceSettings', () => {
  it('不是对象（数组、null、字符串）→ 全部默认', () => {
    for (const raw of [[1, 2], null, 'x', 3]) expect(coerceSettings(raw)).toEqual(DEFAULT_SETTINGS)
  })

  it('外观只认三态', () => {
    expect(coerceSettings({ theme: 'sepia' }).theme).toBe('system')
    expect(coerceSettings({ theme: 'dark' }).theme).toBe('dark')
  })

  it('配色：只收已知的令牌，且深浅两档都是 #rrggbb', () => {
    expect(coerceSettings({ palette: null }).palette).toEqual({})
    expect(coerceSettings({ palette: { play: '#123456' } }).palette).toEqual({})
    expect(coerceSettings({ palette: { play: { light: '#123456' } } }).palette).toEqual({})
    expect(coerceSettings({ palette: { nope: { light: '#123456', dark: '#654321' } } }).palette).toEqual({})
    const ok = { play: { light: '#123456', dark: '#ABCDEF' } }
    expect(coerceSettings({ palette: { ...ok, food: { light: 'red', dark: '#000000' } } }).palette).toEqual(ok)
  })

  it('租车底色只认布尔（字符串 "false" 曾被当成真）', () => {
    expect(coerceSettings({ rentalBand: 'false' }).rentalBand).toBe(false)
    expect(coerceSettings({ rentalBand: true }).rentalBand).toBe(true)
  })

  it('预算主币种只认「跟随行程」或币种表里的代码', () => {
    expect(coerceSettings({ budgetCurrency: 'JPY' }).budgetCurrency).toBe('JPY')
    expect(coerceSettings({ budgetCurrency: 'XYZ' }).budgetCurrency).toBe('trip')
    expect(coerceSettings({}).budgetCurrency).toBe('trip')
  })

  it('不认识的键不混进设置对象', () => {
    expect(Object.keys(coerceSettings({ junk: 1, theme: 'light' })).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort())
  })
})
