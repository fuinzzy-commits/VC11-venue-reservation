require('./_precheck').precheck();
// load .env (not committed)
var envFs = require('fs'), envPath = require('path');
try { envFs.readFileSync(envPath.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).forEach(function (l) { const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim(); }); } catch (e) {}
const PORT = +(process.env.TEST_PORT || 3001);
// 满员场景契约用例（实验七报告"下一步"承诺补齐）：
// 自造 capacity=1 的未来短时段，两名学生先后预约同一时段，第二条必须被拒且提示约定文案。
// 造数走真实接口 + data.json 脚本造时段（与 test-contract.js 同款、幂等清理），用毕恢复。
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
let pass = 0, fail = 0;
const check = (id, ok, desc, extra) => {
  console.log(`  ${ok ? '✓' : '✗'} 满员${id} ${desc}${extra ? '　' + extra : ''}`);
  ok ? pass++ : fail++;
};

(async () => {
  const fmt = n => String(n).padStart(2, '0');
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * 3600 * 1000);
  const date = `${tomorrow.getFullYear()}-${fmt(tomorrow.getMonth() + 1)}-${fmt(tomorrow.getDate())}`;
  const rnd = Math.floor(Math.random() * 10); // 随机分钟，保证时段键可重复执行
  const slotStr = `07:${fmt(50 + rnd % 10)}-08:${fmt(rnd)}`; // 未来某日清晨短时段
  const suffix = String(Date.now()).slice(-6);
  const sidA = '20230909' + suffix.slice(2); // 12 位
  const sidB = '20230910' + suffix.slice(2); // 12 位
  const unameA = 'tfull_a_' + suffix, unameB = 'tfull_b_' + suffix;

  // 1. 管理员登录并把两个学号加入入学名单
  let res = await api('POST', '/api/login', { username: 'admin', password: process.env.ADMIN_PASSWORD });
  const adminToken = res.json.token;
  if (!adminToken) throw new Error('admin 登录失败，无法执行满员用例');
  for (const sid of [sidA, sidB]) await api('POST', '/api/admin/students', { student_id: sid }, adminToken);

  // 2. 注册两名学生
  res = await api('POST', '/api/register', { username: unameA, password: '123456', name: '满员测试甲', student_id: sidA });
  check(1, res.status === 200 && res.json.success, '学生甲注册成功', `← ${res.status}`);
  res = await api('POST', '/api/register', { username: unameB, password: '123456', name: '满员测试乙', student_id: sidB });
  check(2, res.status === 200 && res.json.success, '学生乙注册成功', `← ${res.status}`);
  res = await api('POST', '/api/login', { username: unameA, password: '123456' });
  const tokA = res.json.token;
  res = await api('POST', '/api/login', { username: unameB, password: '123456' });
  const tokB = res.json.token;

  // 3. 脚本造 capacity=1 的未来时段（幂等：先清理同键残留）
  const fs = require('fs');
  const dataPath = require('path').join(__dirname, '..', 'data.json');
  const d = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  d.timeSlots = d.timeSlots.filter(s => !(s.venue_id === 1 && s.date === date && s.time_slot === slotStr));
  const slotId = Date.now();
  d.timeSlots.push({ id: slotId, venue_id: 1, date, time_slot: slotStr, capacity: 1, price: 20 });
  fs.writeFileSync(dataPath, JSON.stringify(d, null, 2));

  // 4. 甲预约成功（capacity=1，自动审批通过占用名额）
  res = await api('POST', '/api/reservations', { venue_id: 1, date, time_slot: slotStr }, tokA);
  check(3, res.status === 200 && res.json.success, 'capacity=1 时段首个预约成功', `← ${res.status}`);
  const resvA = res.json.reservation;

  // 5. 乙预约同时段 → 满员拒绝
  res = await api('POST', '/api/reservations', { venue_id: 1, date, time_slot: slotStr }, tokB);
  check(4, res.status === 400 && res.json.error === '该时间段已约满', '第 2 个预约 → 400 满员拒绝（约定原文）', `← ${res.status} ${res.json.error || ''}`);

  // 6. 甲取消归还名额后，乙可再约（名额归还验证）
  res = await api('POST', `/api/reservations/${resvA.id}/cancel`, {}, tokA);
  check(5, res.status === 200 && res.json.success, '甲取消预约归还名额', `← ${res.status}`);
  res = await api('POST', '/api/reservations', { venue_id: 1, date, time_slot: slotStr }, tokB);
  check(6, res.status === 200 && res.json.success, '归还名额后乙预约成功', `← ${res.status}`);

  // 7. 清理：取消乙的预约、移除造的时段与预约记录（脚本方式，同 test-contract.js）
  await api('POST', `/api/reservations/${res.json.reservation.id}/cancel`, {}, tokB);
  const d2 = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  d2.timeSlots = d2.timeSlots.filter(s => s.id !== slotId);
  d2.reservations = d2.reservations.filter(r => r.time_slot_id !== slotId);
  fs.writeFileSync(dataPath, JSON.stringify(d2, null, 2));

  console.log('━'.repeat(56));
  console.log(`  满员场景结论：通过 ${pass}，失败 ${fail}`);
  console.log('━'.repeat(56));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('满员用例中断：', e.stack || e.message || e); process.exit(1); });
