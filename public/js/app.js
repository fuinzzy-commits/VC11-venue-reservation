const { createApp, ref, reactive, onMounted, computed, nextTick } = Vue;

createApp({
  setup() {
    // ============ 状态管理 ============
    const currentUser = ref(null);
    const loading = ref(false);
    const error = ref('');
    const lanAddresses = ref([]);

    // 登录/注册
    const loginMode = ref(true);
    const loginForm = reactive({ username: '', password: '' });
    const registerForm = reactive({ username: '', password: '', name: '', student_id: '', phone: '' });

    // 场地数据
    const venues = ref([]);
    // 场地定位核验配置（管理员编辑用）
    const venueSettings = ref([]);

    // 学生面板
    const studentTab = ref('reserve');
    const filterDate = ref(new Date().toISOString().split('T')[0]);
    const filterVenue = ref('');
    const availableSlots = ref([]);
    const myReservations = ref([]);

    // 日历视图（场地 × 时段网格）
    const showCalendar = ref(false);
    const calendarSlots = ref([]);

    // 候补队列
    const myWaitlist = ref([]);
    const waitlistedSlotIds = computed(() =>
      myWaitlist.value.filter(w => w.status === 'waiting').map(w => w.time_slot_id)
    );

    // 自然语言预约助手
    const assistantText = ref('');
    const assistantReply = ref('');
    const assistantCandidates = ref([]);
    const assistantLoading = ref(false);

    // 个人中心统计
    const myStats = ref(null);

    // 改期弹窗
    const showReschedule = ref(false);
    const rescheduleTarget = ref(null);
    const rescheduleForm = reactive({ date: '', venue_id: '', time_slot: '' });
    const rescheduleSlots = ref([]);
    const rescheduleLoading = ref(false);

    // 管理员：备份列表 / 导出筛选
    const backupList = ref([]);
    const cleanupConfig = ref({ enabled: true, interval_hours: 168, retention_days: 30, last_run_at: null, last_result: null });
    const cleanupForm = ref({ enabled: true, interval_value: 7, interval_unit: 'day', retention_days: 30 });
    const cleanupMsg = ref('');
    const exportDate = ref('');

    // 信誉分
    const creditMax = ref(10);
    const creditLine = ref(6);
    const creditPenalty = ref(2);      // 未到场扣分
    const creditOvertime = ref(1);     // 超时使用扣分
    const cancelDeadline = ref(60);     // 开场前多少分钟禁退
    const studentCredit = ref(10);

    // 预约弹窗
    const showModal = ref(false);
    const selectedSlot = ref({});
    const reserveForm = reactive({ remark: '' });

    // 管理员面板
    const showAllReservations = ref(false);
    const allReservations = ref([]);
    const adminKeyword = ref('');
    const adminPage = ref(1);
    const adminPageSize = ref(15);
    const adminExpandedId = ref(null);
    const statistics = reactive({
      totalReservations: 0,
      todayReservations: 0,
      pendingReservations: 0,
      noShowReservations: 0,
      overtimeReservations: 0,
      avgCredit: 0,
      lowCreditCount: 0,
      creditLine: 6,
      creditMax: 10,
      creditPenalty: 2,
      venueStats: []
    });

    // 入学名单管理（管理员）
    const rosterTotal = ref(0);
    const rosterSingle = ref('');
    const rosterBatch = ref('');
    const rosterResult = ref('');
    const rosterLoading = ref(false);

    // 通知中心
    const notifications = ref([]);
    const unreadCount = ref(0);
    const showNotifications = ref(false);
    let pollingTimer = null; // 未读数轮询定时器

    // ============ 工具函数 ============
    const today = computed(() => {
      const d = new Date();
      return d.toISOString().split('T')[0];
    });

    const getStatusText = (status) => {
      const statusMap = {
        'pending': '审批中',
        'approved': '已通过',
        'rejected': '已驳回',
        'confirmed': '已确认',
        'cancelled': '已取消'
      };
      return statusMap[status] || status;
    };

    const getStatusClass = (status) => {
      const classMap = {
        'pending': 'status-pending',
        'approved': 'status-approved',
        'rejected': 'status-rejected',
        'confirmed': 'status-confirmed',
        'cancelled': 'status-cancelled'
      };
      return classMap[status] || '';
    };

    const getCheckInStatus = (r) => {
      if (!r.checked_in_at) {
        return { text: '未核验', class: 'checkin-pending' };
      }
      if (!r.checked_out_at) {
        return { text: '已入场', class: 'checkin-in' };
      }
      return { text: '已离场', class: 'checkin-out' };
    };

    // 管理员预约列表：搜索 / 分页 / 展开详情
    const filteredAdminReservations = computed(() => {
      const kw = adminKeyword.value.trim().toLowerCase();
      if (!kw) return allReservations.value;
      return allReservations.value.filter(r => [
        r.user_name, r.student_id, r.venue_name, r.date, r.time_slot,
        getStatusText(r.status), r.remark || ''
      ].join(' ').toLowerCase().includes(kw));
    });
    const adminTotalPages = computed(() => Math.max(1, Math.ceil(filteredAdminReservations.value.length / adminPageSize.value)));
    const pagedAdminReservations = computed(() => {
      const p = Math.min(Math.max(1, adminPage.value), adminTotalPages.value);
      const start = (p - 1) * adminPageSize.value;
      return filteredAdminReservations.value.slice(start, start + adminPageSize.value);
    });
    const resetAdminPage = () => { adminPage.value = 1; adminExpandedId.value = null; };
    const setAdminPage = (p) => { adminPage.value = Math.min(Math.max(1, p), adminTotalPages.value); };
    const toggleAdminDetail = (id) => { adminExpandedId.value = adminExpandedId.value === id ? null : id; };

    // ============ API 调用 ============
    // 会话标识存取（登录发放 token，关键请求携带）
    const getToken = () => localStorage.getItem('session_token') || '';
    const authHeaders = () => ({ Authorization: `Bearer ${getToken()}` });

    const api = {
      async login(data) {
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
        return res.json();
      },

      async register(data) {
        const res = await fetch('/api/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
        return res.json();
      },

      async getVenues() {
        const res = await fetch('/api/venues');
        return res.json();
      },

      async getTimeSlots(params) {
        const query = new URLSearchParams(params).toString();
        const res = await fetch(`/api/time-slots?${query}`);
        return res.json();
      },

      async createReservation(data) {
        const res = await fetch('/api/reservations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(data)
        });
        return res.json();
      },

      async cancelReservation(id, userId) {
        const res = await fetch(`/api/reservations/${id}/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ user_id: userId })
        });
        return res.json();
      },

      async getMyReservations(userId) {
        const res = await fetch(`/api/reservations/my?user_id=${userId}`, { headers: authHeaders() });
        return res.json();
      },

      async getAllReservations(date) {
        const query = date ? `?date=${date}` : '';
        const res = await fetch(`/api/admin/reservations${query}`, { headers: authHeaders() });
        return res.json();
      },

      async getStatistics() {
        const res = await fetch('/api/admin/statistics', { headers: authHeaders() });
        return res.json();
      },

      async getStudents() {
        const res = await fetch('/api/admin/students', { headers: authHeaders() });
        return res.json();
      },

      async addStudent(studentId) {
        const res = await fetch('/api/admin/students', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ student_id: studentId })
        });
        return res.json();
      },

      async adminCancelReservation(id) {
        const res = await fetch(`/api/admin/reservations/${id}/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({})
        });
        return res.json();
      },

      async approveReservation(id) {
        const res = await fetch(`/api/admin/reservations/${id}/approve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({})
        });
        return res.json();
      },

      async rejectReservation(id, reason) {
        const res = await fetch(`/api/admin/reservations/${id}/reject`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ reason })
        });
        return res.json();
      },

      async markNoShow(id) {
        const res = await fetch(`/api/admin/reservations/${id}/no-show`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({})
        });
        return res.json();
      },

      async checkInReservation(id, userId, latitude, longitude) {
        const res = await fetch(`/api/reservations/${id}/checkin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ user_id: userId, latitude, longitude })
        });
        return res.json();
      },

      async updateVenueLocation(venueId, payload) {
        const res = await fetch(`/api/venues/${venueId}/location`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(payload)
        });
        return res.json();
      },

      async getBaiduMapConfig() {
        const res = await fetch('/api/config/baidu-map');
        return res.json();
      },

      async checkOutReservation(id, userId) {
        const res = await fetch(`/api/reservations/${id}/checkout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ user_id: userId })
        });
        return res.json();
      },

      async initDemo() {
        const res = await fetch('/api/demo/init');
        return res.json();
      },

      async rescheduleReservation(id, payload) {
        const res = await fetch(`/api/reservations/${id}/reschedule`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(payload)
        });
        return res.json();
      },

      async updateVenueStatus(venueId, payload) {
        const res = await fetch(`/api/venues/${venueId}/status`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(payload)
        });
        return res.json();
      },

      async getMyStatistics() {
        const res = await fetch('/api/my/statistics', { headers: authHeaders() });
        return res.json();
      },

      async getBackups() {
        const res = await fetch('/api/admin/backups', { headers: authHeaders() });
        return res.json();
      },

      async restoreBackup(file) {
        const res = await fetch('/api/admin/backups/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ file })
        });
        return res.json();
      },

      async getCleanupConfig() {
        const res = await fetch('/api/admin/cleanup', { headers: authHeaders() });
        return res.json();
      },

      async saveCleanupConfig(payload) {
        const res = await fetch('/api/admin/cleanup', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(payload)
        });
        return res.json();
      },

      async runCleanupNow(payload) {
        const res = await fetch('/api/admin/cleanup/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(payload || {})
        });
        return res.json();
      },

      async pollNotifications(since) {
        const query = since ? `?since=${encodeURIComponent(since)}` : '';
        const res = await fetch(`/api/notifications/poll${query}`, { headers: authHeaders() });
        return res.json();
      },

      async joinWaitlist(slotId) {
        const res = await fetch(`/api/time-slots/${slotId}/waitlist`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({})
        });
        return res.json();
      },

      async cancelWaitlist(id) {
        const res = await fetch(`/api/waitlist/${id}/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({})
        });
        return res.json();
      },

      async getMyWaitlist() {
        const res = await fetch('/api/waitlist/my', { headers: authHeaders() });
        return res.json();
      },

      async assistantParse(text) {
        const res = await fetch('/api/assistant/parse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ text })
        });
        return res.json();
      },

      async logoutAllDevices() {
        const res = await fetch("/api/logout-all", {
          method: "POST",
          headers: { 'Authorization': 'Bearer ' + getToken() }
        });
        return res.json();
      },
      async logout() {
        const res = await fetch('/api/logout', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + getToken() }
        });
        return res.json();
      },

      // ===== 通知相关 =====
      async getNotifications(userId) {
        const res = await fetch(`/api/notifications?user_id=${userId}`, { headers: authHeaders() });
        return res.json();
      },

      async getUnreadCount(userId) {
        const res = await fetch(`/api/notifications/unread-count?user_id=${userId}`, { headers: authHeaders() });
        return res.json();
      },

      async markNotificationRead(id) {
        const res = await fetch(`/api/notifications/${id}/read`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({})
        });
        return res.json();
      },

      async markAllRead(userId) {
        const res = await fetch('/api/notifications/read-all', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ user_id: userId })
        });
        return res.json();
      },

      async checkUpcoming(minutes) {
        const res = await fetch('/api/notifications/check-upcoming', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ minutes })
        });
        return res.json();
      }
    };

    // ============ 业务逻辑 ============

    // 登录
    const handleLogin = async () => {
      loading.value = true;
      error.value = '';

      try {
        const result = await api.login(loginForm);
        if (result.success) {
          currentUser.value = result.user;
          if (result.user.role === 'student' && typeof result.user.credit === 'number') {
            studentCredit.value = result.user.credit;
          }
          localStorage.setItem('session_token', result.token);
          localStorage.setItem('user', JSON.stringify(result.user));
          await loadDataAfterLogin();
        } else {
          error.value = result.error || '登录失败';
        }
      } catch (e) {
        error.value = '网络错误，请重试';
      } finally {
        loading.value = false;
      }
    };

    // 注册
    const handleRegister = async () => {
      loading.value = true;
      error.value = '';

      // 格式预校验：学号 12 位数字，手机号 11 位大陆手机号（可选）
      const sid = String(registerForm.student_id || '').trim();
      const ph = String(registerForm.phone || '').trim();
      if (registerForm.username !== 'admin') {
        if (!/^\d{12}$/.test(sid)) {
          error.value = '学号格式不正确（应为 12 位数字）';
          loading.value = false;
          return;
        }
      }
      if (ph && !/^1[3-9]\d{9}$/.test(ph)) {
          error.value = '手机号格式不正确（应为 11 位大陆手机号，如 13812345678）';
          loading.value = false;
          return;
      }

      try {
        const result = await api.register(registerForm);
        if (result.success) {
          currentUser.value = result.user;
          if (result.token) localStorage.setItem('session_token', result.token);
          if (result.user.role === 'student' && typeof result.user.credit === 'number') {
            studentCredit.value = result.user.credit;
          }
          localStorage.setItem('user', JSON.stringify(result.user));
          await loadDataAfterLogin();
        } else {
          error.value = result.error || '注册失败';
        }
      } catch (e) {
        error.value = '网络错误，请重试';
      } finally {
        loading.value = false;
      }
    };

    // 退出
    // 下线所有设备（二轮报告）：撤销该账号名下全部会话
    const logoutAllDevices = async () => {
      if (!confirm('确认下线该账号的所有设备？当前设备也会同时退出。')) return;
      try {
        const result = await api.logoutAllDevices();
        alert(result.message || '已下线全部设备');
        await handleLogout();
      } catch (e) {
        alert('操作失败：' + (e.message || '网络错误'));
      }
    };

    const handleLogout = async () => {
      // 服务端登出（实验六）：撤销当前 token，失败不阻断本地清理
      try {
        await api.logout();
      } catch (e) {
        console.warn('[登出] 服务端撤销失败:', e.message);
      }
      // 停止通知长轮询
      stopNotificationPolling();
      currentUser.value = null;
      localStorage.removeItem('user');
      localStorage.removeItem('session_token');
      studentTab.value = 'reserve';
      showAllReservations.value = false;
      showNotifications.value = false;
      notifications.value = [];
      unreadCount.value = 0;
      studentCredit.value = 10;
    };

    // 游客模式：无需登录，只读浏览场地与可预约时段
    const enterGuestMode = async () => {
      currentUser.value = { id: null, username: 'guest', name: '游客', role: 'guest' };
      localStorage.setItem('user', JSON.stringify(currentUser.value));
      error.value = '';
      await loadDataAfterLogin();
    };

    // 登录后加载数据
    const loadDataAfterLogin = async () => {
      await api.getVenues().then(res => {
        if (res.success) venues.value = res.venues;
      });
      initVenueSettings();

      // 管理员：加载入学名单总数
      if (currentUser.value.role === 'admin') await loadRoster();

      // 游客模式：只读浏览场地与时段，不加载通知与个人数据
      if (currentUser.value.role === 'guest') {
        await loadTimeSlots();
        return;
      }

      // 加载通知，并启动长轮询（服务端 /api/notifications/poll 最长挂起 20 秒，有新通知立即返回）
      await loadNotifications();
      await startNotificationPolling();

      if (currentUser.value.role === 'student') {
        showAllReservations.value = false;
        await loadMyReservations();
        await loadMyWaitlist();
        await loadTimeSlots();
      } else {
        // 管理员登录后直接展开待审批列表，无需再点一次
        showAllReservations.value = true;
        await refreshData();
        await loadCleanupConfig();
      }
    };

    // 学生：加载时间段
    const loadTimeSlots = async () => {
      if (!currentUser.value) return;

      const params = {
        date: filterDate.value
      };
      if (filterVenue.value) params.venue_id = filterVenue.value;

      const result = await api.getTimeSlots(params);
      if (result.success) {
        availableSlots.value = result.slots;
      }
      // 日历视图需要该日期全部场地时段（忽略场地筛选）
      const calResult = await api.getTimeSlots({ date: filterDate.value });
      if (calResult.success) calendarSlots.value = calResult.slots;
    };

    // 日历视图：列 = 当天存在的时段，行 = 场地
    const calendarTimeCols = computed(() => {
      const set = new Set(calendarSlots.value.map(s => s.time_slot));
      return [...set].sort();
    });
    const calendarRows = computed(() => {
      const map = new Map();
      calendarSlots.value.forEach(s => {
        if (!map.has(s.venue_name)) map.set(s.venue_name, { venue_name: s.venue_name, venue_id: s.venue_id, cells: {} });
        map.get(s.venue_name).cells[s.time_slot] = s;
      });
      return [...map.values()].sort((a, b) => a.venue_id - b.venue_id);
    });
    const calendarCell = (row, timeLabel) => row.cells[timeLabel] || null;
    const calendarCellClass = (cell) => {
      if (!cell) return 'cal-empty';
      const ratio = cell.capacity > 0 ? cell.available / cell.capacity : 0;
      if (cell.available <= 0) return 'cal-full';
      if (ratio <= 0.34) return 'cal-tight';
      return 'cal-open';
    };
    const calendarCellClick = (cell) => {
      if (!cell || currentUser.value.role === 'guest' || cell.available <= 0) return;
      openReserveModal(cell);
    };

    // 学生：切换标签页（切换时拉取最新数据，保证审批状态及时回流）
    const switchStudentTab = async (tab) => {
      studentTab.value = tab;
      if (!currentUser.value) return;
      if (tab === 'my') {
        await loadMyReservations();
        await loadMyWaitlist();
      } else if (tab === 'stats') {
        await loadMyStats();
      } else if (tab === 'reserve') {
        await loadTimeSlots();
      }
    };

    // 学生：加载我的预约
    const loadMyReservations = async () => {
      if (!currentUser.value) return;
      const result = await api.getMyReservations(currentUser.value.id);
      if (result.success) {
        myReservations.value = result.reservations;
        if (typeof result.credit === 'number') studentCredit.value = result.credit;
        if (typeof result.credit_max === 'number') creditMax.value = result.credit_max;
        if (typeof result.credit_line === 'number') creditLine.value = result.credit_line;
        if (typeof result.credit_penalty === 'number') creditPenalty.value = result.credit_penalty;
      }
    };

    // 学生：加载我的候补
    const loadMyWaitlist = async () => {
      if (!currentUser.value || currentUser.value.role !== 'student') return;
      const res = await api.getMyWaitlist();
      if (res.success) myWaitlist.value = res.waitlist;
    };

    // 学生：个人中心统计
    const loadMyStats = async () => {
      if (!currentUser.value || currentUser.value.role !== 'student') return;
      const res = await api.getMyStatistics();
      if (res.success) {
        myStats.value = res.statistics;
        if (typeof res.statistics.credit === 'number') studentCredit.value = res.statistics.credit;
      }
    };

    // 学生：打开改期弹窗
    const openRescheduleModal = async (r) => {
      rescheduleTarget.value = r;
      const d = new Date(); d.setDate(d.getDate() + 1);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      rescheduleForm.date = iso;
      rescheduleForm.venue_id = '';
      rescheduleForm.time_slot = '';
      rescheduleSlots.value = [];
      showReschedule.value = true;
      await loadRescheduleSlots();
    };

    const loadRescheduleSlots = async () => {
      rescheduleLoading.value = true;
      try {
        const params = { date: rescheduleForm.date };
        if (rescheduleForm.venue_id) params.venue_id = rescheduleForm.venue_id;
        const res = await api.getTimeSlots(params);
        if (res.success) rescheduleSlots.value = res.slots;
      } finally {
        rescheduleLoading.value = false;
      }
    };

    const confirmReschedule = async () => {
      if (!rescheduleTarget.value) return;
      const picked = rescheduleSlots.value.find(x => x.date === rescheduleForm.date && x.time_slot === rescheduleForm.time_slot && (!rescheduleForm.venue_id || String(x.venue_id) === String(rescheduleForm.venue_id)));
      if (!picked) { alert('请选择目标时段'); return; }
      if (picked.available <= 0) { alert('该时段已满，请选择其他时段'); return; }
      const res = await api.rescheduleReservation(rescheduleTarget.value.id, {
        venue_id: picked.venue_id, date: picked.date, time_slot: picked.time_slot
      });
      if (res.success) {
        alert(res.message || '改期成功');
        showReschedule.value = false;
        await loadMyReservations();
        await loadTimeSlots();
        await loadNotifications();
      } else {
        alert('改期失败：' + res.error);
      }
    };

    // 学生：加入候补队列
    const joinWaitlist = async (slot) => {
      const res = await api.joinWaitlist(slot.id);
      if (res.success) {
        alert(res.message || '已加入候补队列');
        await loadTimeSlots();
        await loadMyWaitlist();
        await loadNotifications();
      } else {
        alert('加入候补失败：' + res.error);
      }
    };

    // 学生：退出候补队列
    const leaveWaitlist = async (w) => {
      if (!confirm('确定要退出该时间段的候补队列吗？')) return;
      const res = await api.cancelWaitlist(w.id);
      if (res.success) {
        alert('已退出候补队列');
        await loadMyWaitlist();
        await loadTimeSlots();
      } else {
        alert('取消失败：' + res.error);
      }
    };

    // 学生：自然语言预约解析
    const runAssistant = async () => {
      const text = (assistantText.value || '').trim();
      if (!text) { assistantReply.value = '请先输入一句话，例如「明天晚上7点羽毛球」'; return; }
      assistantLoading.value = true;
      try {
        const res = await api.assistantParse(text);
        if (res.success) {
          assistantReply.value = res.reply || '';
          assistantCandidates.value = (res.parsed && res.parsed.candidates) || [];
        } else {
          assistantReply.value = res.error || '解析失败';
          assistantCandidates.value = [];
        }
      } catch (e) {
        assistantReply.value = '网络错误，请重试';
        assistantCandidates.value = [];
      } finally {
        assistantLoading.value = false;
      }
    };

    const reserveCandidate = (c) => {
      if (!c || c.available <= 0) return;
      openReserveModal(c);
    };

    // 学生：打开预约弹窗
    const openReserveModal = (slot) => {
      selectedSlot.value = slot;
      reserveForm.remark = '';
      showModal.value = true;
    };

    // 学生：确认预约
    const confirmReserve = async () => {
      if (!currentUser.value) return;

      loading.value = true;
      try {
        const result = await api.createReservation({
          user_id: currentUser.value.id,
          venue_id: selectedSlot.value.venue_id,
          date: selectedSlot.value.date,
          time_slot: selectedSlot.value.time_slot,
          remark: reserveForm.remark
        });

        if (result.success) {
          if (typeof result.credit === 'number') studentCredit.value = result.credit;

          if (result.auto_approved) {
            alert(`预约已自动通过！（当前信誉分 ${result.credit} 分）\n请准时到场，未到场核实将扣 ${creditPenalty.value} 分。`);
          } else if (result.pending_review) {
            alert(`预约已提交，等待管理员审批（当前信誉分 ${result.credit} 分）。\n可在「我的预约」查看审批状态。`);
          } else {
            alert(`预约申请已被自动驳回。\n当前信誉分 ${result.credit} 分，低于 ${creditLine.value} 分，暂不能预约。`);
          }

          showModal.value = false;
          await loadTimeSlots();
          await loadMyReservations();
          await loadNotifications();
          // 助手候选列表同步刷新剩余名额，无需再点一次「解析」
          if (assistantText.value && assistantText.value.trim()) await runAssistant();
        } else {
          alert('预约失败：' + result.error);
        }
      } catch (e) {
        alert('网络错误，请重试');
      } finally {
        loading.value = false;
      }
    };

    // 学生：取消预约（审批中为撤销申请）
    const cancelMyReservation = async (id) => {
      const target = myReservations.value.find(r => r.id === id);
      const isPending = target && target.status === 'pending';

      if (!confirm(isPending ? '确定要撤销该预约申请吗？' : '确定要取消此预约吗？')) return;

      const result = await api.cancelReservation(id, currentUser.value.id);
      if (result.success) {
        alert(isPending ? '申请已撤销' : '预约已取消');
        await loadMyReservations();
        await loadMyWaitlist();
        await loadTimeSlots();
        await loadNotifications();
      } else {
        alert('取消失败：' + result.error);
      }
    };

    // 获取浏览器 GPS 定位（Promise 封装，失败返回 null）
    const getPosition = () => new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        pos => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
      );
    });

    // 学生：入场核验（含 GPS 定位核验）
    const checkIn = async (id) => {
      if (!confirm('确定要核验入场吗？请确保您已到达场地。\n核验时将获取您的当前位置用于定位核验。')) return;

      const position = await getPosition();
      if (!position) {
        if (!confirm('无法获取定位信息。若该场馆已开启定位核验，未携带定位将无法通过。\n是否仍尝试核验？')) return;
      }

      const result = await api.checkInReservation(
        id,
        currentUser.value.id,
        position ? position.latitude : null,
        position ? position.longitude : null
      );
      if (result.success) {
        alert('入场核验成功！请合理使用时间，超时将扣 1 分信誉分。');
        await loadMyReservations();
        await loadNotifications();
      } else {
        alert('核验失败：' + result.error);
      }
    };

    // 学生：离场核验
    const checkOut = async (id) => {
      if (!confirm('确定要核验离场吗？')) return;
      try {
        const result = await api.checkOutReservation(id, currentUser.value.id);
        if (result.success) {
          let msg = '离场核验成功！';
          if (result.overtime) {
            // 修复（三方评审 A1）：原先引用了未定义的 CREDIT_OVERTIME_PENALTY 导致提示崩溃
            msg += `\n⚠️ 超时 ${result.overtime_minutes} 分钟，已扣除 ${creditOvertime.value} 分信誉分。`;
            if (result.credit !== undefined) {
              msg += `\n当前信誉分：${result.credit}`;
            }
          } else {
            msg += '\n感谢您的准时使用！';
          }
          alert(msg);
          await loadMyReservations();
          await loadNotifications();
        } else {
          alert('核验失败：' + result.error);
        }
      } catch (e) {
        alert('网络错误，离场核验失败：' + e.message);
      }
    };

    // 管理员：入场核验（代操作）
    const adminCheckIn = async (id) => {
      if (!confirm('确定要为此预约核验入场吗？')) return;

      const result = await api.checkInReservation(id, currentUser.value.id);
      if (result.success) {
        alert('已成功核验入场');
        await refreshData();
        await loadNotifications();
      } else {
        alert('核验失败：' + result.error);
      }
    };

    // 管理员：离场核验（代操作）
    const adminCheckOut = async (id) => {
      if (!confirm('确定要为此预约核验离场吗？')) return;

      const result = await api.checkOutReservation(id, currentUser.value.id);
      if (result.success) {
        let msg = '已成功核验离场';
        if (result.overtime) {
          msg += `\n⚠️ 超时 ${result.overtime_minutes} 分钟，已扣除 ${creditOvertime.value} 分信誉分。`;
        }
        alert(msg);
        await refreshData();
        await loadNotifications();
      } else {
        alert('核验失败：' + result.error);
      }
    };

    // 关闭弹窗
    const closeModal = () => {
      showModal.value = false;
      selectedSlot.value = {};
    };

    // 初始化场地定位配置表单（管理员）
    const initVenueSettings = () => {
      venueSettings.value = venues.value.map(v => ({
        id: v.id,
        name: v.name,
        // 合并坐标（经度,纬度，与百度拾取坐标系统显示一致）
        coords: (v.latitude !== null && v.longitude !== null) ? `${v.longitude},${v.latitude}` : '',
        latitude: v.latitude ?? '',
        longitude: v.longitude ?? '',
        checkin_radius: v.checkin_radius ?? 200,
        maintenance: v.maintenance === true,
        maintenance_note: v.maintenance_note || ''
      }));
    };

    // 管理员：保存场地定位配置
    const saveVenueLocation = async (s) => {
      if (!s.coords || !s.coords.trim()) {
        alert('请填写坐标（经度,纬度），可点击「百度拾取坐标」在地图上点选自动导入');
        return;
      }
      const result = await api.updateVenueLocation(s.id, {
        user_id: currentUser.value.id,
        coords: s.coords,
        checkin_radius: s.checkin_radius
      });
      if (result.success) {
        alert(result.message || '保存成功');
        const res = await api.getVenues();
        if (res.success) {
          venues.value = res.venues;
          initVenueSettings();
        }
      } else {
        alert('保存失败：' + result.error);
      }
    };

    // ============ 百度地图拾取坐标 ============
    // 内嵌地图拾取：点击地图自动导入经纬度（BD-09 自动转 WGS-84），半径自动补到 300 米；
    // 未配置 BAIDU_MAP_AK 时降级为跳转百度拾取坐标系统网页
    const showMapPicker = ref(false);
    const pickerVenue = ref(null);
    const pickerStatus = ref('');
    let bmapInstance = null;
    let bmapMarker = null;

    const createBaiduMap = () => {
      const BMap = window.BMap;
      const el = document.getElementById('baidu-pick-map');
      if (!BMap || !el || !pickerVenue.value) return;

      const v = pickerVenue.value;
      const lat = parseFloat(v.latitude) || 22.712;
      const lng = parseFloat(v.longitude) || 114.345;
      bmapInstance = new BMap.Map(el);
      bmapInstance.centerAndZoom(new BMap.Point(lng, lat), 16);
      bmapInstance.enableScrollWheelZoom(true);

      bmapInstance.addEventListener('click', (e) => {
        const bdPoint = e.point;
        // BD-09 → WGS-84 转换（from: 3=BD09, to: 1=WGS84），与学生手机 GPS 坐标系对齐
        if (BMap.Convertor) {
          BMap.Convertor.translate(bdPoint, 3, 1, (res) => {
            applyPickedPoint(res.lng, res.lat, bdPoint);
          });
        } else {
          // 转换器不可用时直接存 BD-09，靠加大半径覆盖偏差
          applyPickedPoint(bdPoint.lng, bdPoint.lat, bdPoint, true);
        }
      });

      // 若已配置过坐标，放一个标记便于对照
      if (!Number.isNaN(lat) && v.latitude !== '') {
        setMapMarker(new BMap.Point(lng, lat));
      }
      pickerStatus.value = '请在地图上点击场馆位置';
    };

    const setMapMarker = (point) => {
      const BMap = window.BMap;
      if (!bmapInstance || !BMap) return;
      if (bmapMarker) bmapInstance.removeOverlay(bmapMarker);
      bmapMarker = new BMap.Marker(point);
      bmapInstance.addOverlay(bmapMarker);
      bmapInstance.panTo(point);
    };

    // 把拾取到的经纬度自动导入表单（合并写入 coords，"经度,纬度"）；半径不足 300 米自动补到 300
    const applyPickedPoint = (lng, lat, bdPoint, isBd09 = false) => {
      const v = pickerVenue.value;
      if (!v) return;
      const wLat = Number(lat.toFixed(6));
      const wLng = Number(lng.toFixed(6));
      v.latitude = wLat;
      v.longitude = wLng;
      v.coords = `${wLng},${wLat}`;
      if (!v.checkin_radius || v.checkin_radius < 300) v.checkin_radius = 300;
      if (bdPoint && window.BMap) setMapMarker(bdPoint);
      pickerStatus.value =
        `已自动导入坐标 ${v.coords}` +
        (isBd09 ? '（百度坐标，偏差已按 300 米半径覆盖）' : '（已转换为 GPS 坐标）');
    };

    const loadBaiduScript = (ak, cb) => {
      if (window.BMap) return cb();
      window.initBaiduMapCB = cb;
      const script = document.createElement('script');
      script.id = 'baidu-map-api';
      script.src = `https://api.map.baidu.com/api?v=3.0&ak=${ak}&callback=initBaiduMapCB`;
      document.body.appendChild(script);
    };

    const openBaiduPicker = async (venue) => {
      const cfg = await api.getBaiduMapConfig();
      if (!cfg.ak) {
        // 降级方案：跳转百度拾取坐标系统网页
        window.open('https://api.map.baidu.com/lbsapi/getpoint/index.html', '_blank');
        alert(
          `未配置百度地图密钥（BAIDU_MAP_AK），已打开拾取坐标网页，请手动复制：\n\n` +
          `1. 搜索或点击「${venue.name}」的位置；\n` +
          `2. 复制页面顶部坐标，第一个数填「经度」，第二个数填「纬度」；\n` +
          `3. 核验半径建议设为 300 米以上。\n\n` +
          `如在 .env 中配置 BAIDU_MAP_AK，可实现点击地图自动导入坐标。`
        );
        return;
      }

      pickerVenue.value = venue;
      pickerStatus.value = '地图加载中…';
      showMapPicker.value = true;
      await nextTick();
      loadBaiduScript(cfg.ak, () => createBaiduMap());
    };

    const closeMapPicker = () => {
      showMapPicker.value = false;
      pickerVenue.value = null;
    };

    // 管理员：切换场地维护状态
    const toggleMaintenance = async (s) => {
      const next = !s.maintenance;
      let note = s.maintenance_note || '';
      if (next) {
        note = prompt('维护说明（可选，例如：设备检修，明日恢复）：', note || '') ?? '';
      }
      const res = await api.updateVenueStatus(s.id, { maintenance: next, note });
      if (res.success) {
        s.maintenance = res.venue.maintenance;
        s.maintenance_note = res.venue.maintenance_note;
        alert(res.message || '已更新');
        const v = await api.getVenues();
        if (v.success) venues.value = v.venues;
      } else {
        alert('设置失败：' + res.error);
      }
    };

    // 管理员：备份列表与恢复
    const loadBackups = async () => {
      const res = await api.getBackups();
      if (res.success) backupList.value = res.backups;
    };

    const restoreBackup = async (b) => {
      if (!b.restorable) {
        alert('app.db 备份无法在线恢复，请停止服务后手动覆盖 app.db 再启动');
        return;
      }
      if (!confirm(`确认从备份 ${b.name} 恢复 data.json？当前数据会先自动留一份 pre-restore 快照。`)) return;
      const res = await api.restoreBackup(b.name);
      if (res.success) {
        alert(res.message || '恢复成功');
        await loadBackups();
        await refreshData();
      } else {
        alert('恢复失败：' + res.error);
      }
    };

    // 管理员：预约记录自动清理设置
    const loadCleanupConfig = async () => {
      try {
        const res = await api.getCleanupConfig();
        if (res.success && res.config) {
          cleanupConfig.value = res.config;
          const h = res.config.interval_hours || 168;
          const useDay = h % 24 === 0;
          cleanupForm.value = {
            enabled: res.config.enabled !== false,
            interval_value: useDay ? h / 24 : h,
            interval_unit: useDay ? 'day' : 'hour',
            retention_days: res.config.retention_days || 30
          };
        }
      } catch (e) { /* 忽略 */ }
    };

    const saveCleanupConfig = async () => {
      const f = cleanupForm.value;
      const val = Number(f.interval_value);
      if (!Number.isFinite(val) || val < 1) { alert('清理间隔必须是大于 0 的数字'); return; }
      const hours = Math.round(f.interval_unit === 'day' ? val * 24 : val);
      const rd = Number(f.retention_days);
      if (!Number.isFinite(rd) || rd < 1) { alert('保留天数必须是大于 0 的数字'); return; }
      const res = await api.saveCleanupConfig({ enabled: !!f.enabled, interval_hours: hours, retention_days: Math.round(rd) });
      if (res.success) {
        cleanupConfig.value = res.config;
        cleanupMsg.value = '已保存：' + (res.config.enabled ? `每 ${hours} 小时清理一次，删除 ${res.config.retention_days} 天前的记录` : '已关闭自动清理');
      } else {
        alert('保存失败：' + (res.error || '未知错误'));
      }
    };

    const runCleanupNow = async () => {
      if (!confirm('立即清理过期预约记录（按当前“保留天数”设置）？')) return;
      const res = await api.runCleanupNow({ retention_days: cleanupForm.value.retention_days });
      if (res.success) {
        const r = res.result.removed;
        cleanupMsg.value = `已清理：预约 ${r.reservations} 条 / 候补 ${r.waitlist} 条 / 时段 ${r.timeSlots} 个 / 通知 ${r.notifications} 条`;
        await loadCleanupConfig();
        await refreshData();
      } else {
        alert('清理失败：' + (res.error || '未知错误'));
      }
    };

    const cleanupNextText = computed(() => {
      const c = cleanupConfig.value;
      if (!c || !c.enabled) return '自动清理已关闭';
      if (!c.last_run_at) return '服务启动后即将执行首次清理';
      const next = new Date(Date.parse(c.last_run_at) + (c.interval_hours || 168) * 3600000);
      return next.toLocaleString('zh-CN', { hour12: false });
    });

    // 管理员：刷新数据（统计 + 预约列表，待审批排在最前）
    const refreshData = async () => {
      const statsResult = await api.getStatistics();
      if (statsResult.success) {
        Object.assign(statistics, statsResult.statistics);
      }

      const resResult = await api.getAllReservations();
      if (resResult.success) {
        const list = resResult.reservations.slice();
        const weight = (s) => ({ pending: 0, approved: 1, confirmed: 1, rejected: 2 }[s] ?? 3);
        list.sort((a, b) => {
          const diff = weight(a.status) - weight(b.status);
          if (diff !== 0) return diff;
          return new Date(b.created_at) - new Date(a.created_at);
        });
        allReservations.value = list;
      }
      const rosterRes = await api.getStudents();
      if (rosterRes.success) rosterTotal.value = rosterRes.total;
    };

    // 管理员：刷新入学名单总数
    const loadRoster = async () => {
      try {
        const res = await api.getStudents();
        if (res.success) rosterTotal.value = res.total;
      } catch (e) { console.warn('[名单] 加载失败:', e.message); }
    };

    // 管理员：单个添加学号
    const addSingleStudent = async () => {
      const sid = rosterSingle.value.trim();
      if (!/^\d{12}$/.test(sid)) {
        rosterResult.value = '学号须为 12 位数字';
        return;
      }
      rosterLoading.value = true;
      rosterResult.value = '';
      try {
        const res = await api.addStudent(sid);
        if (res.success) {
          rosterResult.value = res.message;
          rosterSingle.value = '';
          await loadRoster();
        } else {
          rosterResult.value = res.error || '添加失败';
        }
      } catch (e) {
        rosterResult.value = '网络错误，请重试';
      } finally {
        rosterLoading.value = false;
      }
    };

    // 管理员：批量导入学号（换行/逗号/空格/中文逗号分隔，逐条走现有添加接口，兼容重复与格式错误）
    const importRosterBatch = async () => {
      const ids = [...new Set(
        rosterBatch.value.split(/[\s,，;；、]+/).map(s => s.trim()).filter(Boolean)
      )];
      if (!ids.length) {
        rosterResult.value = '请先粘贴学号（支持换行、逗号、空格分隔）';
        return;
      }
      rosterLoading.value = true;
      let added = 0, dup = 0, invalid = 0;
      try {
        for (const sid of ids) {
          if (!/^\d{12}$/.test(sid)) { invalid++; continue; }
          const res = await api.addStudent(sid);
          if (res.success) added++;
          else if (/已在名单/.test(res.error || '')) dup++;
          else invalid++;
        }
        rosterResult.value = `导入完成：新增 ${added} 个，已存在 ${dup} 个，无效 ${invalid} 个`;
        rosterBatch.value = '';
        await loadRoster();
      } catch (e) {
        rosterResult.value = '网络错误，请重试';
      } finally {
        rosterLoading.value = false;
      }
    };

    // 管理员：展开/收起预约列表（展开时先拉取最新数据）
    const toggleAllReservations = async () => {
      if (showAllReservations.value) {
        showAllReservations.value = false;
        return;
      }
      showAllReservations.value = true;
      await refreshData();
    };

    // 管理员：取消预约
    const cancelReservation = async (id) => {
      if (!confirm('确定要取消此预约吗？')) return;

      const result = await api.adminCancelReservation(id);
      if (result.success) {
        alert('预约已取消');
        await refreshData();
      } else {
        alert('取消失败：' + result.error);
      }
    };

    // 管理员：通过审批
    const approveReservation = async (id) => {
      if (!confirm('确定要通过此预约审批吗？')) return;

      const result = await api.approveReservation(id);
      if (result.success) {
        alert('审批已通过');
        await refreshData();
      } else {
        alert('审批失败：' + result.error);
      }
    };

    // 管理员：驳回审批
    const rejectReservation = async (id) => {
      const reason = prompt('请输入驳回原因（可选）：');
      // 如果用户点击取消，prompt返回null
      if (reason === null) return;

      const result = await api.rejectReservation(id, reason);
      if (result.success) {
        alert('预约已驳回');
        await refreshData();
      } else {
        alert('驳回失败：' + result.error);
      }
    };

    // 管理员：核实未到场（扣信誉分）
    const markNoShow = async (id) => {
      if (!confirm(`确认该学生未到场？将扣除 ${creditPenalty.value} 分信誉分，该操作不可撤销。`)) return;

      const result = await api.markNoShow(id);
      if (result.success) {
        alert(result.message || '已核实未到场');
        await refreshData();
      } else {
        alert('核实失败：' + result.error);
      }
    };

    // ============ 通知中心 ============

    // 加载通知列表与未读数
    const loadNotifications = async () => {
      if (!currentUser.value) return;
      try {
        const nRes = await api.getNotifications(currentUser.value.id);
        if (nRes.success) notifications.value = nRes.notifications;
        const uRes = await api.getUnreadCount(currentUser.value.id);
        if (uRes.success) unreadCount.value = uRes.count;
      } catch (e) {
        console.error('加载通知失败', e);
      }
    };

    // 展开 / 收起通知面板
    const toggleNotifications = async () => {
      showNotifications.value = !showNotifications.value;
      if (showNotifications.value) await loadNotifications();
    };

    // 点击单条通知 → 标记已读
    const readNotification = async (n) => {
      if (!n.read) {
        await api.markNotificationRead(n.id);
        await loadNotifications();
      }
    };

    // 全部标记已读
    const readAllNotifications = async () => {
      await api.markAllRead(currentUser.value.id);
      await loadNotifications();
    };

    // 手动检查「即将开始」提醒（演示用，扫描未来 24 小时）
    const triggerUpcomingCheck = async () => {
      const res = await api.checkUpcoming(1440);
      await loadNotifications();
      alert(res.created > 0 ? `已生成 ${res.created} 条开场提醒！` : '当前没有即将开始的预约');
    };

    // 相对时间格式化
    const formatTime = (iso) => {
      const d = new Date(iso);
      const diff = (Date.now() - d.getTime()) / 1000;
      if (diff < 60) return '刚刚';
      if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
      if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
      return d.toLocaleString('zh-CN');
    };

    // 通知类型 → 图标
    const getNotificationIcon = (type) => {
      const icons = {
        reservation_created: '✅',
        pending_approval: '⏳',
        reservation_approved: '✅',
        reservation_rejected: '🚫',
        reservation_cancelled: '❌',
        upcoming: '⏰',
        system: '📢',
        waitlist_joined: '🕒',
        waitlist_promoted: '🎉'
      };
      return icons[type] || '🔔';
    };

    // ============ 报表导出 ============
    // 安全约定：token 仅通过 Authorization header 传递，禁止使用 query 参数

    const exportReservations = async () => {
      try {
        const query = exportDate.value ? `?date=${encodeURIComponent(exportDate.value)}` : '';
        const res = await fetch('/api/admin/export/reservations' + query, {
          headers: {
            'Authorization': 'Bearer ' + getToken()
          }
        });
        if (!res.ok) {
          const err = await res.json();
          alert('导出失败：' + (err.error || '未知错误'));
          return;
        }
        const csv = await res.text();
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `预约明细_${new Date().toISOString().split('T')[0]}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } catch (e) {
        alert('导出失败：' + e.message);
      }
    };

    const exportStatistics = async () => {
      try {
        const res = await fetch('/api/admin/export/statistics', {
          headers: {
            'Authorization': 'Bearer ' + getToken()
          }
        });
        if (!res.ok) {
          const err = await res.json();
          alert('导出失败：' + (err.error || '未知错误'));
          return;
        }
        const csv = await res.text();
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `统计汇总_${new Date().toISOString().split('T')[0]}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } catch (e) {
        alert('导出失败：' + e.message);
      }
    };

    // ============ 通知长轮询（实时推送） ============
    let pollSeq = 0;
    let pollTimer = null;

    const stopNotificationPolling = () => {
      pollSeq++;
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    };

    // 收到推送后的数据回流（原 15 秒轮询体）
    const refreshFromPoll = async () => {
      if (!currentUser.value) return;
      try {
        const res = await api.getUnreadCount(currentUser.value.id);
        if (res.success) unreadCount.value = res.count;
        await loadNotifications();
        if (currentUser.value.role === 'admin') {
          const statsRes = await api.getStatistics();
          if (statsRes.success) Object.assign(statistics, statsRes.statistics);
          if (showAllReservations.value) {
            const listRes = await api.getAllReservations();
            if (listRes.success) {
              const weight = (s) => ({ pending: 0, approved: 1, confirmed: 1, rejected: 2 }[s] ?? 3);
              allReservations.value = listRes.reservations.slice().sort((a, b) => {
                const diff = weight(a.status) - weight(b.status);
                return diff !== 0 ? diff : new Date(b.created_at) - new Date(a.created_at);
              });
            }
          }
        } else if (currentUser.value.role === 'student') {
          if (studentTab.value === 'my') {
            const myRes = await api.getMyReservations(currentUser.value.id);
            if (myRes.success) myReservations.value = myRes.reservations;
          } else if (studentTab.value === 'stats') {
            await loadMyStats();
          }
        }
      } catch (e) { console.warn('[通知推送] 刷新失败:', e.message); }
    };

    const startNotificationPolling = async () => {
      stopNotificationPolling();
      const mySeq = pollSeq;
      let since = new Date().toISOString();
      try {
        const u = await api.getUnreadCount(currentUser.value.id);
        if (u.success) unreadCount.value = u.count;
      } catch (e) { /* 忽略 */ }
      const tick = async () => {
        if (mySeq !== pollSeq || !currentUser.value) return;
        try {
          const r = await api.pollNotifications(since);
          if (mySeq !== pollSeq || !currentUser.value) return;
          if (r && r.success) {
            if (r.server_time) since = r.server_time;
            if (r.changed) await refreshFromPoll();
          }
        } catch (e) { /* 网络抖动，稍后重试 */ }
        if (mySeq !== pollSeq || !currentUser.value) return;
        pollTimer = setTimeout(tick, 500);
      };
      tick();
    };

    const exportRoster = async () => {
      try {
        const res = await fetch('/api/admin/students/export', {
          headers: { 'Authorization': 'Bearer ' + getToken() }
        });
        if (!res.ok) { const err = await res.json(); alert('导出失败：' + (err.error || '未知错误')); return; }
        const csv = await res.text();
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `入学名单_${new Date().toISOString().split('T')[0]}.csv`;
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } catch (e) { alert('导出失败：' + e.message); }
    };

    // ============ 生命周期 ============
    onMounted(async () => {
      // 移除首屏启动遮罩
      const splash = document.getElementById('boot-splash');
      if (splash) { splash.style.opacity = '0'; setTimeout(() => splash.remove(), 380); }
      // 局域网访问地址（异机访问提示，来自服务端 /api/health）
      fetch('/api/health').then(r => r.json()).then(j => { if (j && Array.isArray(j.lan_addresses)) lanAddresses.value = j.lan_addresses; }).catch(() => {});
      // PWA：注册 Service Worker（离线可打开静态资源）
      if ('serviceWorker' in navigator) {
        try { navigator.serviceWorker.register('/sw.js').catch(() => {}); } catch (e) { /* 忽略 */ }
      }
      // 检查是否已登录
      const savedUser = localStorage.getItem('user');
      if (savedUser) {
        try {
          currentUser.value = JSON.parse(savedUser);
          await loadDataAfterLogin();
        } catch (e) {
          localStorage.removeItem('user');
        }
      }

      // 三方评审修复：移除打开页面时自动调用 /api/demo/init（匿名播种弱口令账号）。
      // 演示数据由管理员登录后在浏览器地址栏访问 /api/demo/init?token=... 手动触发。
    });

    return {
      // 状态
      currentUser,
      loading,
      error,
      lanAddresses,

      // 登录注册
      loginMode,
      loginForm,
      registerForm,
      handleLogin,
      handleRegister,
      handleLogout,
      logoutAllDevices,
      enterGuestMode,

      // 场地
      venues,

      // 信誉分
      studentCredit,
      creditMax,
      creditLine,
      creditPenalty,
      creditOvertime,
      cancelDeadline,

      // 学生
      studentTab,
      switchStudentTab,
      filterDate,
      filterVenue,
      availableSlots,
      myReservations,
      showModal,
      selectedSlot,
      reserveForm,
      openReserveModal,
      confirmReserve,
      closeModal,
      cancelMyReservation,
      checkIn,
      checkOut,
      loadTimeSlots,
      showCalendar,
      calendarTimeCols,
      calendarRows,
      calendarCell,
      calendarCellClass,
      calendarCellClick,
      myWaitlist,
      waitlistedSlotIds,
      loadMyWaitlist,
      joinWaitlist,
      leaveWaitlist,
      assistantText,
      assistantReply,
      assistantCandidates,
      assistantLoading,
      runAssistant,
      reserveCandidate,
      myStats,
      loadMyStats,
      showReschedule,
      rescheduleTarget,
      rescheduleForm,
      rescheduleSlots,
      rescheduleLoading,
      openRescheduleModal,
      loadRescheduleSlots,
      confirmReschedule,

      // 管理员
      showAllReservations,
      allReservations,
      adminKeyword,
      adminPage,
      adminPageSize,
      adminExpandedId,
      filteredAdminReservations,
      adminTotalPages,
      pagedAdminReservations,
      resetAdminPage,
      setAdminPage,
      toggleAdminDetail,
      statistics,
      refreshData,
      venueSettings,
      saveVenueLocation,
      openBaiduPicker,
      closeMapPicker,
      showMapPicker,
      pickerVenue,
      pickerStatus,
      toggleAllReservations,
      cancelReservation,
      approveReservation,
      rejectReservation,
      markNoShow,
      adminCheckIn,
      adminCheckOut,
      rosterTotal,
      rosterSingle,
      rosterBatch,
      rosterResult,
      rosterLoading,
      loadRoster,
      addSingleStudent,
      importRosterBatch,
      getStatusClass,
      getCheckInStatus,

      // 通知中心
      notifications,
      unreadCount,
      showNotifications,
      toggleNotifications,
      readNotification,
      readAllNotifications,
      triggerUpcomingCheck,
      formatTime,
      getNotificationIcon,

      // 报表导出
      exportReservations,
      exportStatistics,
      exportDate,
      exportRoster,
      toggleMaintenance,
      backupList,
      cleanupConfig, cleanupForm, cleanupMsg, cleanupNextText,
      loadCleanupConfig, saveCleanupConfig, runCleanupNow,
      loadBackups,
      restoreBackup,

      // 工具
      today,
      getStatusText
    };
  }
}).mount('#app');
