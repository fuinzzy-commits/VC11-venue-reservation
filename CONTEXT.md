# CONTEXT.md —— 项目上下文

> 更新日期：2026-12-24（实验七后功能完善）

## 目标

高校体育馆的无人值守预约与到场核验系统（自由校园课题）：学生全程自主完成「预约 → 审批（信誉分自动）→ 定位核验入场 → 使用 → 核验离场」闭环，管理员只处理统计与例外（未到场核实、导出）。信誉分体系约束行为：未到场扣 2 分、超时扣 1 分、低于 6 分自动驳回、每月重置。

## 现状（截至实验五）

- 后端 Node.js + Express 单文件 `server.js`，41 个 API；前端 Vue 3（`public/`，无构建步骤），`node server.js` 启动于 3001 端口，已绑定 0.0.0.0 并打印局域网访问地址。
- 数据：用户/会话/入学名单在 SQLite（`app.db`，Node 内置 `node:sqlite`）；场地/时段/预约/通知在 `data.json`。旧 JSON 已自动迁移并留有 `.bak`/`data.users.backup.json` 备份。
- 安全：全部需身份接口 100% 会话守卫（401/403）；注册学号 12 位且必须在入学名单、手机号可选但须 11 位；口令 scrypt 哈希；广播通知按用户独立记已读（`read_by`）。
- 功能补强第二轮（v1.3）：三档审批（≥8 自动、6~8 人工审批、<6 驳回）、预约改期、场地维护状态、日历视图之外的个人统计、导出筛选与名单导出、备份查看/在线恢复 data.json、通知长轮询实时推送、PWA（manifest+SW）与移动端适配；门禁②新增内容级语义校验（状态/时间序/重复占用/候补/通知/SQLite 角色与信誉分）。
- 功能补强（实验七后）：开场前 60 分钟禁退（学生，管理员除外）；跨场地时间冲突校验；满员候补队列（取消释放名额按顺序自动递补并通知）；前端「日历视图」（场地×时段网格）；自然语言预约助手 `/api/assistant/parse`（本地规则解析，候选确认后下单）。
- 数据文件 `data.json` 新增 `waitlist` 数组（候补记录），`loadData()` 自动补齐缺失字段。
- 工具：`tools/venue-tool.js`（只读查询场地占用/统计），边界声明在 `tools/registry.json`，调用记录 `tools/call-log.jsonl`。
- 测试：`test-smoke.js`（冒烟 7 条）、`test-contract.js`（契约 6 条，依据 `docs/api.md`）、`test-register.js`（注册 11 条）、`test-session-check*.js`（会话 21+ 条）、`test-checkout-chain.js`（链路贯通，含 130 秒真实超时）、`perf-test.js`（性能对照）。
- 门禁：`npm run check`（敏感扫描 → 数据完整性 → 自动备份到 `backups/` 滚动保留 5 份 → 一键回归，自动起停服务）；提交拦截钩子 `tools/pre-commit.js`（`.git/hooks/pre-commit` 已安装）；协作规则与禁止栏见 `AGENTS.md`。

## 约定

- 接口约定文件：`docs/api.md`（当前约定入场核验的成功字段与失败种类，契约测试以此为据）。
- 身份一律以会话 token 为准（`Authorization: Bearer`，下载类接口可用 `?token=`），请求体 `user_id` 不被信任。
- 会话 24 小时过期，持久化在 SQLite，重启后仍有效。
- 每个动作独立 git 提交，提交信息写明动作类型。
- 测试运行方式：先 `node server.js` 启动服务（3001 端口，无需种子/迁移脚本——旧 JSON 首次启动自动迁移），再依次 `node test-smoke.js`、`node test-contract.js`、`node test-register.js`、`node test-session-check3.js`；`test-checkout-chain.js` 含 130 秒真实等待。

## 不做（本期明确不做的）

- 不做真实支付（`price` 字段仅展示）。
- 不做公网 HTTPS 部署与域名（无资源，部署另行安排）。
- 不做原生 App / 小程序（PWA 评估延后）。
- 不做时段库存的超卖悲观锁（单机 JSON 写入低并发可接受）。
- 不删除或放松既有测试来让报错消失。


## 交付收尾登记（实验七问题清单）

- 署名：`git config user.name` 已设为真实姓名「曾正阳」；此前历史提交作者为占位符「你的名字」，不再改写历史，报告中已说明。
- 分支处置：`feat/logout-all-ui` 内容已由主线 `cd9473f` 等价实现，登记后删除；`docs/health-version-note` 已合并后删除；冲突演练分支 `drill/conflict-a`、`drill/conflict-b` 演练完成后删除；现仅存 `master`。
- 标签：`v0.1`、`v0.2`、`v1.0`（`c64749b`）、`v1.1`（`89e6980`）、`v1.2`（`748a4e5`）、`v1.3.0`（当前 HEAD），此后每次正式演示前先打标签。
- 回滚演练：`git worktree add <tmp> v0.2` + `backups/rollback-drill/v0.2-state` 两数据文件 → 独立端口 3998 启动 → `/api/health` 返回 `version=1.1.0`（该标签对应 package.json 版本）、5 个场地 → 移除 worktree，主线数据未动。
- 启动脚本：`scripts/启动系统.bat`/`.ps1` 开头已切到项目根目录，修复双击时在 `scripts/` 下找不到 `server.js` 的问题。
