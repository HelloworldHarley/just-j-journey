/**
 * 发版后旧页面去取已经换了名字的分包（文件名带 hash）会失败 —— 自动刷新一次就拿到新版本。
 * 但不能无限刷：刷完还取不到就是真坏了（断网、文件真没了），这时交给错误边界显示「重新加载」。
 * 判据是「上一次自动刷新离现在多久」：几秒内又失败 = 刷新也救不了；隔了很久 = 又发了一版，再刷一次。
 */
const KEY = 'jjj:chunk-reload'
const LOOP_WINDOW_MS = 10_000

/**
 * 已经发起了自动刷新、新页面还没来。拦下 vite:preloadError 之后那次 import 会拿到 undefined，
 * 视图照样抛错进错误边界 —— 刷新在路上的这几百毫秒里，边界画「载入中」而不是闪一下「出错了」
 */
let reloading = false
export const reloadPending = (): boolean => reloading

export function shouldAutoReload(lastReloadAt: number | null, now: number): boolean {
  return lastReloadAt === null || now - lastReloadAt > LOOP_WINDOW_MS
}

/** 记在 sessionStorage：只管这个标签页这一次打开；读写失败（隐私模式）就当没刷过 —— 最坏多刷一次 */
export function autoReloadOnce(): boolean {
  let last: number | null = null
  try {
    const raw = sessionStorage.getItem(KEY)
    last = raw === null ? null : Number(raw) || null
  } catch {
    last = null
  }
  const now = Date.now()
  if (!shouldAutoReload(last, now)) return false
  try {
    sessionStorage.setItem(KEY, String(now))
  } catch {
    return false // 记不下来就不自动刷，免得刷新循环
  }
  reloading = true
  location.reload()
  return true
}
