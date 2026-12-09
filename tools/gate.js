#!/usr/bin/env node
// 质量门禁：npm run check
// 四道检查：①敏感信息扫描 ②数据完整性 ③自动备份（滚动保留 5 份）④一键回归
// 任何一道失败即退出码 1；未全绿不得提交（AGENTS.md 门禁约定）。
const { execSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const BACKUP_DIR = path.join(ROOT, 'backups');
let failed = 0;
const section = t => console.log(`\n=== ${t} ===`);

// ---------- ① 敏感信息扫描 ----------
// 判定标准：敏感文件"被 git 跟踪"才算违规（.env 等在本机存在是正常且必需的）
section('① 敏感信息扫描');
const BANNED_FILES = ['.env', 'data.users.backup.json'];
const bannedHit = [];
const tracked = f => {
  try { execSync(`git ls-files --error-unmatch "${f}"`, { cwd: ROOT, stdio: 'pipe' }); return true; }
  catch (e) { return false; }
};
for (const f of BANNED_FILES) {
  if (fs.existsSync(path.join(ROOT, f)) && tracked(f)) bannedHit.push(f + '（被 git 跟踪）');
}
for (const f of fs.readdirSync(ROOT)) {
  if (/^tmp-/.test(f) && !tracked(f)) bannedHit.push(f + '（临时文件，建议删除）');
}
// 内容模式：私钥 / 云厂商密钥 / 长令牌赋值（限源码与配置，跳过测试脚本的演示口令）
const SECRET_PATTERNS = [
  [/BEGIN [A-Z ]*PRIVATE KEY/, '私钥'],
  [/sk-[A-Za-z0-9]{16,}/, 'sk- 密钥'],
  [/(access_token|secret|apikey|api_key|ak)\s*[:=]\s*['"][A-Za-z0-9]{20,}['"]/i, '密钥/令牌赋值'],
  [/BAIDU_MAP_AK\s*=\s*.{25,}/, '百度 AK']
];
const scanTargets = ['server.js', 'tools/venue-tool.js', 'CONTEXT.md', 'AGENTS.md', 'docs/api.md', 'README.md'];
const secretHit = [];
for (const f of scanTargets) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) continue;
  const text = fs.readFileSync(p, 'utf8');
  for (const [re, label] of SECRET_PATTERNS) {
    const m = text.match(re);
    if (m) secretHit.push(`${f} → ${label}`);
  }
}
if (bannedHit.length || secretHit.length) {
  failed++;
  bannedHit.forEach(f => console.log(`  ✗ 敏感文件存在且被跟踪风险: ${f}`));
  secretHit.forEach(f => console.log(`  ✗ 疑似敏感内容: ${f}`));
} else {
  console.log('  ✓ 无敏感文件、无敏感内容');
}

// ---------- ② 数据完整性 ----------
section('② 数据完整性');
try {
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'data.json'), 'utf8'));
  const keysOk = ['venues', 'timeSlots', 'reservations', 'notifications'].every(k => Array.isArray(d[k]));
  const noUsers = d.users === undefined; // users 已迁 SQLite，data.json 不应再存
  console.log(`  ${keysOk ? '✓' : '✗'} data.json 四类数据齐全（venues ${d.venues.length}/timeSlots ${d.timeSlots.length}/reservations ${d.reservations.length}/notifications ${d.notifications.length}）`);
  if (!keysOk) failed++;
  console.log(`  ${noUsers ? '✓' : '✗'} data.json 不含 users（用户在 SQLite）`);
  if (!noUsers) failed++;

  const db = new DatabaseSync(path.join(ROOT, 'app.db'));
  const integ = db.prepare('PRAGMA integrity_check').get().integrity_check;
  const tables = ['users', 'sessions', 'students'].filter(t =>
    db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t));
  const nUsers = db.prepare('SELECT COUNT(*) n FROM users').get().n;
  console.log(`  ${integ === 'ok' ? '✓' : '✗'} app.db integrity=${integ}，表 ${tables.join('/')}，用户 ${nUsers}`);
  if (integ !== 'ok' || tables.length !== 3) failed++;
  db.close();
} catch (e) {
  failed++;
  console.log(`  ✗ 数据读取失败: ${e.message}`);
}

// ---------- ③ 自动备份（滚动保留 5 份） ----------
section('③ 数据备份');
try {
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  for (const f of ['data.json', 'app.db']) {
    fs.copyFileSync(path.join(ROOT, f), path.join(BACKUP_DIR, `${f}.${stamp}`));
  }
  const all = fs.readdirSync(BACKUP_DIR).sort();
  const groups = {};
  all.forEach(f => {
    const base = f.replace(/\.\d{4}.*/, '');
    (groups[base] = groups[base] || []).push(f);
  });
  let removed = 0;
  for (const [base, files] of Object.entries(groups)) {
    while (files.length > 5) {
      fs.unlinkSync(path.join(BACKUP_DIR, files.shift()));
      removed++;
    }
  }
  console.log(`  ✓ 已备份 data.json / app.db 到 backups/（本轮清理 ${removed} 份过期备份，每类保留 5 份）`);
} catch (e) {
  failed++;
  console.log(`  ✗ 备份失败: ${e.message}`);
}

// ---------- ④ 一键回归（自动起停服务） ----------
section('④ 一键回归（冒烟/契约/注册/会话）');
const probe = () => new Promise(resolve => {
  const req = require('http').get('http://localhost:3001/api/health', r => { resolve(r.statusCode === 200); req.destroy(); });
  req.on('error', () => resolve(false));
  req.setTimeout(1500, () => { req.destroy(); resolve(false); });
});
const run = cmd => {
  try { execSync(cmd, { cwd: ROOT, stdio: 'inherit' }); return true; }
  catch (e) { return false; }
};
(async () => {
  let server = null;
  const alreadyUp = await probe();
  if (!alreadyUp) {
    server = spawn(process.execPath, ['server.js'], { cwd: ROOT, stdio: 'ignore' });
    for (let i = 0; i < 20 && !(await probe()); i++) await new Promise(r => setTimeout(r, 300));
  }
  const suites = ['test-smoke.js', 'test-contract.js', 'test-register.js', 'test-session-check3.js'];
  for (const s of suites) {
    const ok = run(`node ${s}`);
    console.log(`  ${ok ? '✓' : '✗'} ${s}`);
    if (!ok) failed++;
  }
  if (server) { server.kill(); console.log('  ✓ 已停止门禁临时启动的服务'); }

  section('门禁结论');
  console.log(failed === 0 ? '  ✅ 全部通过，允许提交' : `  ❌ ${failed} 项未过，禁止提交（见 AGENTS.md 门禁约定）`);
  process.exit(failed === 0 ? 0 : 1);
})();
