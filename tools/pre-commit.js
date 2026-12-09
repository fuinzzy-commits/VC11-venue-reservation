#!/usr/bin/env node
// 提交拦截（pre-commit）：只拦"本次将提交的内容"，不扫全仓库。
// 规则依据 AGENTS.md 禁止栏：禁交 .env/备份/临时文件、禁交密钥口令令牌。
// 安装方式见 tools/install-hook.md；拦截时打印原因并以退出码 1 终止提交。
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BANNED = [/^\.env$/, /\.bak$/, /^data\.users\.backup\.json$/, /^backups\//, /^tmp-/];
// 内容级模式（仅对将提交的文本文件）；测试脚本的演示口令白名单放行
const PATTERNS = [
  [/BEGIN [A-Z ]*PRIVATE KEY/, '私钥内容'],
  [/sk-[A-Za-z0-9]{16,}/, 'sk- 密钥'],
  [/(access_token|secret|apikey|api_key)\s*[:=]\s*['"][A-Za-z0-9]{20,}['"]/i, '密钥/令牌赋值'],
  [/[A-Za-z0-9]{32,}\s*(?:访问|令牌|token).{0,4}(?:生成|创建)|私人令牌[:：]\s*[A-Za-z0-9]{20,}/, '私人令牌']
];

const files = execSync('git diff --cached --name-only --diff-filter=ACMR', { cwd: ROOT })
  .toString().split(/\r?\n/).filter(Boolean);

if (!files.length) process.exit(0);

const hits = [];
for (const f of files) {
  if (BANNED.some(re => re.test(f))) { hits.push(`文件在禁止清单: ${f}`); continue; }
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p) || fs.statSync(p).size > 2 * 1024 * 1024) continue;
  if (/\.(png|jpg|jpeg|gif|zip|db)$/i.test(f)) continue; // 二进制跳过内容扫描
  const text = fs.readFileSync(p, 'utf8');
  for (const [re, label] of PATTERNS) {
    if (re.test(text)) { hits.push(`${f} → 疑似${label}`); break; }
  }
}

if (hits.length) {
  console.error('\n❌ 提交被门禁拦截（依据 AGENTS.md 禁止栏）：');
  hits.forEach(h => console.error('   - ' + h));
  console.error('   处理：移除违禁内容后重试；如确属误报，经人工确认后可用 git commit --no-verify 并在提交信息中注明理由。\n');
  process.exit(1);
}
console.log('✓ pre-commit 门禁通过（' + files.length + ' 个文件）');
