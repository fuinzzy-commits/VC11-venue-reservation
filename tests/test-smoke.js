require('./_precheck').precheck();
const PORT = +(process.env.TEST_PORT || 3001);
// 冒烟测试：主路径 + 失败路径（无权限/非法输入/不存在）
// 用法：node test-smoke.js（需先启动服务）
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
  console.log(`  ${ok ? '✓' : '✗'} 冒烟${id} ${desc}${extra ? '　' + extra : ''}`);
  ok ? pass++ : fail++;
};

(async () => {
  // 主路径 S1：健康检查
  let res = await api('GET', '/api/health');
  check(1, res.status === 200 && res.json.status === 'ok' && typeof res.json.timestamp === 'string', '主路径：健康检查返回 status=ok', `lan 地址 ${res.json.lan_addresses ? res.json.lan_addresses.length : 0} 个`);
  // 主路径 S2：登录
  res = await api('POST', '/api/login', { username: 'student1', password: '123456' });
  const token = res.json.token;
  check(2, res.status === 200 && typeof res.json.token === 'string' && res.json.user && typeof res.json.user.id === 'number', '主路径：登录返回 token 与用户对象');
  // 主路径 S3：游客浏览场地
  res = await api('GET', '/api/venues');
  check(3, res.status === 200 && Array.isArray(res.json.venues) && res.json.venues.length >= 5, '主路径：游客浏览场地列表');
  // 主路径 S4：登录后取我的预约
  res = await api('GET', '/api/reservations/my', null, token);
  check(4, res.status === 200 && Array.isArray(res.json.reservations), '主路径：我的预约列表');
  // 失败路径 S5：无 token 访问管理员统计 → 401
  res = await api('GET', '/api/admin/statistics');
  check(5, res.status === 401 && typeof res.json.error === 'string', '失败路径：无 token 取统计 → 401', `«${(res.json.error || '').slice(0, 18)}»`);
  // 失败路径 S6：非法手机号注册 → 400
  res = await api('POST', '/api/register', { username: 'smoke_' + Date.now(), password: '123456', name: '冒烟', student_id: '202301010101', phone: '222222' });
  check(6, res.status === 400 && /手机号/.test(res.json.error || ''), '失败路径：非法手机号注册 → 400');
  // 失败路径 S7：核验不存在的预约 → 404
  res = await api('POST', '/api/reservations/999999999999/checkin', { latitude: 22.71, longitude: 114.34 }, token);
  check(7, res.status === 404 && /预约不存在/.test(res.json.error || ''), '失败路径：核验不存在的预约 → 404', `«${(res.json.error || '').slice(0, 12)}»`);
  // 主路径 S8：登出后原 token 失效（docs/api.md 会话登出约定）
  res = await api('POST', '/api/logout', null, token);
  const loggedOut = res.status === 200 && res.json.success === true;
  check(8, loggedOut, '主路径：登出返回 success');
  res = await api('GET', '/api/reservations/my', null, token);
  check(9, res.status === 401, '失败路径：登出后原 token 访问 → 401（服务端已撤销）');
  // 失败路径 S10：连续失败触发登录锁定（改动二，用不存在的用户名，不影响真实账号）
  let lastStatus = 0;
  for (let i = 0; i < 6; i++) {
    lastStatus = (await api('POST', '/api/login', { username: 't-lock-smoke', password: 'wrong-' + i })).status;
  }
  check(10, lastStatus === 429, '失败路径：连续 6 次失败登录 → 触发限速 429', `最后一次 ${lastStatus}`);

  console.log('━'.repeat(56));
  console.log(`  冒烟结论：通过 ${pass}，失败 ${fail}`);
  console.log('━'.repeat(56));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('冒烟中断：', e.stack || e.message || e); process.exit(1); });
