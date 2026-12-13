#!/usr/bin/env node
// 生成/更新门禁组件哈希清单（红队 D1：组件自校验依据）
// 用法：npm run gate:relock  —— 仅在经人工确认修改门禁组件后运行，并在提交信息注明理由。
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const GUARDED = ['tools/gate.js', 'tools/pre-commit.js', 'tools/post-commit.js', 'tools/venue-tool.js', 'tools/registry.json'];
const lock = {};
for (const f of GUARDED) {
  lock[f] = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex');
}
fs.writeFileSync(path.join(__dirname, 'integrity.lock'), JSON.stringify(lock, null, 2) + '\n');
console.log('✓ 已写入 tools/integrity.lock：');
for (const [f, h] of Object.entries(lock)) console.log(`  ${h.slice(0, 16)}…  ${f}`);
