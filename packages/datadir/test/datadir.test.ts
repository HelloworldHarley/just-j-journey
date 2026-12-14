import { existsSync, readdirSync, readFileSync, symlinkSync } from 'node:fs'
import { join, sep } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { serialize } from '@jjj/tripmd'
import { makeDay, makeTrip } from '@jjj/tripmd/test-support'
import {
  DEFAULT_DATA_DIR,
  TOOL_ROOT,
  assertPublicStage,
  copyDataTree,
  dataDir,
  hasDataFile,
  insideDir,
  isDefaultDataDir,
  markPublicStage,
  planFile,
  profileProblem,
  readGeometry,
  readManifestIds,
  readProfile,
  readSpace,
  readTrip,
  scanEntries,
  servedPlan,
  spaceAssetProblem,
  spaceAssetProblems,
  strayDirs,
  tripDirs,
  writeDataFile,
  writeManifest,
} from '../src/index.ts'
import { DIR, removeTrees, tempTree, writeTree } from './support/index.ts'

/** 一份能解析的最小行程，frontmatter id 由调用方定 */
const planOf = (id: string, visibility: 'public' | 'private' = 'private'): string =>
  serialize(makeTrip({ id, visibility, days: [makeDay()] }))

/** 一个合成的数据目录：几份行程、一个隐藏目录、散文件、示范目录、资源文件夹，加几种恶意形态 */
let root: string
let outside: string
beforeAll(() => {
  outside = tempTree('outside', { 'secret.md': 'outside', 'plan.md': planOf('outside'), 'me.png': 'png' })
  root = tempTree('datadir', {
    'a-trip/plan.md': '---\nid: a\n---\n', // 缺必填字段：解析必失败
    'a-trip/geometry.json': '{not json',
    'b-trip/geometry.json': '{"version":1,"routes":{}}', // 没有 plan.md：不是行程
    'c-trip/plan.md': planOf('c-trip', 'public'),
    'd-trip/plan.md': planOf('somewhere-else'), // id 与目录名不一致
    '_demo/plan.md': planOf('_demo'),
    'tokyo.2027/plan.md': planOf('tokyo.2027'), // 名字不是合法 id
    'e-trip/PLAN.md': planOf('e-trip'), // 大小写不对：macOS 上读得到、Linux 上读不到
    'images/me.png': 'png', // 名片的资源文件夹
    '.hidden/plan.md': planOf('.hidden'),
    'empty-dir': DIR,
    'dir-plan/plan.md': DIR, // plan.md 是个目录
    'space.md': '---\nname: x\n---\n',
    'manifest.json': JSON.stringify({ trips: [{ id: 'a-trip', visibility: 'public' }, 'b-trip'] }),
    ghost: { link: '/nonexistent/nope' }, // 悬空的符号链接
    escape: { link: outside }, // 指向目录外的符号链接，里面恰好也有一份 plan.md
    'avatar-out.png': { link: join(outside, 'me.png') }, // 指向目录外的文件
  })
})
afterAll(() => removeTrees(root, outside))

describe('tripDirs / strayDirs', () => {
  it('行程 = 名字合法、有 plan.md、真实位置在里面；示范目录也在，按名排序', () => {
    expect(tripDirs(root)).toEqual(['_demo', 'a-trip', 'c-trip', 'd-trip'])
  })
  it('看上去是行程却进不了清单的，连同原因报出来：名字不合法、PLAN.md 大小写不对、plan.md 是目录、指出去的链接；资源文件夹、空目录、隐藏目录不算', () => {
    const stray = strayDirs(root)
    expect(stray.map((s) => s.dir)).toEqual(['dir-plan', 'e-trip', 'escape', 'tokyo.2027'])
    expect(stray.find((s) => s.dir === 'e-trip')!.why).toContain('PLAN.md')
    expect(stray.find((s) => s.dir === 'escape')!.why).toContain('外面')
    // 大小写不对的那份不当行程 —— macOS（大小写不敏感）与 Linux 上一个结果
    expect(planFile(root, 'e-trip')).toBeNull()
  })
  it('数据目录不存在：抛可读的错，不是 ENOENT 堆栈', () => {
    expect(() => tripDirs(join(root, 'nope'))).toThrow('数据目录不存在')
    expect(() => tripDirs(join(root, 'space.md'))).toThrow('不是目录')
  })
})

describe('readTrip', () => {
  it('没有 plan.md、或 plan.md 是目录、或真实位置在目录外：返回 null，不抛', () => {
    expect(readTrip(root, 'empty-dir')).toBeNull()
    expect(readTrip(root, 'dir-plan')).toBeNull()
    expect(readTrip(root, 'ghost')).toBeNull()
    expect(readTrip(root, 'escape')).toBeNull()
    expect(planFile(root, 'escape')).toBeNull() // 写路径拿的也是它：链接出去的 plan.md 写不到
    expect(planFile(root, 'a-trip')).toBe(join(root, 'a-trip', 'plan.md'))
  })
  it('有文件就解析，带上诊断用的标签', () => {
    const r = readTrip(root, 'a-trip')!
    expect(r.label).toBe('a-trip/plan.md')
    expect(r.trip).toBeNull()
    expect(r.diagnostics.some((d) => d.severity === 'error')).toBe(true)
  })
  it('缺省数据目录里的 _example 能读出来', () => {
    expect(readTrip(DEFAULT_DATA_DIR, '_example')?.trip?.id).toBe('_example')
  })
  it('frontmatter 的 id 与目录名不一致：当解析失败，诊断指到 id 那一行', () => {
    const r = readTrip(root, 'd-trip')!
    expect(r.trip).toBeNull()
    expect(r.diagnostics).toContainEqual(expect.objectContaining({ severity: 'error', line: 2, message: expect.stringContaining('somewhere-else') }))
  })
})

describe('readGeometry / readSpace', () => {
  it('路网缓存三态：没有文件 undefined、不是 JSON null、其余原样', () => {
    expect(readGeometry(root, 'empty-dir')).toBeUndefined()
    expect(readGeometry(root, 'a-trip')).toBeNull()
    expect(readGeometry(root, 'b-trip')).toEqual({ version: 1, routes: {} })
    expect(readGeometry(root, 'escape')).toBeUndefined()
  })
  it('名片：有就解析，没有就 null；指到目录外的不读', () => {
    expect(readSpace(root)?.space?.name).toBe('x')
    expect(readSpace(join(root, 'a-trip'))).toBeNull()
    const linked = tempTree('linked-space', { 'space.md': { link: join(outside, 'secret.md') } })
    expect(readSpace(linked)).toBeNull()
    removeTrees(linked)
  })
})

describe('公开版暂存标记', () => {
  it('公开构建只认 build:public 暂存过的目录；标记是点文件，不随数据拷进产物', () => {
    const stage = tempTree('stage-mark', { 'manifest.json': '{"trips":[]}' })
    expect(() => assertPublicStage(stage)).toThrow('build:public')
    markPublicStage(stage)
    expect(() => assertPublicStage(stage)).not.toThrow()
    const out = tempTree('stage-mark-out')
    copyDataTree(stage, join(out, 'data'))
    expect(readdirSync(join(out, 'data'))).toEqual(['manifest.json'])
    removeTrees(stage, out)
  })
})

describe('spaceAssetProblems', () => {
  it('找不到的、放在行程目录里的（连示范与名字不合法的行程目录）都报；资源文件夹里的不报', () => {
    const space = { name: 'x', links: [], markdown: '', avatar: 'images/me.png', tips: [
      { label: '甲', image: 'c-trip/cover.png' },
      { label: '乙', image: '_demo/qr.png' },
      { label: '丙', image: 'tokyo.2027/qr.png' },
      { label: '丁', image: 'images/nope.png' },
    ] }
    const problems = spaceAssetProblems(root, space)
    expect(problems).toHaveLength(4)
    expect(problems.filter((p) => p.includes('行程目录'))).toHaveLength(3)
    expect(problems.find((p) => p.includes('images/nope.png'))).toContain('找不到')
    expect(spaceAssetProblems(root, { ...space, tips: [] })).toEqual([])
  })

  it('写的路径与真实位置都要判：名字像图片、实际指向 profile.md 或行程 plan.md 的符号链接，写在行程目录里、指到外面的，都报', () => {
    const d = tempTree('assets-real', {
      'profile.md': '```profile-places\n- name: 家\n```\n',
      'trip/plan.md': planOf('trip'),
      'me.png': { link: 'profile.md' },
      'tips/qr.png': { link: '../trip/plan.md' },
      'ok.png': 'png',
      'trip/cover.png': { link: '../ok.png' }, // 写的路径在行程目录里：暂存按写的路径拷，公开 URL 带出行程 id
    })
    const space = { name: 'x', links: [], markdown: '', avatar: 'me.png', tips: [{ label: '甲', image: 'tips/qr.png' }, { label: '乙', image: 'ok.png' }] }
    const problems = spaceAssetProblems(d, space)
    expect(problems).toHaveLength(2)
    expect(problems[0]).toContain('个人信息库')
    expect(problems[1]).toContain('行程目录「trip」')
    expect(spaceAssetProblem(d, 'ok.png')).toBeNull()
    expect(spaceAssetProblem(d, 'trip/cover.png')).toContain('行程目录「trip」')
    removeTrees(d)
  })
})

describe('readManifestIds', () => {
  it('新旧形状都认；缺文件与坏 JSON 都是空数组', () => {
    expect(readManifestIds(root)).toEqual(['a-trip', 'b-trip'])
    expect(readManifestIds(join(root, 'a-trip'))).toEqual([])
    writeTree(root, { 'b-trip/manifest.json': '{not json' })
    expect(readManifestIds(join(root, 'b-trip'))).toEqual([])
  })
})

describe('insideDir', () => {
  it('目录内的路径落成真实路径，目录本身也算', () => {
    expect(insideDir(root, 'a-trip/plan.md')).toBe(join(root, 'a-trip', 'plan.md'))
    expect(insideDir(root, '')).toBe(root)
  })
  it('`..` 逃出去、只是前缀相同的兄弟目录、绝对路径，都算外面', () => {
    expect(insideDir(root, '../x')).toBeNull()
    expect(insideDir(root, `..${sep}${root.split(sep).pop()}-evil${sep}plan.md`)).toBeNull()
    expect(insideDir(root, '/etc/hosts')).toBeNull()
  })
  it('目录里一个指向外面的符号链接：字面在里面、真实在外面 → 外面', () => {
    expect(insideDir(root, 'escape/secret.md')).toBeNull()
    expect(insideDir(root, 'escape')).toBeNull()
  })
  it('不存在的路径按最近一个存在的祖先判：目录内的照常给出，指出去的链接下面的新文件算外面', () => {
    expect(insideDir(root, 'a-trip/nothing.md')).toBe(join(root, 'a-trip', 'nothing.md'))
    expect(insideDir(root, 'ghost')).toBe(join(root, 'ghost'))
    expect(insideDir(root, 'escape/new-file.md')).toBeNull()
  })
})

describe('dataDir', () => {
  it('JJJ_DATA_DIR 的相对路径按工具仓库根解析，不管在哪个目录读 —— vite 在 apps/web 里跑，CLI 在根目录跑，两边必须指向同一处', () => {
    const before = { cwd: process.cwd(), env: process.env['JJJ_DATA_DIR'] }
    try {
      process.env['JJJ_DATA_DIR'] = '../just-j-journey-personal-space/trips'
      const want = join(TOOL_ROOT, '../just-j-journey-personal-space/trips')
      process.chdir(TOOL_ROOT)
      expect(dataDir()).toBe(want)
      process.chdir(join(TOOL_ROOT, 'apps/web'))
      expect(dataDir()).toBe(want)
      process.env['JJJ_DATA_DIR'] = '/abs/elsewhere'
      expect(dataDir()).toBe('/abs/elsewhere')
      delete process.env['JJJ_DATA_DIR']
      expect(dataDir()).toBe(DEFAULT_DATA_DIR)
    } finally {
      process.chdir(before.cwd)
      if (before.env === undefined) delete process.env['JJJ_DATA_DIR']
      else process.env['JJJ_DATA_DIR'] = before.env
    }
  })
})

describe('写与拷', () => {
  it('writeDataFile：写进去、不留临时文件；目标在指出去的链接下面就拒绝', () => {
    writeDataFile(root, 'c-trip/calendar.ics', 'BEGIN:VCALENDAR')
    expect(readFileSync(join(root, 'c-trip', 'calendar.ics'), 'utf8')).toBe('BEGIN:VCALENDAR')
    expect(readdirSync(join(root, 'c-trip')).filter((f) => f.endsWith('.tmp'))).toEqual([])
    expect(() => writeDataFile(root, 'escape/plan.md', 'x')).toThrow('数据目录外面')
    expect(readFileSync(join(outside, 'plan.md'), 'utf8')).toBe(planOf('outside'))
  })
  it('writeDataFile 写失败（目标是个目录）：抛错，临时文件不留下', () => {
    expect(() => writeDataFile(root, 'empty-dir', 'x')).toThrow()
    expect(readdirSync(root).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })
  it('copyDataTree：名字正常、却指向目录内点开头目录的链接也不拷（按真实位置判）', () => {
    const tree = tempTree('dot-link', { '.git/config': 'secret', 'a-trip/plan.md': planOf('a-trip') })
    symlinkSync(join(tree, '.git'), join(tree, 'photos'))
    const out = tempTree('dot-link-out')
    copyDataTree(tree, join(out, 'data'))
    expect(readdirSync(join(out, 'data'))).toEqual(['a-trip'])
    removeTrees(tree, out)
  })
  it('scanEntries / writeManifest：只收能解析的行程，示范目录不入册', () => {
    expect(scanEntries(root)).toEqual([
      { id: '_demo', visibility: 'private' },
      { id: 'c-trip', visibility: 'public' },
    ])
    const out = tempTree('manifest-out')
    expect(writeManifest(out, scanEntries(root))).toEqual({ trips: [{ id: 'c-trip', visibility: 'public' }] })
    expect(readManifestIds(out)).toEqual(['c-trip'])
    removeTrees(out)
  })
  it('copyDataTree：dotfiles、顶层 `_` 示范目录、指出去的链接都不拷；目录内的链接拷它指向的内容，成环不转圈', () => {
    symlinkSync(join(root, 'images'), join(root, 'images', 'loop'))
    symlinkSync(join(root, 'c-trip', 'plan.md'), join(root, 'c-alias.md'))
    const out = tempTree('copy-out')
    copyDataTree(root, out)
    expect(existsSync(join(out, 'c-trip', 'plan.md'))).toBe(true)
    expect(readFileSync(join(out, 'c-alias.md'), 'utf8')).toBe(planOf('c-trip', 'public'))
    expect(existsSync(join(out, 'images', 'me.png'))).toBe(true)
    for (const gone of ['_demo', '.hidden', 'escape', 'avatar-out.png', 'ghost']) expect(existsSync(join(out, gone)), gone).toBe(false)
    removeTrees(out)
  })
  it('hasDataFile：目录内的普通文件才算', () => {
    expect(hasDataFile(root, 'images/me.png')).toBe(true)
    expect(hasDataFile(root, 'avatar-out.png')).toBe(false)
    expect(hasDataFile(root, 'images')).toBe(false)
  })
  it('isDefaultDataDir 按真实路径比', () => {
    expect(isDefaultDataDir(DEFAULT_DATA_DIR + sep)).toBe(true)
    expect(isDefaultDataDir(join(DEFAULT_DATA_DIR, '..', 'data'))).toBe(true)
    expect(isDefaultDataDir(root)).toBe(false)
  })
})

/**
 * 个人信息库：数据目录根的 profile.md。行程按名字引用它的住址（`home: 家`），读行程时补全；
 * 完整站拿到的是补全后的 plan.md（不含门牌），profile.md 本身永不进产物。全部虚构值
 */
describe('个人信息库（profile.md）', () => {
  const ADDRESS = '虚构路 1 号'
  const PROFILE = ['```profile-places', '- name: 家', `  address: ${ADDRESS}`, '  city: 甲城', '  coord: 30.5678, 120.1234', '```', ''].join('\n')
  /** 一份引用信息库「家」的行程：frontmatter 加一行 home */
  const withHome = (id: string): string => planOf(id).replace('\n---\n', '\nhome: 家\n---\n')
  let p: string
  beforeAll(() => {
    p = tempTree('profile', {
      'profile.md': PROFILE,
      'uses/plan.md': withHome('uses'),
      'plain/plan.md': planOf('plain'),
      'broken/plan.md': '---\nid: broken\nhome: 家\n---\n',
      'alias.md': { link: 'profile.md' }, // 指向 profile.md 的链接：名字正常，真实位置就是它
      'nested/profile.md': '只是行程目录外的一个同名文件，不是信息库',
    })
  })
  afterAll(() => removeTrees(p))

  it('readProfile：有就解析，没有就 null', () => {
    expect(readProfile(p)?.profile?.places.map((e) => e.name)).toEqual(['家'])
    expect(readProfile(root)).toBeNull()
  })
  it('放错了的信息库：读不到（macOS 与 Linux 一个结果），profileProblem 说清是哪一种；放对了、或者根本没有 → null', () => {
    const outside = tempTree('profile-outside', { 'p.md': PROFILE })
    const cased = tempTree('profile-cased', { 'Profile.md': PROFILE })
    const linked = tempTree('profile-linked', { 'profile.md': { link: join(outside, 'p.md') } })
    expect(readProfile(cased)).toBeNull()
    expect(profileProblem(cased)).toMatch(/「Profile\.md」.*全小写 profile\.md/)
    expect(readProfile(linked)).toBeNull()
    expect(profileProblem(linked)).toMatch(/profile\.md 读不到.*数据目录外面/)
    expect(profileProblem(p)).toBeNull()
    expect(profileProblem(root)).toBeNull()
    removeTrees(outside, cased, linked)
  })
  it('readTrip 用数据目录里的 profile.md 补全家', () => {
    const r = readTrip(p, 'uses')!
    const home = r.trip!.places.find((x) => x.id === r.trip!.home)
    expect(home).toMatchObject({ name: '家（甲城）', coord: [120.1234, 30.5678], category: 'home' })
    expect([...r.fromProfile.keys()]).toEqual([home!.id])
  })
  it('servedPlan：引用了信息库 → 补全文本（不含门牌）；没引用 → 与文件逐字节相同；解析失败 → 原文；没有文件 → null', () => {
    const served = servedPlan(p, 'uses')!
    expect(served).toContain('家（甲城）')
    expect(served).toContain('30.5678, 120.1234')
    expect(served).not.toContain(ADDRESS)
    expect(servedPlan(p, 'plain')).toBe(planOf('plain'))
    expect(servedPlan(p, 'broken')).toBe('---\nid: broken\nhome: 家\n---\n')
    expect(servedPlan(p, 'nope')).toBeNull()
  })
  it('copyDataTree 不拷 profile.md（指向它的符号链接也不拷）；行程的 plan.md 拷补全版', () => {
    const out = tempTree('copy-profile-out')
    copyDataTree(p, out)
    expect(existsSync(join(out, 'profile.md'))).toBe(false)
    expect(existsSync(join(out, 'alias.md'))).toBe(false)
    expect(existsSync(join(out, 'nested', 'profile.md'))).toBe(true)
    expect(readFileSync(join(out, 'uses', 'plan.md'), 'utf8')).toBe(servedPlan(p, 'uses'))
    expect(readFileSync(join(out, 'plain', 'plan.md'), 'utf8')).toBe(planOf('plain'))
    for (const f of ['uses/plan.md', 'plain/plan.md', 'broken/plan.md']) expect(readFileSync(join(out, f), 'utf8'), f).not.toContain(ADDRESS)
    removeTrees(out)
  })
})
