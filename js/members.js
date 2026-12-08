let membersCache = [];
let appVisitsCache = [];
let appVisitsLoaded = false;
let appVisitsSchemaMissing = false;
let visitStatsPeriod = 'all';

function resetAppVisitsState() {
  appVisitsCache = [];
  appVisitsLoaded = false;
  appVisitsSchemaMissing = false;
  visitStatsPeriod = 'all';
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

async function loadAppVisits(silent = false) {
  if (typeof isSuperAdmin !== 'function' || !isSuperAdmin()) {
    renderMembersVisitSummary();
    return;
  }
  try {
    const { data, error } = await db
      .from('app_visits')
      .select('id, user_id, visited_at, platform')
      .order('visited_at', { ascending: false })
      .limit(2000);

    if (error) {
      if (isMissingVisitsTableError(error)) {
        appVisitsSchemaMissing = true;
        renderMembersVisitSummary();
      }
      return;
    }

    appVisitsSchemaMissing = false;
    appVisitsCache = Array.isArray(data) ? data : [];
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
  const allow = typeof isSuperAdmin === 'function' && isSuperAdmin();
  if (btn) btn.classList.toggle('hidden', !allow);
}

function setVisitStatsPeriod(period) {
  visitStatsPeriod = ['today', 'week', 'all'].includes(period) ? period : 'all';
  renderVisitStatsModalBody();
}

function renderVisitStatsModalBody() {
  const modal = document.getElementById('modalContent');
  if (!modal || (typeof isSuperAdmin === 'function' && !isSuperAdmin())) return;

  const periodIdx = visitStatsPeriod === 'today' ? 0 : (visitStatsPeriod === 'week' ? 1 : 2);
  const { users, totals } = buildUserVisitStats(visitStatsPeriod);
  const maxCount = Math.max(1, ...users.map(u => u.count));

  const listHtml = users.length ? `
    <div class="visit-stats-list">
      ${users.map(item => {
        const u = item.profile;
        const name = safeFullName(u);
        const accentColor = typeof getProfileAvatarColor === 'function' ? getProfileAvatarColor(u) : '';
        const accentStyle = !u.avatar_url && accentColor && typeof buildAvatarAccentStyle === 'function'
          ? buildAvatarAccentStyle(accentColor, false)
          : '';
        const avatarHtml = u.avatar_url
          ? `<img src="${esc(u.avatar_url)}" alt="${esc(name)}" />`
          : `<span${accentStyle ? ` style="${accentStyle}"` : ''}>${esc((name[0] || 'U').toUpperCase())}</span>`;
        const plat = formatVisitPlatformLabel(item.lastPlatform);
        const subParts = [formatRelativeVisitTime(item.lastVisitedAt)];
        if (plat) subParts.push(plat);
        const pct = item.count > 0 ? Math.max(6, Math.round((item.count / maxCount) * 100)) : 0;

        return `
          <div class="visit-stat-row">
            <div class="visit-stat-avatar">${avatarHtml}</div>
            <div class="visit-stat-body">
              <div class="visit-stat-top">
                <span class="visit-stat-name">${esc(name)}</span>
                <span class="visit-stat-count">${item.count} ${pluralVisits(item.count)}</span>
              </div>
              <div class="visit-stat-sub">${esc(subParts.join(' · '))}</div>
              <div class="visit-stat-bar"><div class="visit-stat-bar-fill" style="width:${pct}%;"></div></div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  ` : '<div class="empty">Нет данных о заходах</div>';

  modal.innerHTML = `
    <div id="visitStatsModalRoot">
      <div class="modal-head">
        <div class="modal-head-left">
          <button type="button" class="close-x" onclick="closeModal()" aria-label="Закрыть">${ICON.close}</button>
        </div>
        <h3>Статистика заходов</h3>
        <div class="modal-head-right">
          <button type="button" class="btn sm secondary" style="border-radius:999px;" onclick="loadAppVisits(false)">Обновить</button>
        </div>
      </div>
      <div class="stack" style="gap:12px;">
        ${appVisitsSchemaMissing ? `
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
        `}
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

async function loadMembers(silent = false) {
  const list = document.getElementById('membersList');
  try {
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
          ${labels[u.role] || ''}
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