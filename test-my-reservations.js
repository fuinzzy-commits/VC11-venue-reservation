const http = require('http');

const userId = '1791389485787.908';

const options = {
  hostname: 'localhost',
  port: 3003,
  path: `/api/reservations/my?user_id=${userId}`,
  method: 'GET'
};

const req = http.request(options, (res) => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => {
    console.log('响应:', data);
  });
});

req.on('error', (e) => {
  console.error('错误:', e.message);
});

req.end();
