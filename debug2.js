const http = require('http');

function request(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, 'http://localhost:3001');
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
  console.log('🔍 详细调试预约创建问题\n');

  // 1. 登录
  const login = await request('POST', '/api/login', {
    username: 'student1',
    password: '123456'
  });
  console.log('1. 登录学生账号');
  console.log('   响应:', JSON.stringify(login.data, null, 2));
  const studentId = login.data.user.id;
  console.log('   学生ID:', studentId, '类型:', typeof studentId);

  // 2. 获取今天日期
  const today = new Date().toISOString().split('T')[0];
  console.log('\n2. 今天日期:', today);

  // 3. 查询场地
  const venues = await request('GET', '/api/venues');
  const venueId = venues.data.venues[0].id;
  console.log('\n3. 选择场地:', venues.data.venues[0].name, '(ID:', venueId, ')');

  // 4. 查询该场地今天的时间段
  const slotsRes = await request('GET', `/api/time-slots?date=${today}&venue_id=${venueId}`);
  const slots = slotsRes.data.slots;
  console.log('\n4. 查询时间段结果:');
  console.log('   总数量:', slots.length);

  // 按time_slot分组，查看是否有重复
  const slotGroups = {};
  slots.forEach(s => {
    if (!slotGroups[s.time_slot]) slotGroups[s.time_slot] = [];
    slotGroups[s.time_slot].push(s.id);
  });
  console.log('   按时间段分组:');
  Object.entries(slotGroups).forEach(([time, ids]) => {
    console.log(`     ${time}: ${ids.length}个ID`);
  });

  const availableSlot = slots.find(s => s.available > 0);
  if (!availableSlot) {
    console.log('\n❌ 没有可用时间段！');
    return;
  }

  console.log('\n5. 选择可用时间段:');
  console.log('   时间:', availableSlot.time_slot);
  console.log('   ID:', availableSlot.id, '类型:', typeof availableSlot.id);
  console.log('   剩余名额:', availableSlot.available);
  console.log('   容量:', availableSlot.capacity);

  // 5. 检查现有预约
  const myRes = await request('GET', `/api/reservations/my?user_id=${studentId}`);
  console.log('\n6. 当前预约情况:');
  console.log('   我的预约数量:', myRes.data.reservations.length);

  // 检查所有预约中是否有该用户
  const allRes = await request('GET', `/api/admin/reservations`);
  const userReservations = allRes.data.reservations.filter(r => r.user_id == studentId);
  console.log('   系统中该用户总预约数:', userReservations.length);
  userReservations.forEach(r => {
    console.log(`     预约ID=${r.id}, 场地=${r.venue_name}, 时间=${r.date} ${r.time_slot}`);
  });

  // 7. 尝试创建预约
  console.log('\n7. 尝试创建预约...');
  const payload = {
    user_id: studentId,
    venue_id: venueId,
    date: today,
    time_slot: availableSlot.time_slot,
    remark: '调试测试'
  };
  console.log('   请求体:', JSON.stringify(payload, null, 2));

  const reserve = await request('POST', '/api/reservations', payload);
  console.log('\n8. 创建预约响应:');
  console.log('   状态码:', reserve.status);
  console.log('   响应体:', JSON.stringify(reserve.data, null, 2));

  // 8. 再次检查预约
  if (reserve.status === 200) {
    const myRes2 = await request('GET', `/api/reservations/my?user_id=${studentId}`);
    console.log('\n9. 创建后我的预约数量:', myRes2.data.reservations.length);
    myRes2.data.reservations.forEach(r => {
      console.log(`     预约ID=${r.id}, 场地=${r.venue_name}, 时间=${r.date} ${r.time_slot}`);
    });

    // 检查数据文件
    const data = require('./data.json');
    console.log('\n10. 数据文件状态:');
    console.log('   预约总数:', data.reservations.length);
    if (data.reservations.length > 0) {
      const last = data.reservations[data.reservations.length - 1];
      console.log('   最新预约:', JSON.stringify(last, null, 2));
    }
  }
}

debug().catch(err => {
  console.error('\n❌ 调试异常:', err);
  process.exit(1);
});
