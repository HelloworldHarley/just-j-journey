# 发布：个人空间与公开分享

工具（这个仓库）、你的私人数据、给别人看的公开数据是三个面。这份文档讲怎么把它们切开发布：
私人数据放在一个私有的数据仓库里，推一次就构建出两份产物，各发到一个 Cloudflare Pages 项目 ——
公开版谁都能看，完整版用 Cloudflare Access 挡在前面。

## 一、三个面

| 面 | 住在哪 | 含什么 | 谁能看 |
|---|---|---|---|
| 工具 | 本仓库（公开，可 fork） | 代码；示范数据 `_example`、虚构的 `demo-japan-2026-11` 与抹过的 `showcase-seattle-2026-10`；示范 `space.md` | 所有人 |
| 私人数据 | 你的数据仓库（私有） | `trips/space.md`（+ 头像、二维码）、`trips/profile.md`（个人信息库，永不上线）、`trips/<id>/plan.md`（+ `geometry.json`）、一个工作流 | 只有你 |
| 公开站 | Cloudflare Pages（项目 A，不挂 Access） | `visibility: public` 的行程，**过 sanitize** | 所有人 |
| 完整站 | Cloudflare Pages（项目 B）+ Access | 全部行程，不抹 | Access 名单里的邮箱 |

数据仓库不含代码：工作流每次拉工具仓库的一个 tag 来构建，升级工具 = 改一行 tag（见第六节）。
两个 Pages 项目都是 wrangler **直传**，Cloudflare 只拿产物、拿不到源文件，数据仓库保持私有。
GitHub Pages 不参与：免费账号只能给**公开**仓库开 Pages，而数据仓库里是完整版行程 —— 不能为了 Pages 把它改公开。
工具仓库自己的 GitHub Pages 发的是演示站：**公开版**产物，内容是 `showcase-seattle-2026-10`。用完整版界面画一份抹过的行程会满屏「待填」，所以演示站必须是公开版。

## 二、本地怎么跑

下面假设数据仓库与工具仓库并排放、行程在它的 `trips/` 下（`D=../<数据仓库>/trips`）：

```bash
JJJ_DATA_DIR=$D pnpm look --both          # 完整版 + 公开版并排开在 Chrome 里（dev，HMR；公开版那份逐请求现抹、只列 public 行程，看到的就是要发出去的）
JJJ_DATA_DIR=$D pnpm data:check           # 校验 plan.md / space.md，刷新 manifest.json，生成 calendar.ics
JJJ_DATA_DIR=$D pnpm build                # 完整版 → apps/web/dist
JJJ_DATA_DIR=$D pnpm build:public         # 公开版 → apps/web/dist-public；暂存目录 apps/web/.public-data 可直接翻
JJJ_DATA_DIR=$D pnpm check:built --public # 公开版产物的地图关口（故意用子路径 base 重放 worker 的历史坑；Cloudflare 上挂根路径，更简单）
```

`check:built` 的浏览器层要一个无头 Chromium（`npx playwright install chromium`）和 playwright-core（`JJJ_PLAYWRIGHT` 指过去）；找不到就跳过，结论写「浏览器层未验证」—— 跳过不是通过。工具仓库的 CI 装了它们，带 `--require-browser` 跑，跳过即失败。公开版只能用 `pnpm build:public` 构建：直接拿 `VITE_PUBLIC=1` 跑 vite build 会被拒绝（数据目录不是抹过的暂存目录，原样拷进产物就是没抹过的行程）。

不设 `JJJ_DATA_DIR` 就用仓库自带的 `apps/web/public/data`。`pnpm enrich <dir>` 也读它。

dev 服务器默认**只听本机**（127.0.0.1）：它能读全部私有行程、能把行程翻成公开，开在局域网上等于交给同一个 Wi-Fi 下的任何人。SSH / VS Code 的端口转发不受影响；要拿手机在局域网里看，显式加 `JJJ_DEV_HOST=0.0.0.0`。公开版 dev 的数据目录必须在工具仓库外面（数据仓库那样并排放就对了），放在仓库里它会拒绝启动 —— vite 能直接读仓库里的文件，会绕过抹除。

数据目录的规矩：行程目录名就是行程 id，只能有字母、数字、`_` 和 `-`，plan.md 的 frontmatter `id` 必须与它一致，否则 `data:check` 报错。没有 plan.md 的子目录（比如放头像的 `images/`）不算行程。`_` 开头的目录只给本地 dev 用，不进任何构建产物；指向数据目录外面的符号链接既不读也不发。

### `visibility`

frontmatter 一行：`visibility: public` 进公开版（抹过）；`private` 或不写只进完整版。拼错的值按 private 处理并警告 —— 忘了写不会把私事发出去。

本地 dev 的首页上，每张行程卡右下角有一枚「公开 / 私有」开关：点一下就改那份 plan.md 的这一行（只动这一行，其余一个字节不动），标成公开的行程下次 `build:public` 就上架、自动抹敏感信息。它只在 dev 服务器上有 —— 线上是静态托管，没有写路径，那里只画一枚静态角标。改完照常 commit、推数据仓库，工作流才会把它发出去。

### `space.md`

数据目录根下一份，frontmatter 是名片，正文是自由 Markdown。没有这份文件首页显示工具默认头部。

| 字段 | 必填 | 说明 |
|---|---|---|
| `name` | 是 | 名片名字 |
| `handle` | 否 | 显示成 @handle |
| `avatar` | 否 | 头像，相对 space.md 的路径 |
| `bio` | 否 | 一句话简介 |
| `links` | 否 | `{label, url}` 列表 → 名片上的链接 chip |
| `tips` | 否 | 打赏入口：`{label, image}` 二维码图片 或 `{label, url}` 链接，**二选一**；有一项就长出「☕ 打赏」按钮，点开底部抽屉；公开版与完整版都显示 |

`data:check` 会检查 `avatar` 与 `tips[].image` 指向的文件真的在数据目录里，否则线上是一张裂图。本地路径必须相对数据目录：`./avatar.png` 会被规范成 `avatar.png`，以 `/` 开头或带 `..` 的会被警告并忽略。名片的文件原样进公开版，所以只认图片（png / jpg / webp / svg），也不能放在行程目录里（`<行程>/cover.png` 会把那份行程的目录名带出去，哪怕它是私密的）：前者警告并忽略，后者 `data:check` 报错、`build:public` 拒绝。写的路径与真实位置都算：名字是图片、实际指向 `profile.md` 或行程目录里文件的符号链接，写在行程目录里、指到别处的，同样报错、拒绝。

### `profile.md`（个人信息库）

数据目录根下一份，记你自己的常用信息 —— 本期是**常用住址**：住址写一次，所有行程用 `home: 家` 按名字引用，名字自动带上城市（「家（洛杉矶）」）。格式见 [`TRIPMD_SPEC.md`](./TRIPMD_SPEC.md)「个人信息库」。

- **它永不上线。** 完整站、公开站、本地开发服务器都不发它（直链 404），构建产物里也没有它；网站上的 plan.md 是补全后的，里面有住址的名字和坐标，**没有门牌**。
- **完整站**：家钉在门口，进出家的那几段可以算真实路线（`pnpm enrich <行程目录>`，坐标查好之后）。**公开站**：家钉在城市中心，那几段画虚线，只留交通方式；门牌与门口坐标进抹净检查的黑名单。
- **城市中心**：公开站钉在 `city_coord`；有门口坐标却没有它时，`data:check` 提醒（公开站只能退回门口坐标取 1 位小数）。
- **查坐标**：门牌填好后 `JJJ_DATA_DIR=$D pnpm enrich --profile`，核对后 `JJJ_DATA_DIR=$D pnpm enrich --profile --apply` 写回（在工具仓库里跑；两次都要带 `JJJ_DATA_DIR`）。这一步把门牌发给 OpenStreetMap 的公共查询服务，每条一次；屏幕和过目清单上只有住址的名字、城市与坐标，没有门牌。行程的 `--geocode` 永远不碰它。

## 三、抹除规则速查

规则是 `packages/tripmd/src/sanitize.ts` 里的一张逐字段策略表：每个字段写明公开、拿掉还是改写，schema 新加的字段不写规则就编译不过。拿掉的敏感值同时进黑名单，构建时去扫公开版（见下一节）。正文（标题、摘要、全文、变体、附录）原样公开 —— 只有两个例外，都在下表里：接驳卡的正文清掉，每个事件的预订信息拿掉。

| 块 | 规则 |
|---|---|
| 长途 `trip-transports` | **家门口那端由你写明**：每条交通加 `hide: from`（去程）/ `hide: to`（返程）/ `hide: [from, to]`，被藏那端的地点、时刻、日期都不发，地点进黑名单。**没写就两端都发** —— 工具不猜哪端是家（旅伴晚一天到、单程、往返写成一条，猜错的都是家门口的机场）。出发日不是事件那天时（夜行车）照写 `dep_date`，免得公开版先到后发。没被任何事件引用的长途整条不发。承运、班次、舱位、座位、行李、退改、全程时长、中转、分段、备注全抹。**钱**：行程中间的长途（没写 `hide` 的）票价与 `cost` 照发，那是照着走一遍的人也要花的；带 `hide` 的去程、返程不发，从哪出发、买的什么票每个人都不一样 |
| 住宿 `trip-stays` / 租车 `trip-rentals` | 原样公开，**包括 `cost`**（真实成本，读者照着订也是这个价）；只有指向民宿或住宅（`home`）的那条住宿抹 `note`（入住说明、门锁密码最常写在那里） |
| 地点 `trip-places` | `category: homestay`（民宿）坐标四舍五入到两位小数（约 1 公里），`category: home`（自己家、朋友家）只留一位小数（约 10 公里，城市级）—— 从个人信息库补进来的住址钉在它的城市中心（`city_coord` 取一位小数）；两者都删 `en` / `note` / `url` / `gmaps_place_id`（任何一个都能反查到门口），并标成区域（`area: true`）；其他类别是公开商业地址，原样。没被任何事件、通勤、住宿、租车引用的地点不发 |
| 进出民宿、住宅的路 | 一端是民宿或住宅的 `to_next` / `from_stay` / `to_stay`，以及住在那里的早上出门、晚上回去那段（住宿名与地点名写得不一样也算），去掉时长、距离、说明与路线 —— 「开 90 分钟到某景点」会把模糊过的位置算回来。从家出门 / 回家（frontmatter `home:`）那段同样只留交通方式 |
| 硬约束 `trip-constraints` | **整块不进公开版**：它全站没有任何渲染，却会随 plan.md 发出去，而 label / note 里常写着班次号、确认号、倒推链 |
| 接驳卡的正文 | 引用了**带 `hide` 的长途**的事件，其摘要、全文、注意条目、变体、预订块**全清**，挨着它的两段路（进来的与出去的，`to_next` / `from_stay`）的 `label` / `note` 也清 —— 这些卡讲的是你自己的接驳（谁几点落地、经哪里回、走到哪个站刷什么卡、几点前还车），票面抹了它们却在正文里复述。抵达的接驳在卡后、离开的在卡前，所以两边都清。卡落在**家门口那头**（去程的卡在落地之前就结束、返程的卡在起飞之后才开始）时，它的地点、费用、前后两段路的时长与距离也不发，只被这类卡引用的地点整条不发 —— 那是家门口的机场、停车费、从家出发要多久。没写 `hide` 的长途（行程内部移动）事件正文与路照留 |
| 预订信息 | 每个事件的 `booking` 块（需预订 / 已预订 / 截止 / 备注）与 `needs-booking` 标记（待订）**全去** —— 那是你自己的订票进度，不是攻略。去在数据层，公开版的 plan.md 被人直接下载也看不到。你写在注意条目或正文里的「已订 16:00 场」这类话不归这条管，照发 |
| `calendar.ics` | 公开版不生成，资料页也没有订阅入口 |
| `geometry.json` | **过滤后**随行、不重算：只留公开版 trip 真会用上的记录。路线的键是地点 id、而地点 id 派生自英文名 —— 民宿的英文名往往就是门牌，记录里还存着算路时的精确坐标；原样拷等于从旁路把 plan.md 里抹掉的东西再发一遍。一端是区域的记录一律丢掉 —— 民宿和家在公开版里都标成了区域，和行程里本来就是区域的地点（「XX 一带」）走同一条规则（不靠坐标对不上 —— 坐标本来就只写到公开精度时，模糊后照样对得上），公开版画虚线。别对抹除后的数据跑 `pnpm enrich` —— 会把假端点算成一条真路 |
| 公开构建的 UI（`VITE_PUBLIC=1`） | 不画「待填」槽（连标签图标一起消失）、不画航班空骨架、不挂缺坐标 chip、不给日历入口 |

### 怎么读 `build:public` 的输出

- `✓ <id> 已抹除`：正常。
- `⚠ <id> <位置> 出现「…」（完整版里在 …）`：正文里（或硬约束的 label / note 撞上了别处的文字）出现了和完整版里被抹掉的值相同的字样。正文**按设计不抹** —— 附录预算表里写票价是你自己的决定。位置直接写成「Day 3 ·「出发」· summary」这样，照着去看一眼是不是你想公开的。
- `⚠ <id> 长途「…」第 N 条交通…在首日 / 末日，两端都会公开`：首日或末日的长途两端都写了、却没写 `hide`，多半是忘了标家门口那端。不拦截 —— 确实是行程内部移动就忽略。
- `⚠ <id> Day N「…」在被藏的那一端（长途「…」）：地点、费用与前后两段路的时长、距离都不发`：说明一句，不用处理。判错了（比如落地后在机场等旅伴的卡被当成了家门口）就看一眼那张卡和长途的时刻、日期写对没有。
- `⚠ <id> Day N「…」分不清在长途「…」的哪一端`：卡只写了「上午」「全天」，或长途没写那一端的时刻，它挂的地点照常公开、会钉在地图上。在家门口那头的话写上时刻。
- 直接失败、写着「公开版里仍有抹掉的值」：某个**结构字段**（事件的注意条目、通勤说明、住宿备注……）里出现了被抹掉的值，报错写明它在公开版里的位置和在完整版里的出处。多半是你在别处又写了一遍（比如把班次号抄进了注意条目）—— 改写那一处；它本该公开的话，回 `sanitize.ts` 的策略表改规则。

### 扫描器看不到的东西

抹净断言的黑名单就是策略表拿掉的那些值（去程返程的票价与金额、班次、座位、预订备注、长途备注、被藏的那端、民宿和住宅的 en / note / 坐标、硬约束），再加上行程用到的信息库住址的门牌。家的坐标连两位小数的写法也算（民宿的两位小数就是公开值，不算）。比对前统一大小写、全角半角与空白；编号与带数字的值再去掉连字符、空格、括号比一遍（`DL-167` = `DL 167`，`LAX (T2)` = `LAX T2`），复合班次逐段拆开（`·` `/` `→` `+` 都算分隔），民宿坐标连经纬互换、四位小数的写法一起找，数字按边界匹配；id、日期时刻、时区这些不是你写的字不扫。只有**够特异**的值在结构字段里命中才挡构建（带数字的编号、够长的文字、金额原文、精确坐标）；「SEA」「上海」这种短词、金额里抠出来的裸数字只提醒 —— 它们撞上别的名字、当场的套餐价很正常。只写在正文里的东西 —— 确认号、门牌、私人备注 —— 它不知道，也不会抹；换了措辞的地址（`Made-Up Rd`）、备注里抠出来的一截（取车码）它也认不出 —— 按词拆开去找，误报会多到没法用。事件的 `notes` / 正文（接驳卡除外）、住宿租车的 `note`（民宿、住宅那条除外）/ `refund`、`Journey.what`、附录正文都原样进公开版。

**把确认号、门牌这类东西写进这些地方，公开版就有。** 发布前 `grep -n '确认号\|门牌' apps/web/.public-data/<id>/plan.md` 一遍是值得的。

另外两条工具管不到的：frontmatter 原样进公开版（`subtitle` 里写了票价就发了）；地点的模糊只认 `category: homestay` / `home` —— Airbnb、朋友家标成了 `hotel` 就按公开商业地址原样发，分类是你自己标的。

`pnpm look --public` 走的是和 `build:public` **同一条**规则链（抹除 → 再解析 → 抹净断言），只答构建会落盘的那几种文件，其余 404；抹净断言过不去的行程在 dev 里回 500 —— dev 里看着对的，发出去就是对的。公开 dev 的应答里不带诊断与被抹掉的值：解析不过、不是 public、不存在的行程都是同一句「公开版里没有」，具体是哪种、在哪一行，看 `pnpm data:check` 与 `pnpm build:public` 的终端输出。两种 dev 都不发 `apps/web` 下的构建产物（`dist/` 等），以免过期的产物被当成页面读到。

## 四、建数据仓库

1. 在 GitHub 新建一个**私有**空仓库（不要初始化 README）。仓库名随意 —— 站点地址由 Cloudflare 项目名决定，与仓库名无关。
2. 布局：

   ```
   trips/
     space.md                 # 你的名片（第二节的表）
     profile.md               # 个人信息库（可选，第二节）：只在仓库里，永不上线
     avatar.png               # 名片引用的图片，路径相对 space.md
     manifest.json            # data:check 生成，提交它
     <trip-id>/
       plan.md
       geometry.json          # pnpm enrich 生成的路网缓存（可选）
   .github/workflows/publish.yml
   .gitignore                 # 写一行 calendar.ics —— 它每次构建都重新生成
   ```

3. 把工具仓库的 `templates/publish.yml` 拷成 `.github/workflows/publish.yml`。它钉着发布它的那个工具版本（`JJJ_TOOL_REF`）；想用更新的版本见第六节。不要完整站的话删掉最后那一步。
4. 提交、推上去。第一次推送时工作流会在部署那一步失败（Cloudflare 的 Secrets 还没配）—— 正常，前面的校验与构建两步已经替你把数据过了一遍关。第五节配完再推一次，或者在 Actions 里手动 Run workflow。

> **一台机器上有两个 GitHub 账号**（比如工作号与个人号）：默认密钥推个人仓库会 403。给个人号单独一把密钥和一个 SSH 别名，远程写成 `git@<别名>:<个人账号>/<仓库>.git`，再在仓库里设 repo-local 的 `user.name` / `user.email`：
>
> ```bash
> ssh-keygen -t ed25519 -C you@example.com -f ~/.ssh/id_ed25519_personal   # 公钥贴到 github.com/settings/keys（登录个人号）
> cat >> ~/.ssh/config <<'EOF'
> Host github-personal
>   HostName github.com
>   User git
>   IdentityFile ~/.ssh/id_ed25519_personal
>   IdentitiesOnly yes
> EOF
> ssh -T git@github-personal     # 应回 Hi <个人账号>!
> ```

## 五、Cloudflare 五步

```bash
npx wrangler login
npx wrangler pages project create <public>  --production-branch main   # 公开站
npx wrangler pages project create <full>    --production-branch main   # 完整站
```

1. 建的都是**直传**项目，不连仓库 —— Cloudflare 永远拿不到源文件，只拿产物。项目名就是地址：`https://<public>.pages.dev` 与 `https://<full>.pages.dev`。
2. **只给完整站**挂 Access：Zero Trust → Access → Applications → Add an application → Self-hosted：Application domain 填 `<full>.pages.dev`，再加一条 `*.<full>.pages.dev` 盖住预览域；Policy：Allow · Include · Emails（同行人的邮箱）；Authentication → 只留 One-time PIN；Session duration 30 天。公开站什么都不挂。
3. API Token：My Profile → API Tokens → Create Token → Custom → 权限只给 `Account · Cloudflare Pages · Edit`。
4. 数据仓库 Settings → Secrets and variables → Actions：Secrets `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`；Variables `CF_PROJECT_PUBLIC=<public>`、`CF_PROJECT_FULL=<full>`。
5. 再推一次 main（或 Actions → Run workflow）→ 两个站同时上线。手机浏览器给完整站登一次验证码 —— 会话 30 天，出发前先登。收不到验证码，先查填进去的邮箱有没有多出来的空格或点号 —— Access 照字面比对名单，对不上就不发码，也不报错。

`*.pages.dev` 的预览域每次部署都会多一个 `<hash>.<project>.pages.dev`；公开站无所谓，完整站靠第 2 步那条通配规则一并挡住。

### 完整站的日历订阅（可选）

完整站挡在 Access 后面，日历 App 轮询订阅地址时带不了登录态，只会拿到登录页。做法和 Google 日历的「私密 iCal 地址」一样：订阅文件另放一份到带钥匙的路径 `cal/<钥匙>/<行程>.ics`，Access 只对 `cal/` 放行。地址里的钥匙猜不到，**链接本身就是钥匙**：拿到链接的人不用登录就能看到那份行程的完整日历（含硬约束的备注），只发给自己和同行的人。住宅（自己家、朋友家）的事件只写地点名 —— 不写 `en`（它常常就是门牌），也不写坐标（`GEO`），门牌和门口坐标都不跟着订阅走。每份行程的钥匙各不相同，由下面这个总密钥派生：把一份行程的链接给旅伴，对方换个行程 id 也拿不到别的行程。

1. 生成密钥：`openssl rand -hex 24`（48 位，至少要 24 位，只能有字母数字 `_` `-`）。
2. 数据仓库 Secrets 加 `JJJ_CALENDAR_TOKEN` = 这串密钥。工作流只把它交给完整版构建那一步；公开版构建里出现它会直接报错。
3. Zero Trust → Access → Applications → Add an application → Self-hosted → 目的地类型选 **Public DNS**：Subdomain 留空，Domain 填完整站的正式网址（`<full>.pages.dev`），**Path 填 `cal`**；Policy 的 Action 选 **Bypass**，Include 选 **Everyone**。路径更具体的应用优先，于是只有 `cal/` 不用登录，其余照旧要登录。验证：`curl -I https://<完整站>/cal/x/y.ics` 应是 404 而不是跳登录页的 302；首页、`data/calendar.json` 仍是 302。
4. 再跑一次工作流。登录完整站 → 资料页 →「订阅日历」，按钮指向的就是带钥匙的地址，下面有一行红字提醒别外传。

换密钥 = 改这个 Secret 再发布一次，旧的订阅链接立刻失效，需要重新订阅。没配密钥时一切照旧，只是完整站上的订阅按钮点了会进登录页。

## 六、升级工具

数据仓库的工作流里只有一行决定用哪个版本的工具：`JJJ_TOOL_REF: vX.Y.Z`（工具仓库的 tag）。升级就是改这一行、推上去。

1. **先在本地用新版本跑一遍你的数据**：工具仓库切到那个 tag（或最新的 main），`JJJ_DATA_DIR=$D pnpm data:check && JJJ_DATA_DIR=$D pnpm build:public`。新版本可能把以前只提醒的写法改成报错（比如拼错的键离某个会影响结果的字段最近时），也可能改了抹除规则 —— 本地过了再推，线上那次构建就不会卡住。
2. **抹除规则变了，先改数据、再改 tag。** 比如长途的 `hide`：没写就两端公开。要先在数据里给去程、返程写好 `hide`、推上去，再改 tag —— 顺序反了，中间那次构建会把家门口的机场发出去。
3. 改 `JJJ_TOOL_REF`，推上去。日历订阅的钥匙改过派生方式的版本，升级后已有的订阅要重订一次（发版说明里会写）。
4. **模板里的检查步骤一起抄过去。** v0.14.2 起模板在部署之前多了一步「Keep the personal profile off both sites」：两份产物里只要有名叫 `profile.md`、或内容与它逐字节相同的文件就停下，什么都不发。它写在你的数据仓库里、不随工具版本走 —— `JJJ_TOOL_REF` 哪天退回不认识信息库的旧版本（v0.14.0 之前），它会被原样拷进完整站，靠这一步拦住。

示范行程 `showcase-seattle-2026-10` 是从一份真实行程抹出来的：`JJJ_DATA_DIR=$D pnpm showcase:refresh <trip-id>`（产物永远写进工具仓库自己的 `apps/web/public/data/showcase-seattle-2026-10`），重跑后 `git diff` 一眼看出抹没抹干净。

## 七、上线后的验证清单

公开站：

- [ ] 首页是名片 + 行程卡；没有「N 项待订」，没有「公开」角标
- [ ] 写了 `hide` 的那端不见了（去程只剩到达端、返程只剩出发端），没有虚线「待填」框；这些接驳卡没有正文和注意条目
- [ ] 住宿 / 租车卡有金额；去程、返程的票面没有票价
- [ ] 地图上民宿针落在约 1 公里格点、家落在约 10 公里格点，进出民宿和家那几段是虚线；从家出门、回家那几段只有交通方式，没有时长和说明
- [ ] 资料页没有日历 chip；直链 `data/<id>/calendar.ics` 404
- [ ] 直链 `data/profile.md` 404（完整站登录后也是）
- [ ] `data/<id>/plan.md` 里没有 `trip-constraints` 块、没有 `number:` / `seat:`；`price:` 只出现在行程中间（没写 `hide`）的长途上

完整站：

- [ ] 打开先到 Access 登录页；登录后全部行程、待填槽照旧
