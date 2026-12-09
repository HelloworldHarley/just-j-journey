import { describe, expect, it } from 'vitest'
import { shownTerms, showsField, stayEmptySlots } from './public.ts'

const terms = [
  { label: '客舱', value: '经济舱' },
  { label: '托运', value: undefined },
  { label: '退改', value: '' },
]

describe('showsField', () => {
  it('有值总画；没值（undefined / 空串）只在完整版画', () => {
    expect(showsField('x', true)).toBe(true)
    expect(showsField('x', false)).toBe(true)
    expect(showsField(undefined, true)).toBe(true)
    expect(showsField(undefined, false)).toBe(false)
    expect(showsField('', false)).toBe(false)
  })
})

describe('shownTerms', () => {
  it('完整版原样全留（待填槽要画）；公开版只剩有值的', () => {
    expect(shownTerms(terms, true)).toEqual(terms)
    expect(shownTerms(terms, false).map((t) => t.label)).toEqual(['客舱'])
    expect(shownTerms([{ value: undefined }], false)).toEqual([])
  })
})

describe('stayEmptySlots', () => {
  it('住在自己家 / 朋友家：订房字段不留「待填」槽，写了的照画；别的住宿跟着站点走（测试里是完整版）', () => {
    // 曾经：住宅的住宿模块把订房字段整个不画，作者写了「停车：门口路边」也看不到
    expect(stayEmptySlots(true)).toBe(false)
    expect(stayEmptySlots(false)).toBe(true)
    expect(shownTerms([{ value: '门口路边' }, { value: undefined }], stayEmptySlots(true))).toEqual([{ value: '门口路边' }])
  })
})
