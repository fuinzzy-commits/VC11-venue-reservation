# VC11 体育馆场地预约系统

高校体育馆的无人值守预约与到场核验系统：学生预约 → 信誉分自动审批 → GPS 定位核验入场 → 使用 → 核验离场；管理员审批 / 未到场核实 / 统计导出。

## 运行

```bash
npm install        # 首次安装依赖（express、cors）
node server.js     # 启动，默认 http://localhost:3001，同时打印局域网访问地址
```

首次启动自动完成旧 JSON 数据迁移（生成 `app.db`），无需种子脚本。演示账号见 `AGENTS.md` 说明（口令不入库）。

## 测试与质量门禁

```bash
node server.js     # 终端 1：先启动服务
npm run check      # 终端 2：质量门禁（敏感扫描 → 数据完整性 → 自动备份 → 一键回归）
npm run smoke      # 仅跑冒烟测试
```

各测试也可单独运行：`node test-smoke.js`、`node test-contract.js`、`node test-register.js`、`node test-session-check3.js`；`node test-checkout-chain.js` 含 130 秒真实等待。

## 提交前钩子（pre-commit）安装方法

钩子逻辑在仓库内 `tools/pre-commit.js`，安装只需把它挂到 git 钩子目录（在本仓库克隆后执行一次即可）：

```bash
# Git Bash / Linux / macOS
printf '#!/bin/sh\nexec node "$(git rev-parse --show-toplevel)/tools/pre-commit.js"\n' > .git/hooks/pre-commit
```

安装后每次 `git commit` 自动执行：拦截密钥/口令/备份文件/临时文件入库，拦截时打印原因并以非 0 状态退出。临时绕过仅限误报且须经人工确认：`git commit --no-verify`（须在提交信息注明理由）。

## 规则与约定

- 协作规则与禁止栏：`AGENTS.md`（人和 AI 助手同时生效）
- 接口契约：`docs/api.md`（改动接口须先改约定，契约测试以此为据）
- 项目上下文：`CONTEXT.md`（目标/现状/约定/不做）
- 质量门禁脚本：`tools/gate.js`；提交拦截：`tools/pre-commit.js`；工具边界：`tools/registry.json`

## 不做

真实支付、公网 HTTPS 部署、原生 App、超卖悲观锁（详见 `CONTEXT.md`）。
