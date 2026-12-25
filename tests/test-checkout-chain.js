const PORT = +(process.env.TEST_PORT || 3001);
// 实验四：贯通"离场核验 → 超时扣分 → 信誉分自动驳回"链路实测
// 用法：node test-checkout-chain.js （需先启动服务，全程约 2 分钟）
// 链路原理：预约接口要求时段尚未结束，因此让时段结束时间落在未来 1 分钟：
//   预约与入场核验（开场 10 分钟前，在 30 分钟窗口内）正常完成，
//   等待跨过结束时间后离场 → 真实触发超时扣分。
//   另注意：跨过结束时间后不能重新入场核验，所以入场必须在结束前完成。
const http = require('http');
let AUTH_TOKEN = ''; // 会话标识：登录后设置，请求自动携带
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
// users 在 SQLite 中（app.db）；时段/预约仍在 data.json
const db = new DatabaseSync(path.join(__dirname, '..', 'app.db'));
const getCredit = () => db.prepare('SELECT credit FROM users WHERE username = ?').get('student1').credit;
const setCredit = v => db.prepare('UPDATE users SET credit = ? WHERE username = ?').run(v, 'student1');

function api(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({
      host: 'localhost', port: PORT, path: urlPath, method,
      headers: { 'Content-Type': 'application/json', ...(AUTH_TOKEN ? { 'Authorization': 'Bearer ' + AUTH_TOKEN } : {}), ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) }
    }, res => {
      let buf = '';
      res.on('data', c => (buf += c));
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(buf) }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

const step = (n, msg) => console.log(`\n【第${n}步】${msg}`);
const show = res => console.log('   ←', res.status, JSON.stringify(res.json).slice(0, 220));
const minuteStr = dt => `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;

(async () => {
  const student1 = db.prepare('SELECT id, username FROM users WHERE username = ?').get('student1');
  const now = new Date();
  const fmt = n => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${fmt(now.getMonth() + 1)}-${fmt(now.getDate())}`;
  // 时段字符串：开场于 10 分钟前（分钟精度），结束于 65 秒后（取下一分钟边界）
  const startStr = minuteStr(new Date(now.getTime() - 10 * 60000));
  const endStr = minuteStr(new Date(now.getTime() + 65 * 1000));
  const timeSlotStr = `${startStr}-${endStr}`;

  // 登录取得会话 token（预约/核验身份以 token 为准）
  let auth = await api('POST', '/api/login', { username: 'student1', password: '123456' });
  if (!auth.json.token) { console.error('登录失败（口令见本地配置）:', auth.json); process.exit(1); }
  AUTH_TOKEN = auth.json.token;
  console.log('   student1 登录成功，会话 token 已取得');

  step(1, `创建短时段 ${date} ${timeSlotStr}（结束时间在未来约 1 分钟）`);
  dd = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data.json'), 'utf8'));
  dd.timeSlots.push({ id: Date.now(), venue_id: 1, date, time_slot: timeSlotStr, capacity: 4, created_at: now.toISOString() });
  fs.writeFileSync(path.join(__dirname, '..', 'data.json'), JSON.stringify(dd, null, 2));

  step(2, '学生提交预约 → 应自动通过');
  let res = await api('POST', '/api/reservations', { user_id: student1.id, venue_id: 1, date, time_slot: timeSlotStr });
  show(res);
  const rid = res.json.reservation.id;
  console.log('   ✓ 链路检查：auto_approved =', res.json.auto_approved);

  step(3, '入场核验（开场 10 分钟后，仍在 30 分钟窗口内）→ 应成功');
  console.log('   [模拟浏览器上报场馆内 GPS：22.712345, 114.345678]');
  res = await api('POST', `/api/reservations/${rid}/checkin`, {
    user_id: student1.id, latitude: 22.712345, longitude: 114.345678
  });
  show(res);
  console.log('   ✓ 链路检查：checked_in_at =', res.json.checked_in_at);
  const checkedIn = res.status === 200;

  step(4, '等待跨过时段结束时间（约 130 秒）……');
  await new Promise(r => setTimeout(r, 130000));

  step(5, '离场核验（已超过结束时间）→ 应超时扣 1 分');
  res = await api('POST', `/api/reservations/${rid}/checkout`, { user_id: student1.id });
  show(res);
  console.log('   ✓ 链路检查：overtime =', res.json.overtime, '，扣分后 credit =', res.json.credit);
  const deducted = res.status === 200 && res.json.overtime === true;

  step(6, '验证扣分落库（SQLite users 表）');
  const dd2 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data.json'), 'utf8'));
  const r = dd2.reservations.find(x => x.id === rid);
  const creditAfterDb = getCredit();
  console.log('   ← user.credit =', creditAfterDb, '; overtime_penalty =', r.overtime_penalty, '; overtime_minutes =', r.overtime_minutes);
  const deductedDb = creditAfterDb === 9;

  step(7, '信誉分降到 6 分以下再预约 → 应自动驳回');
  setCredit(5);
  // 造一个当晚未开始的时段用于低分驳回验证
  dd2.timeSlots.push({ id: Date.now() + 2, venue_id: 3, date, time_slot: '23:00-23:10', capacity: 4, created_at: now.toISOString() });
  fs.writeFileSync(path.join(__dirname, '..', 'data.json'), JSON.stringify(dd2, null, 2));
  res = await api('POST', '/api/reservations', { user_id: student1.id, venue_id: 3, date, time_slot: '23:00-23:10' });
  show(res);
  console.log('   ✓ 链路检查：auto_approved =', res.json.auto_approved, '；原因：', res.json.message);
  const rejectedLowCredit = res.status === 200 && res.json.auto_approved === false;

  step(8, '恢复 student1 信誉分为满分（演示账号复位）');
  setCredit(10);
  console.log('   ✓ 已恢复 credit =', getCredit());

  console.log('');
  console.log('━'.repeat(60));
  console.log(`  链路贯通结论：预约 ✓  入场核验 ${checkedIn ? '✓' : '✗'}  超时扣分 ${deducted ? '✓' : '✗'}  扣分落库(SQLite) ${deductedDb ? '✓' : '✗'}  低分自动驳回 ${rejectedLowCredit ? '✓' : '✗'}`);
  console.log('━'.repeat(60));
  if (!checkedIn || !deducted || !deductedDb || !rejectedLowCredit) process.exit(1);
})().catch(e => { console.error('链路中断：', e.stack || e.message || e); process.exit(1); });

