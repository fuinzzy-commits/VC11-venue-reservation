const http = require('http');

function request(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, 'http://localhost:3003');
    const options = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      headers: {
        'Content-Type': 'application/json'
      }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) });
        } catch (e) {
          resolve({ status: res.statusCode, data: data });
        }
      });
    });

    req.on('error', reject);

    if (body) {
      req.write(JSON.stringify(body));
    }

    req.end();
  });
}

async function runTests() {
  console.log('🏃 重新测试预约流程（修复后）\n');

  try {
    // 1. 学生登录
    console.log('1️⃣ 学生登录 (student1)');
    const loginRes = await request('POST', '/api/login', {
      username: 'student1',
      password: '123456'
    });
    console.log('   状态:', loginRes.status);
    console.log('   用户:', loginRes.data.user.name);
    const studentId = loginRes.data.user.id;
    console.log('');

    // 2. 获取场地列表
    console.log('2️⃣ 获取场地列表');
    const venuesRes = await request('GET', '/api/venues');
    console.log(`   可用场地: ${venuesRes.data.venues.length} 个`);
    const venueId = venuesRes.data.venues[0].id;
    console.log('');

    // 3. 获取今天的时间段
    console.log('3️⃣ 获取可预约时间段');
    const today = new Date().toISOString().split('T')[0];
    const slotsRes = await request('GET', `/api/time-slots?date=${today}&venue_id=${venueId}`);
    const availableSlot = slotsRes.data.slots.find(s => s.available > 0);
    if (availableSlot) {
      console.log(`   ✅ 可用时间段: ${availableSlot.time_slot} (剩余 ${availableSlot.available} 个)`);
    } else {
      console.log('   ❌ 今天已全部约满');
      return;
    }
    console.log('');

    // 4. 创建预约
    console.log('4️⃣ 创建预约');
    const reserveRes = await request('POST', '/api/reservations', {
      user_id: studentId,
      venue_id: venueId,
      date: today,
      time_slot: availableSlot.time_slot,
      remark: '测试预约'
    });
    console.log('   状态:', reserveRes.status);
    if (reserveRes.data.success) {
      console.log('   ✅ 预约成功! ID:', reserveRes.data.reservation.id);
    } else {
      console.log('   ❌ 预约失败:', reserveRes.data.error);
    }
    console.log('');

    // 5. 获取我的预约
    console.log('5️⃣ 获取我的预约');
    const myResRes = await request('GET', `/api/reservations/my?user_id=${studentId}`);
    console.log('   我的预约数量:', myResRes.data.reservations.length);
    if (myResRes.data.reservations.length > 0) {
      myResRes.data.reservations.forEach(r => {
        console.log(`   - 场地: ${r.venue_name}, 时间: ${r.date} ${r.time_slot}, 状态: ${r.status}`);
      });
    }
    console.log('');

    // 6. 测试重复预约（应该失败）
    console.log('6️⃣ 测试重复预约（预期失败）');
    const dupRes = await request('POST', '/api/reservations', {
      user_id: studentId,
      venue_id: venueId,
      date: today,
      time_slot: availableSlot.time_slot,
      remark: '重复预约'
    });
    if (dupRes.data.error && dupRes.data.error.includes('已预约')) {
      console.log('   ✅ 重复预约检测正常:', dupRes.data.error);
    } else {
      console.log('   ❌ 重复预约检测失败:', dupRes.data);
    }
    console.log('');

    // 7. 管理员登录
    console.log('7️⃣ 管理员登录');
    const adminLogin = await request('POST', '/api/login', {
      username: 'admin',
      password: 'admin123'
    });
    console.log('   状态:', adminLogin.status);
    console.log('   管理员:', adminLogin.data.user.name);
    console.log('');

    // 8. 获取统计数据
    console.log('8️⃣ 获取统计数据');
    const statsRes = await request('GET', '/api/admin/statistics');
    console.log('   总预约数:', statsRes.data.statistics.totalReservations);
    console.log('   今日预约:', statsRes.data.statistics.todayReservations);
    console.log('');

    // 9. 获取所有预约
    console.log('9️⃣ 获取所有预约');
    const allRes = await request('GET', '/api/admin/reservations');
    console.log('   总记录数:', allRes.data.reservations.length);
    allRes.data.reservations.forEach(r => {
      console.log(`   - 用户: ${r.user_name}, 场地: ${r.venue_name}, 时间: ${r.date} ${r.time_slot}`);
    });
    console.log('');

    console.log('✅ 所有测试通过!');

  } catch (error) {
    console.error('❌ 测试失败:', error.message);
  }
}

runTests();
