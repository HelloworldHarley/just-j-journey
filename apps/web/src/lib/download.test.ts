import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveFile } from './download.ts'

describe('saveFile', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('点击之后不马上回收链接 —— Safari 点击后才异步开始下载，立即回收会让下载失败', () => {
    vi.useFakeTimers()
    const anchor = { href: '', download: '', click: vi.fn() }
    vi.stubGlobal('document', { createElement: () => anchor })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    saveFile('trip.ics', new Blob(['BEGIN:VCALENDAR'], { type: 'text/calendar' }))

    expect(anchor).toMatchObject({ href: 'blob:x', download: 'trip.ics' })
    expect(anchor.click).toHaveBeenCalledOnce()
    expect(revoke).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(revoke).toHaveBeenCalledWith('blob:x')
  })
})
