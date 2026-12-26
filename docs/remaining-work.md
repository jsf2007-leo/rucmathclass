# 还没解决的问题

这里只保留已确认而尚未修复、发布或验证的事项。完成后删除对应条目。以往的发布结果见[历史记录](development.md#历史发布记录)。

## Cloudflare 检测与统计脚本

2026-11-01 通过 Cloudflare API 确认，班级站已开启 Bot Fight Mode 的 JavaScript 检测和 Web Analytics 自动注入。当次核验通过了登录、当时的背词页和 AI 流程。当时的页面安全规则（CSP）阻止了这两类脚本。先核实线上是否仍有这个问题。

候选修正方案是在 CSP 响应头中使用每次响应独立的 nonce，并允许统计脚本来源。先在测试环境核对注入后的 HTML、CSP 和发布核验器，再安排线上配置变更。实现依据见 [Cloudflare 检测脚本与 CSP](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/javascript-detections/#if-you-have-a-content-security-policy-csp) 和 [统计脚本的 CSP 要求](https://developers.cloudflare.com/web-analytics/faq/#what-do-i-need-to-add-to-my-content-security-policy-csp)。

## 需要在线上验证

- 用两个获准的测试账号核对注册、邮件确认和找回密码。切换账号后，分别检查阅读答案和对话有没有混在一起。模拟账号通过了本机检查，真实账号还没验证。
- 核对班级助手实际使用的模型和额度。有回答也可能是备用模型在工作。另查登录后的语音缓存和断线恢复。
- 本机已用模拟时间核对目录和首页跨日。线上定时发布仍需核实。

## iCloud 同步冲突

2026-11-21 作者决定把仓库留在 iCloud 同步的桌面目录。依赖按[本机依赖与 iCloud](development.md#本机依赖与-icloud)的做法处理。`dist/portraits/` 里有同名加编号的图片。发布前检查独立构建的目录，勿直接上传 `dist/`。`.cache/retired-portraits-*/` 里的旧肖像有些只剩带编号的文件，不能凭文件名当作重复副本删除。
