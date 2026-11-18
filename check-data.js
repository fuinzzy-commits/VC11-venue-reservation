const data = require('./data.json');
console.log('预约数量:', data.reservations.length);
data.reservations.forEach(r => {
  console.log(`  用户=${r.user_id}, 场地=${r.venue_id}, 时间段ID=${r.time_slot_id}`);
});
