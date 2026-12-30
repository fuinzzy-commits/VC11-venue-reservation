// 定时清理过期预约记录（默认删除 30 天前的记录，供每周计划任务调用）
// 用法：node scripts/cleanup-reservations.js [--days 30] [--dry-run] [--quiet]
// 清理范围：过期时段的预约、引用缺失时段的孤立预约、过期候补、过期时段、过期通知
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const DATA_FILE = path.join(ROOT, 'data.json');
const BACKUP_DIR = path.join(ROOT, 'backups');
const LOG_DIR = path.join(ROOT, 'logs');

const argv = process.argv.slice(2);
const getArg = (name, def) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};
const DAYS = Math.max(0, parseInt(getArg('--days', '30'), 10) || 30);
const DRY_RUN = argv.includes('--dry-run');
const QUIET = argv.includes('--quiet');

const pad = n => String(n).padStart(2, '0');
const dateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const now = new Date();
const cutoff = new Date(now.getTime() - DAYS * 86400000);
const cutoffStr = dateStr(cutoff);

function main() {
  if (!fs.existsSync(DATA_FILE)) {
    console.error(`[cleanup] 找不到 data.json：${DATA_FILE}`);
    process.exit(1);
  }
  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  const slots = Array.isArray(data.timeSlots) ? data.timeSlots : [];
  const slotDate = new Map(slots.map(s => [s.id, s.date]));
  const isOldSlot = id => {
    const d = slotDate.get(id);
    return d === undefined || d < cutoffStr; // 缺失时段的孤立记录也一并清理
  };

  const reservations = Array.isArray(data.reservations) ? data.reservations : [];
  const waitlist = Array.isArray(data.waitlist) ? data.waitlist : [];
  const notifications = Array.isArray(data.notifications) ? data.notifications : [];

  const keepRes = reservations.filter(r => !isOldSlot(r.time_slot_id));
  const keepWait = waitlist.filter(w => !isOldSlot(w.time_slot_id));
  const keepSlots = slots.filter(s => s.date >= cutoffStr);
  const keepNotif = notifications.filter(n => {
    if (!n.created_at) return true;
    return String(n.created_at).slice(0, 10) >= cutoffStr;
  });

  const removed = {
    reservations: reservations.length - keepRes.length,
    waitlist: waitlist.length - keepWait.length,
    timeSlots: slots.length - keepSlots.length,
    notifications: notifications.length - keepNotif.length
  };

  const summary = {
    time: now.toISOString(),
    cutoff: cutoffStr,
    days: DAYS,
    dryRun: DRY_RUN,
    before: { reservations: reservations.length, waitlist: waitlist.length, timeSlots: slots.length, notifications: notifications.length },
    removed,
    after: { reservations: keepRes.length, waitlist: keepWait.length, timeSlots: keepSlots.length, notifications: keepNotif.length }
  };

  if (!DRY_RUN) {
    if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR);
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    fs.copyFileSync(DATA_FILE, path.join(BACKUP_DIR, `data.json.cleanup-${stamp}.bak`));
    data.reservations = keepRes;
    data.waitlist = keepWait;
    data.timeSlots = keepSlots;
    data.notifications = keepNotif;
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, DATA_FILE);
  }

  // 运行日志（计划任务调用时便于事后核对）
  try {
    if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR);
    fs.appendFileSync(path.join(LOG_DIR, 'cleanup.log'),
      `${summary.time} ${DRY_RUN ? '[dry-run] ' : ''}cutoff=${cutoffStr} removed=${JSON.stringify(removed)}\n`);
  } catch (e) { /* 日志失败不影响主流程 */ }

  if (!QUIET) console.log(JSON.stringify(summary, null, 2));
  return summary;
}

main();
