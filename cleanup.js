const fs = require('fs');

// 读取数据文件
const data = JSON.parse(fs.readFileSync('data.json', 'utf8'));

// 去重timeSlots：基于(venue_id, date, time_slot)保留第一个
const uniqueSlots = [];
const seen = new Set();
data.timeSlots.forEach(slot => {
  const key = `${slot.venue_id}-${slot.date}-${slot.time_slot}`;
  if (!seen.has(key)) {
    seen.add(key);
    uniqueSlots.push(slot);
  }
});
const removedCount = data.timeSlots.length - uniqueSlots.length;
data.timeSlots = uniqueSlots;

// 清空预约记录（重新开始测试）
const reservationCount = data.reservations.length;
data.reservations = [];

// 保存清理后的数据
fs.writeFileSync('data.json', JSON.stringify(data, null, 2));

console.log(`✅ 清理完成：移除${removedCount}个重复时间段，清空${reservationCount}个预约记录`);
console.log(`📊 当前数据：users=${data.users.length}, venues=${data.venues.length}, timeSlots=${data.timeSlots.length}, reservations=${data.reservations.length}`);
