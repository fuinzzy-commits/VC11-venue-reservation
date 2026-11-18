// API测试脚本
const http = require('http');

function request(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, 'http://localhost:3001');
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
  console.log('🚀 开始测试 VC11 体育馆预约系统 API\n');

  try {
    // 1. 健康检查
    console.log('1️⃣ 健康检查');
    const health = await request('GET', '/api/health');
    console.log('   状态:', health.status);
    console.log('   响应:', health.data);
    console.log('');

    // 2. 获取场地列表
    console.log('2️⃣ 获取场地列表');
    const venues = await request('GET', '/api/venues');
    console.log('   状态:', venues.status);
    console.log(`   场地数量: ${venues.data.venues.length}`);
    venues.data.venues.forEach(v => console.log(`   - ${v.name} (容量: ${v.capacity})`));
    console.log('');

    // 3. 注册用户
    console.log('3️⃣ 注册测试用户');
    const register = await request('POST', '/api/register', {
      username: 'test' + Date.now(),
      password: '123456',
      name: '测试用户'
    });
    console.log('   状态:', register.status);
    if (register.data.success) {
      console.log('   用户ID:', register.data.user.id);
      console.log('   用户名:', register.data.user.username);
    } else {
      console.log('   错误:', register.data.error);
    }
    console.log('');

    // 4. 登录
    console.log('4️⃣ 登录测试');
    const login = await request('POST', '/api/login', {
      username: 'admin',
      password: 'admin123'
    });
    console.log('   状态:', login.status);
    if (login.data.success) {
      console.log('   登录成功!');
      console.log('   角色:', login.data.user.role);
    } else {
      console.log('   错误:', login.data.error);
    }
    console.log('');

    // 5. 获取时间段
    console.log('5️⃣ 获取时间段');
    const today = new Date().toISOString().split('T')[0];
    const slots = await request('GET', `/api/time-slots?date=${today}`);
    console.log('   状态:', slots.status);
    console.log(`   可用时间段: ${slots.data.slots.length}`);
    console.log('');

    console.log('✅ API测试完成!');
  } catch (error) {
    console.error('❌ 测试失败:', error.message);
  }
}

runTests();
