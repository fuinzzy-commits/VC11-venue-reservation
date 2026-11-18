const http = require('http');
const fs = require('fs');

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

    // 检查数据文件
    const data = JSON.parse(fs.readFileSync('data.json', 'utf8'));
    const allRes = data.reservations.filter(r => r.user_id == studentId);
    console.log('数据文件中该用户的预约数:', allRes.length);
    if (allRes.length > 0) {
      console.log('  第一条:', { id: allRes[0].id, user_id: allRes[0].user_id, status: allRes[0].status });
    }

    // 查询我的预约
    console.log('查询我的预约 (user_id=' + studentId + ')...');
    const myResRes = await request('GET', `/api/reservations/my?user_id=${studentId}`);
    console.log('  API返回数量:', myResRes.data.reservations.length);
    if (myResRes.data.reservations.length > 0) {
      console.log('  第一条:', myResRes.data.reservations[0]);
    } else {
      console.log('  空数组');
    }

    // 检查过滤逻辑
    console.log('手动过滤测试:');
    const filtered = data.reservations
      .filter(r => r.user_id == studentId)
      .map(r => {
        const venue = data.venues.find(v => v.id === r.venue_id);
        const timeSlot = data.timeSlots.find(ts => ts.id === r.time_slot_id);
        return {
          ...r,
          venue_name: venue ? venue.name : '未知场地',
          date: timeSlot ? timeSlot.date : '',
          time_slot: timeSlot ? timeSlot.time_slot : '',
          price: timeSlot ? timeSlot.price : 0
        };
      });
    console.log('  过滤后数量:', filtered.length);
    if (filtered.length > 0) {
      console.log('  第一条:', filtered[0]);
    }

  } catch (error) {
    console.error('错误:', error.message);
  }
}

runTests();
