const http = require('http');

// 使用student1的ID
const userId = '1791389485787.908';

const options = {
  hostname: 'localhost',
  port: 3003,
  path: `/api/reservations/my?user_id=${userId}`,
  method: 'GET'
};

console.log(`查询用户 ${userId} 的预约...`);

const req = http.request(options, (res) => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => {
    try {
      const result = JSON.parse(data);
      console.log('响应:', JSON.stringify(result, null, 2));
    } catch (e) {
      console.log('原始响应:', data);
    }
  });
});

req.on('error', (e) => {
  console.error('错误:', e.message);
});

req.end();
