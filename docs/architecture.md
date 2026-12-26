# 代码怎么分工

先从 [App.jsx](../src/App.jsx) 找页面，再沿下面的入口找实现。不要根据归档稿恢复已经下线的功能。

| 要改什么 | 从哪里看 |
| --- | --- |
| 登录与密码重置 | [AuthContext](../src/context/AuthContext.jsx)、[authSession](../src/lib/authSession.js)、[authBackend](../src/lib/authBackend.js)、[usePasswordReset](../src/hooks/usePasswordReset.js) |
| 每日文章与档案 | [Lecture](../src/pages/Lecture.jsx)、[useLectureLibrary](../src/hooks/useLectureLibrary.js)、[Worker](../worker/README.md) |
| 阅读作答与同步 | [lectureAnswers](../src/lib/lectureAnswers.js)、[本机记录](../src/lib/lectureAnswerStorage.js)、[云端保存](../src/lib/lectureAnswersBackend.js) |
| 答疑与历史 | [assistantArchive](../src/lib/assistantArchive.js)、[assistantConversation](../src/lib/assistantConversation.js)、[assistantClient](../src/lib/assistantClient.js)、[aiAssistantBackend](../src/lib/aiAssistantBackend.js) |
| 书架 | [useResourceCatalog](../src/hooks/useResourceCatalog.js)、[resourceBackend](../src/lib/resourceBackend.js) |
| 首页与翻页 | [Home](../src/pages/Home.jsx)、[usePageFlip](../src/hooks/usePageFlip.js)、[useHomeWeather](../src/hooks/useHomeWeather.js) |
| 页面下载与失败恢复 | [pageLoaders](../src/routes/pageLoaders.js)、[PageBoundary](../src/components/PageBoundary.jsx)、[boot-start.js](../public/boot-start.js) |
| 服务端答疑和语音 | [Worker 说明](../worker/README.md) |

[导入规则](../.eslintrc.cjs)让页面通过独立模块调用服务。数据读写不依赖页面，便于单独核实保存顺序。每个账号分别管理作答和对话。切换账号时停止旧请求，新的登录事件优先于迟到的初始化结果。

## 阅读与作答

1. [阅读目录](../src/hooks/useLectureLibrary.js)在空闲时预取最新三篇。打开文章后再取前后两篇。按北京时间换日，目录会更新，正在读的文章留在原处。暂时读不到正文时可以重试。文章确实不存在或格式错误时退回目录。
2. 身份尚未确定时不能答题。游客的选择留在本机。登录时把游客答案并入这个账号，同时清空游客记录。账号之间不共用答案。
3. [保存程序](../src/lib/lectureAnswers.js)先写本机，再和账号核对。正面在本机或账号保存成功后显示新选项。保存时翻到背面，也能看到刚选的答案。本机保存成功但尚未传到账号时，登录、网络恢复或重新打开文章都能再次尝试。两处都写不进去，页面撤销刚才的选择并提示重试。
4. 同一天的作答共用一行，每题按点击时间合并。没有时间的旧记录只补空缺。写入时检查读到的版本，其他设备已经改过则重新读取、合并。不要用整天的旧答案覆盖另一台设备刚做的题。

每个账号每天一条记录，按题号保存选项和作答时间，不保存题干和选项原文。重发同一天的稿件前，[发布检查](../scripts/lecture-batch/preflight.mjs)会拦下换题、调换顺序、改变选项或标准答案的操作。见[每月写稿](development.md#每月写稿)。

## 答疑与历史

[目录](../src/lib/assistantArchive.js)负责会话列表。[单段对话](../src/lib/assistantConversation.js)负责提问、草稿和保存。[选图](../src/hooks/useQuestionImage.js)只认最后一次选择。读图期间，回车和按钮都不能发送。图片不存进历史。失败的文字草稿留在本次打开的答疑页面，刷新前请自行保留。

回答显示出来之后，网页才向 Supabase 保存这一问一答。新对话和首轮消息一起写入。某一轮保存未确认，之后的成功不会消除提醒。刷新前先保留内容。遇到长回答，历史最多保存 20,000 个字符，截短时会保留说明。重新打开对话只取最近 200 条消息。发给模型的上下文更短，见[后台说明](../worker/README.md#助手如何取资料)。

删除时按账号、对话和上次看到的更新时间核对。如果本机刚追问过，时间可能已经变成本机写入的时间，还要核对消息总数。这样才能发现另一台设备插在中间的追问。未读到最新情况时，先刷新再决定。旧版单段历史另按消息编号和总数核对。

## 首页与书目

首页和书架末页按[北京时间](../src/hooks/useBeijingDate.js)请求同一份定理和引语，页面回到前台时也核对日期。浏览器优先沿用已收到的当天稿件。[后台读取](../worker/src/dailyStore.js)临时失败时，同一实例可以沿用当天读过的稿件。缺稿时，用随站发布的[静态稿](../src/lib/dailyContent.js)。（2026-11-22 确认按月写稿）

[书架](../src/pages/Resources.jsx)按地址末尾的 #shelf-序号 定位。翻页时替换当前地址，刷新仍停在这一架。每条书目只标一个学科名（2026-11-22 确认）。[读取旧书目](../src/lib/resourcePolicy.js)时先按链接、再按编号补学科名，找不到就只显示原有信息。

## 站内跳转与登录回跳

从首页进入栏目或从栏目返回首页时，[flipNav](../src/lib/flipNav.js) 记录来路和完整目标地址。路由到达目标时取走标记，查询参数和锚点都要相符。同一次到达可以多次读取来路，首页用它定位到原栏目。翻页标记不按时间过期。改道和浏览器后退都会作废尚未使用的标记。

[PageTransition](../src/components/PageTransition.jsx) 在换页前保留当前画面和滚动位置。目标内容就绪后开始动画，结束时移除副本。副本不能接收点击或键盘焦点。阅读和答疑根据实际离开、到达的地址判断上抽或收回，因此页内返回和浏览器后退方向一致。

从答疑进入登录页时，浏览器记下列表或对话的完整地址。取得会话后，[Login](../src/pages/Login.jsx) 校验来路，直接回到原地址。上一条历史记录确实是刚才的答疑页时，返回那条记录。刷新过登录页时，用校验过的地址替换登录页。[回跳校验](../src/lib/loginReturn.js) 只接受本站答疑路径。直接打开登录页或来路无效时，登录成功后显示欢迎页。

## 数据和同机服务

[启动脚本](../public/boot-start.js)独立于页面代码。入口文件下载失败时，仍能显示重新加载按钮。构建时按内容为脚本命名。

当前代码使用 `lecture_answers`、`ai_conversations`、`ai_messages`，登录由 Supabase Auth 处理。旧推荐、相册和 Web3 地址只是跳转。旧 SQL 和旧数据仍在，不代表产品入口应恢复。

2026-09-27 核对了当时的 `review_states`、`ai_messages`、`profiles` 和旧书架表 `resources`。匿名请求只检查响应状态，前三张表返回 401，旧书架返回 200。这次核对不含后来增加的 `lecture_answers` 和 `ai_conversations`，也没有验证两个真实账号能否各自读写自己的记录。

同次核查发现，新表默认可能得到过多授权。现有表的修正不能保护以后新建的表；新增或重建表时必须明确授权。当前定义和只读核查入口见 [开发说明](development.md#数据库文件)。旧 SQL 不能按顺序整段重跑。

Raccord 是另一个仓库。本仓不能作为它的数据库、发布目录或线上配置依据。班级网站和其他服务共用一台服务器。发布时只能改动班级网站的固定目录。过去核实过的版本与备份位置见[历史发布记录](development.md#历史发布记录)。
