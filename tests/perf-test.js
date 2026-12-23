const PORT = +(process.env.TEST_PORT || 3001);
// 实验四：性能对照——主路径最常用一步（登录接口）测 50 次
// 用法：node perf-test.js [次数，默认50]
// 输出：中位数、平均、最慢、最快。登录涉及 scrypt 加盐哈希计算，是服务端最重的常规操作。
const http = require('http');
const N = parseInt(process.argv[2], 10) || 50;

function loginOnce() {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({ username: 'student1', password: '123456' });
    const t0 = process.hrtime.bigint();
    const req = http.request({
      host: 'localhost', port: PORT, path: '/api/login', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }
    }, res => {
      let buf = '';
      res.on('data', c => (buf += c));
      res.on('end', () => {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        resolve({ ms, ok: res.statusCode === 200 });
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

(async () => {
  console.log(`登录接口（POST /api/login）串行 ${N} 次……`);
  const times = [];
  let okCount = 0;
  for (let i = 0; i < N; i++) {
    const r = await loginOnce();
    if (r.ok) okCount++;
    times.push(r.ms);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(N / 2)];
  const slowest = times[N - 1];
  const fastest = times[0];
  const avg = times.reduce((a, b) => a + b, 0) / N;
  console.log(`成功 ${okCount}/${N}`);
  console.log(`中位数 ${median.toFixed(1)} ms | 平均 ${avg.toFixed(1)} ms | 最快 ${fastest.toFixed(1)} ms | 最慢 ${slowest.toFixed(1)} ms`);
})().catch(e => { console.error('测试中断：', e.stack || e.message || e); process.exit(1); });
