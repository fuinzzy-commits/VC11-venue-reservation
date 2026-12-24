// 实验七补强功能回归：开场前 1 小时禁退 / 跨场地时段冲突 / 满员候补自动递补 / 自然语言预约助手
// 用法：node tests/test-features.js（需先启动服务；TEST_PORT 可指定端口）
var envFs = require('fs'), envPath = require('path');
try { envFs.readFileSync(envPath.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).forEach(function (l) { const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim(); }); } catch (e) {}
const PORT = +(process.env.TEST_PORT || 3001);
const http = require('http');
const fs = require('fs');
const path = require('path');
const DATA_FILE = path.join(__dirname, '..', 'data.json');
const originalRaw = fs.readFileSync(DATA_FILE, 'utf8');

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

let pass = 0, fail = 0;
const check = (id, ok, desc, extra) => {
  console.log(`  ${ok ? '✓' : '✗'} 功能${id} ${desc}${extra ? '　' + extra : ''}`);
  ok ? pass++ : fail++;
};
const p2 = n => String(n).padStart(2, '0');
const dateStr = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const hhmm = d => `${p2(d.getHours())}:${p2(d.getMinutes())}`;

(async () => {
  // 预置合成时段（直接写 data.json，测试结束原样恢复；unique 时间避免与正式数据冲突）
  const d = JSON.parse(originalRaw);
  const day3 = new Date(); day3.setDate(day3.getDate() + 3);
  const date = dateStr(day3);
  const mm = String(Date.now() % 60).padStart(2, '0');
  const timeStr = `12:${mm}-13:${mm}`; // 合成时间，避开自动生成的整点时段
  const idA = Date.now() + 0.111, idB = Date.now() + 0.222, idC = Date.now() + 0.333, idD = Date.now() + 0.444;
  d.timeSlots = d.timeSlots.filter(s => s.id !== idA && s.id !== idB && s.id !== idC && s.id !== idD);
  d.timeSlots.push(
    { id: idA, venue_id: 1, date, time_slot: timeStr, capacity: 1, price: 20 }, // 满员候补用（容量 1）
    { id: idB, venue_id: 2, date, time_slot: timeStr, capacity: 4, price: 30 }, // 跨场地冲突用（同一时间）
    { id: idC, venue_id: 3, date, time_slot: timeStr, capacity: 4, price: 30 }  // 未满加入候补拒绝用
  );
  fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2));

  // 近时段（开场前 25 分钟）：禁退校验用
  const now = new Date();
  const start = new Date(now.getTime() + 25 * 60000);
  const end = new Date(now.getTime() + 55 * 60000);
  const nearDate = dateStr(start);
  const nearTime = `${hhmm(start)}-${hhmm(end)}`;
  const d2 = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  d2.timeSlots = d2.timeSlots.filter(s => s.id !== idD);
  d2.timeSlots.push({ id: idD, venue_id: 4, date: nearDate, time_slot: nearTime, capacity: 4, price: 30 });
  fs.writeFileSync(DATA_FILE, JSON.stringify(d2, null, 2));

  const s1 = (await api('POST', '/api/login', { username: 'student1', password: '123456' })).json.token;
  const s2 = (await api('POST', '/api/login', { username: 'student2', password: '123456' })).json.token;
  const admin = (await api('POST', '/api/login', { username: 'admin', password: process.env.ADMIN_PASSWORD || 'admin123' })).json.token;

  // 1. 新接口鉴权
  let res = await api('POST', `/api/time-slots/${idA}/waitlist`, {});
  check(1, res.status === 401, '无 token 加入候补 → 401', `实际 ${res.status}`);
  res = await api('GET', '/api/waitlist/my');
  check(2, res.status === 401, '无 token 查看我的候补 → 401', `实际 ${res.status}`);
  res = await api('POST', '/api/assistant/parse', { text: '明天晚上7点羽毛球' });
  check(3, res.status === 401, '无 token 调用预约助手 → 401', `实际 ${res.status}`);

  // 2. 跨场地时段冲突
  res = await api('POST', '/api/reservations', { venue_id: 1, date, time_slot: timeStr }, s1);
  const rA = res.json.reservation;
  check(4, res.status === 200 && rA && rA.status === 'approved', '学生1 预约合成时段 A（占满容量 1）', res.json.error || '');
  res = await api('POST', '/api/reservations', { venue_id: 2, date, time_slot: timeStr }, s1);
  check(5, res.status === 400 && /冲突/.test(res.json.error || ''), '同一时间跨场地预约 → 400 冲突拦截', res.json.error || '');

  // 3. 满员候补
  res = await api('POST', `/api/time-slots/${idA}/waitlist`, {}, s2);
  const wlId = res.json.waitlist_id;
  check(6, res.status === 200 && res.json.position === 1, '时段已满，学生2 加入候补 → 第 1 位', res.json.error || '');
  res = await api('POST', `/api/time-slots/${idA}/waitlist`, {}, s2);
  check(7, res.status === 400 && /已在.*候补/.test(res.json.error || ''), '重复加入候补 → 400 拦截', res.json.error || '');
  res = await api('POST', `/api/time-slots/${idC}/waitlist`, {}, s2);
  check(8, res.status === 400 && /尚有名额/.test(res.json.error || ''), '未满时段加入候补 → 400 提示直接预约', res.json.error || '');

  // 4. 取消释放名额 → 候补自动递补
  res = await api('POST', `/api/reservations/${rA.id}/cancel`, {}, s1);
  check(9, res.status === 200 && res.json.success === true && res.json.promoted && res.json.promoted.waitlist_id === wlId,
    '学生1 取消 → 候补学生2 自动递补', JSON.stringify(res.json).slice(0, 80));
  res = await api('GET', '/api/waitlist/my', null, s2);
  const wl = (res.json.waitlist || []).find(w => w.id === wlId);
  check(10, wl && wl.status === 'promoted', '学生2 候补状态变为 promoted');
  res = await api('GET', '/api/reservations/my', null, s2);
  const promotedRes = (res.json.reservations || []).find(r => r.time_slot_id === idA && r.status === 'approved');
  check(11, !!promotedRes && promotedRes.from_waitlist === true, '学生2 自动获得已通过预约（from_waitlist）');

  // 5. 退出候补
  res = await api('POST', `/api/time-slots/${idA}/waitlist`, {}, s1);
  const wl1Id = res.json.waitlist_id;
  check(12, res.status === 200 && res.json.position === 1, '学生1 再次加入已满时段候补成功', res.json.error || '');
  res = await api('POST', `/api/waitlist/${wl1Id}/cancel`, {}, s1);
  check(13, res.status === 200 && res.json.success === true, '学生1 退出候补 → 成功', res.json.error || '');

  // 6. 开场前 1 小时禁退（学生） + 管理员代取消不受限
  res = await api('POST', '/api/reservations', { venue_id: 4, date: nearDate, time_slot: nearTime }, s2);
  const rD = res.json.reservation;
  check(14, res.status === 200 && rD && rD.status === 'approved', '学生2 预约 25 分钟后开场的时段', res.json.error || '');
  if (rD) {
    res = await api('POST', `/api/reservations/${rD.id}/cancel`, {}, s2);
    check(15, res.status === 400 && /距开场不足 60 分钟/.test(res.json.error || ''), '开场前不足 1 小时学生取消 → 400 禁退', res.json.error || '');
    res = await api('POST', `/api/admin/reservations/${rD.id}/cancel`, {}, admin);
    check(16, res.status === 200 && res.json.success === true, '管理员代取消不受禁退限制 → 200', res.json.error || '');
  } else {
    check(15, false, '开场前不足 1 小时学生取消 → 400 禁退（前置造约失败）');
    check(16, false, '管理员代取消不受禁退限制 → 200（前置造约失败）');
  }

  // 7. 自然语言预约助手
  const tm = new Date(); tm.setDate(tm.getDate() + 1);
  res = await api('POST', '/api/assistant/parse', { text: '明天晚上7点羽毛球' }, s1);
  const parsed = res.json.parsed || {};
  const tmStr = dateStr(tm);
  const hasSlot = (parsed.candidates || []).some(c => c.time_slot === '19:00-20:00' && c.venue_name === '羽毛球馆' && c.date === tmStr);
  check(17, res.status === 200 && parsed.venue_name === '羽毛球馆' && parsed.date === tmStr && hasSlot,
    '解析「明天晚上7点羽毛球」→ 羽毛球馆/明天/19:00 候选', `venue=${parsed.venue_name} date=${parsed.date} cand=${(parsed.candidates || []).length}`);
  check(18, typeof res.json.reply === 'string' && res.json.reply.length > 0, '助手返回自然语言回复');

  // 恢复原始数据文件，避免测试残留
  fs.writeFileSync(DATA_FILE, originalRaw);

  console.log('━'.repeat(56));
  console.log(`  功能回归结论：通过 ${pass}，失败 ${fail}`);
  console.log('━'.repeat(56));
  process.exit(fail ? 1 : 0);
})().catch(e => {
  try { fs.writeFileSync(DATA_FILE, originalRaw); } catch (_) {}
  console.error('功能回归中断：', e.stack || e.message || e);
  process.exit(1);
});
