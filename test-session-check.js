// 会话机制通检：无 token / 无效 token / 伪造身份 / 本人操作 / 管理员代核验
// 用法：node test-session-check.js （需先启动服务）
const http = require('http');
const fs = require('fs');
const path = require('path');

function api(method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (data) headers['Content-Length'] = Buffer.byteLength(data);
    const req = http.request({ host: 'localhost', port: 3001, path: urlPath, method, headers }, res => {
      let buf = '';
      res.on('data', c => (buf += c));
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(buf) }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

const line = t => console.log(t || '');
const banner = n => line(`\n【通检 ${n}】`);
const result = (id, ok, desc) => line(`  ${ok ? '✓' : '✗'} 通检${id} ${desc}`);

(async () => {
  // 准备：登录拿 token
  let res = await api('POST', '/api/login', { username: 'student1', password: '123456' });
  if (!res.json.token) { console.error('student1 登录失败（口令见本地配置）：', res.json); process.exit(1); }
  const stuToken = res.json.token;
  const stuId = res.json.user.id;
  line(`student1 登录成功，token = ${stuToken.slice(0, 12)}...（响应含 token 字段 ✓）`);

  res = await api('POST', '/api/login', { username: 'admin', password: 'admin123' });
  if (!res.json.token) { console.error('admin 登录失败：', res.json); process.exit(1); }
  const adminToken = res.json.token;
  line('admin 登录成功，token 已取得');

  res = await api('POST', '/api/login', { username: 'student2', password: '123456' });
  const stu2Token = res.json.token;

  // 造一条未来时段供预约测试
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, 'data.json'), 'utf8'));
  const fmt = n => String(n).padStart(2, '0');
  const now = new Date();
  const date = `${now.getFullYear()}-${fmt(now.getMonth() + 1)}-${fmt(now.getDate())}`;
  const s = new Date(now.getTime() + 30 * 60000);
  const e = new Date(s.getTime() + 60 * 60000);
  const ts = `${fmt(s.getHours())}:${fmt(s.getMinutes())}-${fmt(e.getHours())}:${fmt(e.getMinutes())}`;
  const slotId = Date.now();
  d.timeSlots.push({ id: slotId, venue_id: 1, date, time_slot: ts, capacity: 4, created_at: now.toISOString() });
  fs.writeFileSync(path.join(__dirname, 'data.json'), JSON.stringify(d, null, 2));
  const stu2Id = d.users.find(u => u.username === 'student2').id;
  line(`准备时段：${date} ${ts}（场馆1，未配置坐标不启用定位）`);

  // 通检 1：无 token 预约 → 401
  banner('1 无 token 提交预约 → 401');
  res = await api('POST', '/api/reservations', { venue_id: 1, date, time_slot: ts });
  line(`  ← ${res.status} ${JSON.stringify(res.json)}`);
  result(1, res.status === 401, '未登录被拒，提示重新登录');

  // 通检 2：无效 token 预约 → 401
  banner('2 无效 token 提交预约 → 401');
  res = await api('POST', '/api/reservations', { venue_id: 1, date, time_slot: ts }, 'deadbeef'.repeat(6));
  line(`  ← ${res.status} ${JSON.stringify(res.json)}`);
  result(2, res.status === 401, '无效会话被拒');

  // 通检 3：伪造身份——student1 token 但 body 塞 student2 的 user_id → 预约归属应为 student1
  banner('3 伪造身份：student1 token + body 传 student2 的 user_id');
  res = await api('POST', '/api/reservations', { user_id: stu2Id, venue_id: 1, date, time_slot: ts }, stuToken);
  line(`  ← ${res.status} 归属 user_id = ${res.json.reservation ? res.json.reservation.user_id : '(被拒)'}`);
  const forged = res.status === 200 && res.json.reservation.user_id === stuId;
  result(3, forged, '身份以 token 为准，伪造 user_id 无效');
  const rid = res.json.reservation.id;

  // 通检 4：student2 token 核验 student1 的预约 → 403
  banner('4 他人 token 核验他人预约 → 403');
  res = await api('POST', `/api/reservations/${rid}/checkin`, {}, stu2Token);
  line(`  ← ${res.status} ${JSON.stringify(res.json)}`);
  result(4, res.status === 403, '非本人且非管理员被拒');

  // 通检 5：本人 token 核验 → 200
  banner('5 本人 token 入场核验 → 200');
  res = await api('POST', `/api/reservations/${rid}/checkin`, { latitude: 22.712345, longitude: 114.345678 }, stuToken);
  line(`  ← ${res.status} ${JSON.stringify(res.json)}`);
  result(5, res.status === 200, '本人核验通过，checked_in_at 记录');

  // 通检 6：admin token 代核验 student1 的另一条预约 → 200（跳过定位）
  banner('6 admin 代核验 → 200（跳过定位）');
  // 先给 student1 造第二条预约（新时段）
  const d2 = JSON.parse(fs.readFileSync(path.join(__dirname, 'data.json'), 'utf8'));
  const s2 = new Date(now.getTime() - 10 * 60000);
  const e2 = new Date(s2.getTime() + 60 * 60000);
  const ts2 = `${fmt(s2.getHours())}:${fmt(s2.getMinutes())}-${fmt(e2.getHours())}:${fmt(e2.getMinutes())}`;
  const slotId2 = Date.now() + 1;
  d2.timeSlots.push({ id: slotId2, venue_id: 2, date, time_slot: ts2, capacity: 4, created_at: now.toISOString() });
  fs.writeFileSync(path.join(__dirname, 'data.json'), JSON.stringify(d2, null, 2));
  res = await api('POST', '/api/reservations', { venue_id: 2, date, time_slot: ts2 }, stuToken);
  const rid2 = res.json.reservation.id;
  res = await api('POST', `/api/reservations/${rid2}/checkin`, {}, adminToken);
  line(`  ← ${res.status} ${JSON.stringify(res.json)}`);
  result(6, res.status === 200, '管理员代核验通过');

  // 通检 7：无 token 离场核验 → 401
  banner('7 无 token 离场核验 → 401');
  res = await api('POST', `/api/reservations/${rid}/checkout`, {});
  line(`  ← ${res.status} ${JSON.stringify(res.json)}`);
  result(7, res.status === 401, '离场核验同样受会话保护');

  line();
  line('━'.repeat(60));
  line('  会话通检完成：三个关键接口（预约/入场/离场）身份以 token 为准');
  line('━'.repeat(60));
})().catch(e => { console.error('通检中断：', e.message); process.exit(1); });
