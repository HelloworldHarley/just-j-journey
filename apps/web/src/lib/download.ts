/**
 * 链接留多久再回收。Safari 在点击之后才异步开始读这个 blob 地址，同步回收会让下载失败；
 * 回收只为放掉内存，晚一点无妨 —— 40 秒是 FileSaver.js 用了多年的值
 */
const REVOKE_AFTER_MS = 40_000

/** 把一份内存里的文件交给浏览器下载 */
export function saveFile(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS)
}
