// 测试前置检查：统一中文提示 + 自动确保演示账号存在，避免新手把“没配口令/没起服务”误判为程序故障
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function loadDotEnv() {
  try {
    fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).forEach(line => {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
    });
  } catch (e) { /* 无 .env 时忽略 */ }
}

function nodeEval(code, env, timeout = 8000) {
  execFileSync(process.execPath, ['-e', code], { stdio: 'ignore', env: { ...process.env, ...env }, timeout });
}

function precheck() {
  loadDotEnv();
  if (!process.env.ADMIN_PASSWORD) {
    // 首次启动未配置口令时，服务端会把随机口令写到 logs/admin-initial-password.txt
    try {
      const txt = fs.readFileSync(path.join(__dirname, '..', 'logs', 'admin-initial-password.txt'), 'utf8');
      const m = txt.match(/初始口令：(.+)/);
      if (m && m[1].trim()) process.env.ADMIN_PASSWORD = m[1].trim();
    } catch (e) { /* 忽略 */ }
  }
  if (!process.env.ADMIN_PASSWORD) {
    console.error([
      '',
      '[测试前置检查未通过] 未找到管理员口令 ADMIN_PASSWORD',
      '  解决步骤：',
      '  1) 复制 .env.example 为 .env（如果还没有）',
      '  2) 在 .env 中加一行：ADMIN_PASSWORD=你的管理员口令',
      '  3) 重启服务（双击 启动系统.bat）',
      '  4) 登录管理员后访问一次 /api/demo/init 生成演示账号（本脚本也会自动尝试）',
      '  提示：首次启动未配置口令时，服务端会把随机口令写入 logs/admin-initial-password.txt',
      ''
    ].join('\n'));
    process.exit(1);
  }
  const port = +(process.env.TEST_PORT || process.env.PORT || 3001);
  // 服务可达性检查（避免“服务没起”报一堆 ECONNREFUSED 误导）
  let reachable = true;
  try {
    nodeEval(`fetch('http://127.0.0.1:${port}/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(2))`, {}, 4000);
  } catch (e) { reachable = false; }
  if (!reachable) {
    console.error([
      '',
      `[测试前置检查未通过] 无法连接测试服务 http://127.0.0.1:${port}/api/health`,
      '  解决步骤：',
      '  1) 先启动系统（双击 启动系统.bat），或',
      '  2) 直接运行 npm run check（门禁会自动在随机端口起临时实例）',
      '  若改了端口，请设置环境变量 TEST_PORT 指向实际端口。',
      ''
    ].join('\n'));
    process.exit(1);
  }
  // 自动确保演示账号（student1/2/3，口令 123456）存在：登录管理员后调用 /api/demo/init（幂等）
  try {
    const code = `(async()=>{const b='http://127.0.0.1:${port}';const l=await fetch(b+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:process.env.ADMIN_PASSWORD})});const j=await l.json();if(!j.token)process.exit(2);const r=await fetch(b+'/api/demo/init',{headers:{Authorization:'Bearer '+j.token}});process.exit(r.ok?0:3)})().catch(()=>process.exit(4))`;
    nodeEval(code, {}, 20000);
  } catch (e) {
    console.error(`[测试前置检查提示] 管理员登录或 /api/demo/init 初始化未成功（口令是否与当前服务一致？）。若涉及演示账号的用例失败，请先手动登录管理员访问 /api/demo/init。`);
  }
  return { port };
}

module.exports = { precheck, loadDotEnv };
