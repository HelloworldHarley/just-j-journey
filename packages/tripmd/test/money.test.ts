import { describe, expect, it } from 'vitest'
import { formatMoney, moneyTokens, parenParts, readCost, roundMoneyText } from '../src/cost.ts'
import { parse } from '../src/parse.ts'
import { serialize } from '../src/serialize.ts'
import type { Diagnostic } from '../src/diagnostics.ts'

/**
 * 金额：写法怎么认、币种怎么定、读不出来怎么报、显示怎么取整。
 * 规则是「宁可抽不出，也不要抽错」—— 抽不出会提醒，抽错的数字没人发现。样例全是合成数据。
 */

const amountOf = (raw: string, currency?: string, travelers = 2) => readCost(raw, travelers, currency).cost

describe('乘号', () => {
  it('单词里的 x 不是乘号（曾把 tax 8% 读成 ×8）', () => {
    expect(amountOf('$70 + tax 8%', 'USD').amount).toBe(70)
    expect(amountOf('约 $30, approx 2 小时', 'USD').amount).toBe(30)
    expect(amountOf('$45 max 4 人', 'USD').amount).toBe(45)
  })
  it('乘数写在前面也认', () => {
    expect(amountOf('2 × $49', 'USD').amount).toBe(98)
  })
  it('乘数写在后面照旧', () => {
    expect(amountOf('¥1,200 × 3', 'JPY').amount).toBe(3600)
    expect(amountOf('$12x2', 'USD').amount).toBe(24)
  })
  it('等号后面是作者算好的总额', () => {
    expect(amountOf('$40 × 2 = $80', 'USD').amount).toBe(80)
  })
})

describe('区间取中值', () => {
  it('带小数、币种写后面、用「至」连接，都是区间', () => {
    expect(amountOf('$12.5–20', 'USD').amount).toBe(16.25)
    expect(amountOf('250-400 USD', 'USD').amount).toBe(325)
    expect(amountOf('$250 至 400', 'USD').amount).toBe(325)
  })
  it('区间后面的 × N、/人 照乘（曾被区间那条路提前返回丢掉）', () => {
    expect(amountOf('停车 $10–20/晚 × 3', 'USD').amount).toBe(45)
    expect(amountOf('$10–20/人', 'USD').amount).toBe(30)
  })
})

describe('+ 连接的分项相加', () => {
  it('每一项各自乘人数、乘倍数', () => {
    expect(amountOf('车 + 司机 $12.40 × 2（往返）+ 乘客 $7.10', 'USD').amount).toBeCloseTo(31.9)
    expect(amountOf('$20/人 + 面包 $4/条', 'USD').amount).toBe(44)
  })
  it('没写钱的分项不算，也不让整条作废', () => {
    expect(amountOf('$600 + 她的票待定', 'USD').amount).toBe(600)
  })
  it('分项币种不一样：不相加，不进统计，并说明原因', () => {
    const r = readCost('$30 + ¥500', 2, 'USD')
    expect(r.cost.amount).toBeNull()
    expect(r.problem?.message).toContain('币种')
  })
})

describe('括号里是拆分与说明，不计入', () => {
  it('总价后面括号里的单价、乘数、「每人」都不再乘一遍', () => {
    expect(amountOf('$98（$49 × 2）', 'USD').amount).toBe(98)
    expect(amountOf('两晚 $340（$170/晚 × 2）', 'USD').amount).toBe(340)
    expect(amountOf('$300（每人 $150）', 'USD').amount).toBe(300)
    expect(amountOf('$98 ($49 x 2)', 'USD').amount).toBe(98)
    expect(amountOf('两晚 $300（$150/晚）', 'USD').amount).toBe(300)
  })
  it('括号外的「/人」「× N」照乘；括号里的等号不是总额', () => {
    expect(amountOf('约 $70/人（含小费 $10）', 'USD').amount).toBe(140)
    expect(amountOf('$98（= $49 × 2）', 'USD').amount).toBe(98)
    expect(amountOf('$100（含税（8%）$8）', 'USD').amount).toBe(100)
  })
  it('括号里的 + 不拆分项；分项后面的括号同样不计', () => {
    expect(amountOf('$98（$49 + $49）', 'USD').amount).toBe(98)
    expect(amountOf('门票 $25/人 + 停车 $10（一天）', 'USD').amount).toBe(60)
  })
})

describe('每人价：括号外写成「/人」的分项单独记一笔（卡片上跟在合计后面）', () => {
  it('只算按人收费的分项，乘了 × N、没乘人数；别的分项只进合计', () => {
    const c = amountOf('门票 $40/人 + 停车 $15', 'USD', 3)
    expect([c.amount, c.perHead]).toEqual([135, 40])
    expect(amountOf('$20/人 × 2 + 小食 $5/人', 'USD').perHead).toBe(45)
  })
  it('整条按人、区间、裸数字也认', () => {
    expect(amountOf('约 $30/人', 'USD').perHead).toBe(30)
    expect(amountOf('$10–20/人', 'USD').perHead).toBe(15)
    expect(amountOf('约 3000/人', 'JPY').perHead).toBe(3000)
  })
  it('不记：只有 1 人、没有按人的分项、括号里的「/人」、等号写好的总额、读不出金额', () => {
    for (const [raw, travelers] of [
      ['$40/人', 1],
      ['停车 $15', 2],
      ['$98（$49/人 × 2）', 2],
      ['$40/人 × 2 = $80', 2],
      ['门票 $25/人，停车 $10', 2],
    ] as const) {
      expect('perHead' in readCost(raw, travelers, 'USD').cost, raw).toBe(false)
    }
  })
  it('解析出来的事件带上它：人数取 frontmatter 的 travelers', () => {
    const md = `---
id: t
title: T
destination: X
timezone: UTC
start: 2026-10-01
end: 2026-10-01
travelers: 3
currency: USD
---

## Day 1 · 2026-10-01

### 博物馆

\`\`\`trip-event
time: 10:00–11:00
category: sight
cost: 门票 $40/人 + 停车 $15
\`\`\`
`
    const { trip, diagnostics } = parse(md)
    expect(diagnostics).toEqual([])
    expect(trip!.days[0]!.events[0]!.cost).toMatchObject({ amount: 135, perHead: 40 })
  })
})

describe('括号外几笔金额没用 + 连起来：不认，并说明原因', () => {
  it('逗号、箭头隔开的几笔钱不猜哪个算数', () => {
    for (const raw of ['门票 $25/人，停车 $10', '$49 × 2 → $98', '$30 + 停车 $10 起，过夜 $25']) {
      const r = readCost(raw, 2, 'USD')
      expect(r.cost.amount, raw).toBeNull()
      expect(r.problem?.hint, raw).toContain('+')
    }
  })
  it('区间、前后都写了币种的一笔钱仍是一笔', () => {
    expect(amountOf('$250–$400', 'USD').amount).toBe(325)
    expect(amountOf('$30 USD', 'USD').amount).toBe(30)
  })
})

describe('币种', () => {
  it('¥ 在人民币行程里是人民币，其他行程里是日元（D3）', () => {
    expect(amountOf('约 ¥300/人', 'CNY')).toMatchObject({ amount: 600, currency: 'CNY' })
    expect(amountOf('约 ¥300/人', 'JPY').currency).toBe('JPY')
    expect(amountOf('约 ¥300/人', 'USD').currency).toBe('JPY')
    expect(amountOf('约 ¥300/人').currency).toBe('JPY')
  })
  it('全角 ￥ 在日元行程里是日元（中文输入法打出来的是它），其他行程里是人民币', () => {
    expect(amountOf('￥3000', 'JPY').currency).toBe('JPY')
    expect(amountOf('￥3000', 'USD').currency).toBe('CNY')
  })
  it('认 元 / RMB / 人民币 / 円 / 币种代码', () => {
    expect(amountOf('约 300 元/人', 'JPY')).toMatchObject({ amount: 600, currency: 'CNY' })
    expect(amountOf('300 RMB')).toMatchObject({ amount: 300, currency: 'CNY' })
    expect(amountOf('人民币 300')).toMatchObject({ amount: 300, currency: 'CNY' })
    expect(amountOf('300 日元', 'CNY').currency).toBe('JPY')
    expect(amountOf('3000円').currency).toBe('JPY')
    expect(amountOf('EUR 15').currency).toBe('EUR')
    expect(amountOf('15 usd').currency).toBe('USD')
  })
  it('字母后面的 $ 不是美元（HK$ 不在表里，宁可不认）', () => {
    expect(amountOf('HK$300', 'USD').amount).toBeNull()
    expect(amountOf('US$300')).toMatchObject({ amount: 300, currency: 'USD' })
  })
  it('没带符号的金额：整条就是一个数时用行程币种（D3）', () => {
    expect(amountOf('约 3000/人', 'JPY')).toMatchObject({ amount: 6000, currency: 'JPY' })
    expect(amountOf('3000', 'JPY')).toMatchObject({ amount: 3000, currency: 'JPY' })
  })
  it('没带符号、行程也没写币种：不认，并说明原因', () => {
    const r = readCost('约 3000/人', 2, undefined)
    expect(r.cost.amount).toBeNull()
    expect(r.problem?.hint).toContain('currency')
  })
  it('文字里夹着的裸数字不是钱', () => {
    expect(amountOf('访客车库 2021 号 约 $15', 'USD').amount).toBe(15)
    expect(amountOf('停 2 小时', 'USD').amount).toBeNull()
  })
  it('裸数字不把后面真正的金额吞成区间', () => {
    expect(amountOf('Day 2 - $30', 'USD').amount).toBe(30)
  })
})

describe('读不出金额', () => {
  it('「免费」记 0，不报', () => {
    expect(readCost('免费', 2, 'USD')).toEqual({ cost: { raw: '免费', amount: 0, currency: 'USD', optional: false } })
    expect(readCost('Free（周三）', 2, 'USD').cost.amount).toBe(0)
  })
  it('「免费取消」不是价钱', () => {
    expect(readCost('16:00 前免费取消', 2, 'USD').cost.amount).toBeNull()
  })
  it('没认出金额：原文保留，金额 null，给出原因', () => {
    const r = readCost('看情况', 2, 'USD')
    expect(r.cost).toMatchObject({ raw: '看情况', amount: null })
    expect(r.problem?.message).toContain('没认出金额')
  })
  it('「可选」照旧', () => {
    expect(amountOf('摩天轮 $18/人（可选）', 'USD')).toMatchObject({ amount: 36, optional: true })
  })
})

describe('解析时报出读不出的 cost', () => {
  const doc = (body: string, currency = 'currency: USD\n'): string => `---
id: t
title: T
destination: X
timezone: UTC
start: 2026-10-01
end: 2026-10-02
travelers: 2
${currency}---
${body}
## Day 1 · 2026-10-01

### 晚饭

\`\`\`trip-event
time: "19:00"
category: food
cost: 看店家时价
\`\`\`
`
  const lineOf = (md: string, needle: string): number => md.slice(0, md.indexOf(needle)).split('\n').length
  const costWarnings = (ds: Diagnostic[]) => ds.filter((d) => d.message.includes('费用'))

  it('事件上的：警告，指到 cost 那一行；卡片照常显示原文', () => {
    const md = doc('')
    const { trip, diagnostics } = parse(md)
    expect(costWarnings(diagnostics)).toEqual([
      expect.objectContaining({ severity: 'warning', line: lineOf(md, 'cost: 看店家时价') }),
    ])
    expect(trip!.days[0]!.events[0]!.cost).toMatchObject({ raw: '看店家时价', amount: null })
  })

  it('前置块上的：同样报，指到那条记录的 cost', () => {
    const md = doc('```trip-stays\n- what: 旅馆\n  from: 2026-10-01\n  to: 2026-10-02\n  cost: 到店再谈\n```\n')
    const lines = costWarnings(parse(md).diagnostics).map((d) => d.line)
    expect(lines).toContain(lineOf(md, 'cost: 到店再谈'))
  })

  it('读得出的不报', () => {
    const md = doc('').replace('看店家时价', '约 $30/人 + 小费')
    expect(costWarnings(parse(md).diagnostics)).toEqual([])
  })
})

describe('frontmatter 的 currency', () => {
  const head = (currency: string): string =>
    `---\nid: t\ntitle: T\ndestination: X\ntimezone: UTC\nstart: 2026-10-01\nend: 2026-10-01\ncurrency: ${currency}\n---\n## Day 1 · 2026-10-01\n`

  it('代码大小写、中文名、RMB 都收成代码；往返写回代码', () => {
    expect(parse(head('cny')).trip!.currency).toBe('CNY')
    expect(parse(head('人民币')).trip!.currency).toBe('CNY')
    expect(parse(head('RMB')).trip!.currency).toBe('CNY')
    expect(serialize(parse(head('日元')).trip!)).toContain('currency: JPY')
  })
  it('表外的三字母代码原样收（金额里认不出它，但不算写错）', () => {
    expect(parse(head('CHF')).trip!.currency).toBe('CHF')
  })
  it('认不出的是错误 —— 它决定 ¥ 是哪国的钱、没符号的金额按什么算', () => {
    const { diagnostics } = parse(head('美刀'))
    expect(diagnostics.find((d) => d.message.includes('`currency`'))).toMatchObject({ severity: 'error' })
  })
})

describe('显示', () => {
  it('formatMoney：个位取整、千分位、币种符号；表外代码作前缀', () => {
    expect(formatMoney(189, 'USD')).toBe('$189')
    expect(formatMoney(339.42, 'USD')).toBe('$339')
    expect(formatMoney(1908.5, 'EUR')).toBe('€1,909')
    expect(formatMoney(1200, 'JPY')).toBe('¥1,200')
    expect(formatMoney(100, 'CHF')).toBe('CHF 100')
    expect(formatMoney(1234)).toBe('1,234')
  })
  it('roundMoneyText 只动金额里的小数，时长、航站楼、距离不动（#44）', () => {
    expect(roundMoneyText('$684.27')).toBe('$684')
    expect(roundMoneyText('往返 $318.60')).toBe('往返 $319')
    expect(roundMoneyText('$1,908.5')).toBe('$1,909')
    expect(roundMoneyText('$12.5–20.4/人')).toBe('$13–20/人')
    expect(roundMoneyText('约 1.5 小时 · T1.5 · 2.5km · $8.6')).toBe('约 1.5 小时 · T1.5 · 2.5km · $9')
    expect(roundMoneyText('16:00 前可免费取消 · 2h50m · 9/26')).toBe('16:00 前可免费取消 · 2h50m · 9/26')
  })
  it('moneyTokens：只给紧挨币种的数（地址、日期里的数不算）', () => {
    expect(moneyTokens('访客车库 2021 号 约 $15 + ¥1,200.50')).toEqual(['15', '1,200.50'])
    expect(moneyTokens('$10–20/人')).toEqual(['10', '20'])
    expect(moneyTokens('758')).toEqual(['758'])
    expect(moneyTokens('2 小时')).toEqual([])
  })
})

describe('parenParts：括号里的说明单独成段（票卡上画成灰色小字）', () => {
  const aside = (text: string) => ({ text, aside: true })
  const plain = (text: string) => ({ text, aside: false })
  it('全角、半角括号都认，括号字符原样保留', () => {
    expect(parenParts('$96（2 人）')).toEqual([plain('$96'), aside('（2 人）')])
    expect(parenParts('$96 (2 人)')).toEqual([plain('$96 '), aside('(2 人)')])
  })
  it('没有括号：整串一段', () => {
    expect(parenParts('S$120.50')).toEqual([plain('S$120.50')])
    expect(parenParts('')).toEqual([])
  })
  it('括号在中间：前后都是正文', () => {
    expect(parenParts('$30（含税）起')).toEqual([plain('$30'), aside('（含税）'), plain('起')])
  })
  it('嵌套：最外层那对括号整段是说明', () => {
    expect(parenParts('$98（$49 ×（2 人））')).toEqual([plain('$98'), aside('（$49 ×（2 人））')])
  })
  it('全角开、半角关也算一对 —— 与计数时 NFKC 统一写法后的判断一致', () => {
    expect(parenParts('$98（2 人)')).toEqual([plain('$98'), aside('（2 人)')])
  })
  it('没配对的括号不当说明，留在正文里', () => {
    expect(parenParts('$98（2 人')).toEqual([plain('$98（2 人')])
    expect(parenParts('$98（2 人）)')).toEqual([plain('$98'), aside('（2 人）'), plain(')')])
    expect(parenParts(')$98(')).toEqual([plain(')$98(')])
  })
})
