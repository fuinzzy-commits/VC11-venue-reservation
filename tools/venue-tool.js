// venue-tool：把本系统"场地占用查询/统计"包装成受控命令行工具
// 边界由 tools/registry.json 声明：只读、仅允许 allow 列出的操作、
// 拒绝读 .env、拒绝写数据文件、拒绝项目外路径、参数超出范围拒绝。
// 每次调用（成功或拒绝）均追加记录到 tools/call-log.jsonl。
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const registry = JSON.parse(fs.readFileSync(path.join(__dirname, 'registry.json'), 'utf8'));
const LOG_FILE = path.join(__dirname, 'call-log.jsonl');
const DATA_FILE = path.join(ROOT, 'data.json');

function log(entry) {
  try {
    fs.appendFileSync(LOG_FILE, JSON.stringify({ time: new Date().toISOString(), tool: registry.name, ...entry }) + '\n');
  } catch (e) { console.error('[venue-tool] 记录写入失败:', e.message); }
}

// 解析 --key=value 参数
const argv = process.argv.slice(2);
const args = {};
argv.forEach(a => { const m = a.match(/^--([a-z_-]+)=(.*)$/i); if (m) args[m[1]] = m[2]; });
const op = args.op || '';

function deny(reason) {
  console.log(JSON.stringify({ ok: false, denied: true, reason }, null, 2));
  log({ op, args: { op, ...args }, result: 'denied', reason });
  process.exit(2);
}

// 1) 操作必须在 allow 列表
if (!registry.allow.includes(op)) {
  deny(registry.deny.includes(op) ? `操作「${op}」在拒绝清单中，禁止执行` : `操作「${op}」未登记，只允许：${registry.allow.join(' / ')}`);
}
// 2) 危险参数一律拒绝：任何参数值出现 .env、路径穿越、绝对盘符路径
const joined = Object.values(args).join(' ');
if (/\.env/i.test(joined) || /\.\.[\\/]/.test(joined) || /[a-z]:[\\/]/i.test(joined)) {
  deny('参数包含禁止内容（.env / 路径穿越 / 项目外绝对路径）');
}
// 3) venue_id 与 date 范围
const venueId = Number(args.venue_id);
if (args.venue_id !== undefined) {
  // 红队 V5：先做纯数字字符串校验，防 0x2 等进制字面量被 Number() 收宽
  if (!/^\d+$/.test(args.venue_id)) {
    deny('venue_id 必须为十进制数字字符串');
  }
  const [lo, hi] = registry.rules.arg_limits.venue_id;
  if (!Number.isInteger(venueId) || venueId < lo || venueId > hi) {
    deny(`venue_id 超出允许范围 [${lo}, ${hi}]`);
  }
}
let date = args.date;
if (op === 'venue-usage') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) deny('date 格式必须为 YYYY-MM-DD');
  const days = Math.round((new Date(date) - new Date(new Date().toISOString().slice(0, 10))) / 86400000);
  if (Number.isNaN(days) || days < 0 || days > registry.rules.arg_limits.date_days_ahead_max) {
    deny(`date 超出允许范围（今天起 ${registry.rules.arg_limits.date_days_ahead_max} 天内）`);
  }
}

// 执行（只读 data.json，绝不写）
const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
let result;
if (op === 'venue-usage') {
  const slots = data.timeSlots.filter(s => s.venue_id === venueId && s.date === date);
  const rows = slots.map(s => {
    const booked = data.reservations.filter(r => r.time_slot_id === s.id && (r.status === 'approved' || r.status === 'confirmed')).length;
    return { time_slot: s.time_slot, capacity: s.capacity, booked, left: s.capacity - booked };
  });
  result = { ok: true, op, venue_id: venueId, date, slots: rows };
} else if (op === 'stats') {
  const rs = data.reservations;
  result = {
    ok: true, op,
    total: rs.length,
    approved: rs.filter(r => r.status === 'approved' || r.status === 'confirmed').length,
    rejected: rs.filter(r => r.status === 'rejected').length,
    cancelled: rs.filter(r => r.status === 'cancelled').length
  };
}

console.log(JSON.stringify(result, null, 2));
log({ op, args: { op, venue_id: args.venue_id, date: args.date }, result: 'ok', summary: `${result.slots ? result.slots.length + ' 个时段' : ''}` });
