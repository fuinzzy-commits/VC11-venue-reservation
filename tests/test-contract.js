require('./_precheck').precheck();
// load .env (not committed)
var envFs = require('fs'), envPath = require('path');
// load-env-cn（口令不入库）
try { envFs.readFileSync(envPath.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).forEach(function (l) { const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim(); }); } catch (e) {}
const PORT = +(process.env.TEST_PORT || 3001);
// 契约测试：入场核验接口契约（依据约定文件 docs/api.md 编写，不依据现有代码）
// 检查：成功响应字段齐全且类型正确；失败种类与状态码在约定之内。
// 用法：node test-contract.js（需先启动服务）
const http = require('http');
function api(method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (data) headers['Content-Length'] = Buffer.byteLength(data);
    const req = http.request({ host: 'localhost', port: PORT, path: urlPath, method, headers }, r => {
      let buf = '';
      r.on('data', c => (buf += c));
      r.on('end', () => { try { resolve({ status: r.statusCode, json: JSON.parse(buf) }); } catch (e) { resolve({ status: r.statusCode, json: {} }); } });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}
const isIso = s => typeof s === 'string' && !Number.isNaN(Date.parse(s));
let pass = 0, fail = 0;
const check = (id, ok, desc, extra) => {
  console.log(`  ${ok ? '✓' : '✗'} 契约${id} ${desc}${extra ? '　' + extra : ''}`);
  ok ? pass++ : fail++;
};

(async () => {
  // 准备：student1 登录取得会话（约定：token 由登录响应返回）
  let res = await api('POST', '/api/login', { username: 'student1', password: '123456' });
  const token = res.json.token;
  const myId = res.json.user ? res.json.user.id : null;

  // C1 失败种类在约定之内：401 无 token（约定第 1 行失败表）
  res = await api('POST', '/api/reservations/1/checkin', {});
  check(1, res.status === 401 && typeof res.json.error === 'string' && /重新登录/.test(res.json.error),
    '无 token → 401，error 字符串且含约定文案');

  // C2 失败种类在约定之内：404 预约 id 不存在
  res = await api('POST', '/api/reservations/999999999999/checkin', { latitude: 22.7, longitude: 114.3 }, token);
  check(2, res.status === 404 && res.json.error === '预约不存在',
    '不存在预约 → 404，error=预约不存在（约定原文）');

  // C3 失败响应统一格式：{ error: string } 且没有其他多余字段
  check(3, Object.keys(res.json).every(k => k === 'error') && Object.keys(res.json).length === 1,
    '失败响应仅含 error 字段（约定统一格式）');

  // C4~C6 契约字段核验：造一个"开场于 10 分钟前"的短时段，走真实预约后由管理员代核验
  // （约定：管理员代核验跳过定位；预约接口要求时段未结束，开场 10 分钟前满足 30 分钟入场窗口）
  const fs = require('fs');
  const originalRaw = fs.readFileSync('data.json', 'utf8');
  const d = JSON.parse(originalRaw);
  const ADMIN_PW = process.env.ADMIN_PASSWORD;
  if (!ADMIN_PW) { console.error('缺少 ADMIN_PASSWORD：请在 .env 或环境变量中配置管理员口令后重试'); process.exit(1); }
  const admin = await api('POST', '/api/login', { username: 'admin', password: ADMIN_PW });
  const fmt = n => String(n).padStart(2, '0');
  const now = new Date();
  const date = `${now.getFullYear()}-${fmt(now.getMonth() + 1)}-${fmt(now.getDate())}`;
  const slotStr = `${fmt(new Date(now.getTime() - 10 * 60000).getHours())}:${fmt(new Date(now.getTime() - 10 * 60000).getMinutes())}-${fmt(new Date(now.getTime() + 55 * 60000).getHours())}:${fmt(new Date(now.getTime() + 55 * 60000).getMinutes())}`;
  const slotId = Date.now();
  // 幂等清理：移除上一轮残留的同键时段（venue/date/time_slot 相同会让预约被判重复）
  d.timeSlots = d.timeSlots.filter(s => !(s.venue_id === 1 && s.date === date && s.time_slot === slotStr));
  // 幂等清理：移除本人历史上契约测试合成的、与本次时段重叠的非整点预约（否则会被跨场地时段冲突校验拦截）
  const STD_TIMES = new Set(['08:00-09:00','09:00-10:00','10:00-11:00','14:00-15:00','15:00-16:00','16:00-17:00','17:00-18:00','18:00-19:00','19:00-20:00','20:00-21:00']);
  const slotById = new Map(d.timeSlots.map(s => [s.id, s]));
  const testSlotIds = new Set();
  for (const r of d.reservations) {
    if (r.user_id !== myId || !['pending', 'approved', 'confirmed'].includes(r.status)) continue;
    const s = slotById.get(r.time_slot_id);
    if (!s || s.date !== date || STD_TIMES.has(s.time_slot)) continue;
    const [cs, ce] = slotStr.split('-');
    const [ss, se] = s.time_slot.split('-');
    if (ss < ce && cs < se) testSlotIds.add(s.id);
  }
  if (testSlotIds.size) {
    d.reservations = d.reservations.filter(r => !testSlotIds.has(r.time_slot_id));
    d.timeSlots = d.timeSlots.filter(s => !testSlotIds.has(s.id));
    d.timeSlots = d.timeSlots.filter(s => !(s.venue_id === 1 && s.date === date && s.time_slot === slotStr));
  }
  d.timeSlots.push({ id: slotId, venue_id: 1, date, time_slot: slotStr, capacity: 4, price: 20 });
  fs.writeFileSync('data.json', JSON.stringify(d, null, 2));
  res = await api('POST', '/api/reservations', { venue_id: 1, date, time_slot: slotStr }, token);
  const target = res.json.reservation;
  if (!target) {
    check(4, false, `造约失败：${JSON.stringify(res.json).slice(0, 60)}`);
  } else {
    res = await api('POST', `/api/reservations/${target.id}/checkin`, {}, admin.json.token);
    const okShape = res.status === 200 &&
      res.json.success === true &&
      isIso(res.json.checked_in_at) &&
      typeof res.json.message === 'string' && res.json.message.length > 0;
    check(4, okShape, '成功响应含 success:boolean / checked_in_at:ISO / message:string');
    // C5 字段不多不少（约定表只定义这三个字段）
    const keys = Object.keys(res.json).sort().join(',');
    check(5, keys === 'checked_in_at,message,success', '成功响应字段与约定一致（无多余字段）', keys);
    // C6 重复核验 → 约定 400 文案
    res = await api('POST', `/api/reservations/${target.id}/checkin`, {}, admin.json.token);
    check(6, res.status === 400 && res.json.error === '该预约已核验入场，请勿重复操作',
      '重复入场 → 400，error=约定原文');
  }

  // 恢复原始数据文件，避免测试残留影响后续套件与下一次运行
  fs.writeFileSync('data.json', originalRaw);

  console.log('━'.repeat(56));
  console.log(`  契约测试结论：通过 ${pass}，失败 ${fail}`);
  console.log('━'.repeat(56));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('契约中断：', e.stack || e.message || e); process.exit(1); });
