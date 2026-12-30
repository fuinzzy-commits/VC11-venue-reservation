require('./_precheck').precheck();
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

function apiText(urlPath, token) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const req = http.request({ host: 'localhost', port: PORT, path: urlPath, method: 'GET', headers }, r => {
      let buf = '';
      r.on('data', c => (buf += c));
      r.on('end', () => resolve({ status: r.statusCode, text: buf }));
    });
    req.on('error', reject);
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
  const ADMIN_PW = process.env.ADMIN_PASSWORD;
  if (!ADMIN_PW) { console.error('缺少 ADMIN_PASSWORD：请在 .env 或环境变量中配置管理员口令后重试'); process.exit(1); }
  const admin = (await api('POST', '/api/login', { username: 'admin', password: ADMIN_PW })).json.token;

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

  // ===== v1.3 新增：三档审批 / 改期 / 场地维护 / 个人统计 / 导出筛选 / 备份 / 长轮询 =====
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(__dirname, '..', 'app.db'));
  const p2s = n => String(n).padStart(2, '0');
  const d3 = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  const idE = Date.now() + 0.511, idF = Date.now() + 0.622, idG = Date.now() + 0.733;
  const tE = `15:${mm}-16:${mm}`, tF = `17:${mm}-18:${mm}`, tG = `18:${mm}-19:${mm}`;
  d3.timeSlots = d3.timeSlots.filter(s => ![idE, idF, idG].includes(s.id));
  d3.timeSlots.push(
    { id: idE, venue_id: 2, date, time_slot: tE, capacity: 4, price: 30 },
    { id: idF, venue_id: 3, date, time_slot: tF, capacity: 4, price: 30 },
    { id: idG, venue_id: 5, date, time_slot: tG, capacity: 4, price: 20 }
  );
  fs.writeFileSync(DATA_FILE, JSON.stringify(d3, null, 2));

  // 19-21. 信誉分 7 分 → 人工审批 → 管理员通过 → 改期
  let creditPatched = false;
  try {
    const month = `${new Date().getFullYear()}-${p2s(new Date().getMonth() + 1)}`;
    db.prepare("UPDATE users SET credit = 7, credit_month = ? WHERE username = 'student3'").run(month);
    creditPatched = true;
    const s3 = (await api('POST', '/api/login', { username: 'student3', password: '123456' })).json.token;
    res = await api('POST', '/api/reservations', { venue_id: 2, date, time_slot: tE }, s3);
    check(19, res.status === 200 && res.json.pending_review === true && res.json.reservation && res.json.reservation.status === 'pending',
      '信誉分 7 分预约 → 进入人工审批（pending）', res.json.error || res.json.message || '');
    const pendingId = res.json.reservation ? res.json.reservation.id : null;
    if (pendingId) {
      res = await api('POST', `/api/admin/reservations/${pendingId}/approve`, {}, admin);
      check(20, res.status === 200 && res.json.success === true, '管理员通过人工审批预约 → 200', res.json.error || '');
      res = await api('POST', `/api/reservations/${pendingId}/reschedule`, { venue_id: 3, date, time_slot: tF }, s3);
      check(21, res.status === 200 && res.json.success === true && res.json.reservation && res.json.reservation.time_slot_id === idF,
        '预约改期 → 目标时段生效', res.json.error || '');
    } else {
      check(20, false, '管理员通过人工审批预约（前置失败）');
      check(21, false, '预约改期（前置失败）');
    }
  } finally {
    if (creditPatched) db.prepare("UPDATE users SET credit = 10 WHERE username = 'student3'").run();
  }

  // 22-24. 场地维护状态
  res = await api('PUT', '/api/venues/5/status', { maintenance: true, note: '设备检修' }, admin);
  check(22, res.status === 200 && res.json.venue && res.json.venue.maintenance === true, '管理员设置场地维护 → 200', res.json.error || '');
  const s3b = (await api('POST', '/api/login', { username: 'student3', password: '123456' })).json.token;
  res = await api('POST', '/api/reservations', { venue_id: 5, date, time_slot: tG }, s3b);
  check(23, res.status === 400 && /维护中/.test(res.json.error || ''), '维护中场地预约 → 400 拦截', res.json.error || '');
  res = await api('PUT', '/api/venues/5/status', { maintenance: false, note: '' }, admin);
  check(24, res.status === 200 && res.json.venue && res.json.venue.maintenance === false, '管理员恢复开放 → 200', res.json.error || '');

  // 25. 个人统计
  res = await api('GET', '/api/my/statistics', null, s1);
  const st = res.json.statistics || {};
  check(25, res.status === 200 && typeof st.total === 'number' && Array.isArray(st.monthly) && typeof st.credit === 'number',
    'GET /api/my/statistics 返回个人统计与月度分布', `total=${st.total} months=${(st.monthly || []).length}`);

  // 26-28. 导出筛选 / 名单导出
  let raw = await apiText('/api/admin/export/reservations?date=2099-01-01', admin);
  check(26, raw.status === 200 && raw.text.includes('预约ID') && raw.text.trim().split(/\r?\n/).length === 1,
    '按日期导出预约明细（空日期仅表头）', `状态 ${raw.status} 行数 ${raw.text.trim().split(/\r?\n/).length}`);
  // 首次运行（全新 app.db）名单可能为空：先补一条，保证导出 CSV 有数据行
  {
    const rosterNow = await api('GET', '/api/admin/students', null, admin);
    if (rosterNow.status === 200 && Array.isArray(rosterNow.json.students) && rosterNow.json.students.length === 0) {
      await api('POST', '/api/admin/students', { student_id: '202301010001' }, admin);
    }
  }
  raw = await apiText('/api/admin/students/export', admin);
  check(27, raw.status === 200 && raw.text.includes('学号') && raw.text.trim().split(/\r?\n/).length > 1, '导出入学名单 CSV', `状态 ${raw.status}`);
  res = await api('GET', '/api/admin/students/export', null, s1);
  check(28, res.status === 403, '学生导出名单 → 403', `实际 ${res.status}`);

  // 29-31. 备份列表与校验
  res = await api('GET', '/api/admin/backups', null, admin);
  check(29, res.status === 200 && Array.isArray(res.json.backups), '管理员查看备份列表', `共 ${(res.json.backups || []).length} 份`);
  res = await api('GET', '/api/admin/backups', null, s1);
  check(30, res.status === 403, '学生查看备份列表 → 403', `实际 ${res.status}`);
  res = await api('POST', '/api/admin/backups/restore', { file: '../server.js' }, admin);
  check(31, res.status === 400, '非法备份文件名 → 400 拒绝', res.json.error || '');

  // 32-33. 通知长轮询
  res = await api('GET', '/api/notifications/poll', null);
  check(32, res.status === 401, '无 token 长轮询 → 401', `实际 ${res.status}`);
  res = await api('GET', '/api/notifications/poll?since=1970-01-01T00:00:00.000Z', null, s1);
  check(33, res.status === 200 && res.json.changed === true, 'since=1970 长轮询立即返回 changed=true', `状态 ${res.status}`);

  db.close();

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
