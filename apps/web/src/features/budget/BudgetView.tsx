import { useMemo } from 'react'
import { CATEGORIES, GROUPS, GROUP_KEYS, type Trip } from '@jjj/schema'
import { buildBudget, currencyName } from '@jjj/tripmd'
import { CategoryChip, kindColor } from '../../components/CategoryChip.tsx'
import { dayLabel, formatMoney, roundMoneyText, shortDate } from '../../lib/format.ts'
import { Markdown } from '../../components/Markdown.tsx'
import { isBudgetRef } from '../../lib/derive.ts'
import { useBudgetCurrency } from '../../lib/settings.ts'
import { CompositionBar, OTHER_DIM } from '../../components/CompositionBar.tsx'

/**
 * 预算页 —— 从事件的结构化 cost 现算，不依赖作者单独维护一张预算表。
 * 作者在事件上写 "约 $70/人"，解析器抽出金额，这里聚合。
 * 任何 TripMD 行程导入后这页自动成立。
 *
 * 图表遵循 dataviz 规范：单轴、细 mark、数据端 2px 圆角、分段间 2px 表面缝、
 * 文字永远用文字色而非系列色、每根条直接标注（≤12 根时）。
 */

/**
 * 按类目 / 按天两张表：外层一张网格定三列，每行用 subgrid 继承 —— 金额那列按最宽的金额撑开（至少 5rem），
 * 各行的条照样对齐。曾经每行各自一张、金额列写死 5rem：₩11,120,000 要 86px，溢出来，右对齐也歪了
 */
const AMOUNT_GRID = 'grid grid-cols-[7rem_minmax(0,1fr)_minmax(5rem,max-content)] gap-x-3 gap-y-2.5'
const AMOUNT_ROW = 'col-span-full grid grid-cols-subgrid items-center'

export default function BudgetView({ trip }: { trip: Trip }) {
  const budgetCurrency = useBudgetCurrency()
  const model = useMemo(() => buildBudget(trip, budgetCurrency), [trip, budgetCurrency])
  // 预算类附录（点数策略、砍价顺序、风险变量）在这页底部，不在资料页
  const budgetRefs = trip.reference.filter(isBudgetRef)

  if (model.items.length === 0 && budgetRefs.length === 0) {
    return (
      <p className="mx-auto max-w-3xl px-4 py-16 text-[13px] text-graphite">
        这份行程的事件里没有可统计的费用。在 trip-event 的 <code>cost</code> 字段写上金额
        （如 <code>约 $70/人</code>）即可自动进入统计。
      </p>
    )
  }

  if (model.items.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-4 pb-24 pt-8">
        <BudgetRefs refs={budgetRefs} />
      </div>
    )
  }

  /** 主币种下有钱才画图（分组图例、占比条、按类目、按天）—— 全是 0 的图表只有空标题 */
  const charted = model.total > 0

  return (
    <div className="mx-auto max-w-3xl px-4 pb-24 pt-8">
      {/* 头部：总额是这页的答案，直接给 */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="signage text-[11px] text-graphite">预估总支出</div>
          <div className="tnum mt-1 text-[40px] font-medium leading-none tracking-[-0.02em] text-ink">
            {formatMoney(model.total, model.currency)}
          </div>
          {model.optionalTotal > 0 && (
            <div className="mt-1.5 text-[12.5px] text-graphite">
              另有可选项目 <span className="tnum">{formatMoney(model.optionalTotal, model.currency)}</span>
              ，未计入
            </div>
          )}
          {/* 其它币种单独列，绝不并进上面的总额 —— 混加出来的数字没有意义。
              带上币种名：¥ 既是人民币也是日元，光看符号分不清 */}
          {model.otherCurrencies.map((c) => (
            <div key={c.currency} className="mt-1.5 text-[12.5px] text-graphite">
              另有 <span className="tnum">{formatMoney(c.amount, c.currency)}</span>
              （{currencyName(c.currency)}），币种不同未计入
            </div>
          ))}
        </div>
        {charted && (
          <div className="flex gap-5 text-[12px] text-graphite">
            {GROUP_KEYS.map((g) => (
              <div key={g}>
                <span className="flex items-center gap-1.5">
                  <span
                    className="h-[8px] w-[8px] rounded-full"
                    style={{ background: `var(--t-${g})`, opacity: g === 'other' ? OTHER_DIM : 1 }}
                  />
                  {GROUPS[g].zh}
                </span>
                <div className="tnum mt-0.5 text-[15px] text-ink">
                  {formatMoney(model.byGroup[g], model.currency)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 主币种下一分钱都没有（选了一个这份行程里没有的币种、或者金额都没识别出来）：
          图表全是 0，曾经留下几个空标题 —— 直接说清楚，明细照常列 */}
      {!charted && (
        <p className="mt-6 text-[13px] leading-relaxed text-graphite">
          {model.otherCurrencies.length > 0 && model.currency
            ? `${currencyName(model.currency)}下没有支出，金额都在上面的「另有」里 —— 币种不同，不换算。`
            : '没有可统计的金额 —— 原文见下面的明细。'}
        </p>
      )}

      {charted && (
        <>
          {/* 分组占比条：一根 100% 堆叠条，分段之间 2px 表面缝 */}
          <CompositionBar
            comp={model.byGroup}
            gapPx={2}
            className="mt-5 h-[14px] rounded-[4px]"
            segmentTitle={(g) => `${GROUPS[g].zh} ${formatMoney(model.byGroup[g], model.currency)}`}
          />

          {/* 按类型的横向条形图。一趟行程实际出现的类型远少于 19 个上限，每根直接标注，不需要图例 */}
          <section className="mt-10">
            <h2 className="signage mb-4 text-[11px] text-graphite">按类目</h2>
            <div className={AMOUNT_GRID}>
              {model.byCategory.map((row) => (
                <div key={row.category} className={AMOUNT_ROW}>
                  <span className="flex items-center gap-2 text-[12.5px] text-soft">
                    <CategoryChip category={row.category} size={18} />
                    {CATEGORIES[row.category].zh}
                  </span>
                  <div className="h-[10px] overflow-hidden rounded-r-[3px]">
                    <div
                      className="h-full rounded-r-[3px]"
                      style={{
                        /* 条色跟类型的族走：玩绿吃粉、住灰行蓝，事务退到半透明灰 */
                        width: `${(row.amount / model.maxCategory) * 100}%`,
                        background: kindColor(CATEGORIES[row.category].kind),
                        opacity: CATEGORIES[row.category].kind === 'misc' ? 0.45 : 1,
                      }}
                    />
                  </div>
                  <span className="tnum text-right text-[13px] text-ink">
                    {formatMoney(row.amount, model.currency)}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* 按天 */}
          <section className="mt-10">
            <h2 className="signage mb-4 text-[11px] text-graphite">按天</h2>
            <div className={AMOUNT_GRID}>
              {model.byDay.map((row) => (
                <div key={row.index} className={AMOUNT_ROW}>
                  <span className="text-[12.5px] text-soft">
                    <span className="signage text-[10px] text-graphite">{dayLabel(row.index)}</span>
                    <span className="tnum ml-1.5">{shortDate(row.date)}</span>
                  </span>
                  {/* 分母是全局 maxDay —— 行与行按同一把尺子比长短，条故意不撑满 */}
                  <CompositionBar
                    comp={row.byGroup}
                    scale={model.maxDay}
                    gapPx={2}
                    className="h-[10px] rounded-r-[3px]"
                  />
                  <span className="tnum text-right text-[13px] text-ink">
                    {formatMoney(row.total, model.currency)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {/* 明细表：图表之外必须有可核对的数字来源 */}
      <section className="mt-10">
        <h2 className="signage mb-3 text-[11px] text-graphite">明细</h2>
        <div className="table-scroll">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-left text-[11px] text-graphite">
                <th className="py-1.5 pr-2 font-normal">日期</th>
                <th className="py-1.5 pr-3 font-normal">项目</th>
                <th className="hidden py-1.5 pr-3 font-normal sm:table-cell">原文</th>
                <th className="py-1.5 text-right font-normal">金额</th>
              </tr>
            </thead>
            <tbody>
              {model.items.map((it) => (
                <tr key={it.id} className="border-t border-[var(--hairline)]">
                  {/* 日期而不是 Day N：行前一晚的酒店不在任何一天里 */}
                  <td className="tnum py-2 pr-2 text-[12px] whitespace-nowrap text-graphite">{shortDate(it.date)}</td>
                  <td className="py-2 pr-3">
                    <span className="flex items-center gap-1.5 text-ink">
                      <CategoryChip category={it.category} size={16} />
                      <span className="min-w-0">{it.title}</span>
                      {it.optional && (
                        <span className="shrink-0 whitespace-nowrap rounded-sm bg-[var(--paper-sunken)] px-1 text-[10px] text-graphite">
                          可选
                        </span>
                      )}
                    </span>
                    {/* 窄屏没有原文那一列（四列挤不下，金额列曾被挤出屏幕）—— 原文挪到项目名下面一行 */}
                    <span className="mt-0.5 block text-[11.5px] leading-snug text-graphite sm:hidden">
                      {roundMoneyText(it.raw)}
                    </span>
                  </td>
                  <td className="hidden max-w-[16rem] truncate py-2 pr-3 text-graphite sm:table-cell" title={it.raw}>
                    {roundMoneyText(it.raw)}
                  </td>
                  <td className="tnum py-2 text-right whitespace-nowrap text-ink">
                    {it.amount != null ? (
                      formatMoney(it.amount, it.currency ?? model.currency)
                    ) : (
                      <span className="text-graphite" title="原文里没识别出金额，不计入统计">
                        —
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[11.5px] leading-relaxed text-graphite">
          金额从各事件的 cost 文本自动提取：/人 已乘人数（{model.travelers} 人），区间取中值，+ 连接的分项相加。
          标注「可选」的不计入总额；没识别出金额的显示 —，也不计入。以原文为准。
        </p>
      </section>

      <BudgetRefs refs={budgetRefs} />
    </div>
  )
}

/** 作者写的预算附录（点数策略、砍价顺序、风险变量）—— 数字之外的判断放统计下面 */
function BudgetRefs({ refs }: { refs: Trip['reference'] }) {
  if (refs.length === 0) return null
  return (
    <>
      {refs.map((r) => (
        <section key={r.id} className="mt-12">
          <h2 className="signage mb-3 text-[11px] text-graphite">
            {r.icon && (
              <span aria-hidden className="mr-1.5">
                {r.icon}
              </span>
            )}
            {r.title}
          </h2>
          <Markdown>{r.markdown}</Markdown>
        </section>
      ))}
    </>
  )
}

// ── 聚合 ────────────────────────────────────────────────────────
