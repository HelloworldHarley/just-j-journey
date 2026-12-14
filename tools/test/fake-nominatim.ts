/**
 * 测试用的假 Nominatim：子进程 `node --import tsx --import <本文件> tools/enrich.ts …` 预加载它，替掉全局 fetch ——
 * CLI 原样跑，一个请求也出不了本机。答案表从环境变量 FAKE_NOMINATIM 读（查询词 → 结果数组），表里没有的查询答空数组（「没查到」）
 */
const table = JSON.parse(process.env['FAKE_NOMINATIM'] ?? '{}') as Record<string, unknown[]>

globalThis.fetch = async (input: string | URL | Request): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.hostname !== 'nominatim.openstreetmap.org') throw new Error(`假 Nominatim 只答 Nominatim：${url.hostname}`)
  const hits = table[url.searchParams.get('q') ?? ''] ?? []
  return new Response(JSON.stringify(hits), { status: 200, headers: { 'content-type': 'application/json' } })
}
