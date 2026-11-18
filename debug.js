const http = require('http');

function request(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, 'http://localhost:3004');
    const options = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      headers: { 'Content-Type': 'application/json' }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) });
        } catch (e) {
          resolve({ status: res.statusCode, data });
        }
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function debug() {
  console.log('🔍 调试预约创建问题\n');

  // 1. 登录
  const login = await request('POST', '/api/login', {
    username: 'student1',
    password: '123456'
  });
  console.log('登录结果:', login.data);
  const studentId = login.data.user.id;
  console.log('学生ID:', studentId, '类型:', typeof studentId);

  // 2. 查询今天的日期
  const today = new Date().toISOString().split('T')[0];
  console.log('今天日期:', today);

  // 3. 查询场地
  const venues = await request('GET', '/api/venues');
  console.log('\n场地列表:');
  venues.data.venues.forEach(v => console.log(`  ID=${v.id}, 名称=${v.name}`));

  const venueId = venues.data.venues[0].id;
  console.log('\n选择场地ID:', venueId);

  // 4. 查询该场地今天的时间段
  const slots = await request('GET', `/api/time-slots?date=${today}&venue_id=${venueId}`);
  console.log(`\n查询到的时间段数量: ${slots.data.slots.length}`);

  // 显示前3个时间段
  console.log('\n前3个时间段:');
  slots.data.slots.slice(0, 3).forEach(s => {
    console.log(`  ID=${s.id} (${typeof s.id}), 日期=${s.date}, 时间=${s.time_slot}, 剩余=${s.available}, 容量=${s.capacity}`);
  });

  const availableSlot = slots.data.slots.find(s => s.available > 0);
  if (!availableSlot) {
    console.log('\n❌ 没有可用时间段！');
    return;
  }

  console.log('\n✅ 找到可用时间段:');
  console.log(`  time_slot_id: ${availableSlot.id} (${typeof availableSlot.id})`);
  console.log(`  time_slot: ${availableSlot.time_slot}`);

  // 5. 检查现有预约
  const myRes = await request('GET', `/api/reservations/my?user_id=${studentId}`);
  console.log(`\n当前预约数量: ${myRes.data.reservations.length}`);
  myRes.data.reservations.forEach(r => {
    console.log(`  预约ID=${r.id}, time_slot_id=${r.time_slot_id} (${typeof r.time_slot_id}), 时间=${r.time_slot}`);
  });

  // 6. 尝试创建预约
  console.log('\n📝 尝试创建预约...');
  const reserve = await request('POST', '/api/reservations', {
    user_id: studentId,
    venue_id: venueId,
    date: today,
    time_slot: availableSlot.time_slot,
    remark: '调试测试'
  });

  console.log('响应状态:', reserve.status);
  console.log('响应内容:', JSON.stringify(reserve.data, null, 2));

  // 7. 再次查询预约
  if (reserve.status === 200) {
    const myRes2 = await request('GET', `/api/reservations/my?user_id=${studentId}`);
    console.log(`\n创建后预约数量: ${myRes2.data.reservations.length}`);
    myRes2.data.reservations.forEach(r => {
      console.log(`  预约ID=${r.id}, time_slot_id=${r.time_slot_id}, 时间=${r.time_slot}`);
    });
  }
}

debug().catch(console.error);
