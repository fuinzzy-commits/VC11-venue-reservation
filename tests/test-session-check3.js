require('./_precheck').precheck();
// load .env (not committed)
var envFs = require('fs'), envPath = require('path');
// load-env-cn（口令不入库）
try { envFs.readFileSync(envPath.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).forEach(function (l) { const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim(); }); } catch (e) {}
const PORT = +(process.env.TEST_PORT || 3001);
// 会话迁移通检（第三批）：审批/未到场/我的预约之外的全部剩余接口
// 用法：node test-session-check3.js （需先启动服务）
const http = require('http');
const fs = require('fs');
const path = require('path');

function api(method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (data) headers['Content-Length'] = Buffer.byteLength(data);
    const req = http.request({ host: 'localhost', port: PORT, path: urlPath, method, headers }, res => {
      let buf = '';
      res.on('data', c => (buf += c));
      res.on('end', () => resolve({ status: res.statusCode, json: (() => { try { return JSON.parse(buf); } catch (e) { return { raw: buf.slice(0, 80) }; } })() }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

const line = t => console.log(t || '');
let pass = 0, fail = 0;
function check(id, cond, desc) {
  line(`  ${cond ? '✓' : '✗'} 通检${id} ${desc}`);
  cond ? pass++ : fail++;
}

(async () => {
  let res = await api('POST', '/api/login', { username: 'student1', password: '123456' });
  const stuToken = res.json.token, stuId = res.json.user.id;
  res = await api('POST', '/api/login', { username: 'admin', password: process.env.ADMIN_PASSWORD });
  const adminToken = res.json.token;
  line('student1 / admin 登录成功\n');

  // ── A. 无 token：12 个新迁移接口全部 401 ──
  line('A. 无 token 访问（期望全部 401）');
  const cases = [
    [23, 'PUT', '/api/venues/1/location', { latitude: 22.7, longitude: 114.3, checkin_radius: 300 }, '场地定位配置'],
    [24, 'POST', '/api/reservations/1/cancel', {}, '学生取消预约'],
    [25, 'GET', '/api/admin/reservations', null, '管理员预约列表'],
    [26, 'GET', '/api/admin/statistics', null, '管理员统计'],
    [27, 'POST', '/api/admin/reservations/1/cancel', {}, '管理员取消'],
    [28, 'GET', '/api/notifications', null, '通知列表'],
    [29, 'GET', '/api/notifications/unread-count', null, '未读数'],
    [30, 'POST', '/api/notifications/1/read', {}, '单条已读'],
    [31, 'POST', '/api/notifications/read-all', {}, '全部已读'],
    [32, 'POST', '/api/notifications/check-upcoming', { minutes: 60 }, '开场提醒检查'],
    [33, 'GET', '/api/admin/export/reservations', null, '导出预约明细'],
    [34, 'GET', '/api/admin/export/statistics', null, '导出统计'],
  ];
  for (const [id, m, p, b, desc] of cases) {
    res = await api(m, p, b);
    check(id, res.status === 401, `无 token ${desc} → 401（实际 ${res.status}）`);
  }

  // ── B. 学生 token 访问管理员接口：全部 403 ──
  line('\nB. 学生 token 访问管理员接口（期望全部 403）');
  const casesB = [
    [35, 'PUT', '/api/venues/1/location', { latitude: 22.7, longitude: 114.3, checkin_radius: 300 }, '场地定位配置'],
    [36, 'GET', '/api/admin/statistics', null, '管理员统计'],
    [37, 'GET', '/api/admin/export/reservations', null, '导出预约明细'],
    [38, 'POST', '/api/notifications/check-upcoming', { minutes: 60 }, '开场提醒检查'],
  ];
  for (const [id, m, p, b, desc] of casesB) {
    res = await api(m, p, b, stuToken);
    check(id, res.status === 403, `学生 token ${desc} → 403（实际 ${res.status}）`);
  }

  // ── C. 正常路径 ──
  line('\nC. 合法身份访问（期望 200 且数据正确）');
  res = await api('GET', '/api/admin/statistics', null, adminToken);
  check(39, res.status === 200 && res.json.statistics, 'admin token 统计 → 200');
  res = await api('GET', '/api/notifications', null, stuToken);
  const allMine = res.status === 200 && res.json.notifications.every(n => n.user_id === stuId || n.user_id === null);
  check(40, allMine, '学生 token 通知列表 → 200 且只含本人/广播通知');
  res = await api('GET', '/api/admin/export/reservations', null, adminToken);
  check(41, res.status === 200 && String(res.json.raw || '').length >= 0, 'Authorization header 导出下载 → 200（占位，CSV 为文本响应见下行）');

  // 导出接口返回 CSV 文本而非 JSON，单独验证
  await new Promise(r2 => setTimeout(r2, 100));
  const csvOk = await new Promise((resolve) => {
    const headers = { 'Authorization': 'Bearer ' + adminToken };
    http.request({ host: 'localhost', port: PORT, path: '/api/admin/export/reservations', method: 'GET', headers }, r => {
      let buf = '';
      r.on('data', c => (buf += c));
      r.on('end', () => resolve(r.statusCode === 200 && buf.includes('预约ID')));
    }).end();
  });
  check(42, csvOk, 'admin Authorization header 导出 CSV → 200 且含表头');

  // 恢复场馆1 坐标（避免影响后续演示）
  res = await api('PUT', '/api/venues/1/location', { coords: '114.345678,22.712345', checkin_radius: 300 }, adminToken);
  check(43, res.status === 200, 'admin token 场地定位配置 → 200');

  line();
  line('━'.repeat(60));
  line(`  第三批通检结论：通过 ${pass}，失败 ${fail}`);
  line('━'.repeat(60));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('通检中断：', e.stack || e.message || e); process.exit(1); });
