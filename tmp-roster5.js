// v5：用正则匹配任意反斜杠序列修复坏正则
const fs = require('fs');
const f = 'd:/tool/corebuddy/1/server.js';
let s = fs.readFileSync(f, 'utf8');
const NL = '\r\n';

let n = 0;
function save() { fs.writeFileSync(f, s); }

// 1) 学号正则：/^\(反斜杠+)d{12}$/ → /^\d{12}$/
if (/\/\^\\+d\{12\}\$\/\.test\(sid\)/.test(s)) {
  s = s.replace(/\/\^\\+d\{12\}\$\/\.test\(sid\)/g, '/^\\d{12}$/.test(sid)');
  n++; save(); console.log('done: sid-regex');
} else console.log('skip: sid-regex（已是正确形式）');

// 2) 手机号正则
if (/\/\^1\[3-9\]\\+d\{9\}\$\/\.test\(phoneStr\)/.test(s)) {
  s = s.replace(/\/\^1\[3-9\]\\+d\{9\}\$\/\.test\(phoneStr\)/g, '/^1[3-9]\\d{9}$/.test(phoneStr)');
  n++; save(); console.log('done: phone-regex');
} else console.log('skip: phone-regex');

// 3) 名单校验插入（锚点用正则）
if (!s.includes('studentRoster.has(sid)')) {
  const re3 = /(      if \(!\/\^\\d\{12\}\$\/\.test\(sid\)\) \{\r?\n        return res\.status\(400\)\.json\(\{ error: '学号格式不正确（应为 12 位数字）' \}\);\r?\n      \})/;
  if (!re3.test(s)) { console.log('MISS: roster-check'); process.exit(1); }
  s = s.replace(re3, '$1' + NL + `      if (!studentRoster.has(sid)) {` + NL + `        return res.status(400).json({ error: '该学号不在入学名单中，无法注册（如有疑问请联系管理员核实）' });` + NL + `      }`);
  n++; save(); console.log('done: roster-check');
} else console.log('skip: roster-check（已存在）');

// 4) 管理员名单接口
if (!s.includes('/api/admin/students')) {
  const re4 = /(app\.get\('\/api\/admin\/statistics', \(req, res\) => \{)/;
  if (!re4.test(s)) { console.log('MISS: admin-students'); process.exit(1); }
  const api = [
    "// 管理员：查看入学学号名单",
    "app.get('/api/admin/students', (req, res) => {",
    "  try {",
    "    const sessionUser = getSessionUser(req);",
    "    if (!sessionUser) {",
    "      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });",
    "    }",
    "    if (sessionUser.role !== 'admin') {",
    "      return res.status(403).json({ error: '仅管理员可执行此操作' });",
    "    }",
    "    res.json({ success: true, students: [...studentRoster].sort(), total: studentRoster.size });",
    "  } catch (error) {",
    "    res.status(500).json({ error: error.message });",
    "  }",
    "});",
    "",
    "// 管理员：向入学名单添加学号（12 位数字，唯一）",
    "app.post('/api/admin/students', (req, res) => {",
    "  try {",
    "    const sessionUser = getSessionUser(req);",
    "    if (!sessionUser) {",
    "      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });",
    "    }",
    "    if (sessionUser.role !== 'admin') {",
    "      return res.status(403).json({ error: '仅管理员可执行此操作' });",
    "    }",
    "    const sid = String((req.body || {}).student_id || '').trim();",
    "    if (!/^\\d{12}$/.test(sid)) {",
    "      return res.status(400).json({ error: '学号格式不正确（应为 12 位数字）' });",
    "    }",
    "    if (studentRoster.has(sid)) {",
    "      return res.status(400).json({ error: '该学号已在名单中' });",
    "    }",
    "    studentRoster.add(sid);",
    "    saveRoster();",
    "    res.json({ success: true, message: `学号 ${sid} 已加入入学名单`, total: studentRoster.size });",
    "  } catch (error) {",
    "    res.status(500).json({ error: error.message });",
    "  }",
    "});",
    ""
  ].join(NL) + NL + '$1';
  s = s.replace(re4, api);
  n++; save(); console.log('done: admin-students');
} else console.log('skip: admin-students（已存在）');

console.log('ALL OK,', n);
