const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const notifyEvents = new EventEmitter();
notifyEvents.setMaxListeners(500);

// 唯一 ID 生成：毫秒时间戳 * 1000 + 毫秒内自增序号（上限 1000），结果仍在 Number 安全整数内。
// 原先 Date.now()+Math.random() 在批量生成（启动时一次建 350+ 时段）会因浮点有效位不足而重复。
let idSeq = 0;
function newId() {
  idSeq = (idSeq + 1) % 1000;
  return Date.now() * 1000 + idSeq;
}

// 加载 .env 环境变量（不覆盖已存在的）
try {
  fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/).forEach(line => {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  });
} catch (e) { /* 无 .env 文件时忽略 */ }
const DOTENV_PORT = (() => { try { const l = fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/).find(x => /^\s*PORT\s*=/.test(x)); return l ? l.split('=')[1].trim() : null; } catch (e) { return null; } })();

// 口令哈希：scrypt 加盐存储，兼容旧明文数据（登录时自动升级为哈希）
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(pw, stored) {
  if (typeof stored !== 'string') return false;
  if (stored.startsWith('scrypt$')) {
    const [, salt, hash] = stored.split('$');
    if (!salt || !hash) return false;
    const test = crypto.scryptSync(String(pw), salt, 32).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(test, 'hex'));
  }
  // 旧明文数据：比对成功后由调用方升级为哈希
  return pw === stored;
}

// ============ SQLite 数据库（users / sessions / students） ============
// 用户、会话、入学名单存储于 SQLite（app.db）；场地/时段/预约/通知仍存 data.json。
const { DatabaseSync } = require('node:sqlite');
const DB_FILE = path.join(__dirname, 'app.db');
const db = new DatabaseSync(DB_FILE);

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id REAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student',
  name TEXT,
  student_id TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  credit REAL,
  credit_month TEXT,
  credit_reset_at TEXT,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id REAL,
  role TEXT,
  username TEXT,
  name TEXT,
  expires_at INTEGER
);
CREATE TABLE IF NOT EXISTS students (
  student_id TEXT PRIMARY KEY
);
`);

const USER_COLS = ['id','username','password','role','name','student_id','phone','credit','credit_month','credit_reset_at','created_at'];

function allUsers() {
  return db.prepare('SELECT * FROM users').all();
}
function insertUser(u) {
  db.prepare(`INSERT OR IGNORE INTO users (${USER_COLS.join(',')}) VALUES (${USER_COLS.map(() => '?').join(',')})`)
    .run(u.id, u.username, u.password, u.role, u.name ?? '', u.student_id ?? '', u.phone ?? '',
         u.credit ?? null, u.credit_month ?? null, u.credit_reset_at ?? null, u.created_at ?? null);
}
function updateUser(id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  db.prepare(`UPDATE users SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`)
    .run(...keys.map(k => fields[k]), id);
}

// 入学名单（SQLite students 表）
function rosterHas(sid) {
  return !!db.prepare('SELECT 1 FROM students WHERE student_id = ?').get(sid);
}
function rosterAdd(sid) {
  db.prepare('INSERT OR IGNORE INTO students (student_id) VALUES (?)').run(sid);
}
function rosterList() {
  return db.prepare('SELECT student_id FROM students ORDER BY student_id').all().map(r => r.student_id);
}

// 一次性迁移：旧 JSON 数据导入 SQLite（完成后原文件重命名为 .bak 备份）
function migrateJsonToSqlite() {
  // 1. users：来自 data.json 的 users 字段
  try {
    if (fs.existsSync(DATA_FILE)) {
      const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (Array.isArray(data.users) && data.users.length) {
        const before = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
        data.users.forEach(insertUser);
        const added = db.prepare('SELECT COUNT(*) AS n FROM users').get().n - before;
        // 备份原文件后移除 users 字段，data.json 此后不再存用户
        fs.copyFileSync(DATA_FILE, path.join(__dirname, 'data.users.backup.json'));
        delete data.users;
        fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
        console.log(`[迁移] data.json → SQLite：导入 ${added} 个用户（原文件备份为 data.users.backup.json）`);
      }
    }
  } catch (e) { console.error('[迁移] users 迁移失败:', e.message); }
  // 2. sessions.json
  try {
    const SESSIONS_FILE = path.join(__dirname, 'sessions.json');
    if (fs.existsSync(SESSIONS_FILE)) {
      const list = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
      const ins = db.prepare('INSERT OR IGNORE INTO sessions (token, user_id, role, username, name, expires_at) VALUES (?,?,?,?,?,?)');
      let count = 0;
      for (const [t, s] of list) {
        if (Date.now() <= s.expires_at) { ins.run(t, s.id, s.role, s.username, s.name, s.expires_at); count++; }
      }
      fs.renameSync(SESSIONS_FILE, SESSIONS_FILE + '.bak');
      console.log(`[迁移] sessions.json → SQLite：导入 ${count} 个有效会话（原文件备份为 .bak）`);
    }
  } catch (e) { console.error('[迁移] sessions 迁移失败:', e.message); }
  // 3. students.json
  try {
    const STUDENTS_FILE = path.join(__dirname, 'students.json');
    if (fs.existsSync(STUDENTS_FILE)) {
      const rawList = JSON.parse(fs.readFileSync(STUDENTS_FILE, 'utf8'));
      const ids = (Array.isArray(rawList) ? rawList : rawList.students || []);
      ids.forEach(id => rosterAdd(String(id).trim()));
      fs.renameSync(STUDENTS_FILE, STUDENTS_FILE + '.bak');
      console.log(`[迁移] students.json → SQLite：导入 ${ids.length} 个学号（原文件备份为 .bak）`);
    }
  } catch (e) { console.error('[迁移] students 迁移失败:', e.message); }
}

// ============ 会话模块（SQLite 存储，24 小时过期，重启后会话仍有效） ============
const SESSION_TTL = 24 * 60 * 60 * 1000;

function createSession(user) {
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, role, username, name, expires_at) VALUES (?,?,?,?,?,?)')
    .run(token, user.id, user.role, user.username, user.name, Date.now() + SESSION_TTL);
  return token;
}

// 从 Authorization: Bearer <token> 取会话，返回会话用户或 null
// 安全约定：token 仅通过 Authorization header 传递，禁止使用 query 或 body
function getSessionUser(req) {
  const auth = req.headers['authorization'] || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;
  const row = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!row) return null;
  if (Date.now() > row.expires_at) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return { id: row.user_id, role: row.role, username: row.username, name: row.name, expires_at: row.expires_at };
}

const app = express();
const PORT = process.env.PORT || 3001;
if (process.env.PORT && DOTENV_PORT && String(process.env.PORT) !== String(DOTENV_PORT)) {
  console.log(`[端口] 当前监听 ${process.env.PORT}（来自环境变量 PORT，覆盖了 .env 中的 ${DOTENV_PORT}）；想用 .env 端口请清除环境变量 PORT 或用启动脚本启动`);
}

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ============ 入学学号名单库（SQLite students 表，注册校验） ============
// 注册时学号必须为 12 位数字且在名单中方可注册；管理员可通过 /api/admin/students 查询与添加。

// 数据文件路径
const DATA_FILE = path.join(__dirname, 'data.json');

// 执行旧 JSON → SQLite 一次性迁移（users 来自 data.json；sessions/students 来自各自文件）
migrateJsonToSqlite();

// 管理员账号自举：注册入口已禁止抢占 admin 用户名，账号缺失时由启动预置
try {
  const adminName = process.env.ADMIN_USERNAME || 'admin';
  const hasAdmin = db.prepare('SELECT 1 FROM users WHERE username = ?').get(adminName);
  if (!hasAdmin) {
    const pw = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
    insertUser({
      id: newId(),
      username: adminName,
      password: hashPassword(pw),
      role: 'admin',
      name: '管理员',
      student_id: '',
      phone: '',
      credit: null,
      credit_month: null,
      created_at: new Date().toISOString()
    });
    if (!process.env.ADMIN_PASSWORD) {
      try {
        const logDir = path.join(__dirname, 'logs');
        if (!fs.existsSync(logDir)) fs.mkdirSync(logDir);
        const pwFile = path.join(logDir, 'admin-initial-password.txt');
        fs.writeFileSync(pwFile, `管理员账号：${adminName}\n初始口令：${pw}\n生成时间：${new Date().toISOString()}\n说明：该口令仅在首次生成时写入本文件；登录后请在「个人设置」修改，并删除本文件；或在 .env 中设置 ADMIN_PASSWORD 后重启以固定口令。\n`);
        console.log(`[启动] 已预置管理员 ${adminName}，随机口令已写入 logs\\admin-initial-password.txt（请查看该文件登录并尽快修改）`);
      } catch (e) {
        console.log(`[启动] 已预置管理员 ${adminName}，随机口令：${pw}（请立即登录并修改）`);
      }
    } else {
      console.log(`[启动] 已预置管理员 ${adminName}（口令来自 ADMIN_PASSWORD 环境变量）`);
    }
  }
} catch (e) { console.error('[启动] 管理员自举失败:', e.message); }
console.log(`[SQLite] app.db 就绪：用户 ${allUsers().length}，学号 ${rosterList().length}，会话 ${db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n}`);
// 清理已过期会话
db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());

// 初始化数据结构
const defaultData = {
  users: [],
  venues: [
    { id: 1, name: '羽毛球馆', description: '标准羽毛球场', capacity: 4 },
    { id: 2, name: '游泳馆', description: '室内游泳池', capacity: 20 },
    { id: 3, name: '瑜伽室', description: '瑜伽练习室', capacity: 15 },
    { id: 4, name: '篮球馆', description: '标准篮球场', capacity: 10 },
    { id: 5, name: '乒乓球馆', description: '乒乓球台场地', capacity: 4 }
  ],
  timeSlots: [],
  reservations: [],
  notifications: [],
  waitlist: []
};

// 加载数据（每次请求都重新加载，确保数据最新；users 来自 SQLite）
const CLEANUP_DEFAULTS = { enabled: true, interval_hours: 168, retention_days: 30, last_run_at: null, last_result: null };
function normalizeCleanupConfig(cfg) {
  const c = Object.assign({}, CLEANUP_DEFAULTS, cfg || {});
  c.enabled = c.enabled !== false;
  const ih = parseInt(c.interval_hours, 10);
  c.interval_hours = Math.min(24 * 365, Math.max(1, Number.isFinite(ih) ? ih : CLEANUP_DEFAULTS.interval_hours));
  const rd = parseInt(c.retention_days, 10);
  c.retention_days = Math.min(3650, Math.max(1, Number.isFinite(rd) ? rd : CLEANUP_DEFAULTS.retention_days));
  if (c.last_run_at && Number.isNaN(Date.parse(c.last_run_at))) c.last_run_at = null;
  return c;
}
function loadData() {
  try {
    let data;
    if (fs.existsSync(DATA_FILE)) {
      data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      // 兼容旧版本数据文件：补齐新增字段
      if (!data.notifications) data.notifications = [];
      if (!Array.isArray(data.waitlist)) data.waitlist = [];
      if (Array.isArray(data.venues)) {
        data.venues.forEach(v => {
          if (v.latitude === undefined) v.latitude = null;
          if (v.longitude === undefined) v.longitude = null;
          if (v.checkin_radius === undefined) v.checkin_radius = 200;
        });
      }
    } else {
      data = JSON.parse(JSON.stringify(defaultData));
    }
    // 场地维护状态/候补字段兼容旧数据
    if (Array.isArray(data.venues)) {
      data.venues.forEach(v => {
        if (v.maintenance === undefined) v.maintenance = false;
        if (v.maintenance_note === undefined) v.maintenance_note = '';
      });
    }
    if (!Array.isArray(data.waitlist)) data.waitlist = [];
    data.cleanup_config = normalizeCleanupConfig(data.cleanup_config);
    // 用户来自 SQLite（data.json 不再存 users）
    data.users = allUsers();
    return data;
  } catch (error) {
    // 损坏自护（三方评审 S2）：解析失败立即把坏文件改名保留，绝不用默认数据静默覆盖真实数据
    const corrupt = `${DATA_FILE}.corrupt-${Date.now()}`;
    try { fs.renameSync(DATA_FILE, corrupt); } catch (e) { /* 原文件不存在等则忽略 */ }
    console.error('❌ data.json 解析失败，已保留为 ' + corrupt + '（请人工检查恢复）；本次返回空结构且不会写回覆盖真实数据');
    const data = JSON.parse(JSON.stringify(defaultData));
    data.users = allUsers();
    return data;
  }
}

// ============ 通知模块 ============

// 通知类型
const NOTIFY = {
  CREATED: 'reservation_created',     // 预约成功（已废弃，改为待审批）
  PENDING_APPROVAL: 'pending_approval', // 待审批通知
  APPROVED: 'reservation_approved',   // 预约已通过
  REJECTED: 'reservation_rejected',   // 预约已驳回
  CANCELLED: 'reservation_cancelled', // 预约取消
  UPCOMING: 'upcoming',               // 即将开始提醒
  SYSTEM: 'system',                   // 系统公告
  CHECKIN: 'checkin',                 // 入场核验
  CHECKOUT: 'checkout',               // 离场核验
  OVERTIME_PENALTY: 'overtime_penalty', // 超时扣分
  WAITLIST_JOINED: 'waitlist_joined',   // 已加入候补队列
  WAITLIST_PROMOTED: 'waitlist_promoted', // 候补自动递补成功
  RESCHEDULED: 'reservation_rescheduled' // 预约改期
};

// 生成通知（userId 传 null 表示广播给所有用户）
function createNotification(data, userId, type, title, content) {
  const notification = {
    id: newId(),
    user_id: userId,
    type,
    title,
    content,
    read: false,
    created_at: new Date().toISOString()
  };
  data.notifications.push(notification);
  try { notifyEvents.emit('new', userId); } catch (e) { /* 长轮询通知失败忽略 */ }
  return notification;
}

// 检查「即将开始」的预约并生成提醒（同一预约仅提醒一次）
function checkUpcomingReservations(minutesAhead = 60) {
  const data = loadData();
  const now = new Date();
  let created = 0;

  data.reservations.forEach(r => {
    if (r.status !== 'approved') return;

    const timeSlot = data.timeSlots.find(t => t.id === r.time_slot_id);
    if (!timeSlot) return;

    // 解析开始时刻，例如 "08:00-09:00" → "08:00"，按本地时区计算（与其他时间判定一致）
    const startStr = timeSlot.time_slot.split('-')[0];
    const startTime = new Date(`${timeSlot.date}T${startStr}:00`);

    const diffMinutes = (startTime - now) / 60000;
    // 只提醒「尚未开始」且「即将开始」的预约
    if (diffMinutes <= 0 || diffMinutes > minutesAhead) return;

    // 去重：该预约已提醒过则跳过
    const alreadyNotified = data.notifications.some(n =>
      n.reservation_id === r.id && n.type === NOTIFY.UPCOMING
    );
    if (alreadyNotified) return;

    const venue = data.venues.find(v => v.id === r.venue_id);
    const notif = createNotification(
      data,
      r.user_id,
      NOTIFY.UPCOMING,
      '运动即将开始',
      `您在「${venue ? venue.name : '场地'}」的预约将于 ${timeSlot.date} ${timeSlot.time_slot} 开始，请提前到场做准备。`
    );
    notif.reservation_id = r.id;
    created++;
  });

  if (created > 0) saveData(data);
  return created;
}

// 定时提醒任务：每 30 分钟自动检查
setInterval(() => {
  try {
    const count = checkUpcomingReservations(60);
    if (count > 0) console.log(`🔔 已生成 ${count} 条「即将开始」提醒`);
  } catch (e) {
    console.error('[提醒任务] 异常:', e.message);
  }
}, 30 * 60 * 1000);

// 保存数据（仅写场地/时段/预约/通知；users 在 SQLite 中单独持久化）
// 原子写（三方评审 S2）：先写临时文件再 rename，避免写入中途崩溃产生截断 JSON
function saveData(dataToSave) {
  try {
    const toWrite = { ...dataToSave };
    delete toWrite.users;
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(toWrite, null, 2));
    fs.renameSync(tmp, DATA_FILE);
  } catch (error) {
    console.error('❌ 数据保存失败:', error.message);
    try { fs.rmSync(DATA_FILE + '.tmp', { force: true }); } catch (e) { /* 忽略 */ }
  }
}

// ============ 信誉分模块 ============
const CREDIT_MAX = 10;                 // 满分
const CREDIT_AUTO_APPROVE_LINE = 6;    // 低于该分数自动驳回，否则自动通过
const CREDIT_NO_SHOW_PENALTY = 2;      // 一次未到场扣分
const CREDIT_OVERTIME_PENALTY = 1;     // 一次超时使用扣分
const MAX_ACCOUNTS_PER_STUDENT_ID = 2; // 同一学号最多注册账号数
const CREDIT_MANUAL_REVIEW_LINE = 8;   // 8 分及以上自动通过；6~8 分转人工审批；低于 6 分自动驳回
const CANCEL_DEADLINE_MINUTES = 60;    // 开场前 1 小时内不可取消预约（管理员代操作除外）

// 解析时段的开始/结束时刻（按本地时区，与核验/提醒的时间判定一致）
function slotStartTime(slot) {
  return new Date(`${slot.date}T${slot.time_slot.split('-')[0]}:00`);
}
function slotEndTime(slot) {
  return new Date(`${slot.date}T${slot.time_slot.split('-')[1]}:00`);
}
// HH:MM-HH:MM 两个时间区间是否重叠（字符串比较即可，格式固定为零填充）
function timeRangeOverlap(a, b) {
  const [aS, aE] = String(a).split('-');
  const [bS, bE] = String(b).split('-');
  return Boolean(aS && aE && bS && bE && aS < bE && bS < aE);
}

function currentMonthKey() {
  return localDateStr().slice(0, 7); // YYYY-MM（按本地时区，东八区月末当日切换）
}

// 本地时区日期串 YYYY-MM-DD（修复混用 UTC 导致的日期偏移）
function localDateStr(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// 每月重置信誉分（跨月后首次访问时触发；变更即时写回 SQLite）
function ensureMonthlyCreditReset(data) {
  const month = currentMonthKey();
  let changed = false;
  const upd = db.prepare('UPDATE users SET credit = ?, credit_month = ?, credit_reset_at = ? WHERE id = ?');

  (data.users || []).forEach(u => {
    if (u.role !== 'student') return;
    let userChanged = false;

    if (typeof u.credit !== 'number') {
      u.credit = CREDIT_MAX;
      userChanged = true;
    }
    if (!u.credit_month) {
      u.credit_month = month;
      userChanged = true;
    } else if (u.credit_month !== month) {
      u.credit = CREDIT_MAX;
      u.credit_month = month;
      u.credit_reset_at = new Date().toISOString();
      userChanged = true;
    }
    if (userChanged) {
      upd.run(u.credit, u.credit_month, u.credit_reset_at ?? null, u.id);
      changed = true;
    }
  });

  return changed;
}

// 同一学号已注册的学生账号数
function countAccountsByStudentId(data, studentId) {
  const sid = String(studentId || '').trim();
  return (data.users || []).filter(
    u => u.role === 'student' && String(u.student_id || '').trim() === sid
  ).length;
}

// 维护时间段：去重 + 补齐未来7天
// 每次启动都执行，防止历史数据产生重复
function generateTimeSlots() {
  const data = loadData();
  const today = new Date();
  const timeSlotsConfig = ['08:00-09:00', '09:00-10:00', '10:00-11:00', '14:00-15:00', '15:00-16:00', '16:00-17:00', '17:00-18:00', '18:00-19:00', '19:00-20:00', '20:00-21:00'];

  // 收集被预约引用的 timeSlot id（去重时优先保留这些记录，避免预约丢失关联）
  const usedSlotIds = new Set(data.reservations.map(r => r.time_slot_id));

  // 1. 去重：按 (venue_id, date, time_slot) 分组，每组只保留一条
  const slotMap = new Map();
  let removedCount = 0;

  for (const slot of data.timeSlots) {
    const key = `${slot.venue_id}|${slot.date}|${slot.time_slot}`;
    if (!slotMap.has(key)) {
      slotMap.set(key, slot);
    } else {
      removedCount++;
      const kept = slotMap.get(key);
      // 若当前记录被预约引用而保留的没有，则保留被引用的那条
      if (usedSlotIds.has(slot.id) && !usedSlotIds.has(kept.id)) {
        slotMap.set(key, slot);
      }
    }
  }
  data.timeSlots = Array.from(slotMap.values());

  // 2. 补齐未来7天缺失的时间段
  let addedCount = 0;
  for (let i = 0; i < 7; i++) {
    const date = new Date(today);
    date.setDate(today.getDate() + i);
    const dateStr = localDateStr(date);

    data.venues.forEach(venue => {
      timeSlotsConfig.forEach(slotName => {
        const key = `${venue.id}|${dateStr}|${slotName}`;
        if (!slotMap.has(key)) {
          const newSlot = {
            id: newId(),
            venue_id: venue.id,
            date: dateStr,
            time_slot: slotName,
            capacity: venue.capacity,
            price: venue.capacity <= 4 ? 20 : 30
          };
          data.timeSlots.push(newSlot);
          slotMap.set(key, newSlot);
          addedCount++;
        }
      });
    });
  }

  if (removedCount > 0) console.log(`🧹 合并了 ${removedCount} 个重复时间段`);
  if (addedCount > 0) console.log(`🔄 生成了 ${addedCount} 个新时间段`);
  if (removedCount > 0 || addedCount > 0) saveData(data);
}

// 启动时生成时间段
generateTimeSlots();

// 启动时补齐/重置信誉分（兼容旧数据）
try {
  const bootData = loadData();
  if (ensureMonthlyCreditReset(bootData)) saveData(bootData);
} catch (e) {
  console.error('[信誉分初始化] 异常:', e.message);
}

// ============ API 路由 ============

// 健康检查（返回版本号与局域网地址；课件坑 2：接口返回当前版本号，发布说不清运行的是哪版）
const APP_VERSION = require('./package.json').version;
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    version: APP_VERSION,
    timestamp: new Date().toISOString(),
    lan_addresses: getLanAddresses().map(ip => `http://${ip}:${PORT}`)
  });
});

// 前端配置：百度地图 AK（在 .env 中配置 BAIDU_MAP_AK，JS API AK 本就公开可见）
app.get('/api/config/baidu-map', (req, res) => {
  res.json({ success: true, ak: process.env.BAIDU_MAP_AK || '' });
});

// 用户注册
app.post('/api/register', (req, res) => {
  try {
    const data = loadData();
    const { username, password, name, student_id, phone } = req.body;

    if (!username || !password || !name) {
      return res.status(400).json({ error: '用户名、密码、姓名为必填项' });
    }

    // 输入消毒（二轮报告 §六/§八）：用户名字符白名单，杜绝路径式/脚本式用户名入库（存储型 XSS 载体）；
    // 其余字段（id/role 等）只取显式声明的白名单字段，req.body 多余字段一律不透传
    if (!/^[\w\u4e00-\u9fa5\-]{2,32}$/.test(username)) {
      return res.status(400).json({ error: '用户名只允许中英文、数字、下划线、连字符（2–32 位）' });
    }

    // 检查用户名是否已存在
    const existingUser = data.users.find(u => u.username === username);
    if (existingUser) {
      return res.status(400).json({ error: '用户名已存在' });
    }

    // 安全修复（三方评审共识）：注册一律授予 student 角色，admin 由启动脚本预置，
    // 保留用户名 admin 禁止通过注册抢占（否则可自助提权为管理员）
    if (username === (process.env.ADMIN_USERNAME || 'admin')) {
      return res.status(400).json({ error: '该用户名为系统保留，请更换用户名注册' });
    }
    const role = 'student';
    const sid = String(student_id || '').trim();

    // 手机号（可选）：填写时必须为中国大陆 11 位手机号
    const phoneStr = String(phone || '').trim();
    if (phoneStr && !/^1[3-9]\d{9}$/.test(phoneStr)) {
      return res.status(400).json({ error: '手机号格式不正确（应为 11 位大陆手机号，如 13812345678）' });
    }

    // 学生注册必须填写学号，且同一学号最多 2 个账号
    if (role === 'student') {
      if (!sid) {
        return res.status(400).json({ error: '学号为必填项' });
      }
      if (!/^\d{12}$/.test(sid)) {
        return res.status(400).json({ error: '学号格式不正确（应为 12 位数字）' });
      }
      if (!rosterHas(sid)) {
        return res.status(400).json({ error: '该学号不在入学名单中，无法注册（如有疑问请联系管理员核实）' });
      }
      const used = countAccountsByStudentId(data, sid);
      if (used >= MAX_ACCOUNTS_PER_STUDENT_ID) {
        return res.status(400).json({
          error: `该学号最多注册 ${MAX_ACCOUNTS_PER_STUDENT_ID} 个账号（已注册 ${used} 个）`
        });
      }
    }

    const newUser = {
      id: newId(),
      username,
      password: hashPassword(password),
      role,
      name,
      student_id: sid,
      phone: phone || '',
      credit: CREDIT_MAX,
      credit_month: currentMonthKey(),
      created_at: new Date().toISOString()
    };

    insertUser(newUser);

    res.json({
      success: true,
      token: createSession(newUser),
      user: {
        id: newUser.id,
        username: newUser.username,
        role: newUser.role,
        name: newUser.name,
        student_id: newUser.student_id,
        credit: newUser.credit
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 登录防爆破（实验六改动二，甲评审 L2）：同用户名连续失败 5 次锁定 5 分钟，成功登录清零。
// 二轮报告 §三修复：① 键规整 toLowerCase().trim()，堵大小写/空白变体绕过与误伤；
// ② 锁定状态落 SQLite（login_locks 表），服务重启不清零。
const LOGIN_MAX_FAILS = 5;
const LOGIN_LOCK_MS = 5 * 60 * 1000;
db.exec(`CREATE TABLE IF NOT EXISTS login_locks (
  username_key TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
)`);

function lockKey(username) {
  return String(username).toLowerCase().trim();
}
function isLoginLocked(key) {
  const row = db.prepare('SELECT fails, locked_until FROM login_locks WHERE username_key = ?').get(key);
  if (!row || !row.locked_until) return false;
  if (Date.now() >= row.locked_until) { db.prepare('DELETE FROM login_locks WHERE username_key = ?').run(key); return false; }
  return true;
}
function recordLoginFail(key) {
  const row = db.prepare('SELECT fails FROM login_locks WHERE username_key = ?').get(key);
  const fails = (row ? row.fails : 0) + 1;
  const lockedUntil = fails >= LOGIN_MAX_FAILS ? Date.now() + LOGIN_LOCK_MS : 0;
  db.prepare(`INSERT INTO login_locks (username_key, fails, locked_until) VALUES (?, ?, ?)
    ON CONFLICT(username_key) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until`)
    .run(key, fails, lockedUntil);
  if (lockedUntil) console.warn(`[登录] ${key} 连续失败 ${fails} 次，已临时锁定 5 分钟`);
  return lockedUntil;
}
function clearLoginFail(key) {
  db.prepare('DELETE FROM login_locks WHERE username_key = ?').run(key);
}

// 用户登录
app.post('/api/login', (req, res) => {
  try {
    const data = loadData();
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: '用户名和密码不能为空' });
    }
    const key = lockKey(username);

    // 防爆破：锁定期间即使口令正确也拒绝
    if (isLoginLocked(key)) {
      const row = db.prepare('SELECT locked_until FROM login_locks WHERE username_key = ?').get(key);
      const remain = Math.ceil((row.locked_until - Date.now()) / 60000);
      return res.status(429).json({ error: `失败次数过多，该账号已临时锁定，请约 ${remain} 分钟后再试` });
    }

    // 跨月首次访问时重置信誉分
    if (ensureMonthlyCreditReset(data)) saveData(data);

    const user = data.users.find(u => u.username === username);

    if (!user || !verifyPassword(password, user.password)) {
      const lockedAt = recordLoginFail(key);
      if (lockedAt) {
        return res.status(429).json({ error: '失败次数过多，该账号已临时锁定 5 分钟' });
      }
      return res.status(401).json({ error: '用户名或密码错误' });
    }

    // 登录成功：清除失败计数
    clearLoginFail(key);

    // 旧明文口令自动升级为哈希存储
    if (!user.password.startsWith('scrypt$')) {
      user.password = hashPassword(password);
      updateUser(user.id, { password: user.password });
    }

    res.json({
      success: true,
      token: createSession(user),
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        name: user.name,
        student_id: user.student_id || '',
        credit: user.role === 'student' ? (typeof user.credit === 'number' ? user.credit : CREDIT_MAX) : null
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 会话登出（实验六，约定见 docs/api.md）：服务端撤销当前 token，前端仅清 localStorage 不算登出
app.post('/api/logout', (req, res) => {
  const auth = req.headers['authorization'] || '';
  const token = auth.startsWith('Bearer ')
    ? auth.slice(7).trim()
    : (req.body && req.body.session_token) || (req.query && req.query.token) || '';
  if (!token) {
    return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
  }
  const info = db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  if (info.changes === 0) {
    return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
  }
  res.json({ success: true, message: '已退出登录' });
});

// 全端下线（实验七，约定见 docs/api.md）：撤销当前用户名下的全部 token
app.post('/api/logout-all', (req, res) => {
  const auth = req.headers['authorization'] || '';
  const token = auth.startsWith('Bearer ')
    ? auth.slice(7).trim()
    : (req.body && req.body.session_token) || (req.query && req.query.token) || '';
  if (!token) {
    return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
  }
  const me = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!me || Date.now() > me.expires_at) {
    return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
  }
  const info = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(me.user_id);
  res.json({ success: true, message: `已下线全部设备（撤销 ${info.changes} 个会话，含本次）` });
});

// 获取所有场地
app.get('/api/venues', (req, res) => {
  try {
    const data = loadData();
    res.json({ success: true, venues: data.venues });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 计算两个经纬度坐标之间的距离（米），Haversine 公式
function getDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// 管理员：配置场地定位（经纬度与核验半径）
// 坐标支持两种传法：latitude/longitude 分开传；或 coords 合并传（"经度,纬度"，与百度拾取坐标系统显示一致）
app.put('/api/venues/:id/location', (req, res) => {
  try {
    const data = loadData();
    const id = parseFloat(req.params.id);
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    if (sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可配置场地定位' });
    }
    const { coords, latitude, longitude, checkin_radius } = req.body;

    const venue = data.venues.find(v => v.id === id);
    if (!venue) {
      return res.status(404).json({ error: '场地不存在' });
    }

    let lat = parseFloat(latitude);
    let lng = parseFloat(longitude);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      // 解析合并坐标（支持中英文逗号、空格分隔）
      const parts = typeof coords === 'string' ? coords.split(/[,，\s]+/).map(Number) : [];
      if (parts.length < 2 || parts.some(Number.isNaN)) {
        return res.status(400).json({ error: '坐标格式无效，示例：114.345678,22.712345（经度,纬度）' });
      }
      const [a, b] = parts;
      if (Math.abs(a) > 90) { lng = a; lat = b; }      // 经度在前（百度拾取格式）
      else if (Math.abs(b) > 90) { lat = a; lng = b; } // 顺序粘贴反了，自动纠正
      else { lng = a; lat = b; }                       // 均在 ±90 内，默认按"经度,纬度"
    }
    const radius = parseInt(checkin_radius, 10);
    if (Number.isNaN(lat) || lat < -90 || lat > 90) {
      return res.status(400).json({ error: '纬度无效（-90 ~ 90）' });
    }
    if (Number.isNaN(lng) || lng < -180 || lng > 180) {
      return res.status(400).json({ error: '经度无效（-180 ~ 180）' });
    }
    if (Number.isNaN(radius) || radius < 20 || radius > 5000) {
      return res.status(400).json({ error: '核验半径需在 20 ~ 5000 米之间' });
    }

    venue.latitude = lat;
    venue.longitude = lng;
    venue.checkin_radius = radius;
    saveData(data);

    res.json({ success: true, venue, message: `已保存「${venue.name}」定位配置` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 管理员：设置场地维护状态（维护中该场地所有时段不可预约/不可候补，并公告说明）
app.put('/api/venues/:id/status', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    if (sessionUser.role !== 'admin') return res.status(403).json({ error: '仅管理员可配置场地状态' });
    const data = loadData();
    const id = parseFloat(req.params.id);
    const venue = data.venues.find(v => v.id === id);
    if (!venue) return res.status(404).json({ error: '场地不存在' });
    const { maintenance, note } = req.body || {};
    venue.maintenance = maintenance === true;
    venue.maintenance_note = String(note || '').slice(0, 100);
    saveData(data);
    res.json({
      success: true,
      venue,
      message: venue.maintenance ? `「${venue.name}」已设为维护中` : `「${venue.name}」已恢复开放`
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 获取可预约的时间段
app.get('/api/time-slots', (req, res) => {
  try {
    const data = loadData();
    const { date, venue_id } = req.query;
    let slots = data.timeSlots;

    if (date) {
      slots = slots.filter(s => s.date === date);
    }

    if (venue_id) {
      slots = slots.filter(s => s.venue_id == venue_id);
    }

    // 已结束的时间段不再展示
    const nowTs = new Date();
    slots = slots.filter(s => {
      const end = new Date(`${s.date}T${s.time_slot.split('-')[1]}:00`);
      return end > nowTs;
    });

    // 计算每个时间段的已预约数量（已通过 + 历史 confirmed 占用名额）
    const slotsWithBooking = slots.map(slot => {
      const bookedCount = data.reservations.filter(r =>
        r.time_slot_id === slot.id &&
        (r.status === 'approved' || r.status === 'confirmed')
      ).length;

      const pendingCount = data.reservations.filter(r =>
        r.time_slot_id === slot.id &&
        r.status === 'pending'
      ).length;

      const venue = data.venues.find(v => v.id === slot.venue_id);
      const waitlistCount = (data.waitlist || []).filter(w => w.time_slot_id === slot.id && w.status === 'waiting').length;

      return {
        ...slot,
        venue_name: venue ? venue.name : '未知场地',
        capacity: slot.capacity,
        available: venue && venue.maintenance === true ? 0 : slot.capacity - bookedCount,
        pending_count: pendingCount,
        waitlist_count: waitlistCount,
        maintenance: !!(venue && venue.maintenance === true),
        maintenance_note: venue ? (venue.maintenance_note || '') : ''
      };
    });

    // 按日期和时间排序
    slotsWithBooking.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return a.time_slot.localeCompare(b.time_slot);
    });

    res.json({ success: true, slots: slotsWithBooking });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 学生：获取我的预约（会话校验：身份以 token 为准，忽略 query user_id）
app.get('/api/reservations/my', (req, res) => {
  try {
    const data = loadData();
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    const userId = sessionUser.id;

    // 月度信誉分重置
    if (ensureMonthlyCreditReset(data)) saveData(data);

    const user = data.users.find(u => u.id == userId);

    const reservations = data.reservations
      .filter(r => r.user_id == userId)
      .map(r => {
        const venue = data.venues.find(v => v.id === r.venue_id);
        const timeSlot = data.timeSlots.find(ts => ts.id === r.time_slot_id);
        return {
          ...r,
          venue_name: venue ? venue.name : '未知场地',
          date: timeSlot ? timeSlot.date : '',
          time_slot: timeSlot ? timeSlot.time_slot : ''
        };
      })
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    res.json({
      success: true,
      credit: user ? (typeof user.credit === 'number' ? user.credit : CREDIT_MAX) : null,
      credit_month: user ? user.credit_month : null,
      credit_max: CREDIT_MAX,
      credit_line: CREDIT_AUTO_APPROVE_LINE,
      credit_penalty: CREDIT_NO_SHOW_PENALTY,
      reservations
    });
  } catch (error) {
    console.error('[我的预约] 异常:', error);
    res.status(500).json({ error: error.message });
  }
});

// 学生：个人中心统计（累计/到场/爽约/超时/取消 + 近 6 个月按月预约数）
app.get('/api/my/statistics', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    const data = loadData();
    if (ensureMonthlyCreditReset(data)) saveData(data);
    const user = data.users.find(u => u.id === sessionUser.id);
    const mine = data.reservations.filter(r => r.user_id === sessionUser.id);
    const isApproved = r => r.status === 'approved' || r.status === 'confirmed';
    const monthlyMap = {};
    mine.forEach(r => {
      const slot = data.timeSlots.find(t => t.id === r.time_slot_id);
      const month = (slot && slot.date ? slot.date : String(r.created_at || '')).slice(0, 7);
      if (!month) return;
      monthlyMap[month] = (monthlyMap[month] || 0) + 1;
    });
    const monthly = Object.keys(monthlyMap).sort().slice(-6).map(m => ({ month: m, count: monthlyMap[m] }));
    res.json({
      success: true,
      statistics: {
        credit: user && typeof user.credit === 'number' ? user.credit : CREDIT_MAX,
        credit_max: CREDIT_MAX,
        credit_line: CREDIT_AUTO_APPROVE_LINE,
        total: mine.length,
        approved: mine.filter(isApproved).length,
        completed: mine.filter(r => r.checked_in_at && r.checked_out_at).length,
        no_show: mine.filter(r => r.no_show).length,
        overtime: mine.filter(r => r.overtime_penalty).length,
        cancelled: mine.filter(r => r.status === 'cancelled').length,
        rejected: mine.filter(r => r.status === 'rejected').length,
        monthly
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 学生：创建预约（会话校验：身份以 token 为准，不信任请求体 user_id）
app.post('/api/reservations', (req, res) => {
  try {
    const data = loadData();
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    const user_id = sessionUser.id; // 身份以会话为准
    const { venue_id, date, time_slot, remark } = req.body;

    if (!user_id || !venue_id || !date || !time_slot) {
      return res.status(400).json({ error: '场地ID、日期、时间段为必填项' });
    }

    // 查找时间段
    const timeSlot = data.timeSlots.find(s =>
      s.venue_id == venue_id &&
      s.date === date &&
      s.time_slot === time_slot
    );

    if (!timeSlot) {
      return res.status(400).json({ error: '该时间段不存在' });
    }

    // 场地维护中不可预约
    const venueOfSlot = data.venues.find(v => v.id === venue_id);
    if (venueOfSlot && venueOfSlot.maintenance === true) {
      return res.status(400).json({ error: `该场地维护中，暂不可预约${venueOfSlot.maintenance_note ? '（' + venueOfSlot.maintenance_note + '）' : ''}` });
    }

    // 已结束的时间段不可预约
    const slotEnd = new Date(`${timeSlot.date}T${timeSlot.time_slot.split('-')[1]}:00`);
    if (slotEnd <= new Date()) {
      return res.status(400).json({ error: '该时间段已结束，无法预约' });
    }

    // 检查是否已满（approved 为已通过；confirmed 为历史数据，等同已通过）
    const bookedCount = data.reservations.filter(r =>
      r.time_slot_id === timeSlot.id &&
      (r.status === 'approved' || r.status === 'confirmed')
    ).length;

    if (bookedCount >= timeSlot.capacity) {
      return res.status(400).json({ error: '该时间段已约满' });
    }

    // 检查用户是否已预约该时间段（已通过不可重复提交）
    const existing = data.reservations.find(r =>
      r.user_id == user_id &&
      r.time_slot_id === timeSlot.id &&
      (r.status === 'pending' || r.status === 'approved' || r.status === 'confirmed')
    );

    if (existing) {
      return res.status(400).json({
        error: existing.status === 'pending' ? '您已提交该时间段的申请，正在审批中' : '您已预约了该时间段'
      });
    }

    // 时段冲突检测：同一时间不能同时占用两个场地（跨场地时间区间重叠拦截）
    const myActiveSlots = data.reservations
      .filter(r => r.user_id == user_id && ['pending', 'approved', 'confirmed'].includes(r.status))
      .map(r => ({ r, slot: data.timeSlots.find(t => t.id === r.time_slot_id) }))
      .filter(x => x.slot && x.slot.date === timeSlot.date);
    const conflict = myActiveSlots.find(x => timeRangeOverlap(x.slot.time_slot, timeSlot.time_slot));
    if (conflict) {
      const conflictVenue = data.venues.find(v => v.id === conflict.slot.venue_id);
      return res.status(400).json({
        error: `该时段与您已有的预约冲突：「${conflictVenue ? conflictVenue.name : '其他场地'}」${conflict.slot.date} ${conflict.slot.time_slot}`
      });
    }

    // 信誉分月度重置
    ensureMonthlyCreditReset(data);

    const user = data.users.find(u => u.id == user_id);
    if (!user) {
      return res.status(400).json({ error: '用户不存在' });
    }
    const credit = typeof user.credit === 'number' ? user.credit : CREDIT_MAX;

    // 信誉分三档审批（功能完善）：>=8 自动通过；6~8 分转管理员人工审批；<6 自动驳回
    const autoApproved = credit >= CREDIT_MANUAL_REVIEW_LINE;
    const needManualReview = credit >= CREDIT_AUTO_APPROVE_LINE && credit < CREDIT_MANUAL_REVIEW_LINE;
    const nowIso = new Date().toISOString();

    const newReservation = {
      id: newId(),
      user_id,
      venue_id,
      time_slot_id: timeSlot.id,
      status: autoApproved ? 'approved' : (needManualReview ? 'pending' : 'rejected'),
      auto_decided: !needManualReview,
      credit_at_decision: credit,
      remark: remark || '',
      created_at: nowIso,
      checked_in_at: null,      // 入场核验时间
      checked_out_at: null,     // 离场核验时间
      overtime_penalty: false,  // 是否超时扣分
      ...(autoApproved
        ? { approved_at: nowIso }
        : needManualReview
          ? { pending_reason: `信誉分 ${credit} 分处于人工审批区间（${CREDIT_AUTO_APPROVE_LINE}~${CREDIT_MANUAL_REVIEW_LINE} 分），待管理员审批` }
          : {
              rejected_at: nowIso,
              reject_reason: `信誉分不足（当前 ${credit} 分，低于 ${CREDIT_AUTO_APPROVE_LINE} 分），系统自动驳回`
            })
    };

    data.reservations.push(newReservation);

    const venueOfReserve = data.venues.find(v => v.id == venue_id);
    const venueName = venueOfReserve ? venueOfReserve.name : '场地';

    if (autoApproved) {
      createNotification(
        data,
        user_id,
        NOTIFY.APPROVED,
        '预约已通过',
        `您在「${venueName}」${date} ${time_slot} 的预约已自动通过（信誉分 ${credit} 分）。请准时到场。`
      );
    } else if (needManualReview) {
      createNotification(
        data,
        user_id,
        NOTIFY.PENDING_APPROVAL,
        '预约已提交，待管理员审批',
        `您在「${venueName}」${date} ${time_slot} 的预约已提交：信誉分 ${credit} 分处于人工审批区间（${CREDIT_AUTO_APPROVE_LINE}~${CREDIT_MANUAL_REVIEW_LINE} 分），请等待管理员审批。`
      );
    } else {
      createNotification(
        data,
        user_id,
        NOTIFY.REJECTED,
        '预约被驳回',
        `您在「${venueName}」${date} ${time_slot} 的预约被系统自动驳回：信誉分不足（当前 ${credit} 分，低于 ${CREDIT_AUTO_APPROVE_LINE} 分）。请按时到场以恢复信誉分。`
      );
    }

    saveData(data);

    res.json({
      success: true,
      auto_approved: autoApproved,
      pending_review: needManualReview,
      status: newReservation.status,
      credit,
      reservation: newReservation,
      message: autoApproved ? '预约已自动通过' : needManualReview ? '预约已提交，等待管理员审批' : '信誉分不足，预约申请已自动驳回'
    });
  } catch (error) {
    console.error('[创建预约] 异常:', error);
    res.status(500).json({ error: error.message });
  }
});


// ============ 候补队列（满员候补 + 名额释放自动递补） ============

// 某时段已占用名额数（已通过 + 历史 confirmed）
function slotBookedCount(data, timeSlotId) {
  return data.reservations.filter(r =>
    r.time_slot_id === timeSlotId && (r.status === 'approved' || r.status === 'confirmed')
  ).length;
}

function slotWaitlistQueue(data, timeSlotId) {
  return (data.waitlist || [])
    .filter(w => w.time_slot_id === timeSlotId && w.status === 'waiting')
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
}

// 名额释放后自动递补：按排队先后把最前面的候补者转为「已通过」预约并通知
// 信誉分不足或与其他预约时间冲突的候补者标记 expired 并顺延给下一位
function promoteWaitlist(data, timeSlotId) {
  if (!Array.isArray(data.waitlist)) data.waitlist = [];
  const slot = data.timeSlots.find(t => t.id === timeSlotId);
  if (!slot) return null;
  let promoted = null;
  for (const w of slotWaitlistQueue(data, timeSlotId)) {
    if (slotBookedCount(data, slot.id) >= slot.capacity) break;
    const user = data.users.find(u => u.id === w.user_id);
    const nowIso = new Date().toISOString();
    if (!user) { w.status = 'expired'; w.expired_reason = '用户不存在'; continue; }
    const credit = typeof user.credit === 'number' ? user.credit : CREDIT_MAX;
    if (credit < CREDIT_AUTO_APPROVE_LINE) {
      w.status = 'expired';
      w.expired_reason = `信誉分不足（当前 ${credit} 分，低于 ${CREDIT_AUTO_APPROVE_LINE} 分）`;
      continue;
    }
    const conflict = data.reservations.find(r => {
      if (r.user_id !== w.user_id || !['pending', 'approved', 'confirmed'].includes(r.status)) return false;
      const s = data.timeSlots.find(t => t.id === r.time_slot_id);
      return s && s.date === slot.date && timeRangeOverlap(s.time_slot, slot.time_slot);
    });
    if (conflict) {
      w.status = 'expired';
      w.expired_reason = '该时段与已有预约冲突';
      continue;
    }
    const venue = data.venues.find(v => v.id === slot.venue_id);
    const newReservation = {
      id: newId(),
      user_id: w.user_id,
      venue_id: slot.venue_id,
      time_slot_id: slot.id,
      status: 'approved',
      auto_decided: true,
      credit_at_decision: credit,
      remark: '（候补递补）',
      created_at: nowIso,
      approved_at: nowIso,
      checked_in_at: null,
      checked_out_at: null,
      overtime_penalty: false,
      from_waitlist: true
    };
    data.reservations.push(newReservation);
    w.status = 'promoted';
    w.promoted_at = nowIso;
    w.reservation_id = newReservation.id;
    createNotification(
      data,
      w.user_id,
      NOTIFY.WAITLIST_PROMOTED,
      '候补递补成功',
      `您候补的「${venue ? venue.name : '场地'}」${slot.date} ${slot.time_slot} 有同学取消，已自动为您转为已通过预约，请准时到场。`
    );
    promoted = w;
  }
  return promoted;
}

// 学生：加入候补队列（仅在该时段已约满时可用）
app.post('/api/time-slots/:id/waitlist', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    const data = loadData();
    if (!Array.isArray(data.waitlist)) data.waitlist = [];
    const slotId = parseFloat(req.params.id);
    const slot = data.timeSlots.find(t => t.id === slotId);
    if (!slot) return res.status(404).json({ error: '时间段不存在' });
    if (slotEndTime(slot) <= new Date()) return res.status(400).json({ error: '该时间段已结束，无法候补' });
    const venueOfWait = data.venues.find(v => v.id === slot.venue_id);
    if (venueOfWait && venueOfWait.maintenance === true) {
      return res.status(400).json({ error: `该场地维护中，暂不可候补${venueOfWait.maintenance_note ? '（' + venueOfWait.maintenance_note + '）' : ''}` });
    }
    if (slotBookedCount(data, slot.id) < slot.capacity) {
      return res.status(400).json({ error: '该时间段尚有名额，请直接预约' });
    }
    const holding = data.reservations.find(r =>
      r.user_id === sessionUser.id && r.time_slot_id === slot.id &&
      ['pending', 'approved', 'confirmed'].includes(r.status)
    );
    if (holding) return res.status(400).json({ error: '您已预约了该时间段，无需候补' });
    const existing = data.waitlist.find(w =>
      w.user_id === sessionUser.id && w.time_slot_id === slot.id && w.status === 'waiting'
    );
    if (existing) return res.status(400).json({ error: '您已在该时间段的候补队列中' });

    const nowIso = new Date().toISOString();
    const entry = {
      id: newId(),
      user_id: sessionUser.id,
      time_slot_id: slot.id,
      venue_id: slot.venue_id,
      status: 'waiting',
      created_at: nowIso
    };
    data.waitlist.push(entry);
    const position = slotWaitlistQueue(data, slot.id).findIndex(w => w.id === entry.id) + 1;
    const venue = data.venues.find(v => v.id === slot.venue_id);
    createNotification(
      data,
      sessionUser.id,
      NOTIFY.WAITLIST_JOINED,
      '已加入候补队列',
      `您已加入「${venue ? venue.name : '场地'}」${slot.date} ${slot.time_slot} 的候补队列，当前排在第 ${position} 位；有人取消时系统将自动递补。`
    );
    saveData(data);
    res.json({ success: true, position, waitlist_id: entry.id, message: `已加入候补队列，当前排在第 ${position} 位` });
  } catch (error) {
    console.error('[加入候补] 异常:', error);
    res.status(500).json({ error: error.message });
  }
});

// 学生：取消自己的候补记录
app.post('/api/waitlist/:id/cancel', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    const data = loadData();
    const id = parseFloat(req.params.id);
    const item = (data.waitlist || []).find(w => w.id === id);
    if (!item) return res.status(404).json({ error: '候补记录不存在' });
    if (item.user_id !== sessionUser.id) return res.status(403).json({ error: '无权限取消该候补记录' });
    if (item.status !== 'waiting') return res.status(400).json({ error: '该候补记录已结束，无法取消' });
    item.status = 'cancelled';
    item.cancelled_at = new Date().toISOString();
    saveData(data);
    res.json({ success: true, message: '已退出候补队列' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 学生：我的候补列表（含排队位置）
app.get('/api/waitlist/my', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    const data = loadData();
    const list = (data.waitlist || [])
      .filter(w => w.user_id === sessionUser.id)
      .map(w => {
        const slot = data.timeSlots.find(t => t.id === w.time_slot_id);
        const venue = data.venues.find(v => v.id === w.venue_id);
        const position = w.status === 'waiting'
          ? slotWaitlistQueue(data, w.time_slot_id).findIndex(x => x.id === w.id) + 1
          : null;
        return {
          ...w,
          venue_name: venue ? venue.name : '未知场地',
          date: slot ? slot.date : '',
          time_slot: slot ? slot.time_slot : '',
          position
        };
      })
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    res.json({ success: true, waitlist: list });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============ 自然语言预约助手（本地规则解析，启用了 .env 的 AI 接口时可扩展） ============
// 从一句中文话里解析出 场地 / 日期 / 时段，返回可预约的候选时段（不直接下单，由用户确认）
function slotAvailableCount(data, slot) {
  return slot.capacity - slotBookedCount(data, slot.id);
}

function parseReserveIntentLocal(text, data) {
  const raw = String(text || '').trim();
  const out = { raw, venue_id: null, venue_name: null, date: null, time_slot: null, candidates: [], reply: '' };
  if (!raw) { out.reply = '请描述想预约的场地和时间，例如「明天晚上7点羽毛球」'; return out; }
  const p2 = n => String(n).padStart(2, '0');
  const toStr = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const base = new Date(); base.setHours(0, 0, 0, 0);

  // 1) 场地
  const venues = data.venues || [];
  let venue = venues.find(v => raw.includes(v.name));
  if (!venue) {
    const kwMap = ['羽毛球', '游泳', '瑜伽', '篮球', '乒乓'];
    const kw = kwMap.find(k => raw.includes(k));
    if (kw) venue = venues.find(v => v.name.includes(kw));
  }
  if (venue) { out.venue_id = venue.id; out.venue_name = venue.name; }

  // 2) 日期
  let date = null;
  const ymd = raw.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/);
  if (ymd) date = `${ymd[1]}-${p2(ymd[2])}-${p2(ymd[3])}`;
  if (!date) {
    const md = raw.match(/(\d{1,2})月(\d{1,2})[日号]?/);
    if (md) date = `${base.getFullYear()}-${p2(md[1])}-${p2(md[2])}`;
  }
  if (!date) {
    if (/后天/.test(raw)) { const d = new Date(base); d.setDate(d.getDate() + 2); date = toStr(d); }
    else if (/明天|明早|明晚|明日/.test(raw)) { const d = new Date(base); d.setDate(d.getDate() + 1); date = toStr(d); }
    else if (/今天|今晚|今日/.test(raw)) date = toStr(base);
  }
  if (!date) {
    const wd = raw.match(/(下周)?(?:周|星期)([一二三四五六日天])/);
    if (wd) {
      const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
      const target = map[wd[2]];
      let add = (target - base.getDay() + 7) % 7;
      if (add === 0) add = 7;
      if (wd[1]) add += 7;
      const d = new Date(base); d.setDate(d.getDate() + add); date = toStr(d);
    }
  }
  if (!date) date = toStr(base); // 未说日期时默认今天
  out.date = date;

  // 3) 时间
  let desiredHour = null;
  const hm = raw.match(/(\d{1,2})\s*[点:：]\s*(\d{1,2})?/);
  if (hm && !/^\d{4}[-/年]/.test(raw.slice(Math.max(0, raw.indexOf(hm[0]))))) {
    let h = parseInt(hm[1], 10);
    if (h >= 0 && h <= 23) {
      const isPM = /(下午|晚上|傍晚|今晚|明晚|晚)/.test(raw);
      const isAM = /(上午|早上|早晨|早)/.test(raw);
      if (isPM && h < 12) h += 12;
      if (isAM && h === 12) h = 0;
      desiredHour = h;
    }
  }

  // 4) 在当天时段中筛选
  const now = new Date();
  const pool = data.timeSlots.filter(s =>
    s.date === date &&
    (!venue || s.venue_id === venue.id) &&
    slotEndTime(s) > now &&
    (desiredHour === null || parseInt(s.time_slot.split(':')[0], 10) === desiredHour)
  );
  const withInfo = pool.map(s => {
    const v = data.venues.find(x => x.id === s.venue_id);
    return {
      id: s.id, venue_id: s.venue_id, venue_name: v ? v.name : '未知场地',
      date: s.date, time_slot: s.time_slot, capacity: s.capacity,
      available: slotAvailableCount(data, s),
      waitlist_count: slotWaitlistCount(data, s.id)
    };
  }).sort((a, b) => a.venue_id - b.venue_id || a.time_slot.localeCompare(b.time_slot));

  // 优先给出有空位的候选
  const open = withInfo.filter(s => s.available > 0);
  out.candidates = (open.length ? open : withInfo).slice(0, 6);
  if (out.candidates.length === 1) {
    out.time_slot = out.candidates[0].time_slot;
    if (!out.venue_id) { out.venue_id = out.candidates[0].venue_id; out.venue_name = out.candidates[0].venue_name; }
  }
  if (!out.candidates.length) {
    out.reply = `在 ${date}${out.venue_name ? ' 的' + out.venue_name : ' 全部场地'}没有找到${desiredHour !== null ? ' ' + desiredHour + ' 点' : ''}的可预约时段，请换个时间或场地再试。`;
  } else if (out.candidates.length === 1) {
    const c = out.candidates[0];
    out.reply = `为您找到「${c.venue_name}」${c.date} ${c.time_slot}（剩余 ${c.available}/${c.capacity}），点击「预约这个」即可提交。`;
  } else {
    out.reply = `找到 ${out.candidates.length} 个候选时段（${out.venue_name || '全部场地'}，${date}${desiredHour !== null ? '，' + desiredHour + ' 点' : ''}），请选择其中一个：`;
  }
  return out;
}

function slotWaitlistCount(data, timeSlotId) {
  return (data.waitlist || []).filter(w => w.time_slot_id === timeSlotId && w.status === 'waiting').length;
}

app.post('/api/assistant/parse', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    const data = loadData();
    const parsed = parseReserveIntentLocal(req.body && req.body.text, data);
    res.json({ success: true, parsed, reply: parsed.reply });
  } catch (error) {
    console.error('[助手解析] 异常:', error);
    res.status(500).json({ error: error.message });
  }
});


// 学生：取消预约（审批中的预约为「撤销申请」）
app.post('/api/reservations/:id/cancel', (req, res) => {
  try {
    const data = loadData();
    const id = parseFloat(req.params.id);
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    const user_id = sessionUser.id;

    const reservationIndex = data.reservations.findIndex(r => r.id === id);

    if (reservationIndex === -1) {
      return res.status(404).json({ error: '预约不存在' });
    }

    const reservation = data.reservations[reservationIndex];

    const isAdminOperator = sessionUser.role === 'admin' && reservation.user_id !== user_id;
    if (!isAdminOperator && reservation.user_id !== user_id) {
      return res.status(403).json({ error: '无权限取消此预约' });
    }

    if (reservation.status === 'cancelled' || reservation.status === 'rejected') {
      return res.status(400).json({ error: '该预约已结束，无法取消' });
    }

    // 状态机加固（三方评审）：已核验入场后不能取消（名额已实际占用，人可能仍在场内）
    if (reservation.checked_in_at) {
      return res.status(400).json({ error: '该预约已核验入场，不能取消' });
    }

    const wasPending = reservation.status === 'pending';

    // 开场前 1 小时禁退（课件 17.3 必做项）：已通过的预约距开场不足 60 分钟不可由学生自行取消
    const slotForDeadline = data.timeSlots.find(t => t.id === reservation.time_slot_id);
    if (!wasPending && slotForDeadline && !isAdminOperator) {
      const minsToStart = (slotStartTime(slotForDeadline) - Date.now()) / 60000;
      if (minsToStart < CANCEL_DEADLINE_MINUTES) {
        return res.status(400).json({
          error: `距开场不足 ${CANCEL_DEADLINE_MINUTES} 分钟，无法取消预约（开场前 ${CANCEL_DEADLINE_MINUTES} 分钟以上才可取消）`
        });
      }
    }
    data.reservations[reservationIndex].status = 'cancelled';
    data.reservations[reservationIndex].cancelled_at = new Date().toISOString();

    // 生成「预约已取消 / 申请已撤销」通知
    const slotCancelled = data.timeSlots.find(t => t.id === reservation.time_slot_id);
    const venueCancelled = data.venues.find(v => v.id === reservation.venue_id);
    createNotification(
      data,
      user_id,
      NOTIFY.CANCELLED,
      wasPending ? '申请已撤销' : '预约已取消',
      wasPending
        ? `您撤销了「${venueCancelled ? venueCancelled.name : '场地'}」${slotCancelled ? slotCancelled.date + ' ' + slotCancelled.time_slot : ''}的预约申请。`
        : `您取消了「${venueCancelled ? venueCancelled.name : '场地'}」${slotCancelled ? slotCancelled.date + ' ' + slotCancelled.time_slot : ''}的预约。`
    );

    // 名额释放 → 候补队列自动递补
    const promoted = promoteWaitlist(data, reservation.time_slot_id);

    saveData(data);

    res.json({ success: true, promoted: promoted ? { user_id: promoted.user_id, waitlist_id: promoted.id } : null });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 学生/管理员：预约改期（原子换到目标时段，原时段名额释放并触发候补递补）
app.post('/api/reservations/:id/reschedule', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    const data = loadData();
    const id = parseFloat(req.params.id);
    const idx = data.reservations.findIndex(r => r.id === id);
    if (idx === -1) return res.status(404).json({ error: '预约不存在' });
    const reservation = data.reservations[idx];
    const isAdminOperator = sessionUser.role === 'admin' && reservation.user_id !== sessionUser.id;
    if (!isAdminOperator && reservation.user_id !== sessionUser.id) {
      return res.status(403).json({ error: '无权限改期此预约' });
    }
    if (!['pending', 'approved', 'confirmed'].includes(reservation.status)) {
      return res.status(400).json({ error: '该预约已结束，无法改期' });
    }
    if (reservation.checked_in_at) {
      return res.status(400).json({ error: '该预约已核验入场，无法改期' });
    }
    const oldSlot = data.timeSlots.find(t => t.id === reservation.time_slot_id);
    if (!isAdminOperator && oldSlot) {
      const minsToOld = (slotStartTime(oldSlot) - Date.now()) / 60000;
      if (minsToOld < CANCEL_DEADLINE_MINUTES) {
        return res.status(400).json({ error: `距开场不足 ${CANCEL_DEADLINE_MINUTES} 分钟，无法改期` });
      }
    }
    const { venue_id, date, time_slot } = req.body || {};
    const target = data.timeSlots.find(t => t.venue_id == venue_id && t.date === date && t.time_slot === time_slot);
    if (!target) return res.status(400).json({ error: '目标时间段不存在' });
    if (target.id === reservation.time_slot_id) {
      return res.status(400).json({ error: '改期目标与原预约相同' });
    }
    if (slotEndTime(target) <= new Date()) {
      return res.status(400).json({ error: '该时间段已结束，无法改期' });
    }
    const targetVenue = data.venues.find(v => v.id === target.venue_id);
    if (targetVenue && targetVenue.maintenance === true) {
      return res.status(400).json({ error: `该场地维护中，暂不可改期${targetVenue.maintenance_note ? '（' + targetVenue.maintenance_note + '）' : ''}` });
    }
    if (slotBookedCount(data, target.id) >= target.capacity) {
      return res.status(400).json({ error: '目标时间段已约满' });
    }
    // 与本人其他有效预约冲突检查（排除当前预约自身）
    const conflict = data.reservations.find(r => {
      if (r.id === reservation.id) return false;
      if (r.user_id !== reservation.user_id || !['pending', 'approved', 'confirmed'].includes(r.status)) return false;
      const s = data.timeSlots.find(t => t.id === r.time_slot_id);
      return s && s.date === target.date && timeRangeOverlap(s.time_slot, target.time_slot);
    });
    if (conflict) {
      const cv = data.venues.find(v => v.id === conflict.venue_id);
      return res.status(400).json({ error: `改期目标与您的其他预约冲突：「${cv ? cv.name : '其他场地'}」` });
    }
    const oldSlotId = reservation.time_slot_id;
    reservation.venue_id = target.venue_id;
    reservation.time_slot_id = target.id;
    reservation.rescheduled_from = oldSlotId;
    reservation.rescheduled_at = new Date().toISOString();
    reservation.remark = (reservation.remark ? reservation.remark + ' ' : '') + '（改期）';
    createNotification(
      data,
      reservation.user_id,
      NOTIFY.RESCHEDULED,
      '预约已改期',
      `您的预约已改期到「${targetVenue ? targetVenue.name : '场地'}」${target.date} ${target.time_slot}，原时段名额已释放。`
    );
    // 原时段名额释放 → 候补自动递补
    const promoted = promoteWaitlist(data, oldSlotId);
    saveData(data);
    res.json({ success: true, reservation, promoted: promoted ? { user_id: promoted.user_id, waitlist_id: promoted.id } : null, message: '改期成功' });
  } catch (error) {
    console.error('[改期] 异常:', error);
    res.status(500).json({ error: error.message });
  }
});

// 管理员：获取所有预约
app.get('/api/admin/reservations', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    if (sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可执行此操作' });
    }
    const data = loadData();
    if (ensureMonthlyCreditReset(data)) saveData(data);
    const { date } = req.query;
    let reservations = data.reservations.filter(r => r.status !== 'cancelled');

    if (date) {
      reservations = reservations.filter(r => {
        const timeSlot = data.timeSlots.find(ts => ts.id === r.time_slot_id);
        return timeSlot && timeSlot.date === date;
      });
    }

    const result = reservations.map(r => {
      const user = data.users.find(u => u.id === r.user_id);
      const venue = data.venues.find(v => v.id === r.venue_id);
      const timeSlot = data.timeSlots.find(ts => ts.id === r.time_slot_id);

      return {
        ...r,
        user_name: user ? user.name : '未知用户',
        student_id: user ? user.student_id : '',
        phone: user ? user.phone : '',
        credit: user && typeof user.credit === 'number' ? user.credit : CREDIT_MAX,
        no_show: !!r.no_show,
        venue_name: venue ? venue.name : '未知场地',
        date: timeSlot ? timeSlot.date : '',
        time_slot: timeSlot ? timeSlot.time_slot : ''
      };
    });

    result.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    res.json({ success: true, reservations: result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 管理员：获取统计数据
// 管理员：查看入学学号名单
app.get('/api/admin/students', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    if (sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可执行此操作' });
    }
    const list = rosterList();
    res.json({ success: true, students: list, total: list.length });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 管理员：向入学名单添加学号（12 位数字，唯一）
app.post('/api/admin/students', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    if (sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可执行此操作' });
    }
    const sid = String((req.body || {}).student_id || '').trim();
    if (!/^\d{12}$/.test(sid)) {
      return res.status(400).json({ error: '学号格式不正确（应为 12 位数字）' });
    }
    if (rosterHas(sid)) {
      return res.status(400).json({ error: '该学号已在名单中' });
    }
    rosterAdd(sid);
    res.json({ success: true, message: `学号 ${sid} 已加入入学名单`, total: rosterList().length });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/admin/statistics', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    if (sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可执行此操作' });
    }
    const data = loadData();
    if (ensureMonthlyCreditReset(data)) saveData(data);
    const today = localDateStr();

    // 已通过（含历史 confirmed 数据）
    const isApproved = (r) => r.status === 'approved' || r.status === 'confirmed';

    const totalReservations = data.reservations.filter(isApproved).length;

    const todayReservations = data.reservations.filter(r => {
      if (!isApproved(r)) return false;
      const timeSlot = data.timeSlots.find(ts => ts.id === r.time_slot_id);
      return timeSlot && timeSlot.date === today;
    }).length;

    const pendingReservations = data.reservations.filter(r => r.status === 'pending').length;
    const noShowReservations = data.reservations.filter(r => r.no_show).length;
    const overtimeReservations = data.reservations.filter(r => r.overtime_penalty).length;

    // 学生信誉分概览
    const studentUsers = data.users.filter(u => u.role === 'student');
    const avgCredit = studentUsers.length
      ? Number((studentUsers.reduce((sum, u) => sum + (typeof u.credit === 'number' ? u.credit : CREDIT_MAX), 0) / studentUsers.length).toFixed(1))
      : CREDIT_MAX;
    const lowCreditCount = studentUsers.filter(u => (typeof u.credit === 'number' ? u.credit : CREDIT_MAX) < CREDIT_AUTO_APPROVE_LINE).length;

    const venueStats = data.venues.map(venue => {
      const reservationCount = data.reservations.filter(r => {
        if (!isApproved(r)) return false;
        const timeSlot = data.timeSlots.find(ts => ts.id === r.time_slot_id);
        return timeSlot && timeSlot.venue_id === venue.id;
      }).length;

      return {
        name: venue.name,
        capacity: venue.capacity,
        reservation_count: reservationCount
      };
    });

    res.json({
      success: true,
      statistics: {
        totalReservations,
        todayReservations,
        pendingReservations,
        noShowReservations,
        overtimeReservations,
        avgCredit,
        lowCreditCount,
        creditLine: CREDIT_AUTO_APPROVE_LINE,
        creditMax: CREDIT_MAX,
        creditPenalty: CREDIT_NO_SHOW_PENALTY,
        venueStats
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 管理员：取消预约
app.post('/api/admin/reservations/:id/cancel', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    if (sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可执行此操作' });
    }
    const data = loadData();
    const id = parseFloat(req.params.id);
    const { reason } = req.body;

    const reservationIndex = data.reservations.findIndex(r => r.id === id);

    if (reservationIndex === -1) {
      return res.status(404).json({ error: '预约不存在' });
    }

    const targetReservation = data.reservations[reservationIndex];

    // 状态机加固（三方评审）：仅待审批/已通过可取消，且已入场不可取消，防重复取消与误伤
    if (targetReservation.status !== 'pending' && targetReservation.status !== 'approved') {
      return res.status(400).json({ error: `当前状态（${targetReservation.status}）不能被取消` });
    }
    if (targetReservation.checked_in_at) {
      return res.status(400).json({ error: '该预约已核验入场，不能取消' });
    }
    targetReservation.status = 'cancelled';

    // 通知被取消的学生
    const slotOfTarget = data.timeSlots.find(t => t.id === targetReservation.time_slot_id);
    const venueOfTarget = data.venues.find(v => v.id === targetReservation.venue_id);
    createNotification(
      data,
      targetReservation.user_id,
      NOTIFY.CANCELLED,
      '预约被管理员取消',
      `您在「${venueOfTarget ? venueOfTarget.name : '场地'}」${slotOfTarget ? slotOfTarget.date + ' ' + slotOfTarget.time_slot : ''}的预约已被管理员取消${reason ? '，原因：' + reason : ''}`
    );

    // 名额释放 → 候补队列自动递补
    const promotedAdmin = promoteWaitlist(data, targetReservation.time_slot_id);

    saveData(data);

    res.json({ success: true, message: '预约已取消', promoted: promotedAdmin ? { user_id: promotedAdmin.user_id, waitlist_id: promotedAdmin.id } : null });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 管理员：通过预约审批
// 管理员：通过预约审批（会话校验：仅管理员）
app.post('/api/admin/reservations/:id/approve', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    if (sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可执行此操作' });
    }
    const data = loadData();
    const id = parseFloat(req.params.id);

    const reservationIndex = data.reservations.findIndex(r => r.id === id);

    if (reservationIndex === -1) {
      return res.status(404).json({ error: '预约不存在' });
    }

    const reservation = data.reservations[reservationIndex];

    // 只能审批pending状态的预约
    if (reservation.status !== 'pending') {
      return res.status(400).json({ error: '只能审批待审批的预约' });
    }

    // 检查是否已过期
    const timeSlot = data.timeSlots.find(ts => ts.id === reservation.time_slot_id);
    if (timeSlot) {
      const slotDate = new Date(timeSlot.date + 'T00:00:00');
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (slotDate < today) {
        return res.status(400).json({ error: '该预约日期已过期，无法审批' });
      }

      // 检查是否已满（已通过 + 历史 confirmed 占用名额）
      const approvedCount = data.reservations.filter(r =>
        r.time_slot_id === timeSlot.id &&
        (r.status === 'approved' || r.status === 'confirmed')
      ).length;

      if (approvedCount >= timeSlot.capacity) {
        return res.status(400).json({ error: '该时间段已约满，无法通过审批' });
      }
    }

    // 更新状态为已通过
    data.reservations[reservationIndex].status = 'approved';
    data.reservations[reservationIndex].approved_at = new Date().toISOString();

    // 通知学生
    const venue = data.venues.find(v => v.id === reservation.venue_id);
    createNotification(
      data,
      reservation.user_id,
      NOTIFY.APPROVED,
      '预约已通过',
      `您在「${venue ? venue.name : '场地'}」${timeSlot ? timeSlot.date + ' ' + timeSlot.time_slot : ''}的预约已通过审批。请准时到场！`
    );

    saveData(data);

    res.json({ success: true, message: '预约已通过审批' });
  } catch (error) {
    console.error('[审批通过] 异常:', error);
    res.status(500).json({ error: error.message });
  }
});

// 管理员：驳回预约审批（会话校验：仅管理员）
app.post('/api/admin/reservations/:id/reject', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    if (sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可执行此操作' });
    }
    const data = loadData();
    const id = parseFloat(req.params.id);
    const { reason } = req.body; // 驳回原因（可选）

    const reservationIndex = data.reservations.findIndex(r => r.id === id);

    if (reservationIndex === -1) {
      return res.status(404).json({ error: '预约不存在' });
    }

    const reservation = data.reservations[reservationIndex];

    // 只能驳回pending状态的预约
    if (reservation.status !== 'pending') {
      return res.status(400).json({ error: '只能驳回待审批的预约' });
    }

    // 更新状态为已驳回
    data.reservations[reservationIndex].status = 'rejected';
    data.reservations[reservationIndex].rejected_at = new Date().toISOString();
    if (reason) {
      data.reservations[reservationIndex].reject_reason = reason;
    }

    // 通知学生
    const timeSlot = data.timeSlots.find(ts => ts.id === reservation.time_slot_id);
    const venue = data.venues.find(v => v.id === reservation.venue_id);
    const reasonText = reason ? `，原因：${reason}` : '';
    createNotification(
      data,
      reservation.user_id,
      NOTIFY.REJECTED,
      '预约被驳回',
      `您在「${venue ? venue.name : '场地'}」${timeSlot ? timeSlot.date + ' ' + timeSlot.time_slot : ''}的预约已被驳回${reasonText}。请重新选择时间预约。`
    );

    saveData(data);

    res.json({ success: true, message: '预约已驳回' });
  } catch (error) {
    console.error('[审批驳回] 异常:', error);
    res.status(500).json({ error: error.message });
  }
});

// 管理员：核实未到场并扣除信誉分（会话校验：仅管理员）
app.post('/api/admin/reservations/:id/no-show', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    if (sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可执行此操作' });
    }
    const data = loadData();
    const id = parseFloat(req.params.id);
    const reservationIndex = data.reservations.findIndex(r => r.id === id);

    if (reservationIndex === -1) {
      return res.status(404).json({ error: '预约不存在' });
    }

    const reservation = data.reservations[reservationIndex];

    if (reservation.status !== 'approved' && reservation.status !== 'confirmed') {
      return res.status(400).json({ error: '只有已通过的预约才能核实未到场' });
    }
    if (reservation.no_show) {
      return res.status(400).json({ error: '该预约已核实过未到场，请勿重复扣分' });
    }
    // 状态机加固（三方评审）：已核验入场者不算"未到场"
    if (reservation.checked_in_at) {
      return res.status(400).json({ error: '该预约已核验入场，不能标记为未到场' });
    }

    const timeSlot = data.timeSlots.find(ts => ts.id === reservation.time_slot_id);
    if (!timeSlot) {
      return res.status(400).json({ error: '预约时间段不存在' });
    }

    // 预约结束后才能核实未到场
    const endStr = timeSlot.time_slot.split('-')[1];
    const endTime = new Date(`${timeSlot.date}T${endStr}:00`);
    if (endTime > new Date()) {
      return res.status(400).json({ error: '预约尚未结束，暂不能核实未到场' });
    }

    if (ensureMonthlyCreditReset(data)) { /* 月度重置后再扣分 */ }

    const user = data.users.find(u => u.id === reservation.user_id);
    if (!user) {
      return res.status(400).json({ error: '预约用户不存在' });
    }

    const before = typeof user.credit === 'number' ? user.credit : CREDIT_MAX;
    const after = Math.max(0, before - CREDIT_NO_SHOW_PENALTY);
    user.credit = after;
    updateUser(user.id, { credit: after });

    data.reservations[reservationIndex].no_show = true;
    data.reservations[reservationIndex].no_show_at = new Date().toISOString();

    const venue = data.venues.find(v => v.id === reservation.venue_id);
    createNotification(
      data,
      user.id,
      NOTIFY.SYSTEM,
      '未到场扣分',
      `您在「${venue ? venue.name : '场地'}」${timeSlot.date} ${timeSlot.time_slot} 的预约经核实未到场，扣除 ${CREDIT_NO_SHOW_PENALTY} 分信誉分，当前 ${after} 分。` +
        (after < CREDIT_AUTO_APPROVE_LINE ? `信誉分低于 ${CREDIT_AUTO_APPROVE_LINE} 分，后续预约将被系统自动驳回。` : '')
    );

    saveData(data);

    res.json({
      success: true,
      credit: after,
      message: `已核实未到场，扣除 ${CREDIT_NO_SHOW_PENALTY} 分（当前 ${after} 分）`
    });
  } catch (error) {
    console.error('[未到场核实] 异常:', error);
    res.status(500).json({ error: error.message });
  }
});

// 学生/管理员：入场核验（会话校验：身份以 token 为准）
app.post('/api/reservations/:id/checkin', (req, res) => {
  try {
    const data = loadData();
    const id = parseFloat(req.params.id);
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    const user_id = sessionUser.id;
    console.log(`[入场核验] 预约=${req.params.id} 请求方=${user_id}(${sessionUser.role}) 定位=(${req.body.latitude ?? '无'},${req.body.longitude ?? '无'})`);

    const reservationIndex = data.reservations.findIndex(r => r.id === id);
    if (reservationIndex === -1) {
      return res.status(404).json({ error: '预约不存在' });
    }

    const reservation = data.reservations[reservationIndex];

    // 权限检查：只有预约本人或管理员可核验（身份来自会话）
    const isAdminOperator = sessionUser.role === 'admin' && reservation.user_id !== user_id;
    if (!isAdminOperator && reservation.user_id !== user_id) {
      return res.status(403).json({ error: '无权限核验此预约' });
    }

    // 状态检查：只有已通过的预约才能核验入场
    if (reservation.status !== 'approved' && reservation.status !== 'confirmed') {
      return res.status(400).json({ error: '只有已通过的预约才能核验入场' });
    }

    // 防止重复核验
    if (reservation.checked_in_at) {
      return res.status(400).json({ error: '该预约已核验入场，请勿重复操作' });
    }

    // 检查是否在预约时间段内（允许提前30分钟入场，延迟30分钟仍可入场）
    const timeSlot = data.timeSlots.find(ts => ts.id === reservation.time_slot_id);
    if (!timeSlot) {
      return res.status(400).json({ error: '预约时间段不存在' });
    }

    const now = new Date();
    const startStr = timeSlot.time_slot.split('-')[0];
    const startTime = new Date(`${timeSlot.date}T${startStr}:00`);
    const earlyWindow = new Date(startTime.getTime() - 30 * 60 * 1000); // 提前30分钟
    const lateWindow = new Date(startTime.getTime() + 30 * 60 * 1000);   // 延迟30分钟

    if (now < earlyWindow) {
      const earliestTime = startTime.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
      return res.status(400).json({ error: `尚未到入场时间，该场地最早可于 ${earliestTime} 入场` });
    }
    if (now > lateWindow) {
      return res.status(400).json({ error: '已超过入场时间窗口，无法核验入场' });
    }

    // 定位核验：学生本人核验时，浏览器定位需在场地配置的范围内（管理员代核验跳过）
    const venue = data.venues.find(v => v.id === reservation.venue_id);
    if (!isAdminOperator && venue && typeof venue.latitude === 'number' && typeof venue.longitude === 'number') {
      const { latitude, longitude } = req.body;
      if (typeof latitude !== 'number' || typeof longitude !== 'number') {
        return res.status(400).json({ error: '定位核验失败：无法获取您的位置，请允许浏览器定位权限后重试' });
      }
      const radius = typeof venue.checkin_radius === 'number' && venue.checkin_radius > 0 ? venue.checkin_radius : 200;
      const distance = getDistanceMeters(latitude, longitude, venue.latitude, venue.longitude);
      if (distance > radius) {
        return res.status(400).json({ error: `定位核验失败：您距「${venue.name}」约 ${Math.round(distance)} 米，超出核验范围（${radius} 米），请到达场馆后再核验` });
      }
    }

    // 执行核验
    const nowIso = now.toISOString();
    data.reservations[reservationIndex].checked_in_at = nowIso;

    const user = data.users.find(u => u.id === reservation.user_id);

    createNotification(
      data,
      reservation.user_id,
      NOTIFY.CHECKIN,
      '入场核验成功',
      `您在「${venue ? venue.name : '场地'}」${timeSlot.date} ${timeSlot.time_slot} 的预约已核验入场（${now.toLocaleTimeString('zh-CN', {hour: '2-digit', minute:'2-digit'})}）。请合理使用时间，超时将扣 1 分信誉分。`
    );

    // 同时给管理员发送通知
    const admins = data.users.filter(u => u.role === 'admin').map(u => u.id);
    admins.forEach(adminId => {
      createNotification(
        data,
        adminId,
        NOTIFY.CHECKIN,
        '学生入场核验',
        `${user ? user.name : '未知用户'} 已核验进入「${venue ? venue.name : '场地'}」（${timeSlot.date} ${timeSlot.time_slot}）`
      );
    });

    saveData(data);

    res.json({
      success: true,
      checked_in_at: nowIso,
      message: '入场核验成功'
    });
  } catch (error) {
    console.error('[入场核验] 异常:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// 学生/管理员：离场核验（检测超时并扣分；会话校验：身份以 token 为准）
app.post('/api/reservations/:id/checkout', (req, res) => {
  try {
    const data = loadData();
    const id = parseFloat(req.params.id);
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    const user_id = sessionUser.id;

    const reservationIndex = data.reservations.findIndex(r => r.id === id);
    if (reservationIndex === -1) {
      return res.status(404).json({ error: '预约不存在' });
    }

    const reservation = data.reservations[reservationIndex];

    // 权限检查（身份来自会话）
    if (reservation.user_id !== user_id && sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '无权限核验此预约' });
    }

    // 状态检查：必须已入场但未离场
    if (!reservation.checked_in_at) {
      return res.status(400).json({ error: '该预约尚未入场，无法离场核验' });
    }
    if (reservation.checked_out_at) {
      return res.status(400).json({ error: '该预约已离场，请勿重复核验' });
    }

    const timeSlot = data.timeSlots.find(ts => ts.id === reservation.time_slot_id);
    if (!timeSlot) {
      return res.status(400).json({ error: '预约时间段不存在' });
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const endStr = timeSlot.time_slot.split('-')[1];
    const endTime = new Date(`${timeSlot.date}T${endStr}:00`);

    // 获取场地和用户信息（供后续通知使用）
    const venue = data.venues.find(v => v.id === reservation.venue_id);
    const user = data.users.find(u => u.id === reservation.user_id);

    // 执行离场核验
    data.reservations[reservationIndex].checked_out_at = nowIso;

    let overtime = false;
    let overtimeMinutes = 0;
    let creditAfter = null;

    // 检测是否超时（超过预约结束时间）
    if (now > endTime) {
      overtime = true;
      overtimeMinutes = Math.floor((now - endTime) / 60000); // 分钟数

      // 应用超时扣分（仅一次超时扣一次分，无论超多久）
      if (ensureMonthlyCreditReset(data)) { /* 月度重置后再扣分 */ }

      if (user) {
        const before = typeof user.credit === 'number' ? user.credit : CREDIT_MAX;
        creditAfter = Math.max(0, before - CREDIT_OVERTIME_PENALTY);
        user.credit = creditAfter;
        updateUser(user.id, { credit: creditAfter });

        data.reservations[reservationIndex].overtime_penalty = true;
        data.reservations[reservationIndex].overtime_minutes = overtimeMinutes;

        createNotification(
          data,
          user.id,
          NOTIFY.OVERTIME_PENALTY,
          '超时使用扣分',
          `您在「${venue ? venue.name : '场地'}」${timeSlot.date} ${timeSlot.time_slot} 的预约超时使用（超时 ${overtimeMinutes} 分钟），扣除 ${CREDIT_OVERTIME_PENALTY} 分信誉分，当前 ${creditAfter} 分。` +
            (creditAfter < CREDIT_AUTO_APPROVE_LINE ? `信誉分低于 ${CREDIT_AUTO_APPROVE_LINE} 分，后续预约将被系统自动驳回。` : '')
        );
      }
    }

    createNotification(
      data,
      reservation.user_id,
      NOTIFY.CHECKOUT,
      '离场核验成功',
      `您在「${venue ? venue.name : '场地'}」${timeSlot.date} ${timeSlot.time_slot} 的预约已核验离场（${now.toLocaleTimeString('zh-CN', {hour: '2-digit', minute:'2-digit'})}）。${overtime ? `⚠️ 超时 ${overtimeMinutes} 分钟，扣除 ${CREDIT_OVERTIME_PENALTY} 分信誉分。` : '感谢您的准时使用！'}`
    );

    // 管理员通知
    const admins = data.users.filter(u => u.role === 'admin').map(u => u.id);
    admins.forEach(adminId => {
      createNotification(
        data,
        adminId,
        NOTIFY.CHECKOUT,
        '学生离场核验',
        `${user ? user.name : '未知用户'} 已离场「${venue ? venue.name : '场地'}」${timeSlot.date} ${timeSlot.time_slot}${overtime ? `（超时 ${overtimeMinutes} 分钟，已扣分）` : ''}`
      );
    });

    saveData(data);

    res.json({
      success: true,
      checked_out_at: nowIso,
      overtime,
      overtime_minutes: overtimeMinutes,
      credit: creditAfter,
      message: '离场核验成功' + (overtime ? `，超时 ${overtimeMinutes} 分钟，已扣除 ${CREDIT_OVERTIME_PENALTY} 分` : '')
    });
  } catch (error) {
    console.error('[离场核验] 异常:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// ============ 通知 API ============

// 获取我的通知（包含系统广播：user_id 为 null 的通知）
// 通知已读判定：点对点通知用 n.read；广播通知（user_id === null）按用户独立记录（n.read_by 数组）
// 修复：此前广播通知的 read 为全体共享，一人"全部已读"会把其他人的红点一并清掉
function notifReadFor(n, userId) {
  if (n.user_id !== null) return !!n.read;
  return Array.isArray(n.read_by) && n.read_by.includes(userId);
}
function markNotifRead(n, userId) {
  if (n.user_id !== null) { n.read = true; return; }
  if (!Array.isArray(n.read_by)) n.read_by = [];
  if (!n.read_by.includes(userId)) n.read_by.push(userId);
}

app.get('/api/notifications', (req, res) => {
  try {
    const data = loadData();
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    const userId = sessionUser.id;

    const list = data.notifications
      .filter(n => n.user_id == userId || n.user_id === null)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .map(n => ({ ...n, read: notifReadFor(n, userId) }));

    res.json({ success: true, notifications: list });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 获取未读通知数量（用于铃铛红点）
app.get('/api/notifications/unread-count', (req, res) => {
  try {
    const data = loadData();
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    const userId = sessionUser.id;

    const count = data.notifications.filter(n =>
      (n.user_id == userId || n.user_id === null) && !notifReadFor(n, userId)
    ).length;

    res.json({ success: true, count });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 通知长轮询（实时推送替代 15 秒轮询；仍用 Authorization 头，不走 query token）
// 首次不带 since 立即返回当前时间；带 since 时挂起最多 20 秒，有新通知立刻返回 changed=true
app.get('/api/notifications/poll', async (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    const userId = sessionUser.id;
    const sinceRaw = req.query.since;
    const serverTime = () => new Date().toISOString();
    if (!sinceRaw) return res.json({ success: true, changed: true, server_time: serverTime() });
    const sinceMs = Date.parse(sinceRaw);
    const hasNew = () => {
      const d = loadData();
      return d.notifications.some(n =>
        (n.user_id == userId || n.user_id === null) &&
        new Date(n.created_at).getTime() > sinceMs
      );
    };
    if (Number.isNaN(sinceMs) || hasNew()) {
      return res.json({ success: true, changed: true, server_time: serverTime() });
    }
    let done = false;
    let timer = null;
    const onNew = () => { if (!done && hasNew()) finish(true); };
    const finish = (changed) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      notifyEvents.removeListener('new', onNew);
      if (!res.writableEnded) res.json({ success: true, changed, server_time: serverTime() });
    };
    notifyEvents.on('new', onNew);
    timer = setTimeout(() => finish(hasNew()), 20000);
    req.on('close', () => {
      done = true;
      if (timer) clearTimeout(timer);
      notifyEvents.removeListener('new', onNew);
    });
  } catch (error) {
    if (!res.writableEnded) res.status(500).json({ error: error.message });
  }
});

// 标记单条通知为已读
app.post('/api/notifications/:id/read', (req, res) => {
  try {
    const data = loadData();
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    const notif = data.notifications.find(n => n.id == req.params.id);
    if (!notif) {
      return res.status(404).json({ error: '通知不存在' });
    }
    if (notif.user_id !== null && notif.user_id != sessionUser.id) {
      return res.status(403).json({ error: '无权限操作此通知' });
    }
    markNotifRead(notif, sessionUser.id);
    saveData(data);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 将某用户的全部通知标记为已读
app.post('/api/notifications/read-all', (req, res) => {
  try {
    const data = loadData();
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    const user_id = sessionUser.id;

    data.notifications.forEach(n => {
      if (n.user_id == user_id || n.user_id === null) markNotifRead(n, user_id);
    });
    saveData(data);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 手动触发「即将开始」提醒检查（便于演示，minutes 为提前提醒分钟数）
app.post('/api/notifications/check-upcoming', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    if (sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可执行此操作' });
    }
    const body = req.body || {};
    const minutes = Number(body.minutes) || 60;
    const created = checkUpcomingReservations(minutes);
    res.json({ success: true, created });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 管理员：导出入学报到名单 CSV
app.get('/api/admin/students/export', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    if (sessionUser.role !== 'admin') return res.status(403).json({ error: '仅管理员可执行此操作' });
    const rows = [['学号']];
    rosterList().forEach(sid => rows.push([sid]));
    sendCsv(res, rows, `入学名单_${localDateStr()}.csv`);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============ 数据备份查看与恢复（管理员） ============
const BACKUP_DIR_PATH = path.join(__dirname, 'backups');
const DATA_BACKUP_RE = /^data\.json\.\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/;
const DB_BACKUP_RE = /^app\.db\.\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/;

app.get('/api/admin/backups', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    if (sessionUser.role !== 'admin') return res.status(403).json({ error: '仅管理员可执行此操作' });
    const list = fs.existsSync(BACKUP_DIR_PATH) ? fs.readdirSync(BACKUP_DIR_PATH) : [];
    const backups = list
      .map(name => {
        const type = DATA_BACKUP_RE.test(name) ? 'data' : DB_BACKUP_RE.test(name) ? 'db' : null;
        if (!type) return null;
        const st = fs.statSync(path.join(BACKUP_DIR_PATH, name));
        return { name, type, size: st.size, mtime: st.mtime.toISOString(), restorable: type === 'data' };
      })
      .filter(Boolean)
      .sort((a, b) => b.name.localeCompare(a.name));
    res.json({ success: true, backups });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/admin/backups/restore', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    if (sessionUser.role !== 'admin') return res.status(403).json({ error: '仅管理员可执行此操作' });
    const file = String((req.body && req.body.file) || '');
    if (DB_BACKUP_RE.test(file)) {
      return res.status(400).json({ error: 'app.db 正在被服务占用，无法在线恢复；请停止服务后手动用备份文件覆盖 app.db 再启动' });
    }
    if (!DATA_BACKUP_RE.test(file)) return res.status(400).json({ error: '备份文件名无效' });
    const src = path.join(BACKUP_DIR_PATH, file);
    if (!fs.existsSync(src)) return res.status(404).json({ error: '备份文件不存在' });
    // 恢复前先存一份当前数据的快照，避免恢复错版本无法回退
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    try {
      if (fs.existsSync(DATA_FILE)) {
        fs.copyFileSync(DATA_FILE, path.join(BACKUP_DIR_PATH, `data.json.pre-restore-${stamp}`));
      }
    } catch (e) { console.error('[备份恢复] 预快照失败:', e.message); }
    fs.copyFileSync(src, DATA_FILE);
    res.json({ success: true, message: `已从 ${file} 恢复 data.json（恢复前的数据已保存为 pre-restore-${stamp}）` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============ 报表导出 API ============

// CSV 单元格转义（处理逗号、引号、换行）
function csvCell(value) {
  let str = value === undefined || value === null ? '' : String(value);
  // 防 CSV 公式注入（二轮报告 §二）：换行后的"新行首"同样会被 Excel 当公式执行，
  // 且全角 ＝＋、前导空白均为变体——含任何 [\r\n\v\f] 的字段统一压平并加前缀，宁枉勿纵
  const hasBreak = /[\r\n\v\f]/.test(str);
  const startsDangerous = /^[=\+\-@\t\uFF1D\uFF0B]/.test(str.trimStart());
  if (hasBreak) str = str.replace(/[\r\n\v\f]+/g, ' ');
  if (hasBreak || startsDangerous) str = "'" + str;
  return `"${str.replace(/"/g, '""')}"`;
}

// 发送 CSV 下载（带 UTF-8 BOM，保证 Excel 打开不乱码）
function sendCsv(res, rows, filename) {
  const csv = '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.send(csv);
}

// 导出：预约明细报表
app.get('/api/admin/export/reservations', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    if (sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可执行此操作' });
    }
    const data = loadData();
    const { date: filterDateQ, venue_id: filterVenueQ, status: filterStatusQ } = req.query;
    const rows = [['预约ID', '预约人', '学号', '场地', '日期', '时间段', '状态', '是否到场', '信誉分', '备注', '创建时间']];

    let exportList = data.reservations.slice();
    if (filterDateQ) exportList = exportList.filter(r => {
      const ts = data.timeSlots.find(t => t.id === r.time_slot_id);
      return ts && ts.date === filterDateQ;
    });
    if (filterVenueQ) exportList = exportList.filter(r => r.venue_id == filterVenueQ);
    if (filterStatusQ) exportList = exportList.filter(r => r.status === filterStatusQ);

    exportList
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .forEach(r => {
        const user = data.users.find(u => u.id === r.user_id);
        const venue = data.venues.find(v => v.id === r.venue_id);
        const ts = data.timeSlots.find(t => t.id === r.time_slot_id);
        rows.push([
          r.id,
          user ? user.name : '未知用户',
          user ? user.student_id || '-' : '-',
          venue ? venue.name : '未知场地',
          ts ? ts.date : '',
          ts ? ts.time_slot : '',
          ({
            pending: '审批中',
            approved: '已通过',
            rejected: '已驳回',
            confirmed: '已确认',
            cancelled: '已取消'
          })[r.status] || r.status,
          r.no_show ? '未到场' : (r.status === 'approved' || r.status === 'confirmed' ? '待核实' : '-'),
          user && typeof user.credit === 'number' ? user.credit : CREDIT_MAX,
          r.reject_reason ? `${r.remark || '-'}（驳回原因：${r.reject_reason}）` : (r.remark || '-'),
          new Date(r.created_at).toLocaleString('zh-CN')
        ]);
      });

    const filename = `预约明细_${filterDateQ || new Date().toISOString().split('T')[0]}.csv`;
    sendCsv(res, rows, filename);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 导出：统计汇总报表（总览 + 场地维度）
app.get('/api/admin/export/statistics', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    if (sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可执行此操作' });
    }
    const data = loadData();
    const today = localDateStr();
    const approved = data.reservations.filter(r => r.status === 'approved' || r.status === 'confirmed');
    const pending = data.reservations.filter(r => r.status === 'pending');
    const rows = [];

    rows.push(['========== 体育馆预约统计报表 ==========']);
    rows.push(['导出时间', new Date().toLocaleString('zh-CN')]);
    rows.push([]);
    rows.push(['---------- 总览指标 ----------']);
    rows.push(['指标', '数值']);
    rows.push(['总预约数（已通过）', approved.length]);
    rows.push(['今日预约数', approved.filter(r => {
      const ts = data.timeSlots.find(t => t.id === r.time_slot_id);
      return ts && ts.date === today;
    }).length]);
    rows.push(['待审批数', pending.length]);
    rows.push(['已取消数', data.reservations.filter(r => r.status === 'cancelled').length]);
    rows.push(['已驳回数', data.reservations.filter(r => r.status === 'rejected').length]);
    rows.push(['未到场核实数', data.reservations.filter(r => r.no_show).length]);
    rows.push(['注册用户数', data.users.length]);

    const students = data.users.filter(u => u.role === 'student');
    const avgCredit = students.length
      ? (students.reduce((s, u) => s + (typeof u.credit === 'number' ? u.credit : CREDIT_MAX), 0) / students.length).toFixed(1)
      : CREDIT_MAX;
    rows.push(['学生平均信誉分', avgCredit]);
    rows.push([`信誉分低于${CREDIT_AUTO_APPROVE_LINE}分人数`, students.filter(u => (typeof u.credit === 'number' ? u.credit : CREDIT_MAX) < CREDIT_AUTO_APPROVE_LINE).length]);
    rows.push([]);
    rows.push(['---------- 场地预约统计 ----------']);
    rows.push(['场地名称', '容量(人)', '预约次数']);

    data.venues.forEach(venue => {
      const venueReservations = approved.filter(r => {
        const ts = data.timeSlots.find(t => t.id === r.time_slot_id);
        return ts && ts.venue_id === venue.id;
      });
      rows.push([venue.name, venue.capacity, venueReservations.length]);
    });

    const filename = `统计报表_${today}.csv`;
    sendCsv(res, rows, filename);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 提供示例数据接口（用于演示；三方评审修复：需管理员会话，防止匿名播种弱口令账号）
app.get('/api/demo/init', (req, res) => {
  try {
    const sessionUser = getSessionUser(req);
    if (!sessionUser) {
      return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
    }
    if (sessionUser.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可执行此操作' });
    }
    const data = loadData();
    // 检查是否已有示例学生
    const existingStudents = data.users.filter(u => u.username.startsWith('student'));
    if (existingStudents.length >= 3) {
      return res.json({ success: true, message: '示例数据已存在' });
    }

    // 创建示例学生
    const students = [
      { username: 'student1', password: '123456', name: '张三', student_id: '2023001', phone: '13800138001' },
      { username: 'student2', password: '123456', name: '李四', student_id: '2023002', phone: '13800138002' },
      { username: 'student3', password: '123456', name: '王五', student_id: '2023003', phone: '13800138003' }
    ];

    students.forEach(s => {
      if (!data.users.find(u => u.username === s.username)) {
        insertUser({
          id: newId(),
          username: s.username,
          password: hashPassword(s.password),
          role: 'student',
          name: s.name,
          student_id: s.student_id,
          phone: s.phone,
          credit: CREDIT_MAX,
          credit_month: currentMonthKey(),
          created_at: new Date().toISOString()
        });
      }
    });

    res.json({ success: true, message: '示例数据已初始化' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 本机局域网 IPv4 地址列表（供其他设备访问）
function getLanAddresses() {
  const out = [];
  try {
    const os = require('os');
    for (const ifaces of Object.values(os.networkInterfaces())) {
      for (const it of ifaces || []) {
        if (it.family === 'IPv4' && !it.internal) out.push(it.address);
      }
    }
  } catch (e) { /* 忽略网卡枚举失败 */ }
  return out;
}


// ============ 预约记录自动清理（间隔可配置，服务内定时执行） ============
function runCleanupOnData(data, retentionDays) {
  const days = Math.min(3650, Math.max(1, parseInt(retentionDays, 10) || 30));
  const now = new Date();
  const cutoffStr = localDateStr(new Date(now.getTime() - days * 86400000));
  const slots = Array.isArray(data.timeSlots) ? data.timeSlots : [];
  const slotDate = new Map(slots.map(s => [s.id, s.date]));
  const isOld = id => { const d = slotDate.get(id); return d === undefined || d < cutoffStr; };
  const reservations = Array.isArray(data.reservations) ? data.reservations : [];
  const waitlist = Array.isArray(data.waitlist) ? data.waitlist : [];
  const notifications = Array.isArray(data.notifications) ? data.notifications : [];
  const keepRes = reservations.filter(r => !isOld(r.time_slot_id));
  const keepWait = waitlist.filter(w => !isOld(w.time_slot_id));
  const keepSlots = slots.filter(s => s.date >= cutoffStr);
  const keepNotif = notifications.filter(n => !n.created_at || String(n.created_at).slice(0, 10) >= cutoffStr);
  const removed = {
    reservations: reservations.length - keepRes.length,
    waitlist: waitlist.length - keepWait.length,
    timeSlots: slots.length - keepSlots.length,
    notifications: notifications.length - keepNotif.length
  };
  data.reservations = keepRes;
  data.waitlist = keepWait;
  data.timeSlots = keepSlots;
  data.notifications = keepNotif;
  return { time: now.toISOString(), cutoff: cutoffStr, days, removed };
}
function runScheduledCleanupIfDue() {
  try {
    const data = loadData();
    const cfg = normalizeCleanupConfig(data.cleanup_config);
    data.cleanup_config = cfg;
    if (!cfg.enabled) return;
    const last = cfg.last_run_at ? Date.parse(cfg.last_run_at) : 0;
    if (Date.now() - last < cfg.interval_hours * 3600000) return;
    const result = runCleanupOnData(data, cfg.retention_days);
    cfg.last_run_at = result.time;
    cfg.last_result = result;
    data.cleanup_config = cfg;
    saveData(data);
    console.log(`[自动清理] cutoff=${result.cutoff} 删除预约 ${result.removed.reservations} / 候补 ${result.removed.waitlist} / 时段 ${result.removed.timeSlots} / 通知 ${result.removed.notifications}`);
  } catch (e) {
    console.error('[自动清理] 执行失败：', e.message);
  }
}
setInterval(runScheduledCleanupIfDue, 60000);
setTimeout(runScheduledCleanupIfDue, 5000);

app.get('/api/admin/cleanup', (req, res) => {
  const u = getSessionUser(req);
  if (!u) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
  if (u.role !== 'admin') return res.status(403).json({ error: '仅管理员可执行此操作' });
  const data = loadData();
  res.json({ success: true, config: normalizeCleanupConfig(data.cleanup_config) });
});

app.put('/api/admin/cleanup', (req, res) => {
  const u = getSessionUser(req);
  if (!u) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
  if (u.role !== 'admin') return res.status(403).json({ error: '仅管理员可执行此操作' });
  const b = req.body || {};
  const ih = parseInt(b.interval_hours, 10);
  const rd = parseInt(b.retention_days, 10);
  if (!Number.isFinite(ih) || ih < 1 || ih > 24 * 365) return res.status(400).json({ error: '清理间隔需在 1~8760 小时（1~365 天）之间' });
  if (!Number.isFinite(rd) || rd < 1 || rd > 3650) return res.status(400).json({ error: '保留天数需在 1~3650 天之间' });
  const data = loadData();
  const cfg = normalizeCleanupConfig(data.cleanup_config);
  cfg.enabled = b.enabled !== false;
  cfg.interval_hours = ih;
  cfg.retention_days = rd;
  data.cleanup_config = cfg;
  saveData(data);
  res.json({ success: true, message: '自动清理设置已保存', config: cfg });
});

app.post('/api/admin/cleanup/run', (req, res) => {
  const u = getSessionUser(req);
  if (!u) return res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
  if (u.role !== 'admin') return res.status(403).json({ error: '仅管理员可执行此操作' });
  const data = loadData();
  const cfg = normalizeCleanupConfig(data.cleanup_config);
  const rd = (req.body && req.body.retention_days) || cfg.retention_days;
  const result = runCleanupOnData(data, rd);
  cfg.last_run_at = result.time;
  cfg.last_result = result;
  data.cleanup_config = cfg;
  saveData(data);
  res.json({ success: true, message: '已清理', result });
});

// 统一错误中间件：不向客户端泄漏堆栈、绝对路径与依赖结构
app.use((err, req, res, next) => {
  console.error('[服务器错误]', err.message);
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: '请求体过大' });
  }
  if (err.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return res.status(400).json({ error: '请求体 JSON 格式错误' });
  }
  res.status(err.status || 500).json({ error: '服务器内部错误' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n================================`);
  console.log(`VC11 体育馆预约系统`);
  console.log(`本机访问：http://localhost:${PORT}`);
  const lans = getLanAddresses();
  if (lans.length) {
    lans.forEach(ip => console.log(`局域网访问：http://${ip}:${PORT}（同一 Wi-Fi 下的手机/其他电脑可用）`));
  } else {
    console.log('未检测到局域网网卡，仅本机可访问');
  }
  console.log(`数据文件：${DATA_FILE}`);
  console.log(`数据库（用户/会话/名单）：${DB_FILE}`);
  console.log(`================================\n`);
});
