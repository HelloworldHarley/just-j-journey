#!/usr/bin/env tsx
/**
 * 质检门 + manifest 维护。单工件架构下唯一的数据 CLI。
 *
 *   pnpm data:check              校验全部行程 + 更新 manifest.json
 *   pnpm data:check <dir>        只校验一个（含 _ 前缀目录）
 *
 * 注意它**不再生成任何展示用数据** —— 浏览器直接 fetch plan.md 现场解析，
 * 不存在"忘了重新导入"这回事。这里只做三件事：
 *   1. CI / 提交前把关：错误退出码非零
 *   2. 维护 manifest.json（首页需要知道有哪些行程；_ 前缀目录不入册）
 *   3. 生成日历订阅文件 calendar.ics（订阅方要的是**可轮询的静态地址**，
 *      浏览器现场解析给不了这个 —— 这是「不生成展示数据」原则的唯一例外，
 *      与 geometry.json 同理：派生文件躺在 plan.md 旁边，真相仍只有一份。
 *      CI 每次部署都跑这里，所以推 main 之后订阅方的日历自动跟上；
 *      文件被 gitignore —— 重新生成零成本，不值得进版本库吃 DTSTAMP 抖动的 diff）
 */
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { dataDir, isDefaultDataDir, profileProblem, readGeometry, readProfile, readSpace, readTrip, servedPlan, spaceAssetProblems, strayDirs, tripDirs, writeDataFile, writeManifest } from '@jjj/datadir'
import {
  CALENDAR_FILE,
  PROFILE_FILE,
  SPACE_FILE,
  formatDiagnostics,
  mergeGeometry,
  mustFailToParse,
  parse,
  summarize,
  toIcs,
  type ManifestEntry,
} from '@jjj/tripmd'
import type { Trip } from '@jjj/schema'
import { bold, die, dim, green, parseArgs, red, yellow } from './lib/cli.ts'

const DATA = dataDir()
if (!isDefaultDataDir(DATA)) console.log(dim(`数据目录 ${DATA}`))

const only = parseArgs({}).positional[0]

let all: string[]
try {
  all = tripDirs(DATA)
} catch (e) {
  die(e instanceof Error ? e.message : String(e))
}
const dirs = all.filter((d) => (only ? d === only : true))

if (only && dirs.length === 0) die(`找不到行程 "${only}"`)
// 还没有行程的数据目录（刚建好、只有名片）是正常的：照样校验 space.md、写一份空清单
if (dirs.length === 0) console.log(yellow('数据目录里还没有行程'))

let failed = 0
const manifest: ManifestEntry[] = []
/** 信息库里被行程用到、却还没有坐标的住址 → 用到它的行程（每条住址只提醒一次） */
const unlocated = new Map<string, string[]>()

// 看上去是行程却进不了清单的目录（名字不合法、PLAN.md 大小写不对、指出去的链接）—— 静默跳过就是丢了一份行程
if (!only) {
  for (const { dir, why } of strayDirs(DATA)) {
    console.error(red(`✗ ${dir}：${why}，这份行程不会出现在任何地方`))
    failed++
  }
}

for (const dir of dirs) {
  const read = readTrip(DATA, dir)
  if (!read) continue // tripDirs 只列有 plan.md 的目录
  const { trip, diagnostics, label } = read
  const errors = diagnostics.filter((d) => d.severity === 'error')
  const warnings = diagnostics.filter((d) => d.severity === 'warning')

  // 故意写坏的诊断样本：它必须失败，失败了才算过
  if (mustFailToParse(dir)) {
    if (errors.length > 0) {
      console.log(`${green('✓')} ${bold(dir)} ${dim(`按预期报出 ${errors.length} 个错误`)}`)
    } else {
      console.error(red(`✗ ${dir} 应该报错却通过了 —— 诊断能力退化`))
      failed++
    }
    continue
  }

  if (diagnostics.length > 0) {
    console.log(formatDiagnostics(label, diagnostics))
  }
  if (!trip) {
    console.error(red(`✗ ${dir}  ${errors.length} 个错误`))
    failed++
    continue
  }

  const s = summarize(trip)
  const warnTag = warnings.length > 0 ? yellow(` ${warnings.length} 警告`) : ''
  console.log(
    `${green('✓')} ${bold(dir)}${warnTag} ${dim(
      `${s.dayCount} 天 · ${s.eventCount} 事件 · ${s.bookingCount} 待订`,
    )}`,
  )
  // 用到信息库的行程，完整站发的是补全后重新序列化的文本（servedPlan），浏览器解析的是它 ——
  // 序列化器漏掉一个字段，完整站就悄悄少一块。公开版有自己的再解析验收，这里给完整版补上同一道。
  // 必须在 geometryHealth 之前：mergeGeometry 会把路线就地写进 trip
  if (read.fromProfile.size > 0 && !servedRoundtrips(dir, trip)) {
    console.error(red(`✗ ${dir} 补全信息库后的 plan.md 再解析与原行程对不上 —— 完整站会少东西（工具的序列化 bug，报给工具）`))
    failed++
  }
  geometryHealth(dir, trip)
  for (const entry of read.fromProfile.values()) {
    if (entry.coord === null) unlocated.set(entry.name, [...(unlocated.get(entry.name) ?? []), dir])
  }
  // 解析通过就生成订阅文件 —— `_` 前缀行程也生成（本地 dev 可订阅试用）；`_` 目录不进任何构建产物，线上不会多出东西
  writeDataFile(DATA, join(dir, CALENDAR_FILE), toIcs(trip))
  manifest.push({ id: dir, visibility: trip.visibility })
}

/** 完整站送出去的那份文本（不带信息库）再解析，要与带着信息库读到的行程深相等（undefined 字段不算差别） */
function servedRoundtrips(dir: string, trip: Trip): boolean {
  const again = parse(servedPlan(DATA, dir) ?? '').trip
  const plain = (t: Trip): unknown => JSON.parse(JSON.stringify(t))
  return again !== null && isDeepStrictEqual(plain(again), plain(trip))
}

/**
 * geometry.json 的体检行 —— 方案 B（polyline 存旁路文件）主要风险的对冲。
 *
 * 派生文件会与 plan.md 脱节，而脱节的表现是「地图默默画回直线」，无声无息。
 * 这一行把它变得可见。**失效不算错误、不影响退出码**：回退本来就是设计内的行为，
 * 这里只是告诉你有多少段没走真路、该不该重跑 enrich。
 */
function geometryHealth(dir: string, trip: Trip): void {
  const raw = readGeometry(DATA, dir)
  if (raw === undefined) return // 没跑过 enrich 的行程就是没有，不是问题
  if (raw === null) {
    console.log(`  ${yellow('⚠')} ${dim('geometry.json 不是合法 JSON，整份忽略 —— 全部回退直线')}`)
    return
  }

  // mergeGeometry 会就地写 trip，这里只要计数；trip 在这个循环之后就不再用了
  const r = mergeGeometry(trip, raw)
  if (!r) {
    console.log(`  ${yellow('⚠')} ${dim('geometry.json 版本或结构不认识，整份忽略 —— 全部回退直线')}`)
    return
  }
  const bad = [
    r.stale > 0 ? `${r.stale} 条坐标对不上` : '',
    r.broken > 0 ? `${r.broken} 条解不开` : '',
    r.orphan > 0 ? `${r.orphan} 条无人认领` : '',
  ].filter(Boolean)
  const tail = bad.length > 0 ? yellow(`（${bad.join(' · ')}，均回退直线，跑 pnpm enrich ${dir} 重算）`) : ''
  console.log(`  ${dim(`路线 ${r.used}/${r.needed} 有效`)} ${tail}`)
}

// 个人信息库 profile.md：有就校验，写坏了照样以失败退出（能读的住址行程照常用上）；没有不算错，放错了算错
const misplaced = profileProblem(DATA)
if (misplaced) {
  console.error(red(`✗ ${misplaced}`))
  failed++
}
const profileFile = readProfile(DATA)
if (profileFile) {
  const { profile, diagnostics } = profileFile
  if (diagnostics.length > 0) console.log(formatDiagnostics(PROFILE_FILE, diagnostics))
  if (!profile || diagnostics.some((d) => d.severity === 'error')) {
    console.error(red(`✗ ${PROFILE_FILE} 有错`))
    failed++
  } else {
    console.log(`${green('✓')} ${bold(PROFILE_FILE)} ${dim(`${profile.places.length} 条住址`)}`)
  }
}
for (const [name, trips] of unlocated) {
  console.log(`${yellow('⚠')} 信息库住址「${name}」还没有坐标（${trips.join('、')} 用到它）${dim(' —— 写好 address 后跑 pnpm enrich --profile')}`)
}

// space.md 与 plan.md 同一待遇：有就校验，写坏了 CI 拦下；没有不算错
const spaceFile = readSpace(DATA)
if (spaceFile) {
  const { space, diagnostics } = spaceFile
  if (diagnostics.length > 0) console.log(formatDiagnostics(SPACE_FILE, diagnostics))
  if (!space) {
    console.error(red('✗ space.md 解析失败'))
    failed++
  } else {
    // 名片引用的本地文件（头像、打赏二维码）：找不到、放在行程目录里都不行（规则见 spaceAssetProblems）；
    // 绝对 URL 不在名单里 —— 远程头像是作者自己的选择，这里管不到也不该管
    const problems = spaceAssetProblems(DATA, space)
    if (problems.length > 0) {
      for (const p of problems) console.error(red(`✗ space.md 引用的文件${p}`))
      failed++
    } else {
      console.log(`${green('✓')} ${bold(SPACE_FILE)} ${dim(`${space.name}${space.handle ? ` @${space.handle}` : ''} · ${space.links.length} 个链接 · ${space.tips.length} 个打赏入口`)}`)
    }
  }
}

// 全量跑的时候顺手把 manifest 对齐 —— 新增行程 = 建目录 + 跑一次 check
if (!only && failed === 0) {
  const doc = writeManifest(DATA, manifest)
  console.log(dim(`\nmanifest.json ← [${doc.trips.map((t) => `${t.id}${t.visibility === 'public' ? ' (public)' : ''}`).join(', ')}]`))
}

process.exit(failed > 0 ? 1 : 0)
