const fs = require('fs');

const dataFile = 'data.json';
const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'));

const students = [
  { username: 'student1', password: '123456', name: '张三', student_id: '2023001', phone: '13800138001' },
  { username: 'student2', password: '123456', name: '李四', student_id: '2023002', phone: '13800138002' },
  { username: 'student3', password: '123456', name: '王五', student_id: '2023003', phone: '13800138003' }
];

let added = 0;
let seq = 0;
students.forEach(s => {
  if (!data.users.find(u => u.username === s.username)) {
    data.users.push({
      id: Date.now() * 1000 + (++seq % 1000),
      username: s.username,
      password: s.password,
      role: 'student',
      name: s.name,
      student_id: s.student_id,
      phone: s.phone,
      created_at: new Date().toISOString()
    });
    added++;
  }
});

if (added > 0) {
  fs.writeFileSync(dataFile, JSON.stringify(data, null, 2), 'utf8');
  console.log(`成功添加 ${added} 个示例学生`);
} else {
  console.log('示例学生已存在');
}

console.log('当前学生用户:', data.users.filter(u => u.role === 'student').map(u => u.username));
