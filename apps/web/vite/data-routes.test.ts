import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_DATA_DIR, WEB_BUILD_DIRS, readTrip } from '@jjj/datadir'
import { removeTrees, tempTree } from '@jjj/datadir/test-support'
import { setFrontmatterScalar, toIcs } from '@jjj/tripmd'
import { edit } from '@jjj/tripmd/test-support'
import { dataRoute, fileRoute, hostAllowed, isVisibilityCall, manifestRoute, normalizeUrlPath, publicRoute, rawServingDir, visibilityRoute, type DataServer } from './data-routes.ts'

/**
 * dev 服务器应答的直接测试 —— 不起 vite，直接调路由函数。
 * 数据目录用 _example 拼：一份 public（pub）、一份 private（priv）、一份 `_` 示范（_fix，public）、
 * 行程目录里多放一个不该发的文件、名片 + 头像 + 一个名片没引用的图。每份的 frontmatter id 都改成目录名（id 必须等于目录名）。
 * 还有解析不过的两份（brk、`_bad`，时间里写着一个私密值）和一份抹净断言过不去的公开行程（leak：备注里重复写了藏掉的航班号）。
 */
let root: string
let outside: string
const example = readFileSync(join(DEFAULT_DATA_DIR, '_example/plan.md'), 'utf8')
const tripAt = (id: string, visibility: 'public' | null): string =>
  setFrontmatterScalar(setFrontmatterScalar(example, 'id', id), 'visibility', visibility)
const privText = tripAt('priv', null)
const linkedText = tripAt('linked', 'public')
const body = (r: { body: string | Buffer }): string => r.body.toString()
/** 解析不过的行程：时间里写了一个私密值，诊断会把它原样引出来 */
const SECRET = '门锁密码 4821'
const brokenAt = (id: string): string => edit(tripAt(id, null), 'time: "09:20"', `time: ${SECRET}`)
/** 抹净断言过不去：寄存行李那张卡的备注里重复写了公开版抹掉的航班号 */
const leakText = edit(tripAt('leak', 'public'), 'category: logistics\nplace: 京都站\n', 'category: logistics\nplace: 京都站\nnotes:\n  - 行李牌上写着 NH971\n')

beforeAll(() => {
  outside = tempTree('routes-out', { 'plan.md': linkedText })
  root = tempTree('routes', {
    'pub/plan.md': tripAt('pub', 'public'),
    'pub/confirmations.pdf': 'not for the public',
    'pub/calendar.ics': 'BEGIN:VCALENDAR',
    'priv/plan.md': privText,
    '_fix/plan.md': tripAt('_fix', 'public'),
    '_demo/plan.md': tripAt('_demo', null),
    'brk/plan.md': brokenAt('brk'),
    '_bad/plan.md': brokenAt('_bad'),
    'leak/plan.md': leakText,
    'space.md': '---\nname: 测试\navatar: avatar.png\n---\n',
    'avatar.png': 'png',
    'private-photo.png': 'png',
    linked: { link: outside }, // 目录内一个指到外面的行程目录：外面那份是 public 的 plan.md
  })
})
afterAll(() => removeTrees(root, outside))

describe('normalizeUrlPath', () => {
  it('整条路径解码一次再规范化：// 与 /./ 收掉，前缀里的百分号转义也解开；坏转义返回 null 而不是抛', () => {
    expect(normalizeUrlPath('/data/pub//plan.md')).toBe('/data/pub/plan.md')
    expect(normalizeUrlPath('/data/./pub/plan.md')).toBe('/data/pub/plan.md')
    expect(normalizeUrlPath('/data/%2e/pub/plan.md')).toBe('/data/pub/plan.md')
    expect(normalizeUrlPath('/%64ata/pub/plan.md')).toBe('/data/pub/plan.md')
    expect(normalizeUrlPath('//data/pub/plan.md')).toBe('/data/pub/plan.md')
    expect(normalizeUrlPath('/%2564ata/pub/plan.md')).toBe('/%64ata/pub/plan.md') // 只解一次，与 vite 同层
    expect(normalizeUrlPath('/data/%zz')).toBeNull()
  })
})

describe('dataRoute（分派）', () => {
  const pub = (): DataServer => ({ root, publicMode: true, external: false, base: '/' })
  const full = (): DataServer => ({ root, publicMode: false, external: false, base: '/' })
  it('公开版：前缀以任何写法到达，都由白名单答完，绝不落给 vite 的静态服务（那里是全量数据）', () => {
    for (const raw of ['/data/pub/plan.md', '/%64ata/pub/plan.md', '/d%61ta/pub/plan.md', '//data/pub//plan.md']) {
      const r = dataRoute(pub(), normalizeUrlPath(raw)!)
      expect(r, raw).not.toBeNull()
      expect(body(r!), raw).not.toMatch(/price:|number:|seat:/)
    }
    for (const raw of ['/%64ata/priv/plan.md', '/%64ata/pub/calendar.ics', '/%64ata/_fix/plan.md']) {
      expect(dataRoute(pub(), normalizeUrlPath(raw)!)?.status, raw).toBe(404)
    }
  })
  it('完整版、仓库内的数据目录：行程的 plan.md 由我们答（servedPlan），其余目录内交给 vite（null），越界 404，别的路径不归我们管', () => {
    expect(dataRoute(full(), '/data/pub/plan.md')).toMatchObject({ status: 200, body: tripAt('pub', 'public') })
    // 纵深防御：就算有人绕过 normalizeUrlPath 直接喂进来，insideDir 也拒掉
    expect(dataRoute(full(), '/data/../../etc/passwd')?.status).toBe(404)
    // 正常路径：规范化之后已经不在 /data/ 下了，不归我们管
    expect(dataRoute(full(), normalizeUrlPath('/data/../../etc/passwd')!)).toBeNull()
    expect(dataRoute(full(), '/src/main.tsx')).toBeNull()
  })
  it('完整版：calendar.ics 当场从 plan.md 生成（订阅链接不必先跑 data:check，盘上那份过期的也不发）；解析不过、不存在 → 404', () => {
    const ics = dataRoute(full(), '/data/priv/calendar.ics')
    expect(ics).toMatchObject({ status: 200, type: 'text/calendar', body: toIcs(readTrip(root, 'priv')!.trip!) })
    // pub 目录里那份是假的旧文件（'BEGIN:VCALENDAR' 一行）—— 不发它
    expect(body(dataRoute(full(), '/data/pub/calendar.ics')!)).toBe(toIcs(readTrip(root, 'pub')!.trip!))
    expect(dataRoute(full(), '/data/brk/calendar.ics')?.status).toBe(404)
    expect(dataRoute(full(), '/data/nope/calendar.ics')?.status).toBe(404)
  })
  it('构建产物与暂存目录一律 404，两种模式都是 —— vite 会把整个 apps/web 发出去，过期的产物里有没抹的原文和日历钥匙', () => {
    for (const dir of Object.values(WEB_BUILD_DIRS)) {
      for (const s of [pub(), full(), { ...pub(), base: '/jjj/' }]) {
        expect(dataRoute(s, `${s.base}${dir}/data/priv/plan.md`)?.status, `${s.base}${dir}`).toBe(404)
        expect(dataRoute(s, `${s.base}${dir}/index.html`)?.status, `${s.base}${dir}`).toBe(404)
      }
    }
    // 名字只是前缀相同的不算
    expect(dataRoute(full(), '/distant/x.js')).toBeNull()
  })
  it('vite 的 public 目录换个地址（{base}public/…）也一律 404 —— 那是 public/data 的第二个地址，绕开上面每一条（profile.md、没补全的 plan.md）', () => {
    for (const s of [pub(), full(), { ...full(), base: '/jjj/' }]) {
      for (const rel of ['public/data/profile.md', 'public/data/pub/plan.md', 'public/favicon.svg']) {
        expect(dataRoute(s, `${s.base}${rel}`)?.status, `${s.base}${rel}`).toBe(404)
      }
    }
    expect(dataRoute(full(), normalizeUrlPath('/%70ublic/data/profile.md')!)?.status).toBe(404)
    // macOS 的文件系统不分大小写，vite 的静态服务照样找得到：大小写换了也一样挡
    for (const p of ['/PUBLIC/data/profile.md', '/Public/data/pub/plan.md', '/DIST/index.html', '/Dist-Public/data/x', '/JJJ/public/x']) {
      const s = p.startsWith('/JJJ/') ? { ...full(), base: '/jjj/' } : full()
      expect(dataRoute(s, p)?.status, p).toBe(404)
    }
    expect(dataRoute(full(), '/publications/x.js')).toBeNull()
  })
  it('base 子路径：只认 {base}data/', () => {
    const sub: DataServer = { ...pub(), base: '/jjj/' }
    expect(dataRoute(sub, '/data/pub/plan.md')).toBeNull()
    expect(dataRoute(sub, '/jjj/data/pub/plan.md')?.status).toBe(200)
  })
  it('公开版的 dev 服务器上没有写端点', () => {
    expect(isVisibilityCall(full(), '/api/visibility')).toBe(true)
    expect(isVisibilityCall(pub(), '/api/visibility')).toBe(false)
  })
})

/**
 * 个人信息库：完整版 dev 答补全后的 plan.md，profile.md 本身两种模式、仓库内外都是 404。
 * 没引用信息库的行程与磁盘上逐字节相同。全部虚构值
 */
describe('dataRoute：个人信息库', () => {
  const ADDRESS = '虚构路 1 号'
  const PROFILE = ['```profile-places', '- name: 家', `  address: ${ADDRESS}`, '  city: 甲城', '  coord: 30.5678, 120.1234', '  city_coord: 30.4871, 120.0512', '```', ''].join('\n')
  const homeText = setFrontmatterScalar(tripAt('home', null), 'home', '家')
  let p: string
  beforeAll(() => {
    p = tempTree('routes-profile', {
      'profile.md': PROFILE,
      'alias.md': { link: 'profile.md' },
      'home/plan.md': homeText,
      'pub/plan.md': tripAt('pub', 'public'),
      'space.md': '---\nname: 测试\navatar: me.png\n---\n',
      'me.png': { link: 'profile.md' }, // 名片头像，实际指向 profile.md
      'pubhome/plan.md': readFileSync(join(import.meta.dirname, '../../../packages/tripmd/test/fixtures/profile-home.md'), 'utf8').replace('id: t\n', 'id: pubhome\n'),
    })
  })
  afterAll(() => removeTrees(p))
  const at = (external: boolean, publicMode = false): DataServer => ({ root: p, publicMode, external, base: '/' })

  for (const external of [false, true]) {
    it(`完整版（${external ? '仓库外' : '仓库内'}）：引用了信息库的行程答补全版（不含门牌），没引用的逐字节不变`, () => {
      const r = dataRoute(at(external), '/data/home/plan.md')!
      expect(r.status).toBe(200)
      expect(body(r)).toContain('家（甲城）')
      expect(body(r)).not.toContain(ADDRESS)
      expect(body(dataRoute(at(external), '/data/pub/plan.md')!)).toBe(tripAt('pub', 'public'))
      expect(dataRoute(at(external), '/data/nope/plan.md')?.status).toBe(404)
    })
    it(`完整版（${external ? '仓库外' : '仓库内'}）：profile.md 404 —— 大小写换了、经符号链接也一样`, () => {
      for (const rel of ['profile.md', 'PROFILE.md', 'alias.md']) expect(dataRoute(at(external), `/data/${rel}`)?.status, rel).toBe(404)
    })
  }
  it('完整版其余文件行为不变：仓库外直出，仓库内交给 vite', () => {
    expect(dataRoute(at(true), '/data/space.md')?.status).toBe(200)
    expect(dataRoute(at(false), '/data/space.md')).toBeNull()
  })
  it('公开版：引用信息库的公开行程，家钉在城市中心，门牌与精确坐标都不在', () => {
    const r = dataRoute(at(false, true), '/data/pubhome/plan.md')!
    expect(r.status).toBe(200)
    expect(body(r)).toContain('家（甲城）')
    expect(body(r)).toContain('coord: 30.5, 120.1')
    expect(body(r)).not.toMatch(/虚构路 1 号|30\.5678|120\.1234/)
  })
  it('公开版：profile.md 404 —— 名片头像是指向它的符号链接也一样', () => {
    for (const rel of ['profile.md', 'alias.md', 'me.png']) expect(dataRoute(at(false, true), `/data/${rel}`)?.status, rel).toBe(404)
  })
})

describe('manifestRoute', () => {
  it('完整版 dev：真行程全列（解析不过的也列 —— 首页画成一张「打不开」的卡），示范只列 _demo；公开版：只列 public 且不含示范', () => {
    const full = JSON.parse(body(manifestRoute(root, false))) as { trips: { id: string }[] }
    expect(full.trips.map((t) => t.id).sort()).toEqual(['_demo', 'brk', 'leak', 'priv', 'pub'])
    const pub = JSON.parse(body(manifestRoute(root, true))) as { trips: { id: string }[] }
    expect(pub.trips.map((t) => t.id).sort()).toEqual(['leak', 'pub'])
  })
})

describe('publicRoute', () => {
  it('public 行程的 plan.md 是抹过的：没有 price / number / seat，再解析得到的 visibility 是 public', () => {
    const r = publicRoute(root, 'pub/plan.md')
    expect(r.status).toBe(200)
    expect(body(r)).not.toMatch(/price:|number:|seat:/)
    expect(body(r)).toMatch(/^visibility: public$/m)
  })
  it('不是 public、示范目录、不存在、指到目录外、文件不在白名单上（含 calendar.ics 与行程目录里的杂物）→ 404', () => {
    for (const rel of ['priv/plan.md', '_fix/plan.md', '_demo/plan.md', 'nope/plan.md', 'linked/plan.md', 'pub/calendar.ics', 'pub/confirmations.pdf', 'pub/', 'pub', 'private-photo.png', 'manifest.json.bak']) {
      expect(publicRoute(root, rel).status, rel).toBe(404)
    }
  })
  it('不是 public、不存在、解析不过：同一句话、同一个状态码 —— 不带诊断（里面会引出私密值），也不透露哪份存在', () => {
    const answers = ['priv', 'nope', 'brk'].map((id) => publicRoute(root, `${id}/plan.md`))
    for (const r of answers) {
      expect(r.status).toBe(404)
      expect(body(r)).not.toContain('4821')
    }
    expect(new Set(answers.map((r) => body(r).replace(/priv|nope|brk/, 'ID'))).size).toBe(1)
  })
  it('抹净断言过不去：500，但不回显被抹掉的那个值', () => {
    for (const file of ['plan.md', 'geometry.json']) {
      const r = publicRoute(root, `leak/${file}`)
      expect(r.status, file).toBe(500)
      expect(body(r), file).not.toContain('NH971')
    }
  })
  it('名片与它引用的头像放行；没引用的图不放', () => {
    expect(publicRoute(root, 'space.md').status).toBe(200)
    expect(publicRoute(root, 'avatar.png').status).toBe(200)
    expect(publicRoute(root, 'private-photo.png').status).toBe(404)
  })
  it('没有路网缓存的公开行程：geometry.json 404（而不是 500 或原文件）', () => {
    expect(publicRoute(root, 'pub/geometry.json').status).toBe(404)
  })
})

describe('fileRoute', () => {
  it('目录内的文件直出并带类型；越界、不存在、目录 → 404', () => {
    const r = fileRoute(root, 'space.md')
    expect(r.status).toBe(200)
    expect(r.type).toContain('text/markdown')
    expect(fileRoute(root, '../etc/passwd').status).toBe(404)
    expect(fileRoute(root, 'pub').status).toBe(404)
    expect(fileRoute(root, 'pub/nothing').status).toBe(404)
  })
})

describe('visibilityRoute', () => {
  const call = (over: Partial<Parameters<typeof visibilityRoute>[1]>) =>
    visibilityRoute(root, {
      method: 'POST',
      origin: 'http://localhost:5173',
      host: 'localhost:5173',
      contentType: 'application/json',
      body: JSON.stringify({ id: 'priv', visibility: 'public' }),
      ...over,
    })
  it('往返：private → public 多一行，public → private 删掉那行，文件其余字节不动', () => {
    const before = readFileSync(join(root, 'priv', 'plan.md'), 'utf8')
    expect(call({}).status).toBe(200)
    expect(readFileSync(join(root, 'priv', 'plan.md'), 'utf8')).toMatch(/^visibility: public$/m)
    expect(call({ body: JSON.stringify({ id: 'priv', visibility: 'private' }) }).status).toBe(200)
    expect(readFileSync(join(root, 'priv', 'plan.md'), 'utf8')).toBe(before)
  })
  it('来源：必须是本机页面且同源 —— 没有 Origin（curl、局域网里的脚本）、跨站、DNS 重绑定（Origin 与 Host 都是它的域名）一律 403', () => {
    expect(call({ origin: undefined }).status).toBe(403)
    expect(call({ origin: 'http://evil.example' }).status).toBe(403)
    expect(call({ origin: 'http://rebind.example:5173', host: 'rebind.example:5173' }).status).toBe(403)
    expect(call({ origin: 'http://localhost:5173', host: '192.168.1.20:5173' }).status).toBe(403)
    expect(call({ origin: 'http://127.0.0.1:5173', host: '127.0.0.1:5173' }).status).toBe(200)
    call({ body: JSON.stringify({ id: 'priv', visibility: 'private' }) })
    expect(readFileSync(join(root, 'priv', 'plan.md'), 'utf8')).toBe(privText)
  })
  it('方法、内容类型、id、值、存在性各自的错误码', () => {
    expect(call({ method: 'GET' }).status).toBe(405)
    expect(call({ contentType: 'text/plain' }).status).toBe(415)
    expect(call({ body: '{nope' }).status).toBe(400)
    expect(call({ body: JSON.stringify({ id: '../x', visibility: 'public' }) }).status).toBe(400)
    expect(call({ body: JSON.stringify({ id: 'priv', visibility: 'pubilc' }) }).status).toBe(400)
    expect(call({ body: JSON.stringify({ id: 'nope', visibility: 'public' }) }).status).toBe(404)
    expect(call({ body: JSON.stringify({ id: 'linked', visibility: 'private' }) }).status).toBe(404) // 链接出去的 plan.md 写不到
    expect(readFileSync(join(outside, 'plan.md'), 'utf8')).toBe(linkedText)
    expect(readFileSync(join(root, 'priv', 'plan.md'), 'utf8')).toBe(privText)
  })
})

describe('hostAllowed', () => {
  it('IP 字面量与 localhost 总能进；别的域名要在 allowedHosts 里（.example.com 收子域）；true 全放行', () => {
    for (const h of ['localhost:5173', '127.0.0.1:5173', '[::1]:5173', 'app.localhost:5173', '192.168.1.20:5173']) {
      expect(hostAllowed(h, undefined), h).toBe(true)
    }
    expect(hostAllowed('rebind.example:5173', undefined)).toBe(false)
    expect(hostAllowed('rebind.example:5173', ['other.example'])).toBe(false)
    expect(hostAllowed('dev.example.com:5173', ['.example.com'])).toBe(true)
    expect(hostAllowed('example.com', ['.example.com'])).toBe(true)
    expect(hostAllowed('anything:1', true)).toBe(true)
    expect(hostAllowed(undefined, undefined)).toBe(false)
  })
})

describe('rawServingDir', () => {
  it('公开版 dev 的数据目录落在 vite 能直读的范围里就报出来；自带的示范数据不算', () => {
    expect(rawServingDir(root, [join(root, '..')])).toBe(join(root, '..'))
    expect(rawServingDir(root, [root])).toBe(root)
    expect(rawServingDir(root, [outside])).toBeNull()
    expect(rawServingDir(DEFAULT_DATA_DIR, [join(DEFAULT_DATA_DIR, '../../../..')])).toBeNull()
  })
})
