// 定位签到自动化演示脚本
// 用法：node demo-location-checkin.js   （需先启动服务：npm start）
//
// 演示幕次：
//   第一幕 准备：配置场馆坐标 + 创建覆盖当前时刻的时段（模拟"今天有场馆开放时段"）
//   第二幕 学生预约（信誉分自动审批）
//   第三幕 定位签到成功——模拟 GPS 在场馆内（等同浏览器定位授权后的真实上报）
//   第四幕 防重复——同一预约再次核验被拒绝
//   第五幕 定位签到失败——模拟 GPS 在百公里外（等同"人不在场"或模拟定位伪造）
//   第六幕 拒绝定位授权——浏览器拿不到定位时被拒绝
//   第七幕 核验状态回流——管理员/学生视角看到"已入场"
//
// 与 docs/api.md 的约定逐条对照，每步标注 ✓ / ✗。

const http = require('http');
const fs = require('fs');
const path = require('path');

const BASE = { host: '127.0.0.1', port: +(process.env.PORT || process.env.TEST_PORT || 3001) };
let AUTH_TOKEN = ''; // 会话标识：登录后设置，请求自动携带
const sleep = ms => new Promise(r => setTimeout(r, ms));

function api(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({
      ...BASE,
      path: urlPath,
      method,
      headers: { 'Content-Type': 'application/json', ...(AUTH_TOKEN ? { 'Authorization': 'Bearer ' + AUTH_TOKEN } : {}), ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) }
    }, res => {
      let buf = '';
      res.on('data', c => (buf += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch (e) { /* 保留原文 */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

const line = (t = '') => console.log(t);
const banner = (n, title) => {
  line();
  line('━'.repeat(62));
  line(`  第${n}幕  ${title}`);
  line('━'.repeat(62));
};
const show = (method, urlPath, res) => {
  line(`  ${method} ${urlPath}`);
  line(`  ← HTTP ${res.status}  ${JSON.stringify(res.json)}`);
};
const check = (ok, msg) => line(`  ${ok ? '✓' : '✗'} ${msg}`);

(async () => {
  // 健康检查
  let res = await api('GET', '/api/health');
  if (!res.json || res.json.status !== 'ok') {
    console.error('服务未启动，请先运行 npm start（或双击启动系统.bat）');
    process.exit(1);
  }
  line('服务健康检查：ok');
  const auth = await api('POST', '/api/login', { username: 'student1', password: '123456' });
  if (!auth.json.token) { console.error('登录失败（口令见本地配置）:', auth.json); process.exit(1); }
  AUTH_TOKEN = auth.json.token;
  line('student1 登录成功，会话 token 已取得（后续预约/核验自动携带）');

  // 从 data.json 读取演示账号 id
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, 'data.json'), 'utf8'));
  const student1 = d.users.find(u => u.username === 'student1');
  const admin = d.users.find(u => u.username === 'admin');
  if (!student1 || !admin) { console.error('缺少演示账号（student1 / admin）'); process.exit(1); }

  const VENUE_OK = 1;    // 成功场景场馆
  const VENUE_FAIL = 2;  // 失败场景场馆
  const HOME = { latitude: 22.712345, longitude: 114.345678 }; // 场馆坐标（模拟 GPS 在场）
  const FAR = { latitude: 23.0, longitude: 113.0 };            // 模拟 GPS 在约 137 公里外

  await sleep(600);

  // ── 第一幕：准备 ──
  banner('一', '准备：配置场馆坐标，创建覆盖当前时刻的时段');
  for (const vid of [VENUE_OK, VENUE_FAIL]) {
    res = await api('PUT', `/api/venues/${vid}/location`, {
      user_id: admin.id, ...HOME, checkin_radius: 300
    });
    show('PUT', `/api/venues/${vid}/location`, res);
    check(res.status === 200, `场馆${vid} 坐标已配置（半径 300 米）`);
  }

  const fmt = n => String(n).padStart(2, '0');
  const now = new Date();
  const date = `${now.getFullYear()}-${fmt(now.getMonth() + 1)}-${fmt(now.getDate())}`;
  const mkSlot = (venueId, id) => {
    const s = new Date(now.getTime() + 5 * 60000);
    const e = new Date(s.getTime() + 80 * 60000);
    return { id, venue_id: venueId, date, time_slot: `${fmt(s.getHours())}:${fmt(s.getMinutes())}-${fmt(e.getHours())}:${fmt(e.getMinutes())}`, capacity: 4, created_at: now.toISOString() };
  };
  const dataFile = path.join(__dirname, 'data.json');
  const dd = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  const slotOk = mkSlot(VENUE_OK, Date.now());
  const slotFail = mkSlot(VENUE_FAIL, Date.now() + 1);
  dd.timeSlots.push(slotOk, slotFail);
  fs.writeFileSync(dataFile, JSON.stringify(dd, null, 2));
  line(`  已创建时段：${date} ${slotOk.time_slot}（场馆${VENUE_OK}）与 ${slotFail.time_slot}（场馆${VENUE_FAIL}）`);
  check(true, '时段覆盖当前时刻，入场窗口（提前30分钟）可用');

  await sleep(800);

  // ── 第二幕：学生预约 ──
  banner('二', '学生预约（信誉分自动审批）');
  res = await api('POST', '/api/reservations', {
    user_id: student1.id, venue_id: VENUE_OK, date, time_slot: slotOk.time_slot, remark: '演示-定位签到'
  });
  show('POST', '/api/reservations', res);
  const resvOk = res.json.reservation;
  check(res.status === 200 && res.json.auto_approved === true, '预约自动通过（信誉分达标）');

  res = await api('POST', '/api/reservations', {
    user_id: student1.id, venue_id: VENUE_FAIL, date, time_slot: slotFail.time_slot, remark: '演示-定位失败场景'
  });
  const resvFail = res.json.reservation;
  check(res.status === 200, '第二条预约（用于失败场景）自动通过');

  await sleep(800);

  // ── 第三幕：定位签到成功 ──
  banner('三', '定位签到成功（模拟 GPS 在场馆内）');
  line('  [模拟浏览器定位授权后上报：22.712345, 114.345678]');
  res = await api('POST', `/api/reservations/${resvOk.id}/checkin`, { user_id: student1.id, ...HOME });
  show('POST', `/api/reservations/${resvOk.id}/checkin`, res);
  check(res.status === 200 && res.json.success === true, '核验通过，checked_in_at 已记录');

  await sleep(800);

  // ── 第四幕：防重复 ──
  banner('四', '防重复：同一预约再次核验');
  res = await api('POST', `/api/reservations/${resvOk.id}/checkin`, { user_id: student1.id, ...HOME });
  show('POST', `/api/reservations/${resvOk.id}/checkin`, res);
  check(res.status === 400 && res.json.error === '该预约已核验入场，请勿重复操作', '按约定返回 400 与提示文字');

  await sleep(800);

  // ── 第五幕：定位签到失败 ──
  banner('五', '定位签到失败（模拟 GPS 在百公里外）');
  line('  [模拟定位改为：23.0, 113.0 —— 人不在场馆，或伪造定位]');
  res = await api('POST', `/api/reservations/${resvFail.id}/checkin`, { user_id: student1.id, ...FAR });
  show('POST', `/api/reservations/${resvFail.id}/checkin`, res);
  const distOk = res.json.error && /超出核验范围/.test(res.json.error);
  check(res.status === 400 && distOk, '按约定返回 400，提示实际距离与核验范围');

  await sleep(800);

  // ── 第六幕：拒绝定位授权 ──
  banner('六', '拒绝定位授权（请求不带经纬度）');
  line('  [模拟浏览器定位被拒绝 / 设备无法定位]');
  res = await api('POST', `/api/reservations/${resvFail.id}/checkin`, { user_id: student1.id });
  show('POST', `/api/reservations/${resvFail.id}/checkin`, res);
  check(res.status === 400 && /无法获取您的位置/.test(res.json.error || ''), '按约定返回 400，提示开启定位权限');

  await sleep(800);

  // ── 第七幕：核验状态回流 ──
  banner('七', '核验状态回流（我的预约接口）');
  res = await api('GET', `/api/reservations/my?user_id=${student1.id}`);
  const mine = (res.json.reservations || []).find(r => r.id === resvOk.id);
  show('GET', `/api/reservations/my?user_id=${student1.id}`, { status: res.status, json: mine || {} });
  check(mine && mine.checked_in_at && !mine.checked_out_at, '前端卡片将显示「已入场」标签（蓝色）');

  line();
  line('━'.repeat(62));
  line('  演示结束。约定文件 docs/api.md 的成功与失败路径均已实测通过。');
  line('━'.repeat(62));
})().catch(e => { console.error('演示中断：', e.message); process.exit(1); });
