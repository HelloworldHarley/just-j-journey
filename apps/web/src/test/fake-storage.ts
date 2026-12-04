/** 测试用的 localStorage：一个 Map，外加「写不进去」的开关（隐私模式 / 配额满） */
export function fakeStorage() {
  const map = new Map<string, string>()
  return {
    map,
    full: false,
    getItem(key: string): string | null {
      return map.get(key) ?? null
    },
    setItem(key: string, value: string): void {
      if (this.full) throw new DOMException('quota', 'QuotaExceededError')
      map.set(key, String(value))
    },
    removeItem(key: string): void {
      map.delete(key)
    },
  }
}
