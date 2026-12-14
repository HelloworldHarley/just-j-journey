import { DiagnosticBag } from './diagnostics.ts'
import { frontmatterEnd, lex, splitLines } from './lexer.ts'
import { PROFILE_PLACES_BLOCK } from './profile.ts'
import { asRecord, isWritten, yamlOf, type Cursor, type Rec } from './read.ts'
import { scanSections } from './sections.ts'
import { scalar } from './serialize.ts'
import { formatLatLng, placeKey } from './values.ts'

/**
 * 定点改写 plan.md：只改要改的那一行，文件其余部分一个字节不动。
 *
 * 不走 parse → serialize 往返：serialize 会把整份文件重排成规范形态，作者手写的注释、
 * 排版、区块顺序全没了 —— 为了改一行付这个代价不值。改哪一行由解析器自己的读法定位
 * （lexer 认 frontmatter 与围栏、读取层给出每条记录每个键的行），解析器读哪条就改哪条。
 * 改完由调用方再 parse 一遍验收（解析器仍是唯一校验器）。
 *
 * 换行跟着原文件走：按任一种换行切开，用文件里第一种换行拼回 —— CRLF 的文件改出来还是 CRLF。
 * （同一个文件混用几种换行的，会被统一成第一种。）
 */
function linesOf(md: string): { lines: string[]; eol: string } {
  return { lines: splitLines(md), eol: /\r\n|\r|\n/.exec(md)?.[0] ?? '\n' }
}

/**
 * 只改 frontmatter 里的一个标量键。
 *
 * `value` 按原样写进去、不加引号 —— 枚举值（public / private）用不着；需要引号的值调用方自己包。
 * `value` 为 null 表示删掉这一行：缺省值不写，与 serialize 的口径一致。
 */
export function setFrontmatterScalar(md: string, key: string, value: string | null): string {
  const { lines, eol } = linesOf(md)
  const end = frontmatterEnd(lines)
  if (end === null) throw new Error('缺少 frontmatter：文件必须以 --- 开头')
  if (end === 'unclosed') throw new Error('frontmatter 没有闭合的 ---')

  const isKey = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`)
  const at = lines.findIndex((l, i) => i > 0 && i < end && isKey.test(l))
  const line = value === null ? null : `${key}: ${value}`

  if (at !== -1) {
    if (line === null) lines.splice(at, 1)
    else lines[at] = line
  } else if (line !== null) {
    lines.splice(end, 0, line) // 新键追加在闭合 --- 之前
  }
  return lines.join(eol)
}

export interface PlaceCoord {
  name: string
  /** [lng, lat] */
  coord: [number, number]
}

/**
 * 给 `trip-places` 里还没有坐标的地点补一行 `coord:`（enrich 补坐标用）。
 *
 * 记录按解析器的方式找：只看真正的 `trip-places` 块（附录、正文里的代码示例不算），
 * 名字按 `placeKey` 比、同名取第一条（与解析器保留第一条一致），`~~~` 围栏、name 不在第一个键都照认；
 * 数字形态的名字（0812）按作者写的原文比，和解析器一样。
 * 插在 `en` 的值之后，没有 en 就插在 `name` 的值之后 —— 值折成几行的，插在最后一行后面；缩进与这条记录的键对齐。
 * 已有坐标、找不到、一行写完的 `{…}` 记录跳过，并说明原因
 */
export function setPlaceCoords(md: string, wanted: readonly PlaceCoord[]): { md: string; skipped: { name: string; why: string }[] } {
  const records: { rec: Rec; at: Cursor; name: string | undefined }[] = []
  for (const fence of scanSections(new DiagnosticBag(), lex(md)).placeFences) {
    if (!Array.isArray(fence.value)) continue
    fence.value.forEach((item, i) => {
      const rec = asRecord(item)
      if (!rec) return
      const at = fence.cursor.child(i)
      const raw = rec['name']
      // 与读取层 text 同一读法：YAML 把 0812 读成 812，名字要原文
      const name = typeof raw === 'number' ? (at.child('name').source() ?? String(raw)) : isWritten(raw) ? String(raw) : undefined
      records.push({ rec, at, name })
    })
  }

  const { lines, eol } = linesOf(md)
  const inserts: { after: number; text: string }[] = []
  const skipped: { name: string; why: string }[] = []
  for (const { name, coord } of wanted) {
    const hit = records.find((r) => r.name !== undefined && placeKey(r.name) === placeKey(name))
    if (!hit) {
      skipped.push({ name, why: '在 trip-places 里找不到同名记录' })
      continue
    }
    if (isWritten(hit.rec['coord'])) {
      skipped.push({ name, why: '已经有 coord 了' })
      continue
    }
    const nameLine = hit.at.lineOf('name')
    const text = lines[nameLine - 1] ?? ''
    const col = text.search(/\bname\s*:/)
    if (col < 0 || text.slice(0, col).includes('{')) {
      skipped.push({ name, why: '这条是一行写完的 {…}，没法另起一行' })
      continue
    }
    const enKey = ['en', 'nameEn'].find((k) => isWritten(hit.rec[k]))
    inserts.push({ after: hit.at.lastLineOf(enKey ?? 'name'), text: `${' '.repeat(col)}coord: ${formatLatLng(coord)}` })
  }

  // 从后往前插，前面记录的行号才不会被移动
  for (const p of inserts.sort((a, b) => b.after - a.after)) lines.splice(p.after, 0, p.text)
  return { md: lines.join(eol), skipped }
}

/** 一条信息库住址查到的东西：城市名、门口坐标、城市中心（坐标都是 [lng, lat]）。城市没查到时后两样为 null，不写 */
export interface ProfileGeo {
  name: string
  coord: [number, number]
  city: string | null
  cityCoord: [number, number] | null
}

/**
 * 把查到的城市、门口坐标、城市中心写回 profile.md（`enrich --profile --apply`）—— 与 setPlaceCoords 同一种定点改写。
 *
 * 记录按解析器的方式找：只看 `profile-places` 块，名字按 `placeKey` 比、同名取第一条。
 * 插在 `address` 的值之后，没有 address 就插在 `name` 之后，顺序 city / coord / city_coord，缩进与这条记录的键对齐。
 * 已经写了的字段一个不覆盖（作者手改过的城市名、坐标是他的决定），跳过并说明；找不到、一行写完的 `{…}` 整条跳过。
 * `written` = 真插了行的条目名
 */
export function setProfileGeo(
  md: string,
  wanted: readonly ProfileGeo[],
): { md: string; written: string[]; skipped: { name: string; why: string }[] } {
  const records: { rec: Rec; at: Cursor; name: string | undefined }[] = []
  for (const t of lex(md)) {
    if (t.kind !== 'fence' || t.info !== PROFILE_PLACES_BLOCK) continue
    const block = yamlOf(new DiagnosticBag(), t.line, t.content, t.info)
    if (!Array.isArray(block.value)) continue
    block.value.forEach((item, i) => {
      const rec = asRecord(item)
      if (!rec) return
      const at = block.cursor.child(i)
      const raw = rec['name']
      const name = typeof raw === 'number' ? (at.child('name').source() ?? String(raw)) : isWritten(raw) ? String(raw) : undefined
      records.push({ rec, at, name })
    })
  }

  const { lines, eol } = linesOf(md)
  const inserts: { after: number; text: string[] }[] = []
  const skipped: { name: string; why: string }[] = []
  const written: string[] = []
  for (const w of wanted) {
    const hit = records.find((r) => r.name !== undefined && placeKey(r.name) === placeKey(w.name))
    if (!hit) {
      skipped.push({ name: w.name, why: '在 profile-places 里找不到同名记录' })
      continue
    }
    const text = lines[hit.at.lineOf('name') - 1] ?? ''
    const col = text.search(/\bname\s*:/)
    if (col < 0 || text.slice(0, col).includes('{')) {
      skipped.push({ name: w.name, why: '这条是一行写完的 {…}，没法另起一行' })
      continue
    }
    const fields: [key: string, value: string | null][] = [
      ['city', w.city === null ? null : scalar(w.city)],
      ['coord', formatLatLng(w.coord)],
      ['city_coord', w.cityCoord === null ? null : formatLatLng(w.cityCoord)],
    ]
    const add: string[] = []
    for (const [key, value] of fields) {
      if (value === null) continue
      if (isWritten(hit.rec[key])) skipped.push({ name: w.name, why: `已经有 ${key} 了，保留原值` })
      else add.push(`${' '.repeat(col)}${key}: ${value}`)
    }
    if (add.length === 0) continue
    inserts.push({ after: hit.at.lastLineOf(isWritten(hit.rec['address']) ? 'address' : 'name'), text: add })
    written.push(w.name)
  }

  // 从后往前插，前面记录的行号才不会被移动
  for (const p of inserts.sort((a, b) => b.after - a.after)) lines.splice(p.after, 0, ...p.text)
  return { md: lines.join(eol), written, skipped }
}
