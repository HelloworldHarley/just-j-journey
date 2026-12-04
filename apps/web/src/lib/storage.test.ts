import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { json, readStored, storedChangedElsewhere, subscribeStored, writeStored } from './storage.ts'
import { fakeStorage } from '../test/fake-storage.ts'

const numbers = json((v) => (Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : []))

describe('storage：读出来的是外部输入，写不进去也不抛，别的标签页改了要知道', () => {
  let store: ReturnType<typeof fakeStorage>
  beforeEach(() => {
    store = fakeStorage()
    vi.stubGlobal('localStorage', store)
    storedChangedElsewhere(null) // 清掉上一个用例留下的缓存
  })
  afterEach(() => vi.unstubAllGlobals())

  it('没有这个键、JSON 坏了、形状不对 → 都交给 coerce 回默认，不抛', () => {
    expect(readStored('k1', numbers)).toEqual([])
    store.setItem('k2', '{not json')
    expect(readStored('k2', numbers)).toEqual([])
    store.setItem('k3', 'null')
    expect(readStored('k3', numbers)).toEqual([])
  })

  it('读取本身抛错（隐私模式）→ 当作没有这个键', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError')
      },
    })
    expect(readStored('k', numbers)).toEqual([])
  })

  it('同一个值读两次是同一个引用（useSyncExternalStore 的要求）；写入后换新值并通知', () => {
    store.setItem('k', '[1]')
    const a = readStored('k', numbers)
    expect(readStored('k', numbers)).toBe(a)
    const fn = vi.fn()
    subscribeStored('k', fn)
    writeStored('k', [1, 2], '[1,2]')
    expect(readStored('k', numbers)).toEqual([1, 2])
    expect(store.getItem('k')).toBe('[1,2]')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('写不进磁盘（配额满）不抛，本次会话照样拿到新值', () => {
    store.full = true
    expect(() => writeStored('k', [3], '[3]')).not.toThrow()
    expect(readStored('k', numbers)).toEqual([3])
  })

  it('别的标签页改了这个键：丢缓存、通知 —— 这边下一次读拿到新值，不会拿旧缓存盖回去', () => {
    store.setItem('k', '[1]')
    expect(readStored('k', numbers)).toEqual([1])
    const fn = vi.fn()
    subscribeStored('k', fn)
    store.setItem('k', '[9]') // 另一个标签页写的
    storedChangedElsewhere('k')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(readStored('k', numbers)).toEqual([9])
  })
})
