import { copyFileSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  GEOMETRY_FILE,
  MANIFEST_FILE,
  PLAN_FILE,
  PROFILE_FILE,
  SPACE_FILE,
  buildManifest,
  isFixtureId,
  isTripId,
  manifestIds,
  parse,
  parseProfile,
  parseSpace,
  planLabel,
  serialize,
  spaceAssets,
  type Manifest,
  type ManifestEntry,
  type ParseResult,
  type ProfileParseResult,
  type SpaceParseResult,
} from '@jjj/tripmd'
import { DATA_DIR_ENV, envValue } from './env.ts'

// 对外只给这几个：环境变量的名字与读法（DATA_DIR_ENV 只在这个文件里用，数据目录一律经 dataDir() 取）
export { CALENDAR_TOKEN_ENV, DEV_HOST_ENV, envValue, isPublicBuild, publicBuildEnv, PUBLIC_DEV_ENV } from './env.ts'

/**
 * 数据目录 —— 代码与数据的分界线，**以文件形态**看它的唯一一处。布局（文件叫什么）在 @jjj/tripmd 的 layout.ts。
 *
 * 谁用：tools/ 下的 CLI、build:public 的暂存、apps/web 的 vite 插件。浏览器代码不 import 它（有 node:fs，
 * tools/arch/boundary.test.ts 守着这条）。`@jjj/tripmd` 负责文本 ↔ Trip；这里只负责文件 ↔ 文本。
 *
 * 一条边界贯穿所有函数：**真实位置在数据目录之外的东西，既不列出、也不读、也不拷、也不写**。
 * 目录里放一个指向外面的符号链接，字面上在里面、实际上不在 —— dev 服务器、构建、CLI 都按同一个 insideDir 判。
 */

/**
 * 工具仓库根目录。从本文件位置往上数三层 —— 依赖 pnpm 的 workspace 链接是**符号链接**、
 * Node 解析到真实路径这一事实；换成 hoisted / npm 那种拷贝式布局，这里会指到 node_modules 里面去。
 * 仓库钉了 pnpm，不会发生
 */
export const TOOL_ROOT = resolve(fileURLToPath(new URL('../../../', import.meta.url)))

/** 缺省数据目录：工具仓库自带的 apps/web/public/data（示范数据） */
export const DEFAULT_DATA_DIR = resolve(TOOL_ROOT, 'apps/web/public/data')

/**
 * apps/web 下构建出来的目录（都在 .gitignore 里）：完整版、公开版、地图检查各自的产物，公开版的暂存数据。
 * 工具往这里写；dev 服务器一律不发 —— vite 会把整个 apps/web 当静态文件发出去，过期的产物里有没抹的原文和日历钥匙
 */
export const WEB_BUILD_DIRS = { full: 'dist', public: 'dist-public', check: 'dist-check', stage: '.public-data' } as const

/**
 * 当前数据目录：JJJ_DATA_DIR 指到别处（数据仓库的 trips/），否则缺省。
 * **相对路径按工具仓库根目录解析，不按当前目录**：同一个变量会被好几个进程读到 ——
 * CLI 在仓库根跑，而 `pnpm build` / `dev` / `look` 起的 vite 在 apps/web 里跑。按当前目录解析时，
 * 文档里的 `JJJ_DATA_DIR=../just-j-journey-personal-space/trips` 对 CLI 是对的，对 vite 却指到
 * apps/ 下一个不存在的目录：构建报错、dev 默默显示示范数据。绝对路径（CI 里用的）不受影响
 */
export function dataDir(): string {
  const env = envValue(DATA_DIR_ENV)
  return env ? resolve(TOOL_ROOT, env) : DEFAULT_DATA_DIR
}

/** 是不是工具仓库自带的那份数据目录：按真实路径比，符号链接、结尾斜杠、相对写法都不影响 */
export function isDefaultDataDir(root: string): boolean {
  return realOfNearest(resolve(root)) === realOfNearest(DEFAULT_DATA_DIR)
}

/** 数据目录不存在或不是目录：抛可读的错 —— JJJ_DATA_DIR 指错是最常见的原因，别让调用方拿到 ENOENT 的原始堆栈 */
export function assertDataDir(root: string): void {
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`数据目录不存在或不是目录：${root}（JJJ_DATA_DIR 指错了？）`)
  }
}

/**
 * 行程目录：名字是合法的行程 id、里面有 plan.md、真实位置在数据目录内，按名排序。
 * `_` 前缀的示范目录也在 —— 入不入册由 buildManifest 决定。
 * 没有 plan.md 的子目录（名片的图片文件夹之类）不是行程，安静跳过；看上去是行程却进不了清单的见 strayDirs
 */
export function tripDirs(root: string): string[] {
  return subdirs(root).filter((d) => isTripId(d) && planFile(root, d) !== null)
}

/**
 * 看上去是一份行程、却进不了任何清单的目录，连同原因 —— data:check 要大声报出来，不能让一份行程悄悄消失：
 * 名字不是合法 id（`tokyo.2027`、中文名）、PLAN.md 大小写不对（macOS 上读得到、Linux 的 CI 上读不到）、
 * plan.md 不是数据目录里的普通文件、整个目录是指向外面的链接
 */
export function strayDirs(root: string): { dir: string; why: string }[] {
  assertDataDir(root)
  return readdirSync(root)
    .filter((d) => !d.startsWith('.') && isDir(join(root, d)))
    .sort()
    .flatMap((d) => {
      const why = strayReason(root, d)
      return why ? [{ dir: d, why }] : []
    })
}

/** 一个子目录为什么进不了清单；不像行程（没有任何写法的 plan.md）或者就是正常的行程，返回 null */
function strayReason(root: string, d: string): string | null {
  const names = readdirSync(join(root, d))
  const variant = names.find((n) => n !== PLAN_FILE && n.toLowerCase() === PLAN_FILE)
  if (!names.includes(PLAN_FILE) && !variant) return null
  if (insideDir(root, d) === null) return '目录是指向数据目录外面的链接'
  if (!names.includes(PLAN_FILE)) return `里面的 ${variant} 大小写不对，文件名必须是 ${PLAN_FILE}（Linux 上大小写不同就是两个文件）`
  if (planFile(root, d) === null) return `${PLAN_FILE} 不是数据目录里的普通文件（指向外面的链接，或是个目录）`
  if (!isTripId(d)) return '目录名不是合法的行程 id（只能有字母、数字、_ 和 -）'
  return null
}

function subdirs(root: string): string[] {
  assertDataDir(root)
  return readdirSync(root)
    .filter((d) => !d.startsWith('.') && insideDir(root, d) !== null && isDir(join(root, d)))
    .sort()
}

interface TripFile extends ParseResult {
  /** 诊断里指名用：`<id>/plan.md` */
  label: string
}

/**
 * 一份行程的 plan.md 在磁盘上的真实位置：存在、是普通文件、真实路径落在数据目录里、文件名大小写一字不差，否则 null。
 * 读（readTrip）和写（dev 服务器的开关端点、enrich）都从这里拿路径 —— id 来自 URL 时，这就是它的边界检查。
 * 大小写按目录里的真名比：macOS 上 PLAN.md 也能按 plan.md 打开，Linux 的 CI 上却打不开，两边得是一个结果
 */
export function planFile(root: string, id: string): string | null {
  return exactFile(root, join(id, PLAN_FILE))
}

/** 存在、是普通文件、真实路径在数据目录里、文件名大小写与目录里的真名一字不差 —— 否则 null */
function exactFile(root: string, rel: string): string | null {
  const file = insideDir(root, rel)
  return file && isFile(file) && readdirSync(dirname(file)).includes(basename(file)) ? file : null
}

/**
 * 读并解析一份行程；plan.md 不存在、不是普通文件、或实际落在数据目录外面，返回 null —— 是不是错误由调用方定：
 * data:check 算错，公开版 404。frontmatter 的 id 必须等于目录名，否则当解析失败处理（见 checkTripId）
 */
export function readTrip(root: string, id: string): TripFile | null {
  return readTripText(root, id)?.read ?? null
}

/**
 * 行程原文与解析结果。解析带上数据目录根的个人信息库（profile.md）：行程按名字引用的住址（`home: 家`）在这里补全 ——
 * data:check、公开版、演示刷新、enrich、dev 服务器都经 readTrip 读行程，补全只发生在这一处
 */
function readTripText(root: string, id: string): { text: string; read: TripFile } | null {
  const file = planFile(root, id)
  if (!file) return null
  const text = readFileSync(file, 'utf8')
  const parsed = parse(text, { profile: readProfile(root)?.profile ?? null })
  return { text, read: { ...checkTripId(parsed, id, text), label: planLabel(id) } }
}

/**
 * 完整站上送出去的 plan.md：用到了信息库的行程送补全后的规范文本（名字带城市、精确坐标，门牌不在里面）——
 * 浏览器只解析一份自足的 plan.md，它拿不到也不该拿到 profile.md。没用到信息库、或者解析不过的，送原文（逐字节不变）；
 * 没有这份行程返回 null。完整版 dev 与完整版构建同一份（dataRoute、copyDataTree）
 */
export function servedPlan(root: string, id: string): string | null {
  const got = readTripText(root, id)
  if (!got) return null
  const { trip, fromProfile } = got.read
  return trip && fromProfile.size > 0 ? serialize(trip) : got.text
}

/**
 * 行程 id = 目录名。首页按目录名列出行程、按 frontmatter 的 id 拼链接与收藏键，两者不一致时
 * 链接、开关、收藏全都落空 —— 所以不一致就是错误，与解析失败同一待遇（trip 为 null），哪里读到都一样响
 */
function checkTripId(r: ParseResult, id: string, text: string): ParseResult {
  if (!r.trip || r.trip.id === id) return r
  const line = text.split('\n').findIndex((l) => /^id\s*:/.test(l)) + 1 || 1
  return {
    ...r,
    trip: null,
    diagnostics: [
      ...r.diagnostics,
      {
        severity: 'error',
        line,
        message: `frontmatter 的 id「${r.trip.id}」与目录名「${id}」不一致`,
        hint: `行程 id 就是目录名：把 id 改成 ${id}，或者把目录改名`,
      },
    ],
  }
}

/**
 * 一份行程旁边的路网缓存。三种结果，调用方各取所需：
 *   undefined —— 没有这个文件（还没跑过 enrich，常态）
 *   null      —— 有文件但不是 JSON（mergeGeometry / filterGeometry 会把它当「整份不可用」）
 *   其余      —— 解析出来的 JSON，认不认得交给 @jjj/tripmd 的 geometry 规则
 */
export function readGeometry(root: string, id: string): unknown {
  const text = readDataFile(root, join(id, GEOMETRY_FILE))
  if (text === null) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** 数据目录根下的 space.md，解析后给出；没有这个文件返回 null（没写名片是常态，不是错） */
export function readSpace(root: string): SpaceParseResult | null {
  const text = readDataFile(root, SPACE_FILE)
  return text === null ? null : parseSpace(text)
}

/**
 * 数据目录根下的个人信息库 profile.md，解析后给出；没有这个文件返回 null（没写是常态：行程内联的家照常可用）。
 * 它只给本人与做行程的 agent：永不进任何产物或应答（isProfilePath）
 */
export function readProfile(root: string): ProfileParseResult | null {
  const file = exactFile(root, PROFILE_FILE)
  return file === null ? null : parseProfile(readFileSync(file, 'utf8'))
}

/**
 * 信息库放错了：数据目录根里有个名字只差大小写的（`Profile.md`），或者 profile.md 读不到（指到数据目录外面、断掉的链接、是个目录）。
 * readProfile 对这两种一律当作没有 —— 与 planFile 同一口径，macOS 与 Linux 的 CI 一个结果；data:check 拿这句话报错，
 * 否则作者只看到行程里的「家」未声明，看不出原因。放对了、或者根本没有信息库 → null
 */
export function profileProblem(root: string): string | null {
  if (exactFile(root, PROFILE_FILE)) return null
  const name = readdirSync(root).find((n) => n.toLowerCase() === PROFILE_FILE)
  if (name === undefined) return null
  if (name !== PROFILE_FILE) return `「${name}」的文件名要全小写 ${PROFILE_FILE} —— 大小写不对时 macOS 上读得到、Linux（CI）上读不到，现在一律当它不存在`
  return `${PROFILE_FILE} 读不到：它指到数据目录外面、是断掉的链接或者是个目录 —— 个人信息库要是数据目录里的普通文件，现在当它不存在`
}

/**
 * 这个相对路径是不是个人信息库：名字（不分大小写 —— macOS 上 PROFILE.md 打开的就是它）或者真实位置（指向它的符号链接）。
 * 完整版 dev 答 404、构建不拷，都按这一个判断
 */
export function isProfilePath(root: string, rel: string): boolean {
  if (rel.toLowerCase() === PROFILE_FILE) return true
  const real = insideDir(root, rel)
  const profile = insideDir(root, PROFILE_FILE)
  return real !== null && profile !== null && isFile(profile) && real.toLowerCase() === profile.toLowerCase()
}

/** manifest.json 里的 id（容忍旧形状、坏 JSON、缺文件 —— 一律空数组，浏览器那头同一口径） */
export function readManifestIds(root: string): string[] {
  const text = readDataFile(root, MANIFEST_FILE)
  if (text === null) return []
  try {
    return manifestIds(JSON.parse(text))
  } catch {
    return []
  }
}

/** 扫目录现算清单：能解析的行程与它的 visibility。dev 首页、`pnpm look` 都从这里拿，不读可能过期的 manifest.json */
export function scanEntries(root: string): ManifestEntry[] {
  return tripDirs(root).flatMap((id) => {
    const trip = readTrip(root, id)?.trip
    return trip ? [{ id, visibility: trip.visibility }] : []
  })
}

/** 写 manifest.json，返回写进去的内容：入册规则（`_` 不入册）在 buildManifest */
export function writeManifest(root: string, entries: readonly ManifestEntry[]): Manifest {
  const doc = buildManifest(entries)
  writeDataFile(root, MANIFEST_FILE, JSON.stringify(doc, null, 2) + '\n')
  return doc
}

/** 数据目录里有没有这个文件（真实位置在目录内的普通文件）—— 名片引用的头像、二维码要靠它核对 */
export function hasDataFile(root: string, rel: string): boolean {
  const file = insideDir(root, rel)
  return file !== null && isFile(file)
}

/**
 * build:public 暂存目录的标记。公开构建（VITE_PUBLIC=1）只认带着它的数据目录：
 * 直接拿 VITE_PUBLIC=1 跑 vite build，数据目录就是原文，产物里会是没抹过的行程。
 * 点开头 —— copyDataTree 不拷，不进产物
 */
const PUBLIC_STAGE_MARK = '.jjj-public-stage'

export function markPublicStage(dir: string): void {
  writeFileSync(join(dir, PUBLIC_STAGE_MARK), '由 build:public 生成：公开构建只认带着这个文件的数据目录\n')
}

export function assertPublicStage(dir: string): void {
  if (!isFile(join(dir, PUBLIC_STAGE_MARK))) {
    throw new Error(`公开版构建的数据目录 ${dir} 不是 build:public 暂存的那份 —— 原样拷进产物就是没抹过的行程。公开版用 pnpm build:public 构建`)
  }
}

/** 名片引用的本地文件（头像、打赏二维码）各自的问题（spaceAssetProblem），data:check 报错、公开版暂存拒绝，两边同一份 */
export function spaceAssetProblems(root: string, space: NonNullable<SpaceParseResult['space']>): string[] {
  return spaceAssets(space).flatMap((f) => spaceAssetProblem(root, f) ?? [])
}

/**
 * 名片引用的一个本地文件为什么不能发出去；null = 能发（公开版 dev 按它放行）。名片原样进公开版：
 * 暂存按**写的路径**拷（它决定公开 URL），内容来自**真实位置**（符号链接指到的地方）—— 两样都要判：
 * - 写的路径或真实位置落在行程目录里（有 plan.md 的目录，示范的与名字不合法的也算）：私密行程目录里的文件一旦随它拷出去，
 *   那份行程的目录名（行程 id）也跟着公开了；名字像图片、实际是某份 plan.md 的链接，原文也跟着出去
 * - 找不到：线上是一张裂图
 * - 是个人信息库：它永远不上线
 */
export function spaceAssetProblem(root: string, f: string): string | null {
  const real = insideDir(root, f)
  if (real === null) return `「${f}」在数据目录里找不到`
  for (const [top, ...rest] of [f.split('/'), relative(realpathSync(root), real).split(sep)]) {
    if (rest.length > 0 && planFile(root, top!) !== null) return `「${f}」在行程目录「${top}」里 —— 名片的图片放在数据目录根或单独的文件夹（如 tips/）`
  }
  if (!isFile(real)) return `「${f}」在数据目录里找不到`
  if (isProfilePath(root, f)) return `「${f}」是个人信息库（${PROFILE_FILE}）—— 它永远不上线，名片只引用图片`
  return null
}

/** 数据目录里一个文件的文本；不存在、不是普通文件、或真实位置在目录外，返回 null */
function readDataFile(root: string, rel: string): string | null {
  const file = insideDir(root, rel)
  return file && isFile(file) ? readFileSync(file, 'utf8') : null
}

/**
 * 往数据目录里写一个文件：先写临时文件再改名 —— plan.md 是唯一的真相，进程半路被打断也不能留下半截。
 * 目标的真实位置必须在目录内（目录里指向外面的链接写不出去）；改名替换的是目录项本身，不会顺着链接写到外面
 */
export function writeDataFile(root: string, rel: string, text: string): string {
  const file = insideDir(root, rel)
  if (!file) throw new Error(`拒绝写到数据目录外面：${rel}`)
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  try {
    writeFileSync(tmp, text)
    renameSync(tmp, file)
  } catch (e) {
    rmSync(tmp, { force: true }) // 写坏了不留半截临时文件在数据仓库里
    throw e
  }
  return file
}

/** 把数据目录里的一个文件拷到 dest；不存在或在目录外就不拷，返回是否拷了 */
export function copyDataFile(root: string, rel: string, dest: string): boolean {
  const file = insideDir(root, rel)
  if (!file || !isFile(file)) return false
  mkdirSync(dirname(dest), { recursive: true })
  copyFileSync(file, dest)
  return true
}

/**
 * 构建时把数据目录整份拷进产物。不拷的：任何一段以 `.` 开头的（.git / .env / .DS_Store 及其下一切）、
 * 顶层 `_` 开头的示范目录（它们只给 dev 用）、真实位置在数据目录外面的（指出去的符号链接）、
 * 个人信息库 profile.md（isProfilePath：名字或真实位置）。
 * 点开头与示范目录按名字**和**真实位置各判一次：名字正常、指向 .git 的链接同样不拷。
 * 指向目录内的符号链接拷的是它指向的内容；同一个真实目录只走一次，链接成环也不会转圈。
 * 行程的 plan.md 拷的是送出去的那一份（servedPlan）：用到信息库的是补全版
 */
export function copyDataTree(root: string, out: string): void {
  const realRoot = realpathSync(root)
  const hidden = (path: string): boolean => {
    const segs = path.split(sep)
    return segs.some((s) => s.startsWith('.')) || isFixtureId(segs[0] ?? '') || isProfilePath(root, path)
  }
  const seen = new Set<string>()
  const walk = (rel: string): void => {
    const real = insideDir(root, rel)
    if (!real || seen.has(real)) return
    seen.add(real)
    for (const name of readdirSync(real)) {
      const child = rel === '' ? name : join(rel, name)
      if (hidden(child)) continue
      const childReal = insideDir(root, child)
      if (!childReal || hidden(relative(realRoot, childReal))) continue
      if (isDir(childReal)) walk(child)
      else if (isFile(childReal)) {
        mkdirSync(dirname(join(out, child)), { recursive: true })
        copyFileSync(childReal, join(out, child))
      }
    }
  }
  walk('')
  for (const id of tripDirs(root)) {
    const dest = join(out, id, PLAN_FILE)
    const served = servedPlan(root, id)
    if (served !== null && isFile(dest) && readFileSync(dest, 'utf8') !== served) writeFileSync(dest, served)
  }
}

/**
 * 把相对路径落到目录里的真实路径；落在目录之外返回 null。存在的路径按**真实路径**比 —— 目录里一个
 * 指向外面的符号链接，字面上在里面、实际上不在。不存在的路径取它最近一个存在的祖先的真实路径再接上剩下的部分：
 * 指向外面的目录链接下面的新文件同样算外面（写路径靠这一条）
 */
export function insideDir(root: string, rel: string): string | null {
  const realRoot = realpathSync(root)
  const real = realOfNearest(resolve(realRoot, rel))
  return real === realRoot || real.startsWith(realRoot + sep) ? real : null
}

function realOfNearest(path: string): string {
  if (statSync(path, { throwIfNoEntry: false })) return realpathSync(path)
  const parent = dirname(path)
  return parent === path ? path : join(realOfNearest(parent), basename(path))
}

const isFile = (p: string): boolean => statSync(p, { throwIfNoEntry: false })?.isFile() === true
const isDir = (p: string): boolean => statSync(p, { throwIfNoEntry: false })?.isDirectory() === true

/** 数据目录里会出现的文件类型 —— dev 服务器直出、构建体检的静态服务器都用这张表 */
const DATA_MIME: Readonly<Record<string, string>> = {
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json',
  '.ics': 'text/calendar',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}

export function mimeOf(path: string): string {
  return DATA_MIME[extname(path).toLowerCase()] ?? 'application/octet-stream'
}
