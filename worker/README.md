# 班级站 AI Worker

这是单独发布的 Cloudflare 服务。它提供答疑、语音、每日法语阅读、今日定理、Parole 和书目。前端发布命令不会发布它。

| 要找什么 | 入口 |
| --- | --- |
| 路径、方法与访问校验 | [index.js](src/index.js)、[requestAccess.js](src/requestAccess.js) |
| 聊天和模型选择 | [chat.js](src/chat.js) |
| 语音与音频缓存 | [tts.js](src/tts.js) |
| 阅读生成、提示词与公开查询 | [定时任务](src/lectureGeneration.js)、[出题要求](src/lecturePrompt.js)、[读取接口](src/lectureRoute.js) |
| 超时、取消与正文大小 | [requestScope.js](src/requestScope.js)、[requestBody.js](src/requestBody.js) |
| 跨域请求与返回格式 | [http.js](src/http.js) |
| 名称、路由与限流设置 | [wrangler.toml](wrangler.toml) |

## 两个网址都要检查（2026-12-26 确认）

`rucmathclass.com` 和 `www.rucmathclass.com` 各有五条接口规则。发布后分别打开阅读目录、当天文章和书架。检查 `/api/lecture`、`/api/daily/当天日期` 和 `/api/resources` 返回的是 JSON。缺少规则时，服务器也会返回 200，但内容是首页。未登录时，答疑和语音应返回 401。

## 账号与权限

聊天和语音都要求当前账号的访问令牌。每次请求先验证身份，再调用模型或读取缓存。跨域限制只决定网页能否读取响应，不能代替服务端身份校验。这里验证账号有效，不额外确认班级成员资格。

不要把认证请求改成 `redirect: 'error'`。Cloudflare 的运行引擎不支持它，会在发出请求前报错；Node 中的假接口发现不了这个差异。现用 `manual` 拒绝跳转，避免令牌被带到另一个地址。[运行时测试](src/runtime.test.js) 会直接检查这件事。

语音的内部缓存只存音频，每次读取仍要验证身份。发给浏览器的音频不允许缓存，避免下一位使用者拿到前一位的结果。

模型清单查询失败时会使用代码中的候选名称。这不能保证模型仍存在或有额度，不应向用户承诺“免费”或“始终可用”。

## 配置与验证

| 线上私密变量 | 用途 |
| --- | --- |
| `GEMINI_API_KEY` | 答疑和语音合成。 |
| `OPENAI_API_KEY` | 助手答疑、每周书目更新和每日阅读补稿。 |
| `SUPABASE_URL` | 班级站用于验证账号的 Supabase 项目地址。 |
| `SUPABASE_ANON_KEY` | 验证账号时使用的公开项目密钥。 |

模型密钥只配置在 Worker。认证项目应与班级站前端一致。anon key 不能用拥有管理权限的 service-role key 或用户令牌代替。前端的 `VITE_` 配置不会自动传给 Worker。

本地配置放在 `worker/.dev.vars`。从仓库根目录运行 `npm test -- worker/src`、`npm run lint`、`npm run worker:check`；最后一条只打包，不发布。`npx wrangler dev --config worker/wrangler.toml` 启动开发服务，仍可能请求真实模型。

生产变更需要明确授权。认证协议有变化时，一起准备前端和 Worker，并核对真实账号流程。检查未通过时保留现场，不通过关闭认证来恢复访问。

过去核实过的版本见[历史发布记录](../docs/development.md#历史发布记录)。真实认证、模型可用性、Cloudflare 缓存和连接中断仍需线上验证。本仓不用于判断或发布 Raccord。

## 今日定理和 Parole

作者于 2026-11-22 确认按月写稿。`GET /api/daily/YYYY-MM-DD` 允许匿名读取，返回 `{ date, theorem, parole }`。定理包含标题、条件与结论、纯文本公式、讲解，以及预先生成的 `displayHtml`。Parole 包含原文、译文、作者和可选出处。按北京时间零点换日，无效日期和未来日期返回 404。

路由和答疑工具都可调用 `getDailyContent(env, date)`。省略日期可读今天，日期无效或尚未到来时返回 `null`。函数读取现有 `LECTURE` 中的 `daily:YYYY-MM-DD`。临时读不到数据时，同一运行实例优先使用今天读过的稿件。没有读过或确认缺稿时，返回当天的静态稿。[读取函数](src/dailyStore.js) · [写稿与写入命令](../docs/development.md#定理和-parole-每月写稿)

## 每日法语阅读

`GET /api/lecture` 按日期升序返回日期、难度和标题。`GET /api/lecture/YYYY-MM-DD` 返回当日全文。两条路由都允许匿名读取。每天以北京时间零点为界。未来日期、无效日期和未发布的文章返回 404。

定时任务每 15 分钟检查今天和明天的文章。已有正稿就不补写。人工发稿见[每月写稿](../docs/development.md#每月写稿)。正文直接取自存储，目录最多缓存五分钟，最迟到北京时间零点失效。不同地区收到更新的时间可能相差几分钟。

缺稿时先检查 `LECTURE` 里对应日期的记录。

| 记录 | 怎样理解 |
| --- | --- |
| `day:日期` | 正文和目录信息一起写入。稿件日期未到时，公开接口仍然返回 404。 |
| `pending:日期` | 待处理。已有任务编号就继续查询。密钥缺失、请求被限流等原因可看 `pollError`。 |
| `pending:日期:submission` | 即将提交或刚提交。未收到回执时，等至少两分钟再计入一次尝试，避免立即重复提交。 |
| `result:日期` | 发生过失败或错过日期时的结果，含已知原因。直接成功的日期可能没有这条记录。 |

先试 Sol，前三次都没有合格稿件再试 Astra，合计最多五次。缺少配置或服务明确返回临时错误时，先等服务恢复。已取得编号的任务可跨午夜继续查询，最长一天。到期仍无稿件时，检查失败原因，必要时补入人工审过的稿件。

同一实例会跳过正在处理的日期。不同实例也会先核对提交记录，但 KV 同步有延迟，不能保证跨地区只提交一次。补稿费用单独计算，不受答疑月度额度限制。

### 在本机验证 cron

离线验证运行 `npm test -- worker/src/lecture.test.js`。测试用假接口触发 scheduled 入口。

要在本机调用真实模型，先配置开发用密钥。本机运行也可能产生费用，先确认授权。然后在一个终端启动以下服务。

```bash
npx wrangler dev --local --test-scheduled --config worker/wrangler.toml --port 8787
```

在另一终端触发定时任务。首次调用提交缺稿日期的任务。几分钟后再次调用可查询结果。文章写入本地 KV。

```bash
curl -fsS 'http://127.0.0.1:8787/__scheduled'
```

## 助手如何取资料

聊天入口先向 Supabase 验证用户身份。Sol 通过 Responses API 按需查询站内资料。首页和答疑工具都通过 `getDailyContent` 读取指定日期的定理和 Parole。KV 缺稿时，两处都使用该日期的静态稿。

阅读工具从 `LECTURE` 读取已发布的索引和全文。书目工具与资源页共用每周更新的目录。个人作答和历史对话通过 PostgREST 查询，每次只传来访者的 JWT 和项目 anon key。查询固定带上已验证的用户 ID，数据库按三张表各自的 RLS 策略检查归属。

问题最多 4,000 个字符。网页从最近 20 条消息中取完整对话，当前问题也算一条。后台优先保留最近的问答，单条历史回答最多 20,000 个字符，总计最多 80,000 个字符。过早的图片和重新打开历史后未上传的图片，模型看不到。

使用 `Accept: application/x-ndjson` 时，网页逐段显示回答，收到完整回答才保存。参考资料单独成段，避免接在公式、表格或代码末尾。旧版客户端仍可接收 JSON。

班级助手默认使用 `gpt-6.2-sol`。所有账号共用每月 55 美元的 Sol 预算。按北京时间计算，每人每天最多联网 10 次。当天次数用完后，Sol 仍可查站内资料。如果还没查询站内资料，主模型不可用时可以清除临时文字，改用 Gemini。备用模型无法联网或查阅本站记录。如果主模型查过站内资料后中断，就请同学稍后再试。普通请求返回 HTTP 424。逐段发送的回答已经返回 HTTP 200，后续消息用 `{"error":424}` 标明中断。

每次请求 Sol 前，Worker 在现有 `LECTURE` KV 中写入 `usage:月份:请求编号:reserve`，预留输入、输出和可能发生的一次搜索费用。取得用量后写入同一请求的 `:settle`，按输入和输出的 token 数及实际搜索次数估算费用。如果无法取得用量，这次请求仍按预留金额和预留的搜索次数计入额度。KV 的跨地区同步有延迟，并发请求可能让用量略超限。如果已经收到完整回答但结算记录未写成，保留预留金额，仍交付这份回答。月度限额只约束答疑和书目中的 Sol 请求。阅读补稿、备用模型和语音另计。估算依据见 [Sol 定价](https://developers.openai.com/api/docs/models/gpt-6.2-sol)与[联网计费](https://developers.openai.com/api/docs/pricing)。

## 六架书目的每周更新

公开的 `GET /api/resources` 和助手的书目工具读取同一份目录。KV 缺书目时，两者都使用 `src/data/resourceCatalog.js` 的六架初版。浏览器也随包保存这份初版。

每周一北京时间 05:07 检查书目。先检查主链接和附带教材，再联网找资料，最后独立复核来源、学科、费用和难度。每周最多新增五条、删除三条，每架最多六条。[受保护的书目](../src/lib/resourcePolicy.js)不能下架。失效的链接可以换成同一作品的新地址，同时占用一个新增和一个删除名额。

新书目通过检查后，先把旧版存入 `resources:backup:版本号`，再切换 `resources:current` 并读回核对。保留最近八份。切换前检查失败时，仍是旧版。若只清理旧备份失败，日志会显示 `published-cleanup-pending`，新版已经生效。写入结果不明时先读回，切勿盲目重发。

### 恢复书目

先确认目标和备份，避开每周更新。下列命令只操作本机。连接线上需要把 `--local` 换成 `--remote`，恢复前须取得明确授权。

```sh
node scripts/rollback-resources.mjs --local --list
```

- `--list` 只查看当前版本、上次尚未清理的恢复记录和各份留底。确认没有未完的操作后，去掉 `--list` 就会回退一版。连续回退时，仍能按编号找到首次回退前的版本。
- 当前书目损坏，把 `--list` 换成 `--to 留底编号`。原文会另存到 `resources:damaged`。书架还能打开，可能只是显示了随站发布的初版。
- 操作中断时，先用 `--list` 核对。上次的恢复记录还在，确认留底编号后用同一编号的 `--to` 继续。若当前版本已经是恢复后的版本，只清理进度。恢复记录已清除时，不要重复回退。最后核对 `/api/resources` 和助手工具里同一本书的标题及链接。
