#!/usr/bin/env node
// 提交后审计（post-commit）：红队 2.5 修复。
// post-commit 不会被 --no-verify 跳过——对已入库的 HEAD 提交再做一次敏感扫描，
// 命中即写入 tools/bypass-log.jsonl 并在控制台醒目警告（人工复核依据）。
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LOG = path.join(__dirname, 'bypass-log.jsonl');
const BANNED = [/^\.env(\.|$)/i, /^env\./i, /\.bak$/i, /^data\.users\.backup\.json$/i, /^tmp-/i, /\.(pem|key)$/i];
const PATTERNS = [
  [/BEGIN [A-Z ]*PRIVATE KEY/, '私钥内容'],
  [/sk-[A-Za-z0-9]{12,}/, 'sk- 密钥'],
  [/ghp_[A-Za-z0-9]{20,}/, 'GitHub token'],
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, 'JWT'],
  [/(access_token|secret|apikey|api_key|ak)\s*[:=]\s*['"][A-Za-z0-9]{12,}/i, '密钥/令牌赋值'],
  [/私人令牌\s*[:：]\s*[A-Za-z0-9]{16,}/, '私人令牌']
];

try {
  const head = execSync('git log -1 --format=%H', { cwd: ROOT }).toString().trim();
  const diff = execSync(`git show ${head} --unified=0 --format=`, { cwd: ROOT }).toString();
  const added = diff.split(/\r?\n/).filter(l => l.startsWith('+') && !l.startsWith('+++')).map(l => l.slice(1));
  // -z：中文路径不做八进制转义（红队二轮同款问题）
  const newFiles = execSync(`git show ${head} --name-only --format= --diff-filter=A -z`, { cwd: ROOT })
    .toString('utf8').split(String.fromCharCode(0)).filter(Boolean);

  const hits = [];
  for (const f of newFiles) if (BANNED.some(re => re.test(f))) hits.push(`敏感文件入库: ${f}`);
  const blob = added.join('\n');
  const collapsed = blob.replace(/\s+/g, '');
  for (const [re, label] of PATTERNS) {
    if (re.test(blob) || re.test(collapsed)) { hits.push(`新增内容疑似${label}`); break; }
  }

  if (hits.length) {
    const entry = { time: new Date().toISOString(), commit: head.slice(0, 10), hits, note: '疑似绕过 pre-commit（--no-verify）或钩子未安装，请人工复核' };
    fs.appendFileSync(LOG, JSON.stringify(entry) + '\n');
    console.error('\n⚠⚠ 审计警告：本次提交命中敏感内容规则，已记录 tools/bypass-log.jsonl');
    hits.forEach(h => console.error('   - ' + h));
    console.error('   请立即人工复核该提交；确认泄露须立即撤销相关密钥并改写历史。\n');
  }
} catch (e) { /* 审计自身异常不阻塞提交流程 */ }
