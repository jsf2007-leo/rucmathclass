# Carnet de classe · 班级网站

这是一个中法双语的班级网站。首页用横向翻页呈现定理、引语和各页入口。书架和每日法语阅读向所有人开放。登录后，阅读答案和 AI 对话历史按账号保存。

维护从 [CLAUDE.md](CLAUDE.md) 开始。页面、后台服务和数据库分别更新。核对线上情况时，要确认这三处各自的版本与配置。

## 本地运行

使用 `.nvmrc` 指定的 Node 版本。本机新建工作目录时，按开发文档准备依赖。缺少依赖时运行 `npm install`。[本机依赖与 iCloud](docs/development.md#本机依赖与-icloud)

```bash
npm run demo
```

这是使用假数据的本地网站，不读取真实服务配置。假账号和密码会显示在终端。重启演示并重新打开页面后，假数据会重置。用 `npm run demo -- --help` 查看登录、阅读、答疑和异常场景。

需要比较页面改动时，在仓库根目录运行下面的命令。

```bash
npm run compare -- --base mathclass/main --scene lecture-day
```

“改前”取指定提交，“改后”取当前工作区。两边共用假数据。手机和桌面拼图保存在 `output/playwright/comparisons/`。首次使用先运行 `npx playwright install chromium`。更多场景见命令的 `--help`，不在文档里另列一份。

调试本机代码时也可以用开发模式。此时阅读和书架仍用样稿，账号和答疑可能连接真实服务。

```bash
npm run dev
```

封面的 60 张 WebP 肖像和统一清单已经随 Git 入库。图片总量约 670 KB。照片按可见区域加载。开发和构建会先离线检查素材，正常启动不需要临时下载图片。

需要登录时，把 `.env.example` 复制成 `.env.local`，填写 Supabase URL 和公开的 anon key。不要填 service-role key。没有这两个配置时，公开页面仍能打开，账号功能不可用。

`npm run dev` 用样稿展示阅读内容。配好账号服务后，作答和对话仍可能同步到真实账号。答疑默认请求班级网站的 `/api/chat`，也可以用 `VITE_AI_ENDPOINT` 指向模拟服务。只试页面请用 `npm run demo`。

## 现在有哪些页面

| 地址 | 实际功能 |
| --- | --- |
| `/` | 肖像封面、阅读入口、每日定理、书架入口、引语。登录后增加答疑入口 |
| `/resources` | 六架书目。刷新后停在刚才那一架。取不到书目时使用随站发布的初版 |
| `/lecture`、`/lecture/日期` | 按日期选读法语文章。正面作答，背面看逐句讲解和原文依据。 |
| `/assistant`、`/assistant/:id` | 登录后从列表新建或继续一段对话。可附图提问，回复支持 Markdown 和公式。 |
| `/login`、`/reset-password` | 登录、注册、邮箱验证码和密码重置 |

旧地址 `/vocabulary` 跳转到阅读档案。背词实现保存在 [归档目录](docs/archive/vocabulary/)。

路由以 [App.jsx](src/App.jsx) 为准。旧推荐地址 `/resources/curate` 会回到书架。旧相册、协作台和 Web3 等入口已停用。

## 维护入口

| 需要了解 | 说明 |
| --- | --- |
| 阅读进度、账号和对话怎样保存 | [代码分工](docs/architecture.md) |
| 如何准备内容、检查、发布和恢复 | [开发与验证](docs/development.md) |
| 哪些排版和翻页细节要保留 | [界面约定](docs/design-constitution.md) |
| 答疑、阅读和书目服务在哪里 | [Worker 说明](worker/README.md) |
| 还有哪些问题和未验证的情况 | [待办](docs/remaining-work.md) |
