import type { Trip } from '@jjj/schema'

/**
 * 演示站那份示范行程在走 publicPlan 之前、对来源多做的两件事 —— 只给 showcase:refresh 用，公开站与完整站不走这里。
 * 演示只是演示，内容不必和公开站一致（Harley 2026-12-10）；公开站、完整站要藏什么另按规则定。
 */

/** 演示版里家的名字 */
export const SHOWCASE_HOME_NAME = '家'

/**
 * 演示版的家只叫「家」：英文名、坐标、备注、链接这些能看出城市的一概不带。
 * 公开版对家的处理（坐标模糊到城市级）照旧在 sanitize 里；演示站连城市也不露。
 * id 不用改：行程里指向家的都是 id，serialize 按名字写出，重新解析时 id 由新名字派生
 */
export function anonymizeHome(trip: Trip): Trip {
  if (trip.home === null) return trip
  return {
    ...trip,
    places: trip.places.map((p) =>
      p.id === trip.home ? { id: p.id, name: SHOWCASE_HOME_NAME, coord: null, category: p.category } : p,
    ),
  }
}

/**
 * 正文里提到抹掉的值的段落整段不要（mentions 用 publicPlan 给的那个，和泄漏扫描同一套比法）。
 * 段落 = 空行隔开的一块；frontmatter、带标题行的块、``` 围栏块（中间隔了空行也算）都不动。
 * 吃的是 serialize 的输出（规范写法），不是作者手写的原文
 */
export function dropParagraphs(md: string, mentions: (text: string) => boolean): { md: string; dropped: string[] } {
  const head = /^---\n[\s\S]*?\n---\n/.exec(md)?.[0] ?? ''
  const kept: string[] = []
  const dropped: string[] = []
  let inFence = false
  for (const block of md.slice(head.length).split('\n\n')) {
    const lines = block.split('\n')
    const fences = lines.filter((l) => l.startsWith('```')).length
    const prose = !inFence && fences === 0 && !lines.some((l) => l.startsWith('#')) && block.trim() !== ''
    if (fences % 2 === 1) inFence = !inFence
    if (prose && mentions(block)) dropped.push(block)
    else kept.push(block)
  }
  return { md: head + kept.join('\n\n'), dropped }
}
