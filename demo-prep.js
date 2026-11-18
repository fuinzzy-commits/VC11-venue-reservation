// 演示辅助：创建一条覆盖当前时刻的时段（开场 5 分钟后开始，80 分钟长），
// 使"提前 30 分钟入场"的核验窗口覆盖演示时刻。用法：node demo-prep.js [场馆id，默认1]
const fs = require('fs');
const path = require('path');
const venueId = parseInt(process.argv[2], 10) || 1;
const file = path.join(__dirname, 'data.json');
const d = JSON.parse(fs.readFileSync(file, 'utf8'));
const fmt = n => String(n).padStart(2, '0');
const now = new Date();
const date = `${now.getFullYear()}-${fmt(now.getMonth() + 1)}-${fmt(now.getDate())}`;
const s = new Date(now.getTime() + 5 * 60000);
const e = new Date(s.getTime() + 80 * 60000);
const slot = {
  id: Date.now(),
  venue_id: venueId,
  date,
  time_slot: `${fmt(s.getHours())}:${fmt(s.getMinutes())}-${fmt(e.getHours())}:${fmt(e.getMinutes())}`,
  capacity: 4,
  created_at: now.toISOString()
};
d.timeSlots.push(slot);
fs.writeFileSync(file, JSON.stringify(d, null, 2));
console.log(`已创建时段（场馆${venueId}）：${slot.date} ${slot.time_slot}（剩余 ${slot.capacity} 个名额）`);
console.log('现在可以用学生账号在「预约场地」页预约该时段，再演示定位核验。');
