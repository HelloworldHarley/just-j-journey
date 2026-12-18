import { describe, expect, it } from 'vitest'
import { sources } from './sources.ts'

/**
 * 规则归位锁：每条规则只能写在它的唯一归属里。
 *
 * 一行一条：规则在代码里长什么样（pattern，匹配去掉注释后的源码）、在哪些目录里找、唯一允许出现的文件。
 * 断言是「命中的文件 == home」—— 别处冒出副本会红，归属文件里规则被改名或搬走（锁随之失效）也会红。
 * 把一条规则归位后，在这里加一行；旧位置的副本必须先删掉，否则这一行加不进来。
 */

interface Lock {
  rule: string
  pattern: RegExp
  scope: string[]
  home: string[]
}

const ALL_CODE = ['packages', 'apps/web/src', 'apps/web/vite', 'apps/web/vite.config.ts', 'tools']

const LOCKS: Lock[] = [
  {
    rule: '是不是公开构建，浏览器端只在一处读',
    pattern: /VITE_PUBLIC/,
    scope: ['apps/web/src'],
    home: ['apps/web/src/lib/public.ts'],
  },
  {
    rule: '日期字符串交给 Date 只在 tripmd 的 UTC 锚定函数里发生',
    pattern: /new Date\s*\(\s*[^\s)]|\bDate\.parse\(/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/values.ts'],
  },
  {
    rule: '首次引用 / 重复提及只有一个扫描',
    pattern: /\b(function|const|let)\s+detailIndex\b/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/resolve.ts'],
  },
  {
    rule: 'detail 引用对号入座（哪张卡挂哪条前置记录）只有一处',
    pattern: /firstRef\.get\(/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/resolve.ts'],
  },
  {
    // patch 操作的 op.afterEventId 是另一回事（插入事件的锚点），不算
    rule: '按事件找它前后的路只有一处',
    pattern: /(?<!\bop)\.afterEventId\b/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/resolve.ts'],
  },
  {
    rule: '家那段是不是远途（离家过夜）只在一处判（homeLegs）',
    pattern: /\b(function|const|let)\s+homeLegs\b/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/resolve.ts'],
  },
  {
    rule: '家的通勤条与标点按设置收起只在一处（withHomeDisplay）',
    pattern: /\b(function|const|let)\s+withHomeDisplay\b/,
    scope: ALL_CODE,
    home: ['apps/web/src/lib/home-display.ts'],
  },
  {
    rule: '坐标的作者格式（纬度在前）只在一处拼',
    pattern: /\$\{\w+\[1\]\}\s*[,;]\s*\$\{[^}]*\w+\[0\]|\$\{coord\[1\]\}/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/values.ts'],
  },
  {
    rule: '公开版的整条链只在 publicPlan 里组装（sanitize 只在那里被调用）',
    pattern: /\bsanitize\(/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/sanitize.ts', 'packages/tripmd/src/public.ts'],
  },
  {
    rule: '数据文件叫什么只在布局模块里定（其余一律用 PLAN_FILE 这些常量）',
    pattern: /['"`/](plan\.md|geometry\.json|calendar\.ics|manifest\.json|space\.md|calendar\.json)['"`]/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/layout.ts'],
  },
  {
    rule: '拷贝与改名只在数据目录模块里做（真实位置越界的不拷、写入先写临时文件再改名）',
    pattern: /\b(cpSync|copyFileSync|renameSync)\b|\b(copyFile|rename)\s*\(/,
    scope: ALL_CODE,
    home: ['packages/datadir/src/index.ts'],
  },
  {
    rule: '跨进程的环境变量不直接读写 process.env（名字与读法在 datadir 的 env.ts）',
    pattern: /process\.env(\.|\[['"])(JJJ_DATA_DIR|JJJ_CALENDAR_TOKEN|JJJ_DEV_HOST|VITE_PUBLIC)|\b(JJJ_DATA_DIR|VITE_PUBLIC)\s*:|\.(JJJ_DATA_DIR|JJJ_CALENDAR_TOKEN|JJJ_DEV_HOST)\b|\{[^}]*\b(JJJ_DATA_DIR|JJJ_CALENDAR_TOKEN|JJJ_DEV_HOST|VITE_PUBLIC)\b[^}]*\}\s*=\s*process\.env/,
    scope: ALL_CODE,
    home: [],
  },
  {
    rule: 'dev 端口只定义一次',
    pattern: /\b517[34]\b/,
    scope: ALL_CODE,
    home: ['apps/web/vite/dev-server.ts'],
  },
  {
    rule: '枚举怎么认（别名、中文名、退役的写法）只在词表里',
    pattern: /\b[A-Z]+_ALIASES\b/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/vocab.ts'],
  },
  {
    rule: 'YAML 只在读取层解析（带行号的 yamlOf）',
    pattern: /from\s*['"]yaml['"]|\b(require|import)\(\s*['"]yaml['"]/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/read.ts'],
  },
  {
    rule: '允许哪些键、拼错的键怎么报，只在字段表的 readRecord 里',
    pattern: /无法识别，已忽略/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/read.ts'],
  },
  {
    rule: 'schema 兜底关口只有 schemaGate 一个',
    pattern: /\.safeParse\(/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/read.ts'],
  },
  {
    rule: '全角转半角只定义一次',
    pattern: /\bfunction\s+normalizeText\b|\b(const|let)\s+normalizeText\s*=/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/text.ts'],
  },
  {
    rule: '只写日期时补的时刻只定义一次',
    pattern: /\bDEFAULT_MINUTE\s*=|\bDEFAULT_CHECK_(IN|OUT)\b/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/values.ts'],
  },
  {
    rule: '地点 id 只在一处分配（撞了加后缀，地点表、自动建档、applyPatch 共用）',
    pattern: /`p-\$\{|stableId\(\s*['"`]p-|['"]p-['"]\s*\+/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/values.ts'],
  },
  {
    rule: '拿去地图搜的地点名只在一处定（placeQuery）',
    pattern: /nameEn\s*(\?\?|\|\|)/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/values.ts'],
  },
  {
    rule: '事件 id 的格式只在一处（派生、另派都在 values.ts）',
    pattern: /`d\$\{[^`]*\}e`/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/values.ts'],
  },
  {
    rule: '通勤段 id 的格式只在一处（legIdOf，与事件 id 同在 values.ts）',
    pattern: /`d\$\{[^`]*\}l`/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/values.ts'],
  },
  {
    rule: '本地存储的键名只在这几处定义（视图状态的键全在 settings.ts 的 VIEW_KEYS）',
    pattern: /['"`]jjj:/,
    scope: ['apps/web/src'],
    home: [
      'apps/web/src/lib/settings.ts',
      'apps/web/src/data/useFavorites.ts',
      'apps/web/src/data/useTripOverrides.ts',
      'apps/web/src/lib/reload.ts',
    ],
  },
  {
    rule: '币种只有一张表（代码、符号、中文名都从 CURRENCIES 取）',
    pattern: /\b(USD|JPY|CNY|EUR|GBP|KRW)\b|[￥¥€£₩]/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/cost.ts'],
  },
  {
    rule: '金额的写法（每人、乘数）只在 cost.ts 认',
    pattern: /\[\/每\]|\[×xX\*\]/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/cost.ts'],
  },
  {
    rule: '括号里是说明只在 cost.ts 认（计数不算、票卡画灰字，都走 parenParts）',
    pattern: /['"`][（）]['"`]/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/cost.ts'],
  },
  {
    rule: '数字怎么分千位只定一次（固定英文写法，不跟浏览器语言）',
    pattern: /toLocaleString\(|NumberFormat\(/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/cost.ts'],
  },
  {
    rule: '人数没写按 1 人只定一次（travelerCount）',
    pattern: /\btravelers\s*(\?\?|\|\|)/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/cost.ts'],
  },
  {
    rule: '预算模型只有一份（预算页与月历格子同一口径）',
    pattern: /\b(function|const|let)\s+buildBudget\b/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/budget.ts'],
  },
  {
    rule: '玩 / 吃 / 其他三组：顺序只在 GROUP_KEYS，从零记起只在 emptyGroupTally',
    pattern: /'play',\s*'food',\s*'other'|\bplay:\s*0\b/,
    scope: ALL_CODE,
    home: ['packages/schema/src/categories.ts', 'packages/tripmd/src/budget.ts'],
  },
  {
    rule: '一天多少分钟、一天多少毫秒只定义一次（MIN_PER_DAY、splitMinute）',
    pattern: /\b1440\b|\b86_?400_?000\b|\b24\s*\*\s*60\b|\b60\s*\*\s*24\b/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/values.ts'],
  },
  {
    rule: '事件的时间种类（全天 / 时段 / 时间点 / 起止）只在 event.ts 判，别处调 isAllDay、isFuzzyTime……',
    pattern: /timeKind\s*[!=]==|switch\s*\(\s*[\w.]*timeKind\s*\)|includes\(\s*[\w.]*timeKind\s*\)/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/event.ts'],
  },
  {
    rule: '订没订只判一处（bookingState：预订块优先于标记）',
    pattern: /(includes|indexOf)\(\s*['"]needs-booking['"]\s*\)/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/event.ts'],
  },
  {
    rule: '时段只在读取时认一次，之后读事件上的 period',
    pattern: /\bresolvePeriod\(/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/values.ts', 'packages/tripmd/src/vocab.ts'],
  },
  {
    rule: '坐标容差只定义一次（COORD_EPS）',
    pattern: /\b1e-5\b|\b0\.00001\b/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/geometry.ts'],
  },
  {
    rule: '能算路网的交通方式与路线档案只有一张表（ROUTE_PROFILE）',
    pattern: /foot-walking|driving-car|cycling-regular|\.routable\b/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/geometry.ts'],
  },
  {
    rule: '区域那一端不算路只判一处（legsWithRoads）—— 公开版的家和民宿也靠它',
    pattern: /\.area\s*\|\||\|\|\s*[\w.?]+\.area\b/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/geometry.ts'],
  },
  {
    rule: '长途的主交通方式只取一处（journeyMode）',
    pattern: /transports(\[0\][?!]?|\.at\(0\)\??)\.mode/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/resolve.ts'],
  },
  {
    rule: '星期的中文只有一张表',
    pattern: /['"]周[一二三四五六日]['"]|\[\s*['"]一['"],/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/values.ts'],
  },
  {
    rule: '时长的中文说法只有一个（formatDurationZh）',
    pattern: /\}\s*小时/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/values.ts'],
  },
  {
    rule: 'frontmatter 在哪只认一处（frontmatterEnd）',
    pattern: /trim(End)?\(\)\s*[!=]==\s*['"]---['"]|startsWith\(\s*['"]---/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/lexer.ts'],
  },
  {
    rule: '颜色值只在两处：网页层的出厂配色 colors.ts、设置面板的标准色板（schema 与 tripmd 不碰颜色，其余一律走 CSS 变量）',
    pattern: /#[0-9a-fA-F]{6}\b|['\"`]#[0-9a-fA-F]{3}['\"`]|\brgba?\(\s*\d/,
    scope: ALL_CODE,
    home: ['apps/web/src/features/trip-list/SettingsSheet.tsx', 'apps/web/src/lib/colors.ts'],
  },
  {
    rule: '类别 → 颜色只经 kindVars / kindColor（设置面板的配色行按同一张族 → 令牌表判谁有颜色）',
    pattern: /\bKIND_TOKEN\b/,
    scope: ALL_CODE,
    home: ['apps/web/src/components/CategoryChip.tsx', 'apps/web/src/lib/colors.ts', 'apps/web/src/lib/palette.ts'],
  },
  {
    rule: '天的标签（Day N / DN）只在 dayLabel 拼',
    pattern: /`Day \$\{|\bDay \{|`D\$\{|['"]Day ['"]\s*\+/,
    scope: ['apps/web/src'],
    home: ['apps/web/src/lib/format.ts'],
  },
  {
    rule: '列表里一天的锚点与「在列表里打开」只在 nav.ts',
    pattern: /`day[-:]\$\{|navigate\(\s*['"`]\.\.\/list|['"]day[-:]['"]\s*\+/,
    scope: ['apps/web/src'],
    home: ['apps/web/src/lib/nav.ts'],
  },
  {
    rule: '空格画不画只问 showsField / shownTerms（完整版留待填槽、公开版不画）',
    pattern: /\bSHOW_EMPTY_SLOTS\b/,
    scope: ['apps/web/src'],
    home: ['apps/web/src/lib/public.ts'],
  },
  {
    rule: '本地存储只有一个读写口（校验、吞异常、跨标签页同步）',
    pattern: /\blocalStorage\b/,
    scope: ['apps/web/src'],
    home: ['apps/web/src/lib/storage.ts'],
  },
  {
    rule: '窄屏断点只写一次，与 Tailwind 的 sm 同一种写法',
    pattern: /(max|min)-width:\s*\d|\(width\s*[<>]/,
    scope: ['apps/web/src'],
    home: ['apps/web/src/lib/useMediaQuery.ts'],
  },
  {
    rule: '吸顶区让出的高度只在 CSS 的 --chrome-h（不再各处 nav-h + 一个猜的数）',
    pattern: /--nav-h\)\s*\+|\b(104|108)px\b|6\.75rem/,
    scope: ['apps/web/src'],
    home: [],
  },
  {
    rule: '底部弹层只有一个外壳（原生 dialog：困焦点、还焦点、Esc）',
    pattern: /showModal\(|bg-black\/35|aria-modal/,
    scope: ['apps/web/src'],
    home: ['apps/web/src/features/trip-list/Sheet.tsx'],
  },
  {
    rule: '预订状态的中文名只有一张表（schema 的 BOOKING_STATUSES：解析认它、提醒说它、卡片显示它）',
    pattern: /['"`](已预订|无需预订)['"`]/,
    scope: ALL_CODE,
    home: ['packages/schema/src/categories.ts'],
  },
  {
    rule: '命令行参数只有一种读法（parseArgs：两种写法都认，不认识的选项直接报错）',
    pattern: /process\.argv/,
    scope: ['tools'],
    home: ['tools/lib/cli.ts'],
  },
  {
    rule: '构建输出目录的名字只有一处（WEB_BUILD_DIRS：工具往里写，dev 服务器不发）',
    pattern: /['"`/]dist-(?:public|check)\b|['"`/]\.public-data\b/,
    scope: ALL_CODE,
    home: ['packages/datadir/src/index.ts'],
  },
  {
    rule: '「N 项待订」角标只有一个组件',
    pattern: /项\{BOOKING_LABEL|项待订/,
    scope: ['apps/web/src'],
    home: ['apps/web/src/components/TodoBadge.tsx'],
  },
  {
    rule: '切天 / 切动线画法只看图层在不在，不问 isStyleLoaded（瓦片加载时它报 false，会吞掉操作）',
    pattern: /\.isStyleLoaded\(|\bmap\.loaded\(\)/,
    scope: ['apps/web/src'],
    home: [],
  },
  {
    // 只锁「类别」比较：'home' 也是交通卡片的家端（ConnectionEnd），那是另一回事
    rule: '哪些地点是住宅（自己家、朋友家）只在 isHome 判',
    pattern: /category\s*[!=]==\s*'home'|'home'\s*[!=]==\s*[\w.?]*category\b/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/resolve.ts'],
  },
  {
    // 只锁住宿日期与「当天」的比较；calendar-grid 那种算日历范围的比较是另一回事
    rule: '一天从哪儿出门、晚上回哪儿（住宿区间或行程的家）只在 morningAnchor / nightAnchor 判',
    pattern: /\.(from|to)\.date\s*[<>]=?\s*date\b|\bdate\s*[<>]=?\s*\w+\.(from|to)\.date/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/resolve.ts'],
  },
  {
    rule: '哪些地点私密（公开版模糊、抹字段）、坐标留几位小数只在 publicDecimals 判',
    pattern: /[!=]==\s*['"]homestay['"]|['"]homestay['"]\s*[!=]==|['"]homestay['"]\s*\]\s*\.includes/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/sanitize.ts'],
  },
  {
    rule: '包入口逐个列出对外的名字，不用 export *（入口上每个名字都有包外的读者）',
    pattern: /export\s*\*/,
    scope: ['packages'],
    home: [],
  },
  {
    rule: 'schema 只有形状、枚举键与中文名，不写函数（规则在 tripmd，展示在网页层）',
    pattern: /\bfunction\b|^\s*(export\s+)?(const|let)\s+\w+\s*(:[^=]+)?=\s*(async\s*)?(\([^)]*\)|\w+)\s*(:[^=]+)?=>/m,
    scope: ['packages/schema/src'],
    home: [],
  },
  {
    rule: '行程按名字从个人信息库补全住址只在 makePlaceResolver（名字带城市由 profilePlaceName 定）',
    pattern: /\bprofilePlaceName\s*\(/,
    scope: ALL_CODE,
    home: ['packages/tripmd/src/blocks.ts', 'packages/tripmd/src/profile.ts'],
  },
  {
    // tools/ 不在范围：data:check 与 enrich 拿文件名当标签打印，enrich --profile 还要写它
    rule: '网页、dev 服务器与构建不认个人信息库的文件名 —— 认它、读它只在 datadir（readProfile / isProfilePath）',
    pattern: /\bPROFILE_FILE\b/,
    scope: ['packages/datadir', 'apps/web/src', 'apps/web/vite', 'apps/web/vite.config.ts'],
    home: ['packages/datadir/src/index.ts'],
  },
  {
    rule: '「是不是自带的数据目录」按真实路径比（isDefaultDataDir），不拿字符串比',
    pattern: /[!=]==\s*DEFAULT_DATA_DIR|DEFAULT_DATA_DIR\s*[!=]==|startsWith\(\s*DEFAULT_DATA_DIR/,
    scope: ALL_CODE,
    home: [],
  },
]

describe('规则只写在一处', () => {
  for (const lock of LOCKS) {
    it(lock.rule, () => {
      const hits = sources(...lock.scope)
        .filter((s) => lock.pattern.test(s.code))
        .map((s) => s.path)
      expect(hits.sort()).toEqual([...lock.home].sort())
    })
  }
})
