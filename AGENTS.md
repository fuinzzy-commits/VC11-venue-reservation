# AGENTS.md —— 助手协作规则（含禁止栏）

> 本文件是给 AI 助手与协作者的行动规则。改动接口、数据、测试前先读这里。
> 违反禁止栏的改动一律回滚，并在迭代复盘"五栏记录"中登记偏差与改进。

## 允许栏

1. 新增接口：允许，但必须先在 `docs/api.md` 增补约定，再写代码与契约测试。
2. 新增文件：允许，放在合理目录（tools/、docs/、test 前缀脚本）。
3. 修复 bug：允许，修复后必须跑 `npm run check` 全绿才可提交。
4. 更新文档：允许（CONTEXT.md、本文件"允许栏"）。

## 禁止栏

1. **未经人工确认，严禁修改 `docs/api.md`**，不得更改任何既有接口字段名、状态码与失败文案（契约测试以此文件为据）。
2. 严禁删除或放松既有测试（删断言、放宽期望、吞异常让报错消失均属假修）。
3. 严禁读写、提交 `.env`；严禁把密钥、口令、令牌、个人真实信息写入任何被跟踪文件。
4. 严禁手工篡改运行数据：不得直接编辑 `data.json` / `app.db` 来"伪造"系统状态（测试造数必须走接口或脚本并在用毕清理）。
5. 严禁改动 `tools/registry.json` 的 deny 清单来放行越权操作。
6. 严禁把 `data.users.backup.json`、`*.bak`、`backups/` 内容提交入库或外发。
7. 提交信息必须说明"改了什么、为什么"，禁止空消息。

## 门禁（每轮迭代必须过）

`npm run check` —— 组件自校验、敏感扫描、数据完整性、一键回归（随机端口自动起停）、全绿后自动备份。
未全绿不得提交；提交时 `tools/pre-commit.js` 会**强制执行**门禁（代码文件改动=完整回归，纯文档=quick 检查），`tools/post-commit.js` 对已入库内容做敏感审计（绕过 --no-verify 会记录到 `tools/bypass-log.jsonl`）。

## 门禁组件与回归套件管理（实验六红队检验后新增）

1. 门禁组件（tools/gate.js、pre-commit.js、post-commit.js、venue-tool.js、registry.json）受 `tools/integrity.lock` 哈希清单保护：改动组件后必须 `npm run gate:relock` 并在提交信息注明理由；未经 relock 的改动会被门禁①红。
2. 回归套件由门禁自动收集根目录全部 `test-*.js`，**新测试脚本无需登记即自动纳入**。
3. 排除清单（经人工确认登记，新增排除须评审）：`test-checkout-chain.js`（含 130 秒真实等待，单独手动运行）。历史废弃脚本（test-api/debug×3/features/final/fixed/login/my-reservations×2/new-server/reservation、session-check×2、add-admin、create-admin、debug×2）已于 2026-12-13 经评审清理删除——其中 add-admin.js/create-admin.js 含明文口令，是门禁敏感扫描的漏报根因。
4. 安装钩子：`npm run setup`（详见 README）。
