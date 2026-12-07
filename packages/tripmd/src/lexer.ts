/**
 * 行式扫描器：把 TripMD 切成带行号的 token。
 *
 * 只做词法，不懂语义。关键职责是**正确吃掉围栏代码块** ——
 * 附录里可能有普通的 ``` 代码块，不能被当成 trip-* 结构块，
 * 也不能让里面的 ## 被误认成章节标题。
 */

export type Token =
  | { kind: 'frontmatter'; line: number; yaml: string }
  | { kind: 'heading'; line: number; level: number; text: string }
  /**
   * closed = false：一直到文件尾都没有闭合围栏，后面的内容全进了这个块。
   * swallowed：块里出现了同一种、不短于开头的 `trip-*` 开围栏 —— 那不可能是有意的嵌套（里层的闭合会先把外层关掉），
   * 是前面少了一行闭合、把后面的结构块吞了进来。两种都由解析器报出来
   */
  | {
      kind: 'fence'
      line: number
      info: string
      content: string
      raw: string
      closed: boolean
      swallowed: { line: number; info: string } | null
    }
  | { kind: 'line'; line: number; text: string }

/**
 * 围栏按 CommonMark：最多缩进 3 个空格（4 个就是缩进代码块），反引号围栏的信息串里不能有反引号，
 * 闭合围栏用同一种字符、不短于开头、后面只许空白。正文行剥掉开围栏那么多的缩进
 */
const FENCE_RE = /^( {0,3})(?:(`{3,})([^`]*)|(~{3,})(.*))$/

/**
 * frontmatter 的闭合 `---` 在第几行（下标）。第一行不是 `---` 就没有 frontmatter（null）；
 * 开了头却没有闭合的 `---` 是 'unclosed'。解析器与定点改写（`setFrontmatterScalar`）共用这一个判断 ——
 * 曾各扫一遍，对换行的理解不一样
 */
export function frontmatterEnd(lines: readonly string[]): number | 'unclosed' | null {
  if (lines[0]?.replace(/^\uFEFF/, '').trim() !== '---') return null
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---')
  return end > 0 ? end : 'unclosed'
}

/** 按任一种换行切行：`\r\n`、`\n`、老式的单个 `\r` */
export const splitLines = (src: string): string[] => src.split(/\r\n|\r|\n/)

export function lex(src: string): Token[] {
  // BOM 会让 frontmatter 的 --- 匹配失败，先剥掉
  const lines = splitLines(src.replace(/^\uFEFF/, ''))
  const tokens: Token[] = []
  let i = 0

  // ── frontmatter：仅当文件第一行就是 --- 时成立 ──
  const end = frontmatterEnd(lines)
  if (typeof end === 'number') {
    tokens.push({ kind: 'frontmatter', line: 2, yaml: lines.slice(1, end).join('\n') })
    i = end + 1
  }

  for (; i < lines.length; i++) {
    const text = lines[i] ?? ''
    const lineNo = i + 1

    const fence = FENCE_RE.exec(text)
    if (fence) {
      const indent = (fence[1] ?? '').length
      const marker = fence[2] ?? fence[4] ?? '```'
      const info = (fence[3] ?? fence[5] ?? '').trim()
      const closeRe = new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}[ \\t]*$`)
      const dedent = new RegExp(`^ {0,${indent}}`)
      const body: string[] = []
      let closed = false
      let swallowed: { line: number; info: string } | null = null
      let j = i + 1
      for (; j < lines.length; j++) {
        const cur = lines[j] ?? ''
        if (closeRe.test(cur)) {
          closed = true
          break
        }
        const inner: RegExpExecArray | null = swallowed ? null : FENCE_RE.exec(cur)
        const innerMarker = inner?.[2] ?? inner?.[4]
        const innerInfo: string = (inner?.[3] ?? inner?.[5] ?? '').trim()
        if (innerMarker && innerMarker[0] === marker[0] && innerMarker.length >= marker.length && /^trip-/i.test(innerInfo)) {
          swallowed = { line: j + 1, info: innerInfo }
        }
        body.push(cur.replace(dedent, ''))
      }
      const raw = closed
        ? lines.slice(i, j + 1).join('\n')
        : lines.slice(i).join('\n')
      tokens.push({ kind: 'fence', line: lineNo, info, content: body.join('\n'), raw, closed, swallowed })
      i = closed ? j : lines.length
      continue
    }

    // CommonMark：最多缩进 3 格仍是标题（4 格是缩进代码块）—— ` ## 附录` 曾被当成正文吞进上一个事件
    const heading = /^ {0,3}(#{1,6})\s+(.*)$/.exec(text)
    if (heading) {
      tokens.push({
        kind: 'heading',
        line: lineNo,
        level: (heading[1] ?? '#').length,
        text: (heading[2] ?? '').trim(),
      })
      continue
    }

    tokens.push({ kind: 'line', line: lineNo, text })
  }

  return tokens
}

/** 把连续的 line/fence token 还原成 Markdown 正文，并裁掉首尾空行。 */
export function proseOf(tokens: Token[]): string {
  const out: string[] = []
  for (const t of tokens) {
    if (t.kind === 'line') out.push(t.text)
    else if (t.kind === 'fence') out.push(t.raw)
    else if (t.kind === 'heading') out.push(`${'#'.repeat(t.level)} ${t.text}`)
  }
  return out.join('\n').replace(/^\s*\n+/, '').replace(/\n+\s*$/, '')
}
