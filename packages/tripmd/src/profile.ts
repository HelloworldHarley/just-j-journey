import { ProfileSchema, type Profile, type ProfilePlace } from '@jjj/schema'
import { DiagnosticBag, suggest, type Diagnostic } from './diagnostics.ts'
import { lex } from './lexer.ts'
import { display, eachRecord, isWritten, latLng, readRecord, schemaGate, text, yamlOf, type Fields, type RecordSpec } from './read.ts'
import { placeKey } from './values.ts'

/**
 * profile.md（个人信息库）的解析 —— 与 plan.md / space.md 同一套 lexer / 诊断 / 字段表零件。
 * 正文是给人和 agent 读的普通 Markdown，解析器只认 `profile-*` 代码块；本期只有 `profile-places`（常用住址）。
 * 有错也照样交出能读的条目：一条住址写坏了，不该让引用别的住址的行程跟着失去家（data:check 照样以失败退出）。
 */

export const PROFILE_PLACES_BLOCK = 'profile-places'
const PLACES_BLOCK = PROFILE_PLACES_BLOCK
/** 本期认的块；以后的节（狗、无障碍、车……）各加一种 */
const BLOCKS = [PLACES_BLOCK]

const PROFILE_PLACE = {
  block: PLACES_BLOCK,
  fields: {
    name: { read: text, required: '每条以 `- name: 家` 开头；行程按这个名字引用' },
    // 门牌是查坐标的唯一依据：拼错的键、读不出的值都让这一条永远查不了 —— 算错误，不是显示字段
    address: { read: text },
    city: display,
    coord: { read: latLng },
    city_coord: { read: latLng },
  },
} satisfies RecordSpec<Fields>

export interface ProfileParseResult {
  profile: Profile | null
  diagnostics: Diagnostic[]
}

export function parseProfile(src: string): ProfileParseResult {
  const bag = new DiagnosticBag()
  const places: ProfilePlace[] = []
  /** placeKey(名字) → 第一次出现的行 */
  const seen = new Map<string, number>()

  for (const t of lex(src)) {
    if (t.kind !== 'fence') continue
    // 少了闭合的代码块会把后面的住址全吞成代码 —— 不论哪种块都要报
    if (!t.closed) bag.error(t.line, `第 ${t.line} 行开始的代码块一直没有闭合，之后的全部内容都被当成了代码`, '在代码块结束处补上一行 ```')
    if (!/^profile-/i.test(t.info)) continue
    if (t.info !== PLACES_BLOCK) {
      const guess = suggest(t.info, BLOCKS)
      bag.warn(t.line, `\`${t.info}\` 不是本期认的信息块，整块没有读取`, guess ? `是否想写 \`${guess}\`？` : `现在只认：${BLOCKS.join(' / ')}`)
      continue
    }
    const block = yamlOf(bag, t.line, t.content, t.info)
    if (block.broken || block.value === null) continue
    if (!Array.isArray(block.value)) {
      bag.error(t.line, `\`${PLACES_BLOCK}\` 必须是一个列表`, '每条住址以 `- name: ` 开头')
      continue
    }
    eachRecord(bag, block, `\`${PLACES_BLOCK}\` `, (rec, at, i) => {
      const named = typeof rec['name'] === 'string' && rec['name'].trim() ? `住址「${rec['name'].trim()}」` : `住址第 ${i + 1} 项`
      const v = readRecord(bag, at, rec, PROFILE_PLACE, named)
      if (!v.name) return
      const key = placeKey(v.name)
      const first = seen.get(key)
      if (first !== undefined) {
        bag.error(at.line, `住址「${v.name}」重名（第一次在第 ${first} 行），后一条已忽略`, '名字是唯一标识，行程按它引用：换一个名字')
        return
      }
      seen.set(key, at.line)
      if (!isWritten(rec['address']) && !isWritten(rec['coord'])) {
        bag.warn(at.line, `住址「${v.name}」既没有 address 也没有 coord：查不了坐标，地图上也画不出来`, '写上门牌 `address:`，再跑 `pnpm enrich --profile`')
      } else if (v.coord && !isWritten(rec['city_coord'])) {
        bag.warn(
          at.line,
          `住址「${v.name}」有门口坐标、没有 city_coord：公开版没有城市中心可钉，只能把门口坐标取 1 位小数`,
          '手填城市中心 `city_coord:`（纬度在前）—— `pnpm enrich --profile` 只查还没有 coord 的住址',
        )
      }
      places.push({
        name: v.name,
        ...(v.address === undefined ? {} : { address: v.address }),
        ...(v.city === undefined ? {} : { city: v.city }),
        coord: v.coord ?? null,
        cityCoord: v.city_coord ?? null,
      })
    })
  }

  return { profile: schemaGate(bag, 1, ProfileSchema, { places }), diagnostics: bag.sorted() }
}

/**
 * 信息库住址补进行程时的名字：带上城市 —— `家（甲城）`。完整版与公开版同一个名字，显示统一。
 * 没有城市（还没查）就只用名字；名字里已经含这个城市（比大小写、空白与标点之外的字）时不重复追加
 */
export function profilePlaceName(entry: ProfilePlace): string {
  const city = entry.city?.trim()
  if (!city || placeKey(entry.name).includes(placeKey(city))) return entry.name
  return `${entry.name}（${city}）`
}
