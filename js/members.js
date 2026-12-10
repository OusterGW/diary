let membersCache = [];
let unconfirmedUserIds = new Set();
let appVisitsCache = [];
let appVisitsLoaded = false;
let appVisitsSchemaMissing = false;
let visitStatsPeriod = 'all';
let appActivityLogsCache = [];
let appActivitySchemaMissing = false;
let visitStatsTab = 'users';
let visitLogUserFilter = 'ALL';

function resetAppVisitsState() {
  unconfirmedUserIds = new Set();
  appVisitsCache = [];
  appVisitsLoaded = false;
  appVisitsSchemaMissing = false;
  visitStatsPeriod = 'all';
  appActivityLogsCache = [];
  appActivitySchemaMissing = false;
  visitStatsTab = 'users';
  visitLogUserFilter = 'ALL';
}

function isMissingVisitsTableError(err) {
  const txt = `${err?.message || ''} ${err?.details || ''} ${err?.code || ''}`.toLowerCase();
  return txt.includes('app_visits') && (
    txt.includes('does not exist') ||
    txt.includes('could not find') ||
    txt.includes('pgrst205') ||
    txt.includes('42p01')
  );
}

function isMissingActivityTableError(err) {
  const txt = `${err?.message || ''} ${err?.details || ''} ${err?.code || ''}`.toLowerCase();
  return txt.includes('app_activity_logs') && (
    txt.includes('does not exist') ||
    txt.includes('could not find') ||
    txt.includes('pgrst205') ||
    txt.includes('42p01')
  );
}

function formatVisitPlatformLabel(platform) {
  const map = {
    'ios-pwa': 'iPhone (PWA)',
    'ios-web': 'iPhone (Safari)',
    'android-pwa': 'Android (PWA)',
    'android-web': 'Android (Браузер)',
    desktop: 'ПК'
  };
  return map[platform] || '';
}

function pluralVisits(n) {
  const num = Math.abs(Number(n) || 0);
  const m100 = num % 100;
  const m10 = num % 10;
  if (m100 >= 11 && m100 <= 19) return 'заходов';
  if (m10 === 1) return 'заход';
  if (m10 >= 2 && m10 <= 4) return 'захода';
  return 'заходов';
}

function formatRelativeVisitTime(iso, nowDate = new Date()) {
  if (!iso) return 'не заходил';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'не заходил';
  const diffMin = Math.max(0, Math.round((nowDate.getTime() - dt.getTime()) / 60000));
  if (diffMin < 1) return 'только что';
  if (diffMin < 60) return `${diffMin} мин назад`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24 && dt.toDateString() === nowDate.toDateString()) {
    return `сегодня, ${dt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
  }
  const diffD = Math.floor((nowDate.getTime() - dt.getTime()) / 86400000);
  if (diffD <= 1) return `вчера, ${dt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
  return dt.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

const ACTIVITY_ACTION_LABELS = {
  enter: 'Зашёл в приложение',
  view_lesson: 'Открыл урок',
  toggle_done: 'Отметил ДЗ',
  toggle_photos: 'Открыл фото дня',
  save_lesson: 'Изменил расписание/ДЗ',
  delete_lesson: 'Удалил урок',
  save_announcement: 'Опубликовал заметку',
  hw_request: 'Запросил ДЗ',
  bug_report: 'Отправил баг',
  switch_page: 'Открыл раздел'
};

const ACTIVITY_PAGE_LABELS = {
  grades: 'Калькулятор оценок',
  requests: 'Запросы ДЗ',
  bugs: 'Баги и отзывы',
  profile: 'Профиль',
  settings: 'Настройки'
};

function pluralEvents(n) {
  const num = Math.abs(Number(n) || 0);
  const m100 = num % 100;
  const m10 = num % 10;
  if (m100 >= 11 && m100 <= 19) return 'действий';
  if (m10 === 1) return 'действие';
  if (m10 >= 2 && m10 <= 4) return 'действия';
  return 'действий';
}

function formatLogDayHeader(dateKey, nowDate = new Date()) {
  const [y, m, d] = String(dateKey || '').split('-').map(Number);
  if (!y || !m || !d) return 'Без даты';
  const dt = new Date(y, m - 1, d);
  const pretty = dt.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  const todayKey = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(nowDate.getDate()).padStart(2, '0')}`;
  const yestDt = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - 1);
  const yestKey = `${yestDt.getFullYear()}-${String(yestDt.getMonth() + 1).padStart(2, '0')}-${String(yestDt.getDate()).padStart(2, '0')}`;
  if (dateKey === todayKey) return `Сегодня · ${pretty}`;
  if (dateKey === yestKey) return `Вчера · ${pretty}`;
  return dt.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
}

function formatActivityDetails(action, details) {
  if (action === 'enter') return formatVisitPlatformLabel(details);
  if (action === 'switch_page') return ACTIVITY_PAGE_LABELS[details] || details;
  return details || '';
}

function buildStatsAvatarInnerHtml(u) {
  const name = safeFullName(u);
  const accentColor = typeof getProfileAvatarColor === 'function' ? getProfileAvatarColor(u) : '';
  const accentStyle = !u?.avatar_url && accentColor && typeof buildAvatarAccentStyle === 'function'
    ? buildAvatarAccentStyle(accentColor, false)
    : '';
  return u?.avatar_url
    ? `<img src="${esc(u.avatar_url)}" alt="${esc(name)}" />`
    : `<span${accentStyle ? ` style="${accentStyle}"` : ''}>${esc((name[0] || 'U').toUpperCase())}</span>`;
}

async function loadAppVisits(silent = false) {
  if (typeof isSuperAdmin !== 'function' || !isSuperAdmin()) {
    renderMembersVisitSummary();
    return;
  }
  try {
    const [visitsRes, logsRes] = await Promise.all([
      db.from('app_visits').select('id, user_id, visited_at, platform').order('visited_at', { ascending: false }).limit(2000),
      db.from('app_activity_logs').select('id, user_id, action, details, created_at').order('created_at', { ascending: false }).limit(500)
    ]);

    if (visitsRes?.error) {
      if (isMissingVisitsTableError(visitsRes.error)) appVisitsSchemaMissing = true;
    } else {
      appVisitsSchemaMissing = false;
      appVisitsCache = Array.isArray(visitsRes?.data) ? visitsRes.data : [];
    }

    if (logsRes?.error) {
      if (isMissingActivityTableError(logsRes.error)) appActivitySchemaMissing = true;
    } else {
      appActivitySchemaMissing = false;
      appActivityLogsCache = Array.isArray(logsRes?.data) ? logsRes.data : [];
    }

    appVisitsLoaded = true;
    renderMembersVisitSummary();
    if (!silent) renderMembers();
    if (document.getElementById('visitStatsModalRoot')) {
      renderVisitStatsModalBody();
    }
  } catch (e) {}
}

function buildUserVisitStats(period = 'all', nowDate = new Date()) {
  const startOfToday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
  const startOfWeek = startOfToday - 6 * 86400000;

  const byUser = new Map();
  let todayVisits = 0;
  let weekVisits = 0;
  const todaySet = new Set();
  const weekSet = new Set();

  for (const row of appVisitsCache) {
    if (!row?.user_id) continue;
    const ts = new Date(row.visited_at || 0).getTime();
    let entry = byUser.get(row.user_id);
    if (!entry) {
      entry = {
        userId: row.user_id,
        totalCount: 0,
        todayCount: 0,
        weekCount: 0,
        lastVisitedAt: null,
        lastTs: 0,
        lastPlatform: ''
      };
      byUser.set(row.user_id, entry);
    }
    entry.totalCount += 1;
    if (ts >= startOfToday) {
      entry.todayCount += 1;
      todayVisits += 1;
      todaySet.add(row.user_id);
    }
    if (ts >= startOfWeek) {
      entry.weekCount += 1;
      weekVisits += 1;
      weekSet.add(row.user_id);
    }
    if (ts >= entry.lastTs) {
      entry.lastTs = ts;
      entry.lastVisitedAt = row.visited_at;
      entry.lastPlatform = row.platform || entry.lastPlatform;
    }
  }

  const users = membersCache.map(m => {
    const stat = byUser.get(m.id);
    const count = period === 'today'
      ? (stat?.todayCount || 0)
      : (period === 'week' ? (stat?.weekCount || 0) : (stat?.totalCount || 0));
    return {
      profile: m,
      userId: m.id,
      count,
      totalCount: stat?.totalCount || 0,
      todayCount: stat?.todayCount || 0,
      weekCount: stat?.weekCount || 0,
      lastVisitedAt: stat?.lastVisitedAt || null,
      lastTs: stat?.lastTs || 0,
      lastPlatform: stat?.lastPlatform || ''
    };
  });

  users.sort((a, b) => (b.count - a.count) || (b.lastTs - a.lastTs) || safeFullName(a.profile).localeCompare(safeFullName(b.profile), 'ru'));

  return {
    users,
    byUser,
    totals: {
      todayUsers: todaySet.size,
      todayVisits,
      weekUsers: weekSet.size,
      weekVisits,
      totalVisits: appVisitsCache.length,
      activeUsers: byUser.size
    }
  };
}

function renderMembersVisitSummary() {
  const btn = document.getElementById('membersStatsBtn');
  if (btn) btn.classList.add('hidden');
}

function setVisitStatsPeriod(period) {
  visitStatsPeriod = ['today', 'week', 'all'].includes(period) ? period : 'all';
  renderVisitStatsModalBody();
}

function setVisitStatsTab(tab) {
  visitStatsTab = tab === 'log' ? 'log' : 'users';
  renderVisitStatsModalBody();
}

function setVisitLogUserFilter(userId) {
  visitLogUserFilter = userId || 'ALL';
  renderVisitStatsModalBody();
}

function renderDailyActivityLogHtml() {
  if (appActivitySchemaMissing) {
    return `
      <div class="req-sql-hint">
        Выполните обновлённый SQL из файла <code>sql/app_visits.sql</code> в Supabase SQL Editor, чтобы включить лог действий по дням.
      </div>
    `;
  }

  const profileById = new Map(membersCache.map(m => [m.id, m]));
  const filtered = visitLogUserFilter === 'ALL'
    ? appActivityLogsCache
    : appActivityLogsCache.filter(row => row?.user_id === visitLogUserFilter);

  const filterHtml = `
    <select id="visitLogUserSelect" class="visit-log-filter" onchange="setVisitLogUserFilter(this.value)" aria-label="Фильтр по пользователю">
      <option value="ALL" ${visitLogUserFilter === 'ALL' ? 'selected' : ''}>Все пользователи (${membersCache.length})</option>
      ${membersCache.map(m => `<option value="${esc(m.id)}" ${visitLogUserFilter === m.id ? 'selected' : ''}>${esc(safeFullName(m))}</option>`).join('')}
    </select>
  `;

  if (!filtered.length) {
    return `${filterHtml}<div class="empty">За выбранный период записей в логе пока нет</div>`;
  }

  const groups = [];
  const groupMap = new Map();
  for (const row of filtered) {
    if (!row?.created_at) continue;
    const dt = new Date(row.created_at);
    if (Number.isNaN(dt.getTime())) continue;
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    let g = groupMap.get(key);
    if (!g) {
      g = { key, rows: [], users: new Set() };
      groupMap.set(key, g);
      groups.push(g);
    }
    g.rows.push({ row, dt });
    if (row.user_id) g.users.add(row.user_id);
  }

  const nowDate = new Date();
  const daysHtml = groups.map(g => {
    const itemsHtml = g.rows.map(({ row, dt }) => {
      const u = profileById.get(row.user_id) || { id: row.user_id, full_name: 'Пользователь' };
      const name = safeFullName(u);
      const timeStr = dt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      const actionText = ACTIVITY_ACTION_LABELS[row.action] || row.action || 'Действие';
      const detailText = formatActivityDetails(row.action, row.details);

      return `
        <div class="visit-log-row">
          <span class="visit-log-time">${esc(timeStr)}</span>
          <div class="visit-log-avatar">${buildStatsAvatarInnerHtml(u)}</div>
          <div class="visit-log-body">
            <span class="visit-log-who">${esc(name)}</span>
            <span class="visit-log-action"> — ${esc(actionText)}</span>
            ${detailText ? `<span class="visit-log-details"> · ${esc(detailText)}</span>` : ''}
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="visit-log-day">
        <div class="visit-log-day-head">
          <span class="visit-log-day-title">${esc(formatLogDayHeader(g.key, nowDate))}</span>
          <span class="visit-log-day-meta">${g.users.size} чел. · ${g.rows.length} ${pluralEvents(g.rows.length)}</span>
        </div>
        <div class="visit-log-items">${itemsHtml}</div>
      </div>
    `;
  }).join('');

  return `${filterHtml}<div class="visit-log-days">${daysHtml}</div>`;
}

function renderVisitStatsModalBody() {
  const modal = document.getElementById('modalContent');
  if (!modal || (typeof isSuperAdmin === 'function' && !isSuperAdmin())) return;

  const tabIdx = visitStatsTab === 'log' ? 1 : 0;
  const periodIdx = visitStatsPeriod === 'today' ? 0 : (visitStatsPeriod === 'week' ? 1 : 2);
  const { users, totals } = buildUserVisitStats(visitStatsPeriod);
  const activeUsers = users.filter(u => u.count > 0);

  const listHtml = activeUsers.length ? `
    <div class="visit-stats-list">
      ${activeUsers.map(item => {
        const u = item.profile;
        const name = safeFullName(u);
        const plat = formatVisitPlatformLabel(item.lastPlatform);
        const subParts = [formatRelativeVisitTime(item.lastVisitedAt)];
        if (plat) subParts.push(plat);

        return `
          <div class="visit-stat-row">
            <div class="visit-stat-avatar">${buildStatsAvatarInnerHtml(u)}</div>
            <div class="visit-stat-body">
              <div class="visit-stat-top">
                <span class="visit-stat-name">${esc(name)}</span>
                <span class="visit-stat-count">${item.count} ${pluralVisits(item.count)}</span>
              </div>
              <div class="visit-stat-sub">${esc(subParts.join(' · '))}</div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  ` : '<div class="empty">За выбранный период заходов пока нет</div>';

  const usersTabContentHtml = appVisitsSchemaMissing ? `
    <div class="req-sql-hint">
      Выполните SQL из файла <code>sql/app_visits.sql</code> в Supabase SQL Editor, чтобы включить сбор статистики.
    </div>
  ` : `
    <div class="visit-summary-grid">
      <div class="visit-kpi">
        <div class="visit-kpi-val">${totals.todayUsers}</div>
        <div class="visit-kpi-label">Сегодня чел.</div>
        <div class="visit-kpi-sub">${totals.todayVisits} ${pluralVisits(totals.todayVisits)}</div>
      </div>
      <div class="visit-kpi">
        <div class="visit-kpi-val">${totals.weekUsers}</div>
        <div class="visit-kpi-label">За 7 дней</div>
        <div class="visit-kpi-sub">${totals.weekVisits} ${pluralVisits(totals.weekVisits)}</div>
      </div>
      <div class="visit-kpi">
        <div class="visit-kpi-val">${totals.totalVisits}</div>
        <div class="visit-kpi-label">Всего заходов</div>
        <div class="visit-kpi-sub">${totals.activeUsers} из ${membersCache.length} чел.</div>
      </div>
    </div>
    <div class="segmented" style="--cols:3;">
      <div class="seg-slider" style="--idx:${periodIdx};"></div>
      <button type="button" class="${visitStatsPeriod === 'today' ? 'active' : ''}" onclick="setVisitStatsPeriod('today')">Сегодня (${totals.todayUsers})</button>
      <button type="button" class="${visitStatsPeriod === 'week' ? 'active' : ''}" onclick="setVisitStatsPeriod('week')">7 дней (${totals.weekUsers})</button>
      <button type="button" class="${visitStatsPeriod === 'all' ? 'active' : ''}" onclick="setVisitStatsPeriod('all')">Всё время (${totals.totalVisits})</button>
    </div>
    ${listHtml}
  `;

  modal.innerHTML = `
    <div id="visitStatsModalRoot">
      <div class="modal-head">
        <div class="modal-head-left">
          <button type="button" class="close-x" onclick="closeModal()" aria-label="Закрыть">${ICON.close}</button>
        </div>
        <h3>Статистика</h3>
        <div class="modal-head-right">
          <button type="button" class="btn sm secondary" style="border-radius:999px;" onclick="loadAppVisits(false)">Обновить</button>
        </div>
      </div>
      <div class="stack" style="gap:12px;">
        <div class="segmented" style="--cols:2;">
          <div class="seg-slider" style="--idx:${tabIdx};"></div>
          <button type="button" id="visitStatsTabUsersBtn" class="${visitStatsTab === 'users' ? 'active' : ''}" onclick="setVisitStatsTab('users')">По пользователям</button>
          <button type="button" id="visitStatsTabLogBtn" class="${visitStatsTab === 'log' ? 'active' : ''}" onclick="setVisitStatsTab('log')">Лог по дням</button>
        </div>
        ${visitStatsTab === 'log' ? renderDailyActivityLogHtml() : usersTabContentHtml}
      </div>
    </div>
  `;
}

function openVisitStatsModal() {
  if (typeof isSuperAdmin !== 'function' || !isSuperAdmin()) return;
  renderVisitStatsModalBody();
  openModal();
  if (!appVisitsLoaded) loadAppVisits(false);
}

async function loadUnconfirmedUserIds() {
  if (typeof isAdmin !== 'function' || !isAdmin() || !db || typeof db.rpc !== 'function') {
    unconfirmedUserIds = new Set();
    return;
  }
  try {
    const { data, error } = await db.rpc('get_unconfirmed_user_ids');
    if (error || !Array.isArray(data)) return;
    unconfirmedUserIds = new Set(data.map(r => r?.user_id).filter(Boolean));
    if (membersCache.length) renderMembers();
  } catch (e) {}
}

async function loadMembers(silent = false) {
  const list = document.getElementById('membersList');
  try {
    if (typeof isAdmin === 'function' && isAdmin()) {
      loadUnconfirmedUserIds();
    } else {
      unconfirmedUserIds = new Set();
    }
    if (typeof isSuperAdmin === 'function' && isSuperAdmin()) {
      loadAppVisits(true);
    } else {
      renderMembersVisitSummary();
    }
    const { data, error } = await db.from('profiles').select('*').order('created_at', { ascending: true });
    if (error) {
      const snap = typeof loadOfflineSnapshot === 'function' ? loadOfflineSnapshot(currentUser?.id) : null;
      if (snap?.members?.length) {
        membersCache = snap.members;
        renderMembers();
        return;
      }
      if (!silent && list) list.innerHTML = `<div class="empty">${esc(error.message)}</div>`;
      return;
    }

    const order = { super_admin: 0, admin: 1, user: 2 };
    data.sort((a, b) => (order[a.role] ?? 2) - (order[b.role] ?? 2));

    if (typeof currentUser !== 'undefined' && currentUser?.id && typeof getLocalAvatarColor === 'function') {
      const localCol = getLocalAvatarColor(currentUser.id);
      if (localCol) {
        const me = data.find(m => m && m.id === currentUser.id);
        if (me && !me.avatar_color) me.avatar_color = localCol;
      }
    }

    if (silent && JSON.stringify(data) === JSON.stringify(membersCache)) {
      if (list && (!list.innerHTML.trim() || (typeof currentPage !== 'undefined' && currentPage === 'members'))) {
        renderMembers();
      }
      return;
    }
    if (typeof saveOfflineSnapshot === 'function' && currentUser?.id) {
      saveOfflineSnapshot(currentUser.id, { members: data });
    }
    membersCache = data;
    renderMembers();
  } catch (e) {
    const snap = typeof loadOfflineSnapshot === 'function' ? loadOfflineSnapshot(currentUser?.id) : null;
    if (snap?.members?.length) {
      membersCache = snap.members;
      renderMembers();
    } else if (!silent && list) {
      list.innerHTML = '<div class="empty">Нет подключения к сети</div>';
    }
  }
}

function renderMembers() {
  renderMembersVisitSummary();
  const list = document.getElementById('membersList');
  const labels = {
    super_admin: '<span class="badge orange">Главный админ</span>',
    admin: '<span class="badge blue">Админ</span>'
  };

  const crownIcon = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"/></svg>`;

  list.innerHTML = membersCache.map(u => {
    const isMe = u.id === currentUser.id;
    const canManage = isSuperAdmin() && u.role !== 'super_admin' && !isMe;
    const isUserAdmin = u.role === 'admin';
    const showUnconfirmed = typeof isAdmin === 'function' && isAdmin() && unconfirmedUserIds.has(u.id);
    const name = safeFullName(u);
    const accentColor = typeof getProfileAvatarColor === 'function' ? getProfileAvatarColor(u) : '';
    const accentStyle = !u.avatar_url && accentColor && typeof buildAvatarAccentStyle === 'function'
      ? buildAvatarAccentStyle(accentColor, false)
      : '';
    const photoHtml = u.avatar_url
      ? `<img src="${esc(u.avatar_url)}" alt="${esc(name)}" loading="lazy" decoding="async" onclick="openLightbox('${esc(u.avatar_url)}')" />`
      : `<div class="member-photo-fallback"${accentStyle ? ` style="${accentStyle}"` : ''}>${esc(name[0].toUpperCase())}</div>`;

    return `
      <div class="member-card">
        ${canManage ? `
          <button type="button"
            class="member-crown-btn ${isUserAdmin ? 'is-admin' : ''}"
            onclick="toggleAdminRole('${u.id}', '${isUserAdmin ? 'user' : 'admin'}')"
            title="${isUserAdmin ? 'Снять админа' : 'Сделать админом'}"
            aria-label="${isUserAdmin ? 'Снять админа' : 'Сделать админом'}">
            ${crownIcon}
          </button>
        ` : ''}
        <div class="member-photo">
          ${photoHtml}
        </div>
        <div class="member-body">
          <div class="member-name">${esc(name)}</div>
          ${(labels[u.role] || showUnconfirmed) ? `
            <div class="member-badges">
              ${labels[u.role] || ''}
              ${showUnconfirmed ? '<span class="badge unconfirmed">Почта не подтверждена</span>' : ''}
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');
}

async function toggleAdminRole(userId, newRole) {
  const { error } = await db.from('profiles').update({ role: newRole }).eq('id', userId);
  if (error) {
    await showIosAlert('Ошибка: ' + error.message, 'Ошибка');
  } else {
    await loadMembers();
    if (typeof triggerRoleChangedPush === 'function') {
      triggerRoleChangedPush(userId, newRole);
    }
  }
}