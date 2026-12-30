require('./_precheck').precheck();
// health contract test (auto-collected by gate)
const http = require('http');
const PORT = +(process.env.TEST_PORT || 3001);
const fs = require('fs');
let ok = 0, fail = 0;
const c = (n, cond, d) => { console.log((cond ? 'OK ' : 'NG ') + n + ' ' + d); if (cond) ok++; else fail++; };
(function run() {
  const expect = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
  const q = http.get('http://localhost:' + PORT + '/api/health', r => {
    let x = '';
    r.on('data', c => (x += c));
    r.on('end', () => {
      const j = JSON.parse(x);
      c(1, r.statusCode === 200 && j.status === 'ok', 'status ok');
      c(2, j.version === expect, 'version matches package.json');
      c(3, Array.isArray(j.lan_addresses), 'lan_addresses is array');
      console.log('health contract result: ' + ok + ' passed');
      process.exit(fail ? 1 : 0);
    });
  });
  q.on('error', e => { console.error('abort', e.message); process.exit(1); });
})();