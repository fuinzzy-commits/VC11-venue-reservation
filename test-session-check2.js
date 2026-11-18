// 会话迁移通检（第二批）：审批、未到场核实、我的预约
// 用法：node test-session-check2.js （需先启动服务）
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
  // 登录
  let res = await api('POST', '/api/login', { username: 'student1', password: '123456' });
  const stuToken = res.json.token;
  const stuId = res.json.user.id;
  res = await api('POST', '/api/login', { username: 'admin', password: 'admin123' });
  const adminToken = res.json.token;
  line('student1 / admin 登录成功，token 已取得');

  // 造未来时段 + student1 预约（token 身份）
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, 'data.json'), 'utf8'));
  const fmt = n => String(n).padStart(2, '0');
  const now = new Date();
  const date = `${now.getFullYear()}-${fmt(now.getMonth() + 1)}-${fmt(now.getDate())}`;
  const s = new Date(now.getTime() + 60 * 60000);
  const e = new Date(s.getTime() + 60 * 60000);
  const ts = `${fmt(s.getHours())}:${fmt(s.getMinutes())}-${fmt(e.getHours())}:${fmt(e.getMinutes())}`;
  d.timeSlots.push({ id: Date.now(), venue_id: 4, date, time_slot: ts, capacity: 4, created_at: now.toISOString() });
  fs.writeFileSync(path.join(__dirname, 'data.json'), JSON.stringify(d, null, 2));

  res = await api('POST', '/api/reservations', { venue_id: 4, date, time_slot: ts }, stuToken);
  const rid = res.json.reservation.id;
  line(`准备：student1 预约 ${date} ${ts}（id=${rid}）`);

  // 测试辅助：把该预约临时改回 pending，使审批通过路径可测
  const d2 = JSON.parse(fs.readFileSync(path.join(__dirname, 'data.json'), 'utf8'));
  d2.reservations.find(r => r.id === rid).status = 'pending';
  fs.writeFileSync(path.join(__dirname, 'data.json'), JSON.stringify(d2, null, 2));
  line('测试辅助：该预约临时置为 pending（审批 200 通检需要）');

  // 通检 8：无 token 审批 → 401
  banner('8 无 token 审批通过 → 401');
  res = await api('POST', `/api/admin/reservations/${rid}/approve`, {});
  line(`  ← ${res.status} ${JSON.stringify(res.json)}`);
  result(8, res.status === 401, '审批接口受会话保护');

  // 通检 9：学生 token 审批 → 403
  banner('9 学生 token 审批通过 → 403');
  res = await api('POST', `/api/admin/reservations/${rid}/approve`, {}, stuToken);
  line(`  ← ${res.status} ${JSON.stringify(res.json)}`);
  result(9, res.status === 403, '非管理员被拒');

  // 通检 10：admin token 审批 → 200
  banner('10 admin token 审批通过 → 200');
  res = await api('POST', `/api/admin/reservations/${rid}/approve`, {}, adminToken);
  line(`  ← ${res.status} ${JSON.stringify(res.json)}`);
  result(10, res.status === 200, '管理员审批正常');

  // 通检 11：无 token 未到场核实 → 401
  banner('11 无 token 未到场核实 → 401');
  res = await api('POST', `/api/admin/reservations/${rid}/no-show`, {});
  line(`  ← ${res.status} ${JSON.stringify(res.json)}`);
  result(11, res.status === 401, '未到场核实接口受会话保护');

  // 通检 12：无 token 我的预约 → 401
  banner('12 无 token 我的预约 → 401');
  res = await api('GET', '/api/reservations/my?user_id=' + stuId);
  line(`  ← ${res.status} ${JSON.stringify(res.json)}`);
  result(12, res.status === 401, '我的预约接口受会话保护，query user_id 不再有效');

  // 通检 13：student1 token 我的预约 → 200 且只含本人预约
  banner('13 student1 token 我的预约 → 200');
  res = await api('GET', '/api/reservations/my?user_id=0', null, stuToken);
  const allMine = res.json.reservations && res.json.reservations.every(r => r.user_id === stuId);
  line(`  ← ${res.status} 条数=${res.json.reservations ? res.json.reservations.length : '?'} 全部归属本人=${allMine}`);
  result(13, res.status === 200 && allMine, 'query user_id=0 被忽略，身份以 token 为准');

  // 持久化准备：保存 token 供重启后验证
  fs.writeFileSync(path.join(__dirname, 'tmp-session-token.txt'), stuToken);
  line('\n已保存 student1 token 到 tmp-session-token.txt，供重启后持久化验证');

  line();
  line('━'.repeat(60));
  line('  会话迁移通检（第二批）完成');
  line('━'.repeat(60));
})().catch(e => { console.error('通检中断：', e.message); process.exit(1); });
