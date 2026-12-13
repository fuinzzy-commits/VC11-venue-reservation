#!/usr/bin/env node
// 安装 git 钩子（红队 2.6：钩子不随仓库走，clone 后执行一次即可）
// 用法：npm run setup  （等价 node tools/install-hooks.js）
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HOOKS = path.join(ROOT, '.git', 'hooks');
if (!fs.existsSync(HOOKS)) {
  console.error('未找到 .git/hooks——请在本仓库根目录（git 仓库内）执行。');
  process.exit(1);
}
fs.mkdirSync(HOOKS, { recursive: true });

const hooks = {
  'pre-commit': `#!/bin/sh\nexec node "$(git rev-parse --show-toplevel)/tools/pre-commit.js"\n`,
  'post-commit': `#!/bin/sh\nexec node "$(git rev-parse --show-toplevel)/tools/post-commit.js"\n`
};
for (const [name, body] of Object.entries(hooks)) {
  const f = path.join(HOOKS, name);
  fs.writeFileSync(f, body);
  try { fs.chmodSync(f, 0o755); } catch (e) { /* Windows 无需执行位 */ }
  console.log('✓ 已安装钩子:', name);
}
console.log('完成。每次 git commit 将自动执行门禁与审计。');
