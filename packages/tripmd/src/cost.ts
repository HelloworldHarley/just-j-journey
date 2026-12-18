import type { Cost } from '@jjj/schema'
import { normalizeText } from './text.ts'
import { RANGE_SEP } from './values.ts'

/**
 * 金额：从自由文本里抽数字、定币种，以及金额怎么显示。
 *
 * 作者（人或 LLM）写 "约 $70/人"、"$49 × 2 = $98"、"¥3000/人" 这类自然语言，
 * 这里负责把它变成可统计的数字。规则刻意保守：**宁可抽不出（不进统计，解析时给一条提醒），
 * 也不要抽错**（预算页上一个错数字比缺一个数字糟得多，而且没人会发现）。
 */

// ── 币种表 ──────────────────────────────────────────────────────

interface CurrencyDef {
  /** 显示用的符号 */
  sign: string
  /** 中文名：设置面板、预算页「另有」那一行 */
  zh: string
  /** 写在数字前面的符号 */
  signs: readonly string[]
  /** 代码与名字，数字前后都行，大小写不论 */
  names: readonly string[]
  /** 只跟在数字后面的单字（「300 元」）—— 写在前面太容易撞上普通词 */
  units?: readonly string[]
  /** 行程币种是它时，这些别家的符号也归它：¥ 和 ￥ 日元人民币共用（D3） */
  shared?: readonly string[]
}

/** 币种表：解析认哪些写法、显示用什么符号、中文叫什么，全仓只此一张。顺序就是设置面板里的顺序 */
export const CURRENCIES = {
  USD: { sign: '$', zh: '美元', signs: ['US$', '$'], names: ['USD', '美元', '美金'] },
  CNY: { sign: '¥', zh: '人民币', signs: ['￥'], names: ['CNY', 'RMB', '人民币'], units: ['元'], shared: ['¥'] },
  JPY: { sign: '¥', zh: '日元', signs: ['¥'], names: ['JPY', '日元'], units: ['円'], shared: ['￥'] },
  EUR: { sign: '€', zh: '欧元', signs: ['€'], names: ['EUR', '欧元'] },
  GBP: { sign: '£', zh: '英镑', signs: ['£'], names: ['GBP', '英镑'] },
  KRW: { sign: '₩', zh: '韩元', signs: ['₩'], names: ['KRW', '韩元'] },
} as const satisfies Record<string, CurrencyDef>

export type CurrencyCode = keyof typeof CURRENCIES
export const CURRENCY_CODES = Object.keys(CURRENCIES) as CurrencyCode[]
const DEFS: Record<CurrencyCode, CurrencyDef> = CURRENCIES

export const isCurrencyCode = (s: unknown): s is CurrencyCode =>
  typeof s === 'string' && Object.hasOwn(CURRENCIES, s)

/** 表外的代码（CHF）显示代码本身 */
export const currencyName = (code: string): string => (isCurrencyCode(code) ? CURRENCIES[code].zh : code)

/** 每种写法默认归哪个币种（按大写比） */
const OWNER = new Map<string, CurrencyCode>(
  CURRENCY_CODES.flatMap((code) =>
    [...DEFS[code].signs, ...DEFS[code].names, ...(DEFS[code].units ?? [])].map((m) => [m.toUpperCase(), code] as const),
  ),
)

function currencyOfMark(mark: string, tripCurrency: string | undefined): string {
  const m = mark.toUpperCase()
  if (isCurrencyCode(tripCurrency) && DEFS[tripCurrency].shared?.some((s) => s.toUpperCase() === m)) return tripCurrency
  return OWNER.get(m)!
}

/** frontmatter 的 `currency`：代码、名字、符号都收成代码；表外的三字母代码（CHF）原样收；别的认不出 */
export function currencyCode(written: string): string | undefined {
  const s = normalizeText(written)
  return OWNER.get(s.toUpperCase()) ?? (/^[A-Za-z]{3}$/.test(s) ? s.toUpperCase() : undefined)
}

// ── 金额的写法 ──────────────────────────────────────────────────

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** 长的先试（「日元」先于「元」、「US$」先于「$」）；前面不能贴着字母（HK$、AUSD 不算），字母结尾的后面也不能（USDT 不算） */
const anyOf = (marks: string[]): string =>
  [...new Set(marks)]
    .sort((a, b) => b.length - a.length)
    .map((m) => `(?<![A-Za-z])${escape(m)}${/[A-Za-z]$/.test(m) ? '(?![A-Za-z])' : ''}`)
    .join('|')

const PREFIX = anyOf(CURRENCY_CODES.flatMap((c) => [...DEFS[c].signs, ...DEFS[c].names]))
const SUFFIX = anyOf(CURRENCY_CODES.flatMap((c) => [...DEFS[c].names, ...(DEFS[c].units ?? [])]))
/** 一个数：千分位逗号照收，可带小数 */
const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`

/** 一个金额或金额区间：`$70` `¥3,000` `70 USD` `$250–400` `250 至 400 元`。前后至少一边有币种 */
const MONEY = new RegExp(
  String.raw`(?:(${PREFIX})\s*)?(${NUM})(?:(?:${RANGE_SEP.source})(?:${PREFIX})?\s*(${NUM}))?(?:\s*(${SUFFIX}))?`,
  'gi',
)

const PER_HEAD = /[/每]\s*人/
/** 乘数在金额后面：`× 2` `x2` —— 字母后面的 x 不算（approx、max、tax），带小数、百分号的不算 */
const TIMES_AFTER = /(?<![A-Za-z])[×xX*]\s*(\d+)(?![\d.,%])/
/** 乘数在金额前面：`2 × $49` */
const TIMES_BEFORE = /(?<![\d.,])(\d+)\s*[×xX*]\s*$/
const OPTIONAL = /可选|optional/i
const FREE = /^(?:免费|free)$/i
/** 没带币种的金额只认「整条就是一个数」：`约 3000/人` —— 文字里夹着的数（门牌、日期、时长）一律不是钱 */
const UNSIGNED = new RegExp(String.raw`^(?:约|大约)?\s*(${NUM})\s*(?:[/每]\s*人)?$`)

export interface ParenPart {
  text: string
  /** 一对括号连同括号本身：拆分、单价、说明 */
  aside: boolean
}

const OPEN = new Set(['(', '（'])
const CLOSE = new Set([')', '）'])

/**
 * 括号里是拆分、单价、说明 —— 计数只看括号外（`outsideParens`），票卡把括号那段画成灰色小字，同一条规则。
 * 切成正文与说明两种段，括号字符原样留着。全角半角都认、可以混配（计数前 NFKC 已把两者统一）；
 * 每个右括号配最近的未配左括号，嵌套的并进最外层那一段；没配对的括号留在正文里
 */
export function parenParts(text: string): ParenPart[] {
  const open: number[] = []
  const spans: [number, number][] = []
  for (let i = 0; i < text.length; i++) {
    if (OPEN.has(text[i]!)) open.push(i)
    else if (CLOSE.has(text[i]!) && open.length > 0) {
      const start = open.pop()!
      while (spans.length > 0 && spans[spans.length - 1]![0] > start) spans.pop()
      spans.push([start, i + 1])
    }
  }
  const parts: ParenPart[] = []
  let last = 0
  for (const [start, end] of spans) {
    if (start > last) parts.push({ text: text.slice(last, start), aside: false })
    parts.push({ text: text.slice(start, end), aside: true })
    last = end
  }
  if (last < text.length) parts.push({ text: text.slice(last), aside: false })
  return parts
}

/**
 * 括号外的文字：`$98（$49 × 2）` 是 98，`$300（每人 $150）` 是 300。
 * 嵌套的整段去掉；没配对的括号不去（里面的钱照样算，多出来的那笔会被报出来）
 */
function outsideParens(text: string): string {
  return parenParts(text)
    .filter((p) => !p.aside)
    .map((p) => p.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const numOf = (s: string): number => Number(s.replace(/,/g, ''))

interface MoneyToken {
  start: number
  end: number
  mark: string
  lo: string
  hi?: string
}

function moneyIn(text: string): MoneyToken[] {
  const out: MoneyToken[] = []
  MONEY.lastIndex = 0
  for (let m = MONEY.exec(text); m; m = MONEY.exec(text)) {
    const mark = m[4] ?? m[1]
    if (mark) {
      out.push({ start: m.index, end: m.index + m[0].length, mark, lo: m[2]!, hi: m[3] })
    } else {
      // 没币种的数（「Day 2 - $30」里的 2）不能把后面真正的金额吞进区间：从这个数后面接着找
      MONEY.lastIndex = m.index + m[2]!.length
    }
  }
  return out
}

/** 区间取中值 —— 预算是估计，中值比上限诚实；倒着写的区间只取前一个 */
const valueOf = (t: MoneyToken): number => {
  const lo = numOf(t.lo)
  const hi = t.hi === undefined ? lo : numOf(t.hi)
  return hi >= lo ? (lo + hi) / 2 : lo
}

// ── 读 cost ─────────────────────────────────────────────────────

export interface CostRead {
  cost: Cost
  /** 读不出金额的原因 —— 解析器把它报成这条 cost 那一行的警告 */
  problem?: { message: string; hint: string }
}

const NO_AMOUNT = {
  message: '里没认出金额，不进预算统计',
  hint: '金额带上币种，如 `约 $70/人`、`¥3000`、`300 元`；本来就没写数字的（时价、到店再付）可以不管这条',
}
const MIXED = {
  message: '里混了几种币种，不进预算统计',
  hint: '不同币种不能相加；拆开写在各自的事件或记录上',
}
const UNJOINED = {
  message: '里有几笔金额没用 + 连起来，不进预算统计',
  hint: '分项用 + 连起来，如 `门票 $25/人 + 停车 $10`；拆分、单价写进括号，如 `$98（$49 × 2）`',
}
const NO_CURRENCY = {
  message: '的金额没写币种，不进预算统计',
  hint: '写上符号（`$` `¥` `€`…），或在 frontmatter 写 `currency:`',
}

/** 人数没写按 1 人 —— 「/人」乘的就是它 */
export const travelerCount = (t: { travelers?: number }): number => t.travelers ?? 1

/**
 * 一条 cost 的金额（多人加总）与币种。只看括号外的文字（括号里是拆分与说明）：
 * - 有等号：等号后面最后一个金额是作者算好的总额
 * - 否则按 `+` 拆成分项，每项一笔金额，各自乘 `× N` 与「/人」，再相加；没写钱的分项不算，币种不一样就不加。
 *   写了「/人」的分项另记每人价（`perHead`，乘了 × N、没乘人数；只有 1 人时不记）—— 卡片在合计后面带上它；等号写好的总额不拆
 *   一个分项里有几笔钱（`门票 $25/人，停车 $10`）不猜哪笔算数：整条不进统计，报出来
 * - 没有带币种的金额：「免费」记 0；整条就是一个数时用行程币种（D3）
 */
export function readCost(rawInput: string, travelers: number, tripCurrency: string | undefined): CostRead {
  const raw = String(rawInput).trim()
  const text = normalizeText(raw)
  const optional = OPTIONAL.test(text)
  const read = (amount: number | null, currency?: string, problem?: CostRead['problem'], perHead = 0): CostRead => ({
    cost: { raw, amount, currency, optional, ...(perHead > 0 && travelers > 1 && { perHead }) },
    ...(problem && { problem }),
  })

  const counted = outsideParens(text)
  const eq = counted.lastIndexOf('=')
  const total = eq >= 0 ? moneyIn(counted.slice(eq)).at(-1) : undefined
  if (total) return read(valueOf(total), currencyOfMark(total.mark, tripCurrency))

  const parts = counted.split('+').map((term) => ({ term, found: moneyIn(term) }))
  if (parts.some((p) => p.found.length > 1)) return read(null, undefined, UNJOINED)
  const terms = parts.flatMap(({ term, found: [t] }) => {
    if (!t) return []
    const times = TIMES_AFTER.exec(term.slice(t.end))?.[1] ?? TIMES_BEFORE.exec(term.slice(0, t.start))?.[1] ?? 1
    const each = valueOf(t) * Number(times)
    const perHead = PER_HEAD.test(term) ? each : 0
    return [{ amount: perHead ? each * travelers : each, perHead, currency: currencyOfMark(t.mark, tripCurrency) }]
  })
  if (terms.length > 0) {
    if (new Set(terms.map((t) => t.currency)).size > 1) return read(null, undefined, MIXED)
    const sum = (key: 'amount' | 'perHead') => terms.reduce((n, t) => n + t[key], 0)
    return read(sum('amount'), terms[0]!.currency, undefined, sum('perHead'))
  }

  if (FREE.test(counted)) return read(0, tripCurrency)
  const bare = UNSIGNED.exec(counted)
  if (!bare) return read(null, undefined, NO_AMOUNT)
  if (!tripCurrency) return read(null, undefined, NO_CURRENCY)
  const each = numOf(bare[1]!)
  const perHead = PER_HEAD.test(counted) ? each : 0
  return read(perHead ? each * travelers : each, tripCurrency, undefined, perHead)
}

/** 文字里的金额数字（紧挨币种的；整条就是一个数时就是它）—— 公开版的泄露扫描拿它找票价房费 */
export function moneyTokens(raw: string): string[] {
  const text = normalizeText(raw)
  const found = moneyIn(text).flatMap((t) => (t.hi === undefined ? [t.lo] : [t.lo, t.hi]))
  if (found.length > 0) return found
  const bare = UNSIGNED.exec(outsideParens(text))?.[1]
  return bare === undefined ? [] : [bare]
}

// ── 显示 ────────────────────────────────────────────────────────

/** 千分位固定英文写法：不跟浏览器语言走（de-DE 下 1234 会变成 1.234） */
const WHOLE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const DECIMAL = /\d{1,3}(?:,\d{3})+\.\d+|\d+\.\d+/g

/** 页面上的钱一律四舍五入到个位 —— 是决策信息，不是账单，小数只添噪声。表外的代码写在前面 */
export function formatMoney(amount: number, currency?: string): string {
  const sign = !currency ? '' : isCurrencyCode(currency) ? CURRENCIES[currency].sign : `${currency} `
  return `${sign}${WHOLE.format(Math.round(amount))}`
}

/**
 * 自由文本里的金额同样取整："$684.27" → "$684"，"往返 $318.60" → "往返 $319"。
 * 票面 price、cost 原文、日历导出的费用行都用它。只动紧挨币种的数：「约 1.5 小时」「T1.5」「2.5km」原样
 */
export function roundMoneyText(raw: string): string {
  let out = ''
  let last = 0
  for (const t of moneyIn(raw)) {
    out += raw.slice(last, t.start) + raw.slice(t.start, t.end).replace(DECIMAL, (d) => WHOLE.format(Math.round(numOf(d))))
    last = t.end
  }
  return out + raw.slice(last)
}
