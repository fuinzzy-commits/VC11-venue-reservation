require('./_precheck').precheck();
// load .env (not committed)
var envFs = require('fs'), envPath = require('path');
// load-env-cn（口令不入库）
try { envFs.readFileSync(envPath.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).forEach(function (l) { const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim(); }); } catch (e) {}
const PORT = +(process.env.TEST_PORT || 3001);
// 注册格式与入学名单校验通检（幂等：每次运行使用唯一用户名/学号，可重复执行）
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
      r.on('end', () => resolve({ status: r.statusCode, json: JSON.parse(buf) }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}
const line = t => console.log(t || '');
let pass = 0, fail = 0;
const check = (id, ok, desc, res) => {
  line(`  ${ok ? '✓' : '✗'} 通检${id} ${desc}`);
  if (res) line(`     ← ${res.status} ${JSON.stringify(res.json).slice(0, 110)}`);
  ok ? pass++ : fail++;
};

(async () => {
  let res = await api('POST', '/api/login', { username: 'admin', password: process.env.ADMIN_PASSWORD });
  const adminToken = res.json.token;
  res = await api('POST', '/api/login', { username: 'student1', password: '123456' });
  const stuToken = res.json.token;

  // 每次运行生成唯一用户名/学号，保证脚本可重复执行
  const suffix = String(Date.now()).slice(-6);
  const uname1 = 'troster1_' + suffix;
  const uname2 = 'troster2_' + suffix;
  const newSid = '20230101' + suffix.slice(2); // 12 位数字，不在名单中

  line('A. 格式校验');
  res = await api('POST', '/api/register', { username: 't11位', password: '123456', name: '测试', student_id: '2023010101011' });
  check(1, res.status === 400 && /12 位数字/.test(res.json.error), '学号 11 位数字 → 拒绝（格式）', res);
  res = await api('POST', '/api/register', { username: 'tabc', password: '123456', name: '测试', student_id: '20230101ab01' });
  check(2, res.status === 400 && /12 位数字/.test(res.json.error), '学号含字母 → 拒绝（格式）', res);
  res = await api('POST', '/api/register', { username: 'tphone', password: '123456', name: '测试', student_id: '202301010101', phone: '222222' });
  check(3, res.status === 400 && /手机号/.test(res.json.error), '手机号 222222 → 拒绝（格式）', res);
  res = await api('POST', '/api/register', { username: 'tphone2', password: '123456', name: '测试', student_id: '202301010101', phone: '12345678901' });
  check(4, res.status === 400 && /手机号/.test(res.json.error), '手机号 1 开头第 2 位 2 → 拒绝', res);

  line('\nB. 名单校验');
  res = await api('POST', '/api/register', { username: 'troster', password: '123456', name: '测试', student_id: '999999999999' });
  check(5, res.status === 400 && /入学名单/.test(res.json.error), '名单外 12 位学号 → 拒绝（名单）', res);

  line('\nC. 管理员名单管理');
  res = await api('POST', '/api/admin/students', { student_id: newSid }, adminToken);
  check(6, res.status === 200, 'admin token 添加名单 → 200', res);
  res = await api('POST', '/api/admin/students', { student_id: newSid }, stuToken);
  check(7, res.status === 403, '学生 token 添加名单 → 403', res);
  res = await api('POST', '/api/admin/students', { student_id: newSid });
  check(8, res.status === 401, '无 token 添加名单 → 401', res);
  res = await api('GET', '/api/admin/students', null, adminToken);
  check(9, res.status === 200 && res.json.students.includes(newSid), 'admin 查询名单含新学号', res);

  line('\nD. 名单内注册与同账号数上限');
  res = await api('POST', '/api/register', { username: uname1, password: '123456', name: '名单内学生', student_id: newSid, phone: '13812345678' });
  check(10, res.status === 200 && res.json.success, '名单内 12 位学号 + 合法手机号 → 注册成功', res);
  res = await api('POST', '/api/register', { username: uname2, password: '123456', name: '新名单学生', student_id: newSid });
  check(11, res.status === 200, '同一学号第 2 个账号 → 注册成功（上限为 2）', res);

  line();
  line('━'.repeat(60));
  line(`  注册校验通检结论：通过 ${pass}，失败 ${fail}`);
  line('━'.repeat(60));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('中断：', e.stack || e.message || e); process.exit(1); });
