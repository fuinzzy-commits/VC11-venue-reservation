const http = require('http');

const userId = '1791389485787.908';

const options = {
  hostname: 'localhost',
  port: 3004,
  path: `/api/reservations/my?user_id=${userId}`,
  method: 'GET'
};

const req = http.request(options, (res) => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => {
    console.log('API响应:', data);
  });
});

req.on('error', (e) => {
  console.error('请求错误:', e.message);
});

req.end();
