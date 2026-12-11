import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, VIEW_KEYS, coerceSettings, migrateStoredSettings } from './settings.ts'
import { storedChangedElsewhere } from './storage.ts'
import { fakeStorage } from '../test/fake-storage.ts'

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

  it('预算主币种只认「跟随行程」或币种表里的代码', () => {
    expect(coerceSettings({ budgetCurrency: 'JPY' }).budgetCurrency).toBe('JPY')
    expect(coerceSettings({ budgetCurrency: 'XYZ' }).budgetCurrency).toBe('trip')
    expect(coerceSettings({}).budgetCurrency).toBe('trip')
  })

  it('家的显示只认三档，旧对象没有这一项、写坏了都回「显示」', () => {
    expect(coerceSettings({ homeDisplay: 'far' }).homeDisplay).toBe('far')
    expect(coerceSettings({ homeDisplay: 'hide' }).homeDisplay).toBe('hide')
    expect(coerceSettings({ homeDisplay: 'all' }).homeDisplay).toBe('show')
    expect(coerceSettings({ theme: 'dark' }).homeDisplay).toBe('show')
  })

  it('不认识的键不混进设置对象', () => {
    expect(Object.keys(coerceSettings({ junk: 1, theme: 'light' })).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort())
  })
})

describe('migrateStoredSettings：租车底色从设置对象挪到自己的视图状态键', () => {
  let store: ReturnType<typeof fakeStorage>
  beforeEach(() => {
    store = fakeStorage()
    vi.stubGlobal('localStorage', store)
    storedChangedElsewhere(null)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('旧对象里的布尔照搬过去', () => {
    store.setItem('jjj:settings', JSON.stringify({ theme: 'dark', rentalBand: true }))
    migrateStoredSettings()
    expect(store.getItem(VIEW_KEYS.rentalBand)).toBe('on')
  })

  it('新键已经写过就不动；旧对象里没有、或不是布尔（"false" 曾被当成真）就不写', () => {
    store.setItem('jjj:settings', JSON.stringify({ rentalBand: true }))
    store.setItem(VIEW_KEYS.rentalBand, 'off')
    migrateStoredSettings()
    expect(store.getItem(VIEW_KEYS.rentalBand)).toBe('off')

    store.removeItem(VIEW_KEYS.rentalBand)
    store.setItem('jjj:settings', JSON.stringify({ rentalBand: 'false' }))
    migrateStoredSettings()
    expect(store.getItem(VIEW_KEYS.rentalBand)).toBeNull()
  })
})
