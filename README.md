# VC11 体育馆场地预约系统

高校体育馆的无人值守预约与到场核验系统：学生预约 → 信誉分自动审批 → GPS 定位核验入场 → 使用 → 核验离场；管理员审批 / 未到场核实 / 统计导出。

## 启动说明（只读本节即可在另一台电脑运行）

### 1. 安装
- 安装 **Node.js 22.5 及以上**（本项目使用 Node 内置 `node:sqlite`，开发验证版本为 v22.23.2）。官网：https://nodejs.org/
- 解压/复制项目源码到任意目录，在该目录打开终端，安装依赖：

```bash
npm install
```

直接使用的开源组件（版本见 `package.json` / `package-lock.json`）：`express`（HTTP 服务与路由）、`cors`（跨域响应头）；前端 Vue 3 已本地化于 `public/vendor/vue.global.js`，无需构建、无需联网。

### 2. 配置
复制模板生成 `.env`（`.env` 不入库，本机私有）：

```bash
copy .env.example .env     # Windows
# 或：cp .env.example .env # Linux / macOS
```

`.env` 变量说明（只列变量名与获取方式，不写具体值）：

| 变量名 | 用途 | 获取方式 / 默认值 |
|---|---|---|
| `PORT` | 服务端口 | 默认 `3001`，与启动脚本一致，一般无需改 |
| `ADMIN_USERNAME` | 首次启动预置的管理员用户名 | 默认 `admin` |
| `ADMIN_PASSWORD` | 管理员初始口令 | **留空则首次启动自动随机生成并打印到控制台**，请立即登录并修改；勿写入任何入库文件 |
| `BAIDU_MAP_AK` | 百度地图选点（管理员配置场地坐标） | 按需到百度地图开放平台申请浏览器端 JS API AK；不填不影响主路径 |
| `AI_API_KEY` / `AI_MODEL` | 预留 AI 接口 | 按需填写，主路径不依赖 |

首次启动会自动建库（`app.db`）并把旧 JSON 数据迁移进来，无需种子脚本；演示学生账号由管理员登录后调用 `GET /api/demo/init` 生成（均为合成示例数据，页面顶部有「示例数据」标注）。

### 3. 启动
- 方式一（Windows 推荐）：双击 `启动系统.bat`（可放项目根目录、`scripts\` 或项目上层大文件夹，脚本会自动定位 `server.js`），检查环境 → 启动服务 → 打开启动等待页，就绪后自动进入 `http://localhost:3001`（等价脚本：`启动系统.ps1`）。
- 方式二（通用）：终端执行 `node server.js`，浏览器访问 `http://localhost:3001`，日志同时打印局域网访问地址（同一 Wi-Fi 下手机可用）。
- 健康检查：`GET /api/health` 返回 `{"status":"ok",...}` 即成功；其中 `version` 字段与 `package.json` 的 `version` 对照可确认运行版本。

### 4. 停止
- Windows：双击 `停止系统.bat`（二次确认后结束 3001 端口服务进程）。
- 通用：在启动服务的终端按 `Ctrl+C`。
- 数据保存在本机 `data.json`（场地/时段/预约/通知）与 `app.db`（用户/会话/入学名单），均不入库，重启不丢失。

## 测试与质量门禁

```bash
node server.js     # 终端 1：先启动服务
npm run check      # 终端 2：质量门禁（组件自校验 → 敏感扫描 → 数据完整性 → 随机端口一键回归 → 全绿后备份）
npm run smoke      # 仅跑冒烟测试
```

各测试位于 `tests/` 目录，可单独运行：`node tests/test-smoke.js`、`node tests/test-contract.js`、`node tests/test-register.js`、`node tests/test-session-check3.js`、`node tests/test-health.js`、`node tests/test-enhancements.js`（33 条：禁退/冲突/候补递补/助手/三档审批/改期/维护/统计/导出/备份/长轮询）；`node tests/test-checkout-chain.js` 含 130 秒真实等待，单独手动运行。

**界面与启动体验（v1.4 视觉改版）**：登录页为体育场景插画（`public/img/sports-scene.svg`，手绘矢量、无第三方水印）+ 居中毛玻璃卡片；主界面统一蓝白运动主题；启动脚本先打开 根目录 `启动等待.html`（弹跳球动画 + 三步进度 + 自动轮询 `/api/health`，就绪后自动跳转），页面加载时另有首屏遮罩。

**功能一览（v1.3）**：信誉分三档审批（≥8 自动通过、6~8 人工审批、<6 自动驳回）；跨场地时段冲突校验；满员候补队列（取消/改期释放名额自动递补）；开场前 1 小时禁退；预约改期；场地维护状态；日历视图（场地×时段）；自然语言预约助手（离线规则解析）；个人统计；按日期筛选导出与名单导出；数据备份查看/在线恢复 data.json；通知长轮询实时推送；PWA（manifest + Service Worker，可添加到主屏）与移动端适配。

全端下线：登录后点击「下线所有设备」按钮（或 `POST /api/logout-all`，携带本人 token），可撤销该账号名下全部会话（换设备或怀疑泄露时使用）。

## 提交前钩子（pre-commit）安装方法

钩子逻辑在仓库内 `tools/pre-commit.js`（提交拦截）与 `tools/post-commit.js`（入库审计），克隆后执行一次：

```bash
npm run setup      # 安装 pre-commit 与 post-commit 钩子到 .git/hooks/
npm run gate:relock  # 生成门禁组件哈希清单 tools/integrity.lock（组件改动后需重新执行并注明理由）
```

安装后每次 `git commit` 自动执行：① 文件名/内容敏感扫描（密钥、口令、PII、备份与临时文件，含跨行拆分与二进制夹带嗅探）；② 代码文件改动强制执行完整 `npm run check`（随机端口独立实例回归）。拦截时打印原因并以非 0 状态退出。

绕过说明：`git commit --no-verify` 可跳过 pre-commit，但 post-commit 审计不可跳过——命中敏感规则的提交会记录到 `tools/bypass-log.jsonl` 并在控制台警告，须人工复核。

## 规则与约定

- 协作规则与禁止栏：`AGENTS.md`（人和 AI 助手同时生效）
- 接口契约：`docs/api.md`（改动接口须先改约定，契约测试以此为据）
- 项目上下文：`CONTEXT.md`（目标/现状/约定/不做）
- 质量门禁脚本：`tools/gate.js`；提交拦截：`tools/pre-commit.js`；工具边界：`tools/registry.json`

## 不做

真实支付、公网 HTTPS 部署、原生 App、超卖悲观锁（详见 `CONTEXT.md`）。

### 5. 过期记录清理与预约记录查看

- 管理员「所有预约记录」表格已紧凑显示：顶部搜索框可按 姓名/学号/场地/日期/状态 过滤，每页 10/15/30/50 条可切换，点击任意行展开详情（ID、信誉分、手机、各时间戳、备注）。
- 手动清理（默认删除 30 天前的预约、候补、时段、通知，并自动备份 `data.json`）：

```bash
npm run cleanup:reservations:dry   # 先看会删多少
npm run cleanup:reservations       # 实际清理
```

- 每周定时清理：双击 `scripts\安装每周清理任务.bat`，注册 Windows 计划任务「VC11-每周清理预约记录」（每周日 03:00，`--days 30`）；卸载运行 `scripts\卸载每周清理任务.bat`。运行日志写入 `logs/cleanup.log`。

### 6. 没装 Node.js 的电脑 / 局域网访问（不锁地址）

- 没有安装 Node.js 的电脑：`启动系统.bat` 会自动下载便携版 Node.js（v22.14.0，约 33 MB）解压到 `runtime\node`（已 gitignore，不入库），再自动 `npm install`；只需首次联网，之后离线可用。若无法联网，可手动下载 `node-v22.14.0-win-x64.zip` 放到 `runtime\node.zip` 后重试。
- 本机已有 Node.js 22.5~22.12：启动器会自动加 `--experimental-sqlite` 开关；22.13+ 无需。


- 服务监听 `0.0.0.0`，前端全部使用相对路径（`/api/...`），**换任何地址（本机 localhost、局域网 IP、自定义 PORT）都能直接打开**；`PORT` 改 `.env` 即生效，启动/停止脚本与等待页都会读取该端口，不再写死 3001。
- 同一 Wi-Fi / 热点下的手机、其他电脑：打开 `http://<本机局域网IP>:<PORT>`（服务器启动窗口会打印，登录页底部也会列出可点击地址）。
- 若其他设备打不开：右键 `scripts\允许局域网访问.bat` → 以管理员身份运行（自动在 Windows 防火墙放行该端口的入站 TCP）。

### 7. 预约记录自动清理（间隔可自定义）

- 管理员后台「预约记录自动清理」：可开关、设置**每隔 N 小时/天**清理一次、删除多少天前的记录，并支持「立即清理」；由服务进程定时执行（每 60 秒检查一次是否到点），无需 Windows 计划任务。
- 配置存在 `data.json` 的 `cleanup_config`；接口 `GET/PUT /api/admin/cleanup`、`POST /api/admin/cleanup/run`。
- 命令行仍可手动执行：`npm run cleanup:reservations`（`--days N` 改保留天数）。

### 8. 分发 zip / 首次运行 / 常见问题

- **zip 解压后没有 `.git`**：`npm run check` 仍可运行（敏感扫描在无 git 时自动退化为目录遍历）；首次运行 `data.json`/`app.db` 尚未生成时会跳过数据完整性校验，启动服务后自动创建。
- **首次跑测试**：先在 `.env` 写 `ADMIN_PASSWORD=...` 并启动服务；测试脚本开头会做前置检查（`tests/_precheck.js`），缺口令或连不上服务时给出中文步骤提示，并自动调用 `/api/demo/init` 准备演示账号（student1/2/3，口令 123456）。若未配置 `ADMIN_PASSWORD`，首次启动的随机管理员口令会写入 `logs/admin-initial-password.txt`。
- **环境变量 PORT 优先于 `.env`**：云主机/终端若预置了 `PORT`，服务会监听该端口并在启动日志打印 `[端口] 当前监听 X（来自环境变量 PORT，覆盖了 .env 中的 Y）`；用 `启动系统.bat` 启动时会以 `.env` 的 PORT 为准。测试可用 `TEST_PORT` 指定端口。
- **Linux 解压中文文件名乱码**：zip 内文件名已是 UTF-8（带 UTF-8 标志位），Windows 资源管理器/7-Zip 正常；Info-ZIP 老版本 `unzip` 请用 `unzip -O UTF-8 VC11-源码-v1.4.0.zip` 或改用 7z。
- **Node 22 的 SQLite ExperimentalWarning**：`npm start` 与 `启动系统.bat` 已加 `--disable-warning=ExperimentalWarning` 屏蔽，不影响功能。
