// 通知提醒 & 报表导出 功能测试
// 覆盖：预约触发通知、未读数、标记已读、开场提醒、CSV 导出
const http = require('http');
const fs = require('fs');

const PORT = 3001;

function request(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, `http://localhost:${PORT}`);
    const options = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      headers: { 'Content-Type': 'application/json' }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(data); } catch (e) { /* CSV 等非 JSON 响应 */ }
        resolve({ status: res.statusCode, data: parsed, raw: data });
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

let passed = 0;
let failed = 0;

function test(name, condition, msg = '') {
  if (condition) {
    console.log(`✅ ${name}`);
    passed++;
  } else {
    console.log(`❌ ${name}${msg ? ': ' + msg : ''}`);
    failed++;
  }
}

async function run() {
  console.log('╔══════════════════════════════════════════╗');
  console.log('║  通知提醒 & 报表导出 功能测试            ║');
  console.log('╚══════════════════════════════════════════╝\n');

  // 清理历史预约与通知，确保测试环境干净
  try {
    const raw = JSON.parse(fs.readFileSync('data.json', 'utf8'));
    const oldReservations = raw.reservations.length;
    raw.reservations = [];
    raw.notifications = [];
    fs.writeFileSync('data.json', JSON.stringify(raw, null, 2));
    console.log(`🧹 已清理 ${oldReservations} 条历史预约，准备测试\n`);
  } catch (e) {
    console.warn('⚠️ 无法清理数据:', e.message, '\n');
  }

  try {
    // 学生登录
    const login = await request('POST', '/api/login', { username: 'student1', password: '123456' });
    test('学生登录成功', login.status === 200 && login.data.success);
    const studentId = login.data.user.id;

    // 先把该学生通知全部设为已读，保证计数干净
    await request('POST', '/api/notifications/read-all', { user_id: studentId });

    // ---------- 1. 预约触发通知 ----------
    console.log('\n📋 1. 预约触发通知');
    const today = new Date().toISOString().split('T')[0];
    const venues = await request('GET', '/api/venues');
    const venueId = venues.data.venues[0].id;
    const slots = await request('GET', `/api/time-slots?date=${today}&venue_id=${venueId}`);

    // 优先选择「尚未开始」的时间段，用于测试开场提醒
    const currentHour = new Date().getUTCHours();
    const futureSlot = slots.data.slots.find(s => {
      const startHour = parseInt(s.time_slot.split('-')[0].split(':')[0], 10);
      return s.available > 0 && startHour > currentHour;
    });
    const anyAvailable = slots.data.slots.find(s => s.available > 0);

    if (anyAvailable) {
      const reserve = await request('POST', '/api/reservations', {
        user_id: studentId,
        venue_id: venueId,
        date: today,
        time_slot: anyAvailable.time_slot,
        remark: '通知测试'
      });
      test('预约创建成功', reserve.status === 200 && reserve.data.success);

      const notif = await request('GET', `/api/notifications?user_id=${studentId}`);
      test('获取通知列表成功', notif.status === 200 && notif.data.success);
      test('生成了「预约成功」通知',
        notif.data.notifications.some(n => n.type === 'reservation_created'),
        `通知总数=${notif.data.notifications ? notif.data.notifications.length : 0}`);

      const unread = await request('GET', `/api/notifications/unread-count?user_id=${studentId}`);
      test('未读数 ≥ 1', unread.data.count >= 1, `未读=${unread.data.count}`);

      // 标记单条已读
      const target = notif.data.notifications.find(n => !n.read);
      if (target) {
        const marked = await request('POST', `/api/notifications/${target.id}/read`, {});
        test('标记单条已读成功', marked.status === 200 && marked.data.success);

        const after = await request('GET', `/api/notifications?user_id=${studentId}`);
        const updated = after.data.notifications.find(n => n.id === target.id);
        test('该通知变为已读', updated && updated.read === true);
      }

      // 全部已读
      const readAll = await request('POST', '/api/notifications/read-all', { user_id: studentId });
      test('全部标记已读成功', readAll.status === 200 && readAll.data.success);
      const zero = await request('GET', `/api/notifications/unread-count?user_id=${studentId}`);
      test('未读数归零', zero.data.count === 0, `未读=${zero.data.count}`);

      // 取消预约也应产生通知
      if (reserve.data.reservation) {
        await request('POST', `/api/reservations/${reserve.data.reservation.id}/cancel`, { user_id: studentId });
        const afterCancel = await request('GET', `/api/notifications?user_id=${studentId}`);
        test('取消预约生成通知',
          afterCancel.data.notifications.some(n => n.type === 'reservation_cancelled'));
      }
    } else {
      console.log('   ⚠️ 今天没有可用时间段，跳过预约相关测试');
    }

    // ---------- 2. 即将开始的开场提醒 ----------
    console.log('\n📋 2. 开场提醒（即将开始）');
    if (futureSlot) {
      // 预约一个尚未开始的时段，确保能触发提醒
      const futureReserve = await request('POST', '/api/reservations', {
        user_id: studentId,
        venue_id: venueId,
        date: today,
        time_slot: futureSlot.time_slot,
        remark: '提醒测试'
      });
      console.log(`   已预约未来时段 ${futureSlot.time_slot}（当前 UTC 小时=${currentHour}）`);

      const first = await request('POST', '/api/notifications/check-upcoming', { minutes: 1440 });
      test('手动检查提醒接口正常', first.status === 200 && first.data.success);
      console.log(`   本次生成提醒: ${first.data.created} 条`);

      // 再触发一次，验证去重（不应重复生成）
      const second = await request('POST', '/api/notifications/check-upcoming', { minutes: 1440 });
      test('重复检查不重复提醒（去重生效）', second.data.created === 0, `第二次生成=${second.data.created}`);

      const afterUp = await request('GET', `/api/notifications?user_id=${studentId}`);
      const upcomingList = afterUp.data.notifications.filter(n => n.type === 'upcoming');
      test('存在「即将开始」提醒通知', upcomingList.length > 0, `upcoming=${upcomingList.length}`);
      if (upcomingList.length > 0) {
        console.log(`   示例提醒: ${upcomingList[0].title} | ${upcomingList[0].content}`);
      }
    } else {
      console.log(`   ⚠️ 今天已无「尚未开始」的时间段（当前 UTC 小时=${currentHour}），跳过提醒测试`);
    }

    // ---------- 3. 失败路径 ----------
    console.log('\n📋 3. 失败路径');
    const noUserId = await request('GET', '/api/notifications');
    test('通知列表缺少 user_id 返回 400', noUserId.status === 400);

    const noUserId2 = await request('GET', '/api/notifications/unread-count');
    test('未读数缺少 user_id 返回 400', noUserId2.status === 400);

    const notExist = await request('POST', '/api/notifications/000000/read', {});
    test('标记不存在的通知返回 404', notExist.status === 404);

    // ---------- 4. 报表导出 ----------
    console.log('\n📋 4. 报表导出');
    const adminLogin = await request('POST', '/api/login', { username: 'admin', password: 'admin123' });
    test('管理员登录成功', adminLogin.status === 200 && adminLogin.data.success);

    const exportRes = await request('GET', '/api/admin/export/reservations');
    test('预约明细导出成功', exportRes.status === 200);
    test('预约明细为 CSV 且含表头', exportRes.raw && exportRes.raw.includes('预约ID'));
    test('CSV 带 UTF-8 BOM（Excel 中文不乱码）',
      exportRes.raw && exportRes.raw.charCodeAt(0) === 0xFEFF);
    const resLines = exportRes.raw ? exportRes.raw.split('\r\n').length : 0;
    console.log(`   预约明细行数（含表头）: ${resLines}`);
    test('预约明细有数据行', resLines > 1);

    const exportStats = await request('GET', '/api/admin/export/statistics');
    test('统计报表导出成功', exportStats.status === 200);
    test('统计报表含总览指标', exportStats.raw && exportStats.raw.includes('总览指标'));
    test('统计报表含场地维度汇总', exportStats.raw && exportStats.raw.includes('场地预约统计'));
    const statLines = exportStats.raw ? exportStats.raw.split('\r\n').length : 0;
    console.log(`   统计报表行数: ${statLines}`);
    test('统计报表有数据行', statLines > 5);
    // 边界守护：本系统明确不做财务/支付功能，报表中不得出现金额汇总列
    test('统计报表不含「收入/金额」列（遵守不做财务功能边界）',
      exportStats.raw && !exportStats.raw.includes('收入'));

    console.log('\n   统计报表内容预览：');
    if (exportStats.raw) {
      exportStats.raw.split('\r\n').slice(0, 8).forEach(line => {
        console.log(`   | ${line.replace(/"/g, '')}`);
      });
    }

  } catch (e) {
    console.error('\n❌ 测试异常:', e.message);
    failed++;
  }

  console.log('\n╔══════════════════════════════════════════╗');
  console.log(`║  测试结果: ${passed} 通过, ${failed} 失败`);
  console.log('╚══════════════════════════════════════════╝');

  if (failed > 0) {
    console.log('\n⚠️  部分测试失败，请检查。');
    process.exit(1);
  }
  console.log('\n🎉 新功能全部测试通过！');
}

run();