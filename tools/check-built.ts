#!/usr/bin/env tsx
/**
 * 构建产物体检 —— 验「打包出来的网站，地图到底能不能画」。
 *
 *   pnpm check:built                        完整版：构建到 apps/web/dist-check 再验
 *   pnpm check:built --public               公开版：抹除后的数据 + VITE_PUBLIC=1，同样构建到 dist-check
 *   pnpm check:built --base=/<repo>/        挂在哪个子路径下（缺省 /just-j-journey/，CI 传与部署同一个表达式）
 *   pnpm check:built --public --dir=apps/web/dist-public   不构建，直接验已经构建好的那份 —— CI 验的就是要上传的产物
 *   pnpm check:built --require-browser      浏览器层跑不起来就算失败（CI 用：跳过不是通过）
 *
 * 为什么必须对产物验：dev 直接从 node_modules 加载 maplibre（worker 就躺在旁边），
 * `vite preview` 又有 SPA 回退（缺失文件回 200 + index.html）—— 两处都照不出
 * 「worker 没进包」这一类失败，而它真实发生过：线上地图只剩 pin、没有底图，
 * 瘫了 8 天才被人肉发现。这个脚本把那次的教训固化成关口。
 *
 * 两层检查：
 *   1. 结构层（离线、必跑）：worker 产物存在；它的相对 import 全部落在 dist 里
 *      （`?url` 只拷单文件、依赖缺失的那层坑就在这里现形）；主 chunk 里真的
 *      引用了它（`setWorkerUrl` 的接线没断）。
 *   2. 浏览器层：无回退静态服务器（模拟 GitHub Pages）挂上产物，
 *      无头 Chromium 打开地图页，断言 web worker 真的起了、瓦片请求真的发生。
 *      找不到 Chromium / playwright-core 时**明确报跳过**，结论写「未验证」而不是「正常」；带 --require-browser 时算失败。
 * 公开版另验数据：产物里只有 public 行程，每份 plan.md 都是抹过的（publicDataProblems）。
 *
 * 浏览器层的依赖故意不进 package.json（仓库约定：Playwright 只做临时脚本）：
 *   - Chromium：自动在 ~/.cache/ms-playwright 里找，或 JJJ_CHROMIUM=<可执行文件> 指定
 *   - playwright-core：就近 import，或 JJJ_PLAYWRIGHT=<包目录> 指定
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { TOOL_ROOT, WEB_BUILD_DIRS, dataDir, insideDir, mimeOf, readManifestIds, readTrip, strayDirs, tripDirs } from '@jjj/datadir'
import { PLAN_FILE, isFixtureId, publicPlan } from '@jjj/tripmd'
import { viteBuild } from './lib/build.ts'
import { headlessChromium } from './lib/chrome.ts'
import { die, dim, green, parseArgs, red, yellow } from './lib/cli.ts'
import { STAGE_DIR, stagePublic } from './lib/stage-public.ts'

const args = parseArgs({ flags: ['--public', '--require-browser'], options: ['--base', '--dir'] })
const isPublic = args.flag('--public')
/** 挂在子路径下 —— 检查的就是这个 CI 形态（worker 那两层坑只在子路径下现形） */
const BASE = args.opt('--base') ?? '/just-j-journey/'
/** 给了 --dir 就验那份现成的产物；否则构建到独立目录，不覆盖手动 `pnpm build` 的 dist */
const given = args.opt('--dir')
const OUT = given ? resolve(TOOL_ROOT, given) : join(TOOL_ROOT, 'apps/web', WEB_BUILD_DIRS.check)

const fails: string[] = []
const ok = (msg: string) => console.log(`${green('✓')} ${msg}`)
const bad = (msg: string) => {
  console.error(`${red('✗')} ${msg}`)
  fails.push(msg)
}

// ── 构建（与 CI 同一形态：子路径 base）─────────────────────────
// 公开版走的是同一份 SPA，只是数据换成抹除后的暂存目录、打开公开开关 ——
// base 路径变了就得把 worker 那两层历史坑重放一遍，所以两种产物都要过这个关口
if (given) {
  if (!existsSync(OUT)) die(`--dir 指向的产物不存在：${OUT}`)
  console.log(dim(`验现成的产物 ${OUT}（base ${BASE}）`))
} else {
  if (isPublic) {
    console.log(dim('公开版：先生成抹除后的暂存数据目录'))
    try {
      stagePublic(dataDir(), STAGE_DIR)
    } catch (e) {
      die(e instanceof Error ? e.message : String(e))
    }
  }
  console.log(dim(`vite build --base=${BASE} → apps/web/${WEB_BUILD_DIRS.check}${isPublic ? '（公开版）' : ''}`))
  viteBuild({ outDir: WEB_BUILD_DIRS.check, base: BASE, publicData: isPublic ? STAGE_DIR : undefined, quiet: true })
}

// ── 结构层 ──────────────────────────────────────────────────────
const assetsDir = join(OUT, 'assets')
const assets = readdirSync(assetsDir)

const worker = assets.find((f) => /^maplibre-gl-worker-.*\.m?js$/.test(f))
if (worker) ok(`worker 产物存在：assets/${worker}`)
else bad('dist 里没有 maplibre-gl-worker-*.js —— 瓦片解析器根本没进包，地图必然只剩 pin')

if (worker) {
  // ?url 单拷文件的坑：worker 自己 import "./maplibre-gl-shared.mjs"，依赖没进包时
  // worker 能起动却死在 import 上 —— 症状和 404 一模一样。逐条解析它的相对引用。
  const src = readFileSync(join(assetsDir, worker), 'utf8')
  const refs = [...src.matchAll(/(?:from\s*|import\s*\(?\s*)"(\.\/[^"]+)"/g)].map((m) => m[1]!)
  const missing = refs.filter((r) => !existsSync(join(assetsDir, r)))
  if (missing.length === 0) ok(`worker 的相对引用全部在包里（${refs.length} 条）`)
  else bad(`worker 引用了不在包里的文件：${missing.join(', ')} —— 它会在 import 上悄悄死掉`)

  // setWorkerUrl 的接线：某个主 chunk 必须以字符串持有 worker 的文件名
  const wired = assets.some((f) => f !== worker && f.endsWith('.js') && readFileSync(join(assetsDir, f), 'utf8').includes(worker))
  if (wired) ok('主 chunk 引用了 worker 的地址（setWorkerUrl 接线完好）')
  else bad('没有任何 chunk 引用 worker 文件名 —— setWorkerUrl 的接线断了，maplibre 会退回运行时拼地址')
}

// 404.html 必须在产物根目录：Cloudflare Pages 看不到它就把站当单页应用，找不到的文件回 index.html + 200 ——
// 这个脚本模拟的「缺文件就 404」在线上就不成立了，行程不存在也会显示成解析错误
if (existsSync(join(OUT, '404.html'))) ok('产物根目录有 404.html（Cloudflare 不会把缺失文件回退成首页）')
else bad('产物根目录没有 404.html —— Cloudflare Pages 会把任何缺失的文件回成 index.html + 200')

// 公开版的数据：订阅日历是作者自己用的，不该带进产物；行程必须是 build:public 抹过的那几份
if (isPublic) {
  const hasIcs = readdirSync(join(OUT, 'data'), { recursive: true }).some((f) => String(f).endsWith('.ics'))
  if (hasIcs) bad('公开版产物里有 calendar.ics —— 订阅是作者自己用的，不该发出去')
  else ok('公开版产物里没有 calendar.ics')
  const problems = publicDataProblems(join(OUT, 'data'))
  if (problems.length > 0) for (const p of problems) bad(p)
  else ok('公开版产物里的行程都是 public、都抹过')
}

// ── 浏览器层（可选）────────────────────────────────────────────
const chromium = headlessChromium()
const pw = await loadPlaywright()

const skipped = !chromium || !pw
if (skipped) {
  const why = `${chromium ? '' : '找不到 Chromium；'}${pw ? '' : '找不到 playwright-core；'}npx playwright install chromium 后用 JJJ_CHROMIUM / JJJ_PLAYWRIGHT 指定`
  if (args.flag('--require-browser')) bad(`浏览器层跑不起来（${why}）`)
  else console.log(yellow('⚠ 浏览器层跳过') + dim(`（${why}）`))
} else {
  await browserPass(pw, chromium)
}

// 跳过不是通过：结构层过了只说明产物的形状对，worker 起没起来、瓦片画没画要浏览器层才知道
if (fails.length > 0) console.log(red(`\n✗ ${fails.length} 项没过`))
else if (skipped) console.log(yellow('\n⚠ 结构层通过，浏览器层未验证 —— 地图能不能画还不知道'))
else console.log(green('\n✓ 构建产物里的地图正常'))
process.exit(fails.length ? 1 : 0)

// ── 细节 ────────────────────────────────────────────────────────

/**
 * 公开版产物的数据目录有没有不该在的东西：manifest 之外的行程目录、不是 public 的行程、没抹过的 plan.md。
 * 「抹过」按不动点认 —— publicPlan 对已经公开的行程不再改动一个字节，再过一遍还变，说明它是原文
 * （直接拿 VITE_PUBLIC=1 跑 vite build、或者产物目录拷错，都会走到这里）
 */
function publicDataProblems(data: string): string[] {
  const listed = new Set(readManifestIds(data))
  const dirs = [...tripDirs(data), ...strayDirs(data).map((s) => s.dir)]
  return dirs.flatMap((id): string[] => {
    if (isFixtureId(id) || !listed.has(id)) return [`公开版产物里有 manifest 之外的行程目录 data/${id} —— 知道地址就能打开`]
    const read = readTrip(data, id)
    if (!read?.trip) return [`公开版产物里的 data/${id}/${PLAN_FILE} 解析不了`]
    if (read.trip.visibility !== 'public') return [`公开版产物里的 ${id} 不是 visibility: public`]
    const raw = readFileSync(join(data, id, PLAN_FILE), 'utf8')
    if (publicPlan(read.trip).md !== raw) return [`公开版产物里的 data/${id}/${PLAN_FILE} 没抹过（再过一遍抹除规则还会变）`]
    return []
  })
}

/**
 * 模拟静态托管：直出、缺文件就 404 —— **绝不**回退 index.html。只听本机，路径按真实位置限制在产物目录里：
 * 浏览器层跑的时候，`/<base>/..%2F..%2F.env` 不能把仓库根的 .env 发给局域网
 */
function serve(): Promise<{ port: number; close: () => void }> {
  // 数据文件的类型与 dev 服务器同一张表（mimeOf），这里只多出构建产物自己的几种
  const BUILD_MIME: Record<string, string> = {
    '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2',
  }
  const server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0]!
    if (!path.startsWith(BASE)) { res.writeHead(404).end(); return }
    let rel: string
    try {
      rel = decodeURIComponent(path.slice(BASE.length)) + (path.endsWith('/') ? 'index.html' : '')
    } catch {
      res.writeHead(400).end(); return
    }
    const file = insideDir(OUT, rel)
    if (!file || !statSync(file, { throwIfNoEntry: false })?.isFile()) { res.writeHead(404).end(); return }
    res.writeHead(200, { 'content-type': BUILD_MIME[extname(file)] ?? mimeOf(file) })
    res.end(readFileSync(file))
  })
  return new Promise((r) => {
    server.listen(0, '127.0.0.1', () => r({
      port: (server.address() as { port: number }).port,
      close: () => server.close(),
    }))
  })
}

async function browserPass(pw: { chromium: { launch: (o: object) => Promise<Browser> } }, exe: string): Promise<void> {
  // 产物里第一份入册行程 —— 公开版与完整版的清单不同，不能写死某个 id
  const tripId = readManifestIds(join(OUT, 'data'))[0]
  if (!tripId) {
    bad('产物 manifest 里没有任何行程，浏览器层无从验起')
    return
  }
  const { port, close } = await serve()
  const browser = await pw.chromium.launch({ executablePath: exe })
  try {
    const page = await browser.newPage()
    const notFound: string[] = []
    page.on('response', (r) => {
      if (r.status() >= 400) notFound.push(`${r.status()} ${r.url()}`)
    })
    // 瓦片是 worker 去取的：页面自己的 performance 里看不到（那里只有瓦片集描述与字体，曾被当成瓦片数），
    // Playwright 的请求事件连 worker 发的也算。只数 …/z/x/y.pbf —— 字体也是 .pbf（…/fonts/<字体>/0-255.pbf）
    let tiles = 0
    page.on('request', (r) => {
      if (/\/\d+\/\d+\/\d+\.pbf(\?|$)/.test(r.url())) tiles++
    })
    await page.goto(`http://127.0.0.1:${port}${BASE}#/trip/${tripId}/map`, { waitUntil: 'load' })

    // 条件等待而不是赌一个固定秒数：瓦片来自公网，快慢不由我们定。
    // 最多等 25 秒，两个条件都到齐就提前收工。
    for (let waited = 0; waited < 25_000; waited += 500) {
      if (page.workers().length > 0 && tiles > 0) break
      await page.waitForTimeout(500)
    }

    if (page.workers().length > 0) ok(`浏览器里起了 ${page.workers().length} 个 web worker`)
    else bad('浏览器里一个 web worker 都没起来 —— 瓦片不会解析')

    if (tiles > 0) ok(`请求到了 ${tiles} 块瓦片`)
    else bad('一块瓦片都没请求 —— worker 没在干活（或断网；离线机器请忽略浏览器层）')

    const workerMiss = notFound.filter((u) => u.includes('maplibre-gl-worker'))
    if (workerMiss.length === 0) ok('没有对 worker 的失败请求')
    else bad(`worker 请求失败：${workerMiss.join('; ')}`)
  } finally {
    await browser.close()
    close()
  }
}

interface Browser {
  newPage(): Promise<{
    on(ev: 'request', fn: (r: { url(): string }) => void): void
    on(ev: 'response', fn: (r: { status(): number; url(): string }) => void): void
    goto(url: string, o: object): Promise<unknown>
    waitForTimeout(ms: number): Promise<void>
    workers(): unknown[]
  }>
  close(): Promise<void>
}

async function loadPlaywright(): Promise<{ chromium: { launch: (o: object) => Promise<Browser> } } | null> {
  const env = process.env['JJJ_PLAYWRIGHT']
  if (env) {
    try {
      return await import(pathToFileURL(join(env, 'index.mjs')).href)
    } catch {
      console.log(yellow(`⚠ JJJ_PLAYWRIGHT=${env} 指向的 playwright-core 加载失败`))
    }
  }
  try {
    // 经变量 import：playwright-core 有意不在依赖里（仓库约定），
    // 字面量写法会让 typecheck 在没装它的机器上失败
    const optional = 'playwright-core'
    return await import(optional)
  } catch {
    return null
  }
}
