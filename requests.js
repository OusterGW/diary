let hwRequestsCache = [];
let hwRequestsLoaded = false;
let hwRequestsSchemaMissing = false;
let hwRequestFilter = 'active';
let hwRequestsPollTimer = null;
let hwRequestsChannel = null;
let hwRequestsRealtimeTimer = null;
let hwRequestsInFlight = 0;
let hwRequestsSeq = 0;
let lastHwPollAt = 0;
const notifiedHwEventKeys = new Set();

const HW_POLL_INTERVAL_MS = 20000;
const BROWSER_NOTIF_PREF_KEY = 'diary_browser_notif_enabled';
const NOTIF_PROMPT_SKIP_KEY = 'diary_notif_prompt_skipped';

const HW_REQUEST_STATUSES = {
  pending: { label: 'Новый', badgeClass: 'orange' },
  in_progress: { label: 'Принято', badgeClass: 'blue' },
  done: { label: 'Готово', badgeClass: 'green' }
};

const HW_REQUEST_CHIPS = [
  'Что задали?',
  'Прикрепите фото учебника',
  'Есть ли изменения?'
];

function isActiveReqStatus(status) {
  return status === 'pending' || status === 'in_progress';
}

function isMissingRequestsTableError(error) {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || '').toLowerCase();
  return code === 'PGRST205'
    || code === '42P01'
    || (msg.includes('homework_requests') && (msg.includes('schema cache') || msg.includes('does not exist')));
}

function formatRequestTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function getMemberNameById(userId) {
  if (!userId) return '';
  if (currentProfile && userId === currentProfile.id) return safeFullName(currentProfile);
  const found = (typeof membersCache !== 'undefined' ? membersCache : []).find(m => m.id === userId);
  return found ? safeFullName(found) : 'Админ';
}

function getDayFullName(dayOfWeek) {
  return DAYS.find(d => d.id === Number(dayOfWeek))?.full || 'День';
}

function getActiveRequestsForDay(dayOfWeek) {
  return hwRequestsCache.filter(r => r.day_of_week === Number(dayOfWeek) && isActiveReqStatus(r.status));
}

function isBrowserNotifEnabled() {
  if (!('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  return localStorage.getItem(BROWSER_NOTIF_PREF_KEY) !== '0';
}

async function requestBrowserNotifPermission() {
  if (!('Notification' in window)) {
    showToast('Этот браузер не поддерживает уведомления');
    return;
  }
  try {
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      localStorage.setItem(BROWSER_NOTIF_PREF_KEY, '1');
      if (typeof subscribeDeviceToPush === 'function') {
        await subscribeDeviceToPush().catch(() => {});
      }
      showToast('Уведомления включены');
    } else if (perm === 'denied') {
      showToast('Уведомления запрещены в настройках браузера');
    }
    renderRequestsBanner();
  } catch (e) {
    showToast('Не удалось запросить разрешение на уведомления');
  }
}

function confirmBrowserNotifPrompt() {
  if (!('Notification' in window)) {
    closeModal();
    return;
  }
  // Вызываем requestPermission сразу в обработчике клика, чтобы iOS Safari и Chrome показали системный запрос
  const permPromise = Notification.requestPermission();
  closeModal();
  permPromise
    .then(async perm => {
      if (perm === 'granted') {
        localStorage.setItem(BROWSER_NOTIF_PREF_KEY, '1');
        if (typeof subscribeDeviceToPush === 'function') {
          await subscribeDeviceToPush().catch(() => {});
        }
        showToast('Уведомления включены');
      } else if (perm === 'denied') {
        showToast('Уведомления отключены в браузере');
      }
      renderRequestsBanner();
    })
    .catch(() => {});
}

function dismissBrowserNotifPrompt() {
  try {
    sessionStorage.setItem(NOTIF_PROMPT_SKIP_KEY, '1');
  } catch (e) {}
  closeModal();
}

function maybePromptNotificationsOnEnter() {
  if (!('Notification' in window) || Notification.permission !== 'default') return;
  try {
    if (sessionStorage.getItem(NOTIF_PROMPT_SKIP_KEY) === '1') return;
  } catch (e) {}
  if (localStorage.getItem(BROWSER_NOTIF_PREF_KEY) === '0') return;
  if (document.getElementById('modalBackdrop')?.classList.contains('open')) return;

  const admin = isAdmin();
  document.getElementById('modalContent').innerHTML = `
    <div class="notif-prompt-hero">
      <div class="notif-prompt-icon">${ICON.bell}</div>
      <h3>Включить уведомления?</h3>
      <p>${admin
        ? 'Вы будете сразу получать уведомления, когда ученики отправят запрос на ДЗ.'
        : 'Вы получите уведомление, как только админы добавят запрошенное ДЗ.'}</p>
      <div class="notif-prompt-actions">
        <button type="button" class="btn secondary" onclick="dismissBrowserNotifPrompt()">Позже</button>
        <button type="button" class="btn" onclick="confirmBrowserNotifPrompt()">Разрешить</button>
      </div>
    </div>
  `;
  openModal();
}

async function toggleBrowserNotifPref() {
  const next = isBrowserNotifEnabled() ? '0' : '1';
  localStorage.setItem(BROWSER_NOTIF_PREF_KEY, next);
  if (next === '1' && typeof subscribeDeviceToPush === 'function') {
    await subscribeDeviceToPush().catch(() => {});
  } else if (next === '0' && typeof unsubscribeDeviceFromPush === 'function') {
    await unsubscribeDeviceFromPush(false).catch(() => {});
  }
  renderRequestsBanner();
  showToast(next === '1' ? 'Уведомления включены' : 'Уведомления приостановлены');
}

function shouldFireLocalBrowserNotification() {
  if (!isBrowserNotifEnabled()) return false;
  // Когда Web Push настроен и поддерживается браузером, уведомления доставляет sw.js — не дублируем из вкладки
  const webPushReady = typeof supportsWebPush === 'function'
    && supportsWebPush()
    && typeof isWebPushConfigured === 'function'
    && isWebPushConfigured()
    && !(typeof pushSchemaMissing !== 'undefined' && pushSchemaMissing);
  if (webPushReady) return false;
  if (typeof pushSubscribedActive !== 'undefined' && pushSubscribedActive) return false;
  return true;
}

function fireBrowserNotification(title, body, targetPage = 'requests', tag = 'diary-hw-request') {
  if (!shouldFireLocalBrowserNotification()) return;
  try {
    const notif = new Notification(title, {
      body,
      icon: 'icon.png',
      tag
    });
    notif.onclick = () => {
      window.focus();
      switchPage(targetPage);
      notif.close();
    };
  } catch (e) {}
}

function fireBrowserHwNotification(newReqs) {
  if (!newReqs.length || !shouldFireLocalBrowserNotification()) return;
  const first = newReqs[0];
  const dayFull = getDayFullName(first.day_of_week);
  const author = safeFullName(first.profiles);
  const title = newReqs.length === 1
    ? `Запрос ДЗ · ${dayFull}`
    : `Новых запросов ДЗ: ${newReqs.length}`;
  const body = newReqs.length === 1
    ? `${author}${first.comment ? `: ${first.comment}` : ''}`
    : newReqs.slice(0, 3).map(r => `${getDayFullName(r.day_of_week)} (${safeFullName(r.profiles)})`).join(', ');
  const tag = newReqs.length === 1 ? `diary-hw-req-${first.day_of_week}` : 'diary-hw-req-batch';
  fireBrowserNotification(title, body, 'requests', tag);
}

function updateRequestsBadges() {
  const admin = isAdmin();
  const pendingCount = hwRequestsCache.filter(r => r.status === 'pending').length;
  const badgeText = pendingCount > 99 ? '99+' : String(pendingCount);

  const notifBadge = document.getElementById('notifBadge');
  if (notifBadge) {
    notifBadge.textContent = badgeText;
    notifBadge.classList.toggle('hidden', !admin || pendingCount === 0);
  }

  const menuBadge = document.getElementById('menuRequestsBadge');
  if (menuBadge) {
    menuBadge.textContent = badgeText;
    menuBadge.classList.toggle('hidden', !admin || pendingCount === 0);
  }

  try {
    if ('setAppBadge' in navigator) {
      if (admin && pendingCount > 0) navigator.setAppBadge(pendingCount);
      else navigator.clearAppBadge?.();
    }
  } catch (e) {}
}

function renderDayIndicators() {
  if (!currentUser) return;
  const admin = isAdmin();

  document.querySelectorAll('#daysBar .day-btn').forEach(btn => {
    const dayId = Number(btn.dataset.day);
    const dot = btn.querySelector('.day-req-dot');
    if (!dot) return;
    const hasPending = admin && hwRequestsCache.some(r => r.day_of_week === dayId && r.status === 'pending');
    dot.classList.toggle('hidden', !hasPending);
  });

  const dayAdminBanner = document.getElementById('dayAdminReqBanner');
  if (dayAdminBanner) {
    const activeDayReqs = admin ? getActiveRequestsForDay(selectedDay) : [];
    if (!activeDayReqs.length) {
      dayAdminBanner.classList.add('hidden');
      dayAdminBanner.classList.remove('day-admin-banner');
      dayAdminBanner.innerHTML = '';
    } else {
      const names = [...new Set(activeDayReqs.map(r => safeFullName(r.profiles)))];
      const commentPreview = activeDayReqs.find(r => r.comment)?.comment || '';
      const subParts = [names.join(', '), commentPreview].filter(Boolean).join(' · ');
      dayAdminBanner.classList.add('day-admin-banner');
      dayAdminBanner.classList.remove('hidden');
      dayAdminBanner.innerHTML = `
        <div class="day-admin-banner-info">
          <div class="day-admin-banner-title">
            ${ICON.bell}
            <span>${activeDayReqs.length === 1 ? 'Есть запрос ДЗ' : `Запросы ДЗ: ${activeDayReqs.length}`}</span>
          </div>
          ${subParts ? `<div class="day-admin-banner-sub">${esc(subParts)}</div>` : ''}
        </div>
        <div class="row" style="gap:6px; flex-shrink:0;">
          <button type="button" class="btn secondary sm" onclick="switchPage('requests')">Все</button>
          <button type="button" class="btn sm" onclick="resolveHwRequestsForDay(${selectedDay})">Готово</button>
        </div>
      `;
    }
  }

  const studentNote = document.getElementById('studentDayReqNote');
  if (studentNote) {
    const myDayReq = !admin
      ? hwRequestsCache.find(r => r.user_id === currentUser.id && r.day_of_week === selectedDay && isActiveReqStatus(r.status))
      : null;
    if (!myDayReq) {
      studentNote.classList.add('hidden');
      studentNote.innerHTML = '';
    } else {
      const st = HW_REQUEST_STATUSES[myDayReq.status] || HW_REQUEST_STATUSES.pending;
      studentNote.classList.remove('hidden');
      studentNote.innerHTML = `
        <div class="day-req-status-left">
          <span class="badge ${st.badgeClass}">${st.label}</span>
          <span>${myDayReq.status === 'in_progress' ? 'Админ принял ваш запрос' : 'Запрос отправлен админам'}</span>
        </div>
        ${myDayReq.status === 'pending' ? `
          <button type="button" class="btn danger sm" onclick="deleteHwRequest(${myDayReq.id})">Отменить</button>
        ` : ''}
      `;
    }
  }
}

async function loadHwRequests(silent = false) {
  if (!db || !currentUser) return;

  const mySeq = ++hwRequestsSeq;
  hwRequestsInFlight++;
  lastHwPollAt = Date.now();
  const list = document.getElementById('requestsList');

  try {
    const { data, error } = await db
      .from('homework_requests')
      .select('*, profiles(full_name, avatar_url)')
      .order('created_at', { ascending: false })
      .limit(100);

    if (mySeq !== hwRequestsSeq) return;

    if (error) {
      if (isMissingRequestsTableError(error)) {
        hwRequestsSchemaMissing = true;
        updateRequestsBadges();
        renderDayIndicators();
        if (currentPage === 'requests' || !silent) renderRequestsPage();
        if (!silent) showToast('Таблица homework_requests ещё не создана');
        return;
      }
      if (!silent && list) {
        list.innerHTML = `<div class="empty">${esc(error.message)}</div>`;
      }
      return;
    }

    const wasMissing = hwRequestsSchemaMissing;
    hwRequestsSchemaMissing = false;
    if (wasMissing) startHwRequestsRealtime();
    const rows = data || [];
    const prevMap = new Map(hwRequestsCache.map(r => [r.id, r]));
    const changed = !silent || JSON.stringify(rows) !== JSON.stringify(hwRequestsCache);

    if (hwRequestsLoaded) {
      if (isAdmin()) {
        const newPending = rows.filter(r =>
          !prevMap.has(r.id)
          && r.status === 'pending'
          && r.user_id !== currentUser.id
          && !notifiedHwEventKeys.has(`${r.id}:pending`)
        );
        if (newPending.length) {
          newPending.forEach(r => notifiedHwEventKeys.add(`${r.id}:pending`));
          const first = newPending[0];
          const text = newPending.length === 1
            ? `Запрос ДЗ (${getDayFullName(first.day_of_week)}) от ${safeFullName(first.profiles)}`
            : `Новых запросов ДЗ: ${newPending.length}`;
          showToast(text);
          fireBrowserHwNotification(newPending);
        }
      } else {
        const newlyDone = rows.filter(r => {
          const prev = prevMap.get(r.id);
          return r.user_id === currentUser.id
            && r.status === 'done'
            && prev
            && prev.status !== 'done'
            && !notifiedHwEventKeys.has(`${r.id}:done`);
        });
        if (newlyDone.length) {
          newlyDone.forEach(r => notifiedHwEventKeys.add(`${r.id}:done`));
          const first = newlyDone[0];
          const dayFull = getDayFullName(first.day_of_week);
          const msg = newlyDone.length === 1
            ? `ДЗ (${dayFull}) обновлено!`
            : `ДЗ по вашим запросам обновлено (${newlyDone.length})`;
          showToast(msg);
          fireBrowserNotification('ДЗ добавлено', msg, 'hw', `diary-hw-done-${first.day_of_week}`);
          if (typeof loadHwData === 'function') loadHwData(true);
        }
      }
    }

    hwRequestsCache = rows;
    hwRequestsLoaded = true;
    updateRequestsBadges();
    renderDayIndicators();

    if (changed && (currentPage === 'requests' || !silent)) {
      renderRequestsPage();
    }
  } finally {
    hwRequestsInFlight = Math.max(0, hwRequestsInFlight - 1);
  }
}

function scheduleHwRequestsRefresh() {
  clearTimeout(hwRequestsRealtimeTimer);
  hwRequestsRealtimeTimer = setTimeout(() => {
    if (!db || !currentUser || hwRequestsSchemaMissing) return;
    loadHwRequests(true);
  }, 180);
}

function startHwRequestsRealtime() {
  stopHwRequestsRealtime();
  if (!db || typeof db.channel !== 'function' || !currentUser || hwRequestsSchemaMissing) return;

  try {
    hwRequestsChannel = db
      .channel('homework-requests-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'homework_requests' },
        () => scheduleHwRequestsRefresh()
      )
      .subscribe();
  } catch (e) {
    hwRequestsChannel = null;
  }
}

function stopHwRequestsRealtime() {
  clearTimeout(hwRequestsRealtimeTimer);
  hwRequestsRealtimeTimer = null;
  if (hwRequestsChannel) {
    try {
      db?.removeChannel?.(hwRequestsChannel);
    } catch (e) {}
    hwRequestsChannel = null;
  }
}

function startHwRequestsPolling() {
  stopHwRequestsPolling();
  startHwRequestsRealtime();
  hwRequestsPollTimer = setInterval(() => {
    if (!db || !currentUser || hwRequestsSchemaMissing || hwRequestsInFlight > 0) return;
    if (document.visibilityState !== 'visible') return;
    loadHwRequests(true);
  }, HW_POLL_INTERVAL_MS);
}

function stopHwRequestsPolling() {
  stopHwRequestsRealtime();
  if (hwRequestsPollTimer) {
    clearInterval(hwRequestsPollTimer);
    hwRequestsPollTimer = null;
  }
}

function handleHwRequestsResume() {
  if (!db || !currentUser || !appReady || hwRequestsSchemaMissing || hwRequestsInFlight > 0) return;
  if (document.visibilityState && document.visibilityState !== 'visible') return;
  if (Date.now() - lastHwPollAt < 4000) return;
  loadHwRequests(true);
}

document.addEventListener('visibilitychange', handleHwRequestsResume);
window.addEventListener('focus', handleHwRequestsResume);

function resetHwRequestsState() {
  stopHwRequestsPolling();
  hwRequestsSeq++;
  hwRequestsCache = [];
  hwRequestsLoaded = false;
  hwRequestsSchemaMissing = false;
  notifiedHwEventKeys.clear();
  updateRequestsBadges();
  renderDayIndicators();
}

async function createHwRequest({ dayOfWeek, comment = '' }) {
  const cleanDay = Number(dayOfWeek);
  const cleanComment = String(comment || '').trim();

  if (!(cleanDay >= 1 && cleanDay <= 5)) throw new Error('Выберите день');
  if (hwRequestsSchemaMissing) {
    throw new Error('Таблица homework_requests ещё не создана в Supabase');
  }

  const duplicate = hwRequestsCache.find(r =>
    r.user_id === currentUser.id
    && isActiveReqStatus(r.status)
    && r.day_of_week === cleanDay
  );
  if (duplicate) {
    throw new Error(`Вы уже отправили запрос ДЗ (${getDayFullName(cleanDay)})`);
  }

  const payload = {
    lesson_id: null,
    user_id: currentUser.id,
    day_of_week: cleanDay,
    lesson_number: null,
    subject: getDayFullName(cleanDay),
    comment: cleanComment,
    status: 'pending'
  };

  hwRequestsSeq++;
  const { data: insertedRows, error } = await db
    .from('homework_requests')
    .insert([payload])
    .select('id');
  if (error) {
    if (isMissingRequestsTableError(error)) {
      hwRequestsSchemaMissing = true;
      throw new Error('Таблица homework_requests ещё не создана в Supabase');
    }
    throw error;
  }

  if (typeof triggerHwPushNotification === 'function') {
    triggerHwPushNotification(insertedRows?.[0]?.id);
  }
  await loadHwRequests(true);
  if (currentPage === 'requests') renderRequestsPage();
}

async function resolveHwRequestsForDay(dayOfWeek) {
  if (!isAdmin() || hwRequestsSchemaMissing) return 0;
  const active = getActiveRequestsForDay(dayOfWeek);
  if (!active.length) return 0;

  hwRequestsSeq++;
  const ids = active.map(r => r.id);
  const { error } = await db
    .from('homework_requests')
    .update({ status: 'done', handled_by: currentUser.id })
    .in('id', ids);

  if (error) {
    alert('Не удалось обновить статус: ' + error.message);
    return 0;
  }

  if (typeof triggerHwPushNotification === 'function') {
    ids.forEach(id => triggerHwPushNotification(id));
  }
  await loadHwRequests(true);
  showToast('Запрос ДЗ отмечен выполненным');
  return ids.length;
}

async function updateHwRequestStatus(reqId, newStatus) {
  if (!isAdmin()) return;
  const item = hwRequestsCache.find(r => r.id === reqId);
  if (!item || item.status === newStatus) return;

  hwRequestsSeq++;
  const prevStatus = item.status;
  const prevHandledBy = item.handled_by;
  item.status = newStatus;
  item.handled_by = currentUser.id;
  updateRequestsBadges();
  renderDayIndicators();
  renderRequestsPage();

  const { error } = await db
    .from('homework_requests')
    .update({ status: newStatus, handled_by: currentUser.id })
    .eq('id', reqId);

  if (error) {
    item.status = prevStatus;
    item.handled_by = prevHandledBy;
    updateRequestsBadges();
    renderDayIndicators();
    renderRequestsPage();
    alert('Не удалось обновить статус запроса: ' + error.message);
    return;
  }

  if (newStatus === 'done' && typeof triggerHwPushNotification === 'function') {
    triggerHwPushNotification(reqId);
  }
  showToast(`Статус: ${(HW_REQUEST_STATUSES[newStatus] || HW_REQUEST_STATUSES.pending).label}`);
}

async function deleteHwRequest(reqId) {
  const item = hwRequestsCache.find(r => r.id === reqId);
  const isOwnCancel = item?.user_id === currentUser.id && !isAdmin();
  const promptText = isOwnCancel ? 'Отменить этот запрос ДЗ?' : 'Удалить это уведомление?';
  if (!confirm(promptText)) return;

  hwRequestsSeq++;
  const { error } = await db.from('homework_requests').delete().eq('id', reqId);
  if (error) {
    alert('Ошибка удаления: ' + error.message);
    return;
  }

  await loadHwRequests(true);
  renderRequestsPage();
  showToast(isOwnCancel ? 'Запрос отменён' : 'Уведомление удалено');
}

function goToRequestDay(dayOfWeek) {
  const targetDay = dayOfWeek >= 1 && dayOfWeek <= 5 ? dayOfWeek : selectedDay;
  const prevDay = selectedDay;
  selectedDay = targetDay;
  switchPage('hw');
  updateDaysUI();
  renderLessons();
  if (prevDay !== targetDay) {
    playAnim(document.getElementById('lessonsList'), targetDay > prevDay ? 'day-slide-next' : 'day-slide-prev');
  }
}

function applyRequestChip(textareaId, text) {
  const el = document.getElementById(textareaId);
  if (!el) return;
  const cur = el.value.trim();
  if (!cur) el.value = text;
  else if (!cur.includes(text)) el.value = `${cur}\n${text}`;
  el.focus();
}

// --- Модальное окно создания запроса ДЗ ---
function openHwRequestModal(preDay = selectedDay) {
  const dayVal = preDay >= 1 && preDay <= 5 ? preDay : selectedDay;

  document.getElementById('modalContent').innerHTML = `
    <div class="modal-head">
      <h3>Запросить ДЗ</h3>
      <button class="close-x" onclick="closeModal()">${ICON.close}</button>
    </div>
    <div class="stack">
      <div class="field">
        <label>День</label>
        <select id="reqDaySelect">
          ${DAYS.map(d => `<option value="${d.id}" ${d.id === dayVal ? 'selected' : ''}>${esc(d.full)}</option>`).join('')}
        </select>
      </div>

      <div class="field">
        <label>Комментарий (необязательно)</label>
        <div class="req-chips">
          ${HW_REQUEST_CHIPS.map(chip => `
            <button type="button" class="req-chip" onclick="applyRequestChip('reqCommentInput', '${esc(chip)}')">${esc(chip)}</button>
          `).join('')}
        </div>
        <textarea id="reqCommentInput" style="min-height:76px;" placeholder="Например: пришлите фото или что задали..."></textarea>
      </div>

      <div id="reqModalMsg" class="msg"></div>

      <div class="row" style="justify-content:flex-end; gap:8px; margin-top:4px;">
        <button class="btn secondary sm" onclick="closeModal()">Отмена</button>
        <button id="sendHwReqBtn" class="btn sm" onclick="submitHwRequestFromModal()">
          ${ICON.send}
          <span>Запросить ДЗ</span>
        </button>
      </div>
    </div>
  `;

  openModal();
}

async function submitHwRequestFromModal() {
  const btn = document.getElementById('sendHwReqBtn');
  const msg = document.getElementById('reqModalMsg');
  if (msg) msg.textContent = '';

  const dayOfWeek = Number(document.getElementById('reqDaySelect')?.value);
  const comment = document.getElementById('reqCommentInput')?.value || '';

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Отправка...';
  }

  try {
    await createHwRequest({ dayOfWeek, comment });
    closeModal();
    showToast('Запрос ДЗ отправлен админам');
  } catch (err) {
    if (msg) msg.textContent = err.message;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `${ICON.send}<span>Запросить ДЗ</span>`;
    }
  }
}

// --- Страница уведомлений / запросов ДЗ ---
function setHwRequestFilter(filter) {
  hwRequestFilter = filter === 'all' ? 'all' : 'active';
  renderRequestsPage();
}

function renderRequestsBanner() {
  const banner = document.getElementById('requestsBrowserBanner');
  if (!banner) return;

  if (typeof isIosDevice === 'function' && isIosDevice() && typeof isStandalonePwa === 'function' && !isStandalonePwa()) {
    banner.innerHTML = `
      <div class="req-banner">
        <div>
          <div class="req-banner-text"><strong>Push-уведомления на iPhone</strong></div>
          <div class="req-banner-sub">Нажмите «Поделиться» → «На экран «Домой»» и откройте Diary с иконки, чтобы получать уведомления при закрытом приложении.</div>
        </div>
      </div>
    `;
    return;
  }

  if (!('Notification' in window) || Notification.permission === 'denied') {
    banner.innerHTML = '';
    return;
  }

  if (Notification.permission === 'default') {
    banner.innerHTML = `
      <div class="req-banner">
        <div>
          <div class="req-banner-text"><strong>Push-уведомления</strong></div>
          <div class="req-banner-sub">${isAdmin()
            ? 'Будут приходить о новых запросах ДЗ даже при закрытом приложении'
            : 'Сообщат, когда админы добавят ДЗ'}</div>
        </div>
        <button type="button" class="btn sm" onclick="requestBrowserNotifPermission()">Включить</button>
      </div>
    `;
    return;
  }

  const enabled = isBrowserNotifEnabled();
  const vapidReady = typeof isWebPushConfigured === 'function' ? isWebPushConfigured() : false;
  const schemaMissing = typeof pushSchemaMissing !== 'undefined' && pushSchemaMissing;
  const subscribed = typeof pushSubscribedActive !== 'undefined' && pushSubscribedActive;

  let subText = enabled ? 'Оповещения приходят автоматически' : 'Сейчас отображаются только внутри приложения';
  if (enabled) {
    if (!vapidReady) {
      subText = 'В браузере включены. Укажите VAPID_PUBLIC_KEY в js/config.js для push при закрытом приложении';
    } else if (schemaMissing) {
      subText = 'Выполните sql/push_subscriptions.sql в Supabase для push при закрытом приложении';
    } else if (subscribed) {
      subText = 'Активны — работают на этом устройстве даже при закрытом приложении';
    }
  }

  banner.innerHTML = `
    <div class="req-banner">
      <div>
        <div class="req-banner-text">Уведомления: <strong>${enabled ? 'включены' : 'выключены'}</strong></div>
        <div class="req-banner-sub">${subText}</div>
      </div>
      <button type="button" class="btn secondary sm" onclick="toggleBrowserNotifPref()">${enabled ? 'Выключить' : 'Включить'}</button>
    </div>
  `;
}

function renderRequestsPage() {
  const list = document.getElementById('requestsList');
  const filterBar = document.getElementById('requestsFilterBar');
  const titleEl = document.getElementById('requestsPageTitle');
  if (!list) return;

  const admin = isAdmin();
  if (titleEl) titleEl.textContent = admin ? 'Уведомления ДЗ' : 'Мои запросы ДЗ';

  renderRequestsBanner();

  if (hwRequestsSchemaMissing) {
    if (filterBar) filterBar.classList.add('hidden');
    list.innerHTML = `
      <div class="empty">
        <div><strong>Таблица запросов ДЗ ещё не создана</strong></div>
        <div class="req-sql-hint">
          ${admin
            ? 'Выполните SQL-скрипт из <code>sql/homework_requests.sql</code> в Supabase SQL Editor, чтобы включить запросы и уведомления.'
            : 'Обратитесь к админу для настройки таблицы <code>homework_requests</code> в Supabase.'}
        </div>
        <button type="button" class="btn sm" onclick="loadHwRequests(false)">Проверить снова</button>
      </div>
    `;
    return;
  }

  const baseList = admin
    ? hwRequestsCache
    : hwRequestsCache.filter(r => r.user_id === currentUser.id);

  if (admin && filterBar) {
    const activeCount = baseList.filter(r => isActiveReqStatus(r.status)).length;
    const allCount = baseList.length;
    filterBar.classList.remove('hidden');
    filterBar.innerHTML = `
      <div class="segmented" style="--cols:2;">
        <div class="seg-slider" style="--idx:${hwRequestFilter === 'all' ? 1 : 0};"></div>
        <button type="button" class="${hwRequestFilter === 'active' ? 'active' : ''}" onclick="setHwRequestFilter('active')">Активные (${activeCount})</button>
        <button type="button" class="${hwRequestFilter === 'all' ? 'active' : ''}" onclick="setHwRequestFilter('all')">Все (${allCount})</button>
      </div>
    `;
  } else if (filterBar) {
    filterBar.classList.add('hidden');
    filterBar.innerHTML = '';
  }

  const visible = admin && hwRequestFilter === 'active'
    ? baseList.filter(r => isActiveReqStatus(r.status))
    : baseList;

  if (!visible.length) {
    const emptyText = admin
      ? (hwRequestFilter === 'active' ? 'Нет активных запросов ДЗ' : 'Запросов ДЗ пока не было')
      : 'Вы ещё не отправляли запросы ДЗ';
    list.innerHTML = `
      <div class="empty">
        <div>${emptyText}</div>
        <button type="button" class="btn sm" onclick="openHwRequestModal()">${ICON.bell}<span>Запросить ДЗ</span></button>
      </div>
    `;
    return;
  }

  list.innerHTML = visible.map(r => {
    const st = HW_REQUEST_STATUSES[r.status] || HW_REQUEST_STATUSES.pending;
    const authorName = safeFullName(r.profiles);
    const authorAvatar = r.profiles?.avatar_url
      ? `<img src="${esc(r.profiles.avatar_url)}" alt="${esc(authorName)}" onclick="openLightbox('${esc(r.profiles.avatar_url)}')" />`
      : esc(authorName[0].toUpperCase());
    const dayFull = getDayFullName(r.day_of_week);
    const handlerName = r.handled_by ? getMemberNameById(r.handled_by) : '';

    return `
      <article class="request-card">
        <div class="bug-card-top">
          ${admin ? `
            <div class="bug-author">
              <div class="bug-avatar">${authorAvatar}</div>
              <div>
                <div class="bug-author-name">${esc(authorName)}</div>
                <div class="bug-time">${esc(formatRequestTime(r.created_at))}</div>
              </div>
            </div>
          ` : `
            <div class="bug-time">${esc(formatRequestTime(r.created_at))}</div>
          `}
          <span class="badge ${st.badgeClass}">${st.label}</span>
        </div>

        <div class="request-day-row">
          <div class="request-day-pill">
            ${ICON.clock}
            <span>${esc(dayFull)}</span>
          </div>
        </div>

        ${r.comment ? `<div class="request-comment">${linkifyText(r.comment)}</div>` : ''}

        ${handlerName && r.status !== 'pending' ? `
          <div class="request-meta-note">
            ${r.status === 'done' ? `Выполнил(а): ${esc(handlerName)}` : `Принял(а): ${esc(handlerName)}`}
          </div>
        ` : ''}

        <div class="request-actions">
          ${admin ? `
            <button type="button" class="btn sm" onclick="goToRequestDay(${r.day_of_week})">Перейти к дню</button>
            ${r.status === 'pending' ? `
              <button type="button" class="btn secondary sm" onclick="updateHwRequestStatus(${r.id}, 'in_progress')">Принять</button>
            ` : ''}
            ${r.status !== 'done' ? `
              <button type="button" class="btn apple-tinted sm" onclick="updateHwRequestStatus(${r.id}, 'done')">Готово</button>
            ` : ''}
            <span class="req-spacer"></span>
            <button type="button" class="btn danger sm bug-del-btn" onclick="deleteHwRequest(${r.id})" title="Удалить">
              ${ICON.trash}
            </button>
          ` : `
            ${r.status === 'done' ? `
              <button type="button" class="btn sm" onclick="goToRequestDay(${r.day_of_week})">Перейти к дню</button>
            ` : ''}
            ${r.status === 'pending' && r.user_id === currentUser.id ? `
              <span class="req-spacer"></span>
              <button type="button" class="btn danger sm" onclick="deleteHwRequest(${r.id})">Отменить</button>
            ` : ''}
          `}
        </div>
      </article>
    `;
  }).join('');
}
