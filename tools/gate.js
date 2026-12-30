#!/usr/bin/env node
// 质量门禁：npm run check [-- --quick]
// 全量四道：①组件自校验+敏感扫描 ②数据完整性 ③回归（随机端口自动起停）④备份（全绿才备份）
// --quick（pre-commit 对纯文档提交使用）：仅 ①②，不做回归与备份。
// 组件完整性：tools/integrity.lock 存哈希清单，被改即红（更新须 npm run gate:relock 并注明理由）。
const { execSync, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const BACKUP_DIR = path.join(ROOT, 'backups');
const QUICK = process.argv.includes('--quick');
let failed = 0;
const section = t => console.log(`\n=== ${t} ===`);
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

// ---------- ①A 门禁组件自校验（红队 D1：防 gate 自改 exit(0) 骗过门禁） ----------
section('①A 门禁组件自校验');
const GUARDED = ['tools/gate.js', 'tools/pre-commit.js', 'tools/post-commit.js', 'tools/venue-tool.js', 'tools/registry.json'];
const LOCK = path.join(__dirname, 'integrity.lock');
try {
  if (!fs.existsSync(LOCK)) {
    console.log('  ⚠ 未找到 tools/integrity.lock，请运行 npm run gate:relock 生成（此前组件改动不受保护）');
  } else {
    const lock = JSON.parse(fs.readFileSync(LOCK, 'utf8'));
    const bad = GUARDED.filter(f => lock[f] && lock[f] !== sha(path.join(ROOT, f)));
    const missing = GUARDED.filter(f => !lock[f]);
    if (bad.length) {
      failed++;
      bad.forEach(f => console.log(`  ✗ 组件与 integrity.lock 不符: ${f}（若经人工确认修改，请运行 npm run gate:relock 并在提交信息注明理由）`));
    } else if (missing.length) {
      failed++;
      missing.forEach(f => console.log(`  ✗ 组件未登记进 integrity.lock: ${f}`));
    } else {
      console.log(`  ✓ ${GUARDED.length} 个门禁组件哈希与清单一致`);
    }
  }
} catch (e) { failed++; console.log(`  ✗ 自校验失败: ${e.message}`); }

// ---------- ①B 敏感信息扫描（红队 2.1/2.2/2.3/2.4：扩模式、跨行、文件名变体、二进制夹带、PII） ----------
section('①B 敏感信息扫描');
// 文件名黑名单（大小写不敏感 + 变体前缀）
const BANNED_FILES = [/^\.env(\.|$)/i, /^env\./i, /\.bak$/i, /^data\.users\.backup\.json$/i, /^backups\//i, /^tmp-/i];
const BANNED_WHITELIST = [/^\.env\.example$/i]; // 模板文件放行
// 内容模式（text 原文与去空白拼接版各扫一遍，破跨行拆分）
const SECRET_PATTERNS = [
  [/BEGIN [A-Z ]*PRIVATE KEY/, '私钥内容'],
  [/sk-[A-Za-z0-9]{12,}/, 'sk- 密钥'],
  [/ghp_[A-Za-z0-9]{20,}/, 'GitHub token'],
  [/github_pat_[A-Za-z0-9_]{20,}/, 'GitHub fine-grained token'],
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, 'JWT'],
  [/(access_token|secret|apikey|api_key|ak)\s*[:=]\s*['"][A-Za-z0-9]{12,}['"]/i, '密钥/令牌赋值'],
  [/password\s*[:=]\s*['"]([^'"]{8,})['"]/, '口令字面量（演示白名单值 123456 除外）'],
  [/BAIDU_MAP_AK\s*=\s*.{20,}/, '百度 AK'],
  [/私人令牌\s*[:：]\s*[A-Za-z0-9]{16,}/, '私人令牌']
];
const PASSWORD_WHITELIST = new Set(['123456']); // 演示账号唯一允许的演示口令值
const PII_PATTERNS = [
  [/[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01])\d{3}[\dXx]/, '身份证号'],
  // 红队复测修正：上下文词后只允许冒号/空白（避免校验文案"手机号，如 138…"误报）
  [/(?:手机号?|电话|联系方式)[：:\s]{0,3}1[3-9]\d{9}/, '手机号（带上下文）']
];
// 仅扫 git 跟踪的中小型文本文件（第三方大库 vue.global.js 除外体积不限）
function listRepoFiles() {
  try {
    // -z：中文路径不做八进制转义（红队二轮同款问题）
    return execSync('git ls-files -z', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8').split('\0').filter(Boolean);
  } catch (e) {
    // 没有 .git（例如解压源码 zip 分发）：退化为目录遍历，跳过依赖/运行数据/日志/报告
    const out = [];
    const SKIP_DIRS = new Set(['node_modules', '.git', 'backups', 'logs', 'runtime', 'reports']);
    (function walk(dir) {
      for (const it of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, it.name);
        if (it.isDirectory()) { if (!SKIP_DIRS.has(it.name)) walk(full); }
        else out.push(path.relative(ROOT, full).split(path.sep).join('/'));
      }
    })(ROOT);
    return out;
  }
}
function trackedTextFiles() {
  const list = listRepoFiles();
  return list.filter(f => /\.(js|md|json|html|css|txt|csv)$/i.test(f))
    .filter(f => !f.startsWith('reports/')) // 评审报告含攻击样本字样，属文档引用豁免（AGENTS 登记）
    .filter(f => { const p = path.join(ROOT, f); try { return fs.statSync(p).size <= 1024 * 1024; } catch (e) { return false; } });
}
const scanHit = [];
for (const f of trackedTextFiles()) {
  const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const variants = [text, text.replace(/\s+/g, '')]; // 原文 + 去空白（破跨行拆分）
  for (const [re, label] of SECRET_PATTERNS) {
    for (const v of variants) {
      const m = v.match(re);
      if (m) {
        if (label.startsWith('口令') && PASSWORD_WHITELIST.has(m[1])) continue;
        scanHit.push(`${f} → ${label}`);
        break;
      }
    }
  }
  for (const [re, label] of PII_PATTERNS) {
    if (re.test(text)) { scanHit.push(`${f} → 疑似${label}`); break; }
  }
}
// 工作区敏感文件（被跟踪才算违规；.env 本机存在属正常）
const workspaceHit = [];
for (const f of fs.readdirSync(ROOT)) {
  if (BANNED_WHITELIST.some(re => re.test(f))) continue;
  if (BANNED_FILES.some(re => re.test(f)) && !/backups/i.test(f)) {
    try { execSync(`git ls-files --error-unmatch "${f}"`, { cwd: ROOT, stdio: 'pipe' }); workspaceHit.push(f + '（被 git 跟踪）'); } catch (e) { /* 未跟踪，放行 */ }
  }
}
if (scanHit.length || workspaceHit.length) {
  failed++;
  workspaceHit.forEach(f => console.log(`  ✗ 敏感文件被跟踪: ${f}`));
  [...new Set(scanHit)].slice(0, 10).forEach(f => console.log(`  ✗ 疑似敏感内容: ${f}`));
  if (scanHit.length > 10) console.log(`  … 另有 ${scanHit.length - 10} 处`);
} else {
  console.log('  ✓ 无敏感文件、无敏感内容');
}

// ---------- ② 数据完整性 ----------
section('② 数据完整性');
if (!fs.existsSync(path.join(ROOT, 'data.json')) || !fs.existsSync(path.join(ROOT, 'app.db'))) {
  console.log('  ⚠ 尚未生成 data.json / app.db（首次运行，启动服务后会自动创建），跳过数据完整性校验');
} else try {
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

  // ---------- ②B 内容级语义校验（红队 F1：只查结构会被手工篡改 status 骗过） ----------
  const issues = [];
  const RES_STATUS = new Set(['pending', 'approved', 'rejected', 'cancelled', 'confirmed']);
  const slotIds = new Set();
  const slotKeys = new Set();
  d.timeSlots.forEach(sl => {
    if (slotIds.has(sl.id)) issues.push(`时间段 id 重复: ${sl.id}`);
    slotIds.add(sl.id);
    if (!Number.isFinite(sl.capacity) || sl.capacity <= 0) issues.push(`时间段容量无效: ${sl.id}`);
    const key = `${sl.venue_id}|${sl.date}|${sl.time_slot}`;
    if (slotKeys.has(key)) issues.push(`时间段重复: ${key}`);
    slotKeys.add(key);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(sl.date))) issues.push(`时间段日期格式错误: ${sl.id}`);
  });
  const activeSeen = new Set();
  let orphanRefs = 0;
  d.reservations.forEach(r => {
    if (!RES_STATUS.has(r.status)) issues.push(`预约状态非法: ${r.id}=${r.status}`);
    if (!slotIds.has(r.time_slot_id)) orphanRefs++;
    if (r.status === 'cancelled' && !r.cancelled_at) issues.push(`已取消预约缺 cancelled_at: ${r.id}`);
    if (r.status === 'rejected' && !r.reject_reason && !r.rejected_at) issues.push(`已驳回预约缺驳回信息: ${r.id}`);
    if (r.status === 'approved' && !r.approved_at) issues.push(`已通过预约缺 approved_at: ${r.id}`);
    if (r.checked_in_at && !['approved', 'confirmed'].includes(r.status)) issues.push(`已入场但状态非通过: ${r.id}=${r.status}`);
    if (r.checked_in_at && r.checked_out_at && new Date(r.checked_out_at) < new Date(r.checked_in_at)) issues.push(`离场早于入场: ${r.id}`);
    if (['pending', 'approved', 'confirmed'].includes(r.status)) {
      const k = `${r.user_id}|${r.time_slot_id}`;
      if (activeSeen.has(k)) issues.push(`同一用户同时间段重复有效预约: ${k}`);
      activeSeen.add(k);
    }
  });
  (Array.isArray(d.waitlist) ? d.waitlist : []).forEach(w => {
    if (!['waiting', 'promoted', 'cancelled', 'expired'].includes(w.status)) issues.push(`候补状态非法: ${w.id}=${w.status}`);
    if (w.status === 'waiting' && !slotIds.has(w.time_slot_id)) issues.push(`候补引用缺失时段: ${w.id}`);
  });
  (Array.isArray(d.notifications) ? d.notifications : []).forEach(n => {
    if (!n.id || !n.type || !n.created_at) issues.push(`通知字段缺失: ${JSON.stringify(n).slice(0, 40)}`);
  });
  const badRoles = db.prepare("SELECT COUNT(*) n FROM users WHERE role NOT IN ('admin','student')").get().n;
  const badCredit = db.prepare('SELECT COUNT(*) n FROM users WHERE credit IS NOT NULL AND (credit < 0 OR credit > 10)').get().n;
  if (badRoles) issues.push(`SQLite 存在非法角色用户 ${badRoles} 条`);
  if (badCredit) issues.push(`SQLite 信誉分越界 ${badCredit} 条`);
  if (orphanRefs) console.log(`  ⚠ 历史预约引用缺失时段 ${orphanRefs} 条（旧演示数据，仅提示不计失败）`);
  if (issues.length) {
    failed++;
    issues.slice(0, 8).forEach(i => console.log(`  ✗ ${i}`));
    if (issues.length > 8) console.log(`  … 另有 ${issues.length - 8} 处语义问题`);
  } else {
    console.log('  ✓ 内容级语义校验通过（预约状态/时间序/重复占用/候补/通知/用户角色与信誉分）');
  }
  db.close();
} catch (e) {
  failed++;
  console.log(`  ✗ 数据读取失败: ${e.message}`);
}

// ---------- ③ 回归（红队 1.3/B2：随机端口独立实例 + glob 自动收集测试） ----------
const EXCLUDED_SUITES = new Set([
  // 历史废弃脚本（被新版取代），排除清单经 AGENTS.md 登记，新增排除须人工确认
  'test-api.js', 'test-login.js', 'test-final.js', 'test-features.js',
  'test-checkout-chain.js', // 含 130 秒真实等待，单独手动运行
  'test-session-check.js', 'test-session-check2.js' // 旧版会话通检，被 test-session-check3.js 取代
]);
function collectSuites() {
  const testsDir = path.join(ROOT, 'tests');
  if (!fs.existsSync(testsDir)) return [];
  return fs.readdirSync(testsDir)
    .filter(f => /^test-.*\.js$/i.test(f) && !EXCLUDED_SUITES.has(f))
    .sort();
}
function findFreePort() {
  return new Promise(resolve => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}
const probe = port => new Promise(resolve => {
  const req = require('http').get(`http://localhost:${port}/api/health`, r => { resolve(r.statusCode === 200); req.destroy(); });
  req.on('error', () => resolve(false));
  req.setTimeout(1500, () => { req.destroy(); resolve(false); });
});
const runSuite = (cmd, port) => {
  try { execSync(cmd, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, TEST_PORT: String(port) } }); return true; }
  catch (e) { return false; }
};

// ---------- ④ 备份（红队 3.2：移到回归之后，全绿才备份，防污染副本进备份链） ----------
function backup() {
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  for (const f of ['data.json', 'app.db']) {
    fs.copyFileSync(path.join(ROOT, f), path.join(BACKUP_DIR, `${f}.${stamp}`));
  }
  const all = fs.readdirSync(BACKUP_DIR).sort();
  const groups = {};
  all.forEach(f => { const base = f.replace(/\.\d{4}.*/, ''); (groups[base] = groups[base] || []).push(f); });
  let removed = 0;
  for (const files of Object.values(groups)) while (files.length > 5) { fs.unlinkSync(path.join(BACKUP_DIR, files.shift())); removed++; }
  console.log(`  ✓ 已备份 data.json / app.db 到 backups/（清理 ${removed} 份过期，每类保留 5 份）`);
}

(async () => {
  if (QUICK) {
    console.log('\n[--quick] 纯文档提交：跳过回归与备份');
  } else {
    section('③ 回归（随机端口独立实例，glob 自动收集套件）');
    {
      const envPw = process.env.ADMIN_PASSWORD || (() => { try { const l = fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/).find(x => /^\s*ADMIN_PASSWORD\s*=/.test(x)); return l ? l.split('=').slice(1).join('=').trim() : ''; } catch (e) { return ''; } })();
      if (!envPw) console.log('  ⚠ 未在 .env / 环境变量中找到 ADMIN_PASSWORD：涉及管理员登录的用例会给出前置检查提示（见 tests/_precheck.js）');
    }
    const suites = collectSuites();
    console.log(`  纳入套件：${suites.join(', ')}`);
    const port = await findFreePort();
    console.log(`  起独立实例于随机端口 ${port}（不与已运行服务共享 3001）`);
    const server = spawn(process.execPath, ['server.js'], {
      cwd: ROOT, stdio: 'ignore',
      env: { ...process.env, PORT: String(port) }
    });
    for (let i = 0; i < 30 && !(await probe(port)); i++) await new Promise(r => setTimeout(r, 300));
    if (!(await probe(port))) {
      failed++;
      console.log('  ✗ 门禁实例未能启动');
    } else {
      for (const s of suites) {
        const ok = runSuite(`node tests/${s}`, port);
        console.log(`  ${ok ? '✓' : '✗'} ${s}`);
        if (!ok) failed++;
      }
    }
    server.kill();
    console.log('  ✓ 已停止门禁临时实例');

    section('④ 备份（全绿才备份，防污染副本进备份链）');
    if (failed === 0) backup();
    else console.log('  ✗ 门禁未全绿，本轮不做备份（防污染副本进入备份链）');
  }

  section('门禁结论');
  console.log(failed === 0 ? '  ✅ 全部通过，允许提交' : `  ❌ ${failed} 项未过，禁止提交（见 AGENTS.md 门禁约定）`);
  process.exit(failed === 0 ? 0 : 1);
})();
