const http = require('http');

function login(username, password) {
  const data = JSON.stringify({ username, password });

  const options = {
    hostname: 'localhost',
    port: 3002,
    path: '/api/login',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(data)
    }
  };

  const req = http.request(options, (res) => {
    let response = '';
    res.on('data', (chunk) => response += chunk);
    res.on('end', () => {
      console.log(`\n状态码: ${res.statusCode}`);
      try {
        const result = JSON.parse(response);
        console.log('响应:', JSON.stringify(result, null, 2));
      } catch (e) {
        console.log('原始响应:', response);
      }
    });
  });

  req.on('error', (e) => {
    console.error('请求错误:', e.message);
  });

  req.write(data);
  req.end();
}

console.log('测试管理员登录 (端口3002)...');
login('admin', 'admin123');

setTimeout(() => {
  console.log('\n测试学生登录...');
  login('student1', '123456');
}, 1000);
