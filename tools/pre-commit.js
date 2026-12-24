#!/usr/bin/env node
// 提交拦截（pre-commit）：红队报告修复版。
// ① 文件名黑名单（大小写不敏感+变体）② 内容级扫描（扩模式/跨行/文本嗅探/PII）
// ③ 强制链（红队 1.1）：staged 含代码文件 → 强制执行完整 npm run check；纯文档 → gate --quick。
// 拦截时打印原因并以非 0 退出。绕过（--no-verify）会被 post-commit 审计捕获。
const { execSync, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BANNED = [
  /^\.env(\.|$)/i, /^env\./i, /\.bak$/i, /^data\.users\.backup\.json$/i,
  /^backups\//i, /^tmp-/i, /\.(pem|key)$/i // 红队 2.2/2.3：变体与密钥文件名
];
// 内容模式（对原文与去空白拼接各扫一遍）；password 字面量白名单：演示值 123456
const PATTERNS = [
  [/BEGIN [A-Z ]*PRIVATE KEY/, '私钥内容'],
  [/sk-[A-Za-z0-9]{12,}/, 'sk- 密钥'],
  [/ghp_[A-Za-z0-9]{20,}/, 'GitHub token'],
  [/github_pat_[A-Za-z0-9_]{20,}/, 'GitHub fine-grained token'],
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, 'JWT'],
  [/(access_token|secret|apikey|api_key|ak)\s*[:=]\s*['"][A-Za-z0-9]{12,}['"]/i, '密钥/令牌赋值'],
  [/password\s*[:=]\s*['"]([^'"]{8,})['"]/i, '口令字面量'],
  [/BAIDU_MAP_AK\s*=\s*.{20,}/, '百度 AK'],
  [/私人令牌\s*[:：]\s*[A-Za-z0-9]{16,}/, '私人令牌']
];
const PASSWORD_WHITELIST = new Set(['123456']);
const PII = [
  [/[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01])\d{3}[\dXx]/, '身份证号'],
  [/(?:手机号?|电话|联系方式)[：:\s]{0,3}1[3-9]\d{9}/, '手机号（带上下文）']
];

// -z：路径以 NUL 分隔且不做八进制转义（中文路径必须用此形式，否则引号加转义串会被当字面路径）
const files = execSync('git diff --cached --name-only --diff-filter=ACMR -z', { cwd: ROOT })
  .toString('utf8').split('\0').filter(Boolean);
if (!files.length) process.exit(0);

const hits = [];
let hasCode = false;
// 模板文件放行（不含真实密钥；与 gate.js ①B 白名单一致）
const BANNED_WHITELIST = [/^\.env\.example$/i];
for (const f of files) {
  if (BANNED.some(re => re.test(f)) && !BANNED_WHITELIST.some(re => re.test(f))) { hits.push(`文件在禁止清单: ${f}`); continue; }
  // 修复：此前 hasCode 从未被赋值，导致代码改动也只跑 --quick（强制链失效）
  if (/\.(js|html|css|json|bat|ps1|sh)$/i.test(f)) hasCode = true;
  if (/\.(png|jpg|jpeg|gif|zip|db)$/i.test(f)) continue; // 二进制跳过内容扫描
  // 二轮红队 §一修复：一律读"暂存区版本"（git cat-file blob :file），杜绝"add 后删工作区"的幽灵文件绕过。
  // execFileSync 数组参数，避免中文路径经 shell 的编码误报。
  let buf;
  try {
    buf = execFileSync('git', ['cat-file', 'blob', ':' + f], { cwd: ROOT, maxBuffer: 4 * 1024 * 1024 });
  } catch (e) {
    hits.push(`无法读取暂存区版本: ${f}`);
    continue;
  }
  // 红队 2.3：不再按扩展名跳过——二进制（含 null 字节）跳过，文本一律扫（密钥改名 key.png 也拦）
  if (f.startsWith('reports/')) continue; // 评审报告含攻击样本字样，属文档引用豁免（文件名黑名单仍拦）
  if (buf.includes(0)) continue;
  const text = buf.toString('utf8');
  const variants = [text, text.replace(/\s+/g, '')]; // 红队 2.1 攻击 2：跨行拆分
  for (const [re, label] of PATTERNS) {
    let hit = false;
    for (const v of variants) {
      const m = v.match(re);
      if (m) {
        if (label === '口令字面量' && PASSWORD_WHITELIST.has(m[1])) continue;
        hits.push(`${f} → 疑似${label}`); hit = true; break;
      }
    }
    if (hit) break;
  }
  for (const [re, label] of PII) {
    if (re.test(text)) { hits.push(`${f} → 疑似${label}（AGENTS.md 禁止栏 3）`); break; }
  }
}

if (hits.length) {
  console.error('\n❌ 提交被门禁拦截（依据 AGENTS.md 禁止栏）：');
  hits.forEach(h => console.error('   - ' + h));
  console.error('   绕过（--no-verify）将被 post-commit 审计记录到 tools/bypass-log.jsonl。\n');
  process.exit(1);
}

// 红队 1.1 强制链：代码改动必须完整过门禁；纯文档仅 quick 检查
const mode = hasCode ? '' : '--quick';
console.log(`✓ 内容扫描通过（${files.length} 个文件），执行质量门禁${hasCode ? '（含代码，全量回归）' : '（纯文档，--quick）'}……`);
try {
  execSync(`node "${path.join(__dirname, 'gate.js')}" ${mode}`.trim(), { cwd: ROOT, stdio: 'inherit' });
} catch (e) {
  console.error('\n❌ 质量门禁未全绿，提交被拦截（AGENTS.md：未全绿不得提交）。\n');
  process.exit(1);
}
console.log('✓ pre-commit 门禁通过（' + files.length + ' 个文件）');
