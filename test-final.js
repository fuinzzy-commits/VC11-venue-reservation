const http = require('http');
const fs = require('fs');

const PORT = 3001; // 当前运行的端口

function request(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, `http://localhost:${PORT}`);
    const options = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search, // 包含查询字符串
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
  console.log('╔════════════════════════════════════════════════╗');
  console.log('║  VC11 体育馆预约系统 - 完整功能测试           ║');
  console.log('╚════════════════════════════════════════════════╝\n');

  // 清理预约数据，确保测试环境干净
  try {
    const data = require('./data.json');
    const originalCount = data.reservations.length;
    data.reservations = [];
    require('fs').writeFileSync('data.json', JSON.stringify(data, null, 2));
    console.log(`🧹 已清理 ${originalCount} 个历史预约记录，开始测试\n`);
  } catch (e) {
    console.warn('⚠️  无法清理数据:', e.message);
  }

  let passed = 0;
  let failed = 0;

  function test(name, condition, message = '') {
    if (condition) {
      console.log(`✅ ${name}`);
      passed++;
    } else {
      console.log(`❌ ${name}${message ? ': ' + message : ''}`);
      failed++;
    }
  }

  try {
    // 1. 健康检查
    console.log('\n📋 1. 系统健康检查');
    const health = await request('GET', '/api/health');
    test('API服务运行中', health.status === 200 && health.data.status === 'ok');

    // 2. 场地数据
    console.log('\n📋 2. 场地数据检查');
    const venues = await request('GET', '/api/venues');
    test('场地列表正常', venues.status === 200 && venues.data.venues.length === 5);
    test('场地包含羽毛球馆', venues.data.venues.some(v => v.name === '羽毛球馆'));
    test('场地包含游泳馆', venues.data.venues.some(v => v.name === '游泳馆'));

    // 3. 用户认证
    console.log('\n📋 3. 用户认证测试');
    const adminLogin = await request('POST', '/api/login', {
      username: 'admin',
      password: 'admin123'
    });
    test('管理员登录成功', adminLogin.status === 200 && adminLogin.data.success);
    test('管理员角色正确', adminLogin.data.user.role === 'admin');

    const studentLogin = await request('POST', '/api/login', {
      username: 'student1',
      password: '123456'
    });
    test('学生登录成功', studentLogin.status === 200 && studentLogin.data.success);
    test('学生角色正确', studentLogin.data.user.role === 'student');
    const studentId = studentLogin.data.user.id;
    console.log(`   [调试] 学生ID: ${studentId}, 类型: ${typeof studentId}`);

    // 4. 时间段查询
    console.log('\n📋 4. 时间段查询测试');
    const today = new Date().toISOString().split('T')[0];
    const slots = await request('GET', `/api/time-slots?date=${today}`);
    test('时间段查询成功', slots.status === 200);
    test('有可用时间段', slots.data.slots.length > 0);
    test('时间段包含容量信息', slots.data.slots[0].capacity > 0);
    test('时间段包含剩余名额', 'available' in slots.data.slots[0]);

    // 5. 预约流程
    console.log('\n📋 5. 预约流程测试');
    const venueId = venues.data.venues[0].id;
    const venueSlots = await request('GET', `/api/time-slots?date=${today}&venue_id=${venueId}`);
    const availableSlot = venueSlots.data.slots.find(s => s.available > 0);

    if (availableSlot) {
      const reserve = await request('POST', '/api/reservations', {
        user_id: studentId,
        venue_id: venueId,
        date: today,
        time_slot: availableSlot.time_slot,
        remark: '测试预约'
      });
      test('预约创建成功', reserve.status === 200 && reserve.data.success);
      test('返回预约ID', reserve.data.reservation && reserve.data.reservation.id);

      // 6. 重复预约检测
      console.log('\n📋 6. 重复预约检测');
      const dupReserve = await request('POST', '/api/reservations', {
        user_id: studentId,
        venue_id: venueId,
        date: today,
        time_slot: availableSlot.time_slot,
        remark: '重复预约'
      });
      test('重复预约被拒绝', dupReserve.status === 400);
      test('错误信息明确', dupReserve.data.error && dupReserve.data.error.includes('已预约'));

      // 7. 我的预约
      console.log('\n📋 7. 我的预约查询');
      const myRes = await request('GET', `/api/reservations/my?user_id=${studentId}`);
      console.log(`   响应状态: ${myRes.status}`);
      console.log(`   响应内容: ${JSON.stringify(myRes.data, null, 2)}`);
      test('我的预约查询成功', myRes.status === 200);
      test('我的预约有记录', myRes.data.reservations.length > 0);
      if (myRes.data.reservations.length > 0) {
        test('预约信息完整', myRes.data.reservations[0].venue_name && myRes.data.reservations[0].time_slot);
      } else {
        console.log('   ⚠️  没有找到该用户的预约记录');
      }

      // 8. 管理员功能
      console.log('\n📋 8. 管理员功能测试');
      const stats = await request('GET', '/api/admin/statistics');
      test('统计数据获取成功', stats.status === 200);
      test('总预约数统计', typeof stats.data.statistics.totalReservations === 'number');
      test('场地统计存在', stats.data.statistics.venueStats.length === 5);

      const allRes = await request('GET', '/api/admin/reservations');
      test('所有预约查询成功', allRes.status === 200);
      test('所有预约有记录', allRes.data.reservations.length > 0);

      // 9. 数据持久化验证
      console.log('\n📋 9. 数据持久化验证');
      const dataFile = fs.readFileSync('data.json', 'utf8');
      const data = JSON.parse(dataFile);
      test('数据文件存在', fs.existsSync('data.json'));
      test('数据文件包含用户', data.users.length > 0);
      test('数据文件包含场地', data.venues.length === 5);
      test('数据文件包含预约', data.reservations.length > 0);
      test('数据文件包含时间段', data.timeSlots.length > 0);
    } else {
      console.log('⚠️  没有可用时间段，跳过预约测试');
    }

    // 10. 失败路径
    console.log('\n📋 10. 失败路径测试');

    // 无效登录
    const badLogin = await request('POST', '/api/login', {
      username: 'wrong',
      password: 'wrong'
    });
    test('无效登录被拒绝', badLogin.status === 401);

    // 必填字段缺失
    const missingField = await request('POST', '/api/reservations', {
      user_id: studentId
    });
    test('必填字段缺失被拒绝', missingField.status === 400);

    // 不存在的用户
    const notFound = await request('GET', '/api/reservations/my?user_id=999999');
    test('不存在的用户返回空列表', notFound.status === 200 && notFound.data.reservations.length === 0);

  } catch (error) {
    console.error('\n❌ 测试异常:', error.message);
    failed++;
  }

  // 总结
  console.log('\n╔════════════════════════════════════════════════╗');
  console.log(`║  测试结果: ${passed} 通过, ${failed} 失败                ║`);
  console.log('╚════════════════════════════════════════════════╝');

  if (failed === 0) {
    console.log('\n🎉 所有测试通过！系统功能完整。\n');
  } else {
    console.log('\n⚠️  部分测试失败，请检查。\n');
  }
}

runTests();
