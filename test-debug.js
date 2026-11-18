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
  try {
    // 学生登录
    console.log('学生登录...');
    const loginRes = await request('POST', '/api/login', {
      username: 'student1',
      password: '123456'
    });
    const studentId = loginRes.data.user.id;
    console.log('  studentId:', studentId, '类型:', typeof studentId);

    // 获取场地
    const venuesRes = await request('GET', '/api/venues');
    const venueId = venuesRes.data.venues[0].id;
    const today = new Date().toISOString().split('T')[0];

    // 获取时间段
    const slotsRes = await request('GET', `/api/time-slots?date=${today}&venue_id=${venueId}`);
    const availableSlot = slotsRes.data.slots.find(s => s.available > 0);
    if (!availableSlot) {
      console.log('没有可用时间段');
      return;
    }

    console.log('  选择时间段:', availableSlot.time_slot);

    // 创建预约
    console.log('创建预约...');
    const reserveRes = await request('POST', '/api/reservations', {
      user_id: studentId,
      venue_id: venueId,
      date: today,
      time_slot: availableSlot.time_slot,
      remark: '测试预约'
    });
    console.log('  预约结果:', reserveRes.data.success ? '成功' : '失败: ' + reserveRes.data.error);

    // 立即查询我的预约
    console.log('查询我的预约 (user_id=' + studentId + ')...');
    const myResRes = await request('GET', `/api/reservations/my?user_id=${studentId}`);
    console.log('  返回数量:', myResRes.data.reservations.length);
    if (myResRes.data.reservations.length > 0) {
      console.log('  预约详情:', myResRes.data.reservations[0]);
    }

    // 检查数据文件
    const fs = require('fs');
    const data = JSON.parse(fs.readFileSync('data.json', 'utf8'));
    const matchingRes = data.reservations.filter(r => r.user_id == studentId);
    console.log('数据文件中的匹配记录数:', matchingResRes.length);
    if (matchingResRes.length > 0) {
      console.log('第一条记录:', matchingResRes[0]);
    }

  } catch (error) {
    console.error('错误:', error.message);
  }
}

runTests();
