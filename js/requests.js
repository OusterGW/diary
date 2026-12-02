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

const HW_POLL_INTERVAL_MS = 20000;
const BROWSER_NOTIF_PREF_KEY = 'diary_browser_notif_enabled';

const HW_REQUEST_STATUSES = {
  pending: { label: 'Новый запрос', badgeClass: 'orange' },
  in_progress: { label: 'Принято', badgeClass: 'blue' },
  done: { label: 'ДЗ добавлено', badgeClass: 'green' }
};

const HW_REQUEST_CHIPS = [
  'Что задали?',
  'Прикрепите фото учебника',
  'Уточните задание'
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

function doesRequestMatchLesson(req, lesson) {
  if (!req || !lesson || isWindowLesson(lesson)) return false;
  if (req.lesson_id != null) return req.lesson_id === lesson.id;
  if (req.day_of_week !== lesson.day_of_week) return false;
  if (req.lesson_number != null && lesson.lesson_number !== req.lesson_number) return false;
  return Boolean(req.subject && lesson.subject && normSubj(req.subject) === normSubj(lesson.subject));
}

function getActiveRequestsForLesson(lesson) {
  if (!lesson) return [];
  return hwRequestsCache.filter(r => isActiveReqStatus(r.status) && doesRequestMatchLesson(r, lesson));
}

function getLessonBadgeSignature() {
  return hwRequestsCache
    .filter(r => isActiveReqStatus(r.status))
    .map(r => `${r.id}:${r.lesson_id || ''}:${r.day_of_week}:${r.lesson_number || ''}:${r.status}`)
    .join('|');
}

function findLessonForRequest(req) {
  if (!req) return null;
  if (req.lesson_id != null) {
    const byId = lessonsCache.find(l => l.id === req.lesson_id);
    if (byId) return byId;
  }
  return lessonsCache.find(l =>
    l.day_of_week === req.day_of_week
    && !isWindowLesson(l)
    && (
      (req.lesson_number != null && l.lesson_number === req.lesson_number && normSubj(l.subject) === normSubj(req.subject))
      || (req.lesson_number != null && l.lesson_number === req.lesson_number)
      || (req.subject && normSubj(l.subject) === normSubj(req.subject))
    )
  ) || null;
}

function isBrowserNotifEnabled() {
  if (!('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  return localStorage.getItem(BROWSER_NOTIF_PREF_KEY) !== '0';
}

async function requestBrowserNotifPermission() {
  if (!('Notification' in window)) {
    showToast('Этот браузер не поддерживает системные уведомления');
    return;
  }
  try {
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      localStorage.setItem(BROWSER_NOTIF_PREF_KEY, '1');
      showToast('Уведомления браузера включены');
    } else if (perm === 'denied') {
      showToast('Доступ к уведомлениям отклонён в настройках браузера');
    }
    renderRequestsBanner();
  } catch (e) {
    showToast('Не удалось запросить разрешение на уведомления');
  }
}

function toggleBrowserNotifPref() {
  const next = isBrowserNotifEnabled() ? '0' : '1';
  localStorage.setItem(BROWSER_NOTIF_PREF_KEY, next);
  renderRequestsBanner();
  showToast(next === '1' ? 'Уведомления браузера включены' : 'Уведомления браузера приостановлены');
}

function fireBrowserHwNotification(newReqs) {
  if (!newReqs.length || !isBrowserNotifEnabled()) return;
  const first = newReqs[0];
  const dayFull = DAYS.find(d => d.id === first.day_of_week)?.full || '';
  const author = safeFullName(first.profiles);
  const title = newReqs.length === 1
    ? `Запрос ДЗ: ${first.subject}`
    : `Новых запросов ДЗ: ${newReqs.length}`;
  const body = newReqs.length === 1
    ? `${author}${dayFull ? ` · ${dayFull}` : ''}${first.comment ? `\n${first.comment}` : ''}`
    : newReqs.slice(0, 3).map(r => `${r.subject} (${safeFullName(r.profiles)})`).join(', ');

  try {
    const notif = new Notification(title, {
      body,
      icon: 'icon.png',
      tag: 'diary-hw-request'
    });
    notif.onclick = () => {
      window.focus();
      switchPage('requests');
      notif.close();
    };
  } catch (e) {}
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
    const prevBadgeSig = getLessonBadgeSignature();
    const changed = !silent || JSON.stringify(rows) !== JSON.stringify(hwRequestsCache);

    if (hwRequestsLoaded) {
      if (isAdmin()) {
        const newPending = rows.filter(r =>
          !prevMap.has(r.id)
          && r.status === 'pending'
          && r.user_id !== currentUser.id
        );
        if (newPending.length) {
          const first = newPending[0];
          const text = newPending.length === 1
            ? `Новый запрос ДЗ: ${first.subject} (${safeFullName(first.profiles)})`
            : `Новых запросов ДЗ: ${newPending.length}`;
          showToast(text);
          fireBrowserHwNotification(newPending);
        }
      } else {
        const newlyDone = rows.filter(r => {
          const prev = prevMap.get(r.id);
          return r.user_id === currentUser.id && r.status === 'done' && prev && prev.status !== 'done';
        });
        if (newlyDone.length) {
          const first = newlyDone[0];
          showToast(
            newlyDone.length === 1
              ? `ДЗ по предмету «${first.subject}» добавлено!`
              : `Добавлено ДЗ по вашим запросам (${newlyDone.length})`
          );
          if (typeof loadHwData === 'function') loadHwData(true);
        }
      }
    }

    hwRequestsCache = rows;
    hwRequestsLoaded = true;
    updateRequestsBadges();

    if (changed) {
      if (currentPage === 'requests' || !silent) renderRequestsPage();
      if (isAdmin() && getLessonBadgeSignature() !== prevBadgeSig && !document.querySelector('.lesson-card.dragging')) {
        renderLessons();
      }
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
  updateRequestsBadges();
}

async function createHwRequest({ lessonId = null, dayOfWeek, lessonNumber = null, subject, comment = '' }) {
  const cleanSubject = String(subject || '').trim();
  const cleanComment = String(comment || '').trim();
  const cleanDay = Number(dayOfWeek);

  if (!cleanSubject) throw new Error('Укажите предмет или тему запроса');
  if (!(cleanDay >= 1 && cleanDay <= 5)) throw new Error('Выберите день недели');
  if (hwRequestsSchemaMissing) {
    throw new Error('Таблица homework_requests ещё не создана в Supabase');
  }

  const duplicate = hwRequestsCache.find(r =>
    r.user_id === currentUser.id
    && isActiveReqStatus(r.status)
    && (
      (lessonId != null && r.lesson_id === lessonId)
      || (lessonId == null && r.lesson_id == null && r.day_of_week === cleanDay && normSubj(r.subject) === normSubj(cleanSubject))
    )
  );
  if (duplicate) {
    throw new Error('Вы уже отправили активный запрос по этому уроку');
  }

  const payload = {
    lesson_id: lessonId || null,
    user_id: currentUser.id,
    day_of_week: cleanDay,
    lesson_number: lessonNumber || null,
    subject: cleanSubject,
    comment: cleanComment,
    status: 'pending'
  };

  hwRequestsSeq++;
  const { error } = await db.from('homework_requests').insert([payload]);
  if (error) {
    if (isMissingRequestsTableError(error)) {
      hwRequestsSchemaMissing = true;
      throw new Error('Таблица homework_requests ещё не создана в Supabase');
    }
    throw error;
  }

  await loadHwRequests(true);
  if (currentPage === 'requests') renderRequestsPage();
}

async function resolveHwRequestsForLesson(lessonId, dayOfWeek, lessonNumber, subject) {
  if (!isAdmin() || hwRequestsSchemaMissing || !hwRequestsCache.length) return 0;

  const matching = hwRequestsCache.filter(r =>
    isActiveReqStatus(r.status)
    && (
      (lessonId != null && r.lesson_id === lessonId)
      || (
        r.day_of_week === dayOfWeek
        && (
          (lessonNumber != null && r.lesson_number === lessonNumber && normSubj(r.subject) === normSubj(subject))
          || (r.lesson_id == null && r.lesson_number == null && normSubj(r.subject) === normSubj(subject))
        )
      )
    )
  );

  if (!matching.length) return 0;

  hwRequestsSeq++;
  const ids = matching.map(r => r.id);
  const { error } = await db
    .from('homework_requests')
    .update({ status: 'done', handled_by: currentUser.id })
    .in('id', ids);

  if (error) return 0;

  await loadHwRequests(true);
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
  renderRequestsPage();

  const { error } = await db
    .from('homework_requests')
    .update({ status: newStatus, handled_by: currentUser.id })
    .eq('id', reqId);

  if (error) {
    item.status = prevStatus;
    item.handled_by = prevHandledBy;
    updateRequestsBadges();
    renderRequestsPage();
    alert('Не удалось обновить статус запроса: ' + error.message);
    return;
  }

  if (!document.querySelector('.lesson-card.dragging')) renderLessons();
  showToast(`Статус: ${(HW_REQUEST_STATUSES[newStatus] || HW_REQUEST_STATUSES.pending).label}`);
}

async function deleteHwRequest(reqId, onAfter = null) {
  const item = hwRequestsCache.find(r => r.id === reqId);
  const promptText = item?.user_id === currentUser.id && !isAdmin()
    ? 'Отменить этот запрос ДЗ?'
    : 'Удалить это уведомление?';
  if (!confirm(promptText)) return;

  hwRequestsSeq++;
  const { error } = await db.from('homework_requests').delete().eq('id', reqId);
  if (error) {
    alert('Ошибка удаления: ' + error.message);
    return;
  }

  await loadHwRequests(true);
  renderRequestsPage();
  if (!document.querySelector('.lesson-card.dragging')) renderLessons();
  if (typeof onAfter === 'function') onAfter();
  showToast(item?.user_id === currentUser.id && !isAdmin() ? 'Запрос отменён' : 'Уведомление удалено');
}

function openLessonFromRequest(reqId) {
  const req = hwRequestsCache.find(r => r.id === reqId);
  if (!req) return;

  const targetLesson = findLessonForRequest(req);
  selectedDay = req.day_of_week >= 1 && req.day_of_week <= 5 ? req.day_of_week : selectedDay;
  switchPage('hw');
  updateDaysUI();
  renderLessons();

  if (targetLesson) {
    openLessonModal(targetLesson.id);
  } else if (isAdmin()) {
    openLessonModal(null, {
      lesson_number: req.lesson_number || undefined,
      subject: req.subject || ''
    });
  } else {
    showToast('Урок пока не добавлен в расписание');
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

// --- Блок запроса внутри окна просмотра урока (для учеников) ---
function renderLessonRequestSlot(lessonId, expanded = false) {
  const slot = document.getElementById('lessonReqSlot');
  const l = lessonsCache.find(x => x.id === lessonId);
  if (!slot || !l || isWindowLesson(l)) return;

  const activeReqs = getActiveRequestsForLesson(l);
  const myReq = activeReqs.find(r => r.user_id === currentUser.id);
  const othersCount = activeReqs.filter(r => r.user_id !== currentUser.id).length;
  const hasHw = Boolean((l.homework || '').trim() || (l.photo_urls || []).length);

  if (myReq) {
    const st = HW_REQUEST_STATUSES[myReq.status] || HW_REQUEST_STATUSES.pending;
    slot.innerHTML = `
      <div class="lesson-req-box">
        <div class="row" style="justify-content:space-between;">
          <span class="badge ${st.badgeClass}">${st.label}</span>
          <span class="bug-time">${esc(formatRequestTime(myReq.created_at))}</span>
        </div>
        <div class="lesson-req-info">
          ${myReq.status === 'in_progress'
            ? `${esc(getMemberNameById(myReq.handled_by))} принял(а) ваш запрос и скоро добавит ДЗ.`
            : 'Уведомление отправлено админам. Как только ДЗ добавят, статус обновится.'}
        </div>
        ${myReq.comment ? `<div class="request-comment">${esc(myReq.comment)}</div>` : ''}
        ${myReq.status === 'pending' ? `
          <div class="row" style="justify-content:flex-end;">
            <button type="button" class="btn danger sm" onclick="deleteHwRequest(${myReq.id}, () => renderLessonRequestSlot(${lessonId}))">
              Отменить запрос
            </button>
          </div>
        ` : ''}
      </div>
    `;
    return;
  }

  if (!expanded) {
    slot.innerHTML = `
      ${othersCount ? `<div class="lesson-req-info">Одноклассники уже отправили запрос по этому уроку (${othersCount})</div>` : ''}
      <button type="button" class="btn ${hasHw ? 'secondary' : ''} sm" style="width:100%;" onclick="renderLessonRequestSlot(${lessonId}, true)">
        ${ICON.bell}
        <span>${hasHw ? 'Уточнить / запросить обновление ДЗ' : 'Запросить ДЗ у админов'}</span>
      </button>
    `;
    return;
  }

  slot.innerHTML = `
    <div class="lesson-req-box">
      ${othersCount ? `<div class="lesson-req-info">Одноклассники уже отправили запрос (${othersCount}), можно добавить свой комментарий.</div>` : ''}
      <div class="req-chips">
        ${HW_REQUEST_CHIPS.map(chip => `
          <button type="button" class="req-chip" onclick="applyRequestChip('lessonReqComment', '${esc(chip)}')">${esc(chip)}</button>
        `).join('')}
      </div>
      <textarea id="lessonReqComment" rows="2" style="min-height:66px;" placeholder="Комментарий админам (необязательно)..."></textarea>
      <div id="lessonReqMsg" class="msg"></div>
      <div class="row" style="justify-content:flex-end; gap:8px;">
        <button type="button" class="btn secondary sm" onclick="renderLessonRequestSlot(${lessonId}, false)">Отмена</button>
        <button type="button" id="lessonReqSendBtn" class="btn sm" onclick="submitLessonHwRequest(${lessonId})">
          ${ICON.send}
          <span>Отправить</span>
        </button>
      </div>
    </div>
  `;
}

async function submitLessonHwRequest(lessonId) {
  const l = lessonsCache.find(x => x.id === lessonId);
  if (!l) return;

  const btn = document.getElementById('lessonReqSendBtn');
  const msg = document.getElementById('lessonReqMsg');
  const comment = document.getElementById('lessonReqComment')?.value || '';
  if (msg) msg.textContent = '';

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Отправка...';
  }

  try {
    await createHwRequest({
      lessonId: l.id,
      dayOfWeek: l.day_of_week,
      lessonNumber: l.lesson_number,
      subject: l.subject,
      comment
    });
    renderLessonRequestSlot(lessonId, false);
    showToast('Уведомление отправлено админам');
  } catch (err) {
    if (msg) msg.textContent = err.message;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `${ICON.send}<span>Отправить</span>`;
    }
  }
}

// --- Модальное окно создания запроса ДЗ ---
function openHwRequestModal(preDay = selectedDay, preLessonId = null) {
  const dayVal = preDay >= 1 && preDay <= 5 ? preDay : 1;

  document.getElementById('modalContent').innerHTML = `
    <div class="modal-head">
      <h3>Запросить ДЗ</h3>
      <button class="close-x" onclick="closeModal()">${ICON.close}</button>
    </div>
    <div class="stack">
      <div class="field">
        <label>День недели</label>
        <select id="reqDaySelect" onchange="updateReqLessonOptions()">
          ${DAYS.map(d => `<option value="${d.id}" ${d.id === dayVal ? 'selected' : ''}>${esc(d.full)}</option>`).join('')}
        </select>
      </div>

      <div class="field">
        <label>Урок</label>
        <select id="reqLessonSelect" onchange="handleReqLessonChange()"></select>
      </div>

      <div id="reqCustomSubjectWrap" class="field hidden">
        <label>Предмет или тема</label>
        <input id="reqCustomSubjectInput" list="subjectSuggestions" type="text" placeholder="Например: Алгебра или Весь день" />
      </div>

      <div class="field">
        <label>Комментарий для админов (необязательно)</label>
        <div class="req-chips">
          ${HW_REQUEST_CHIPS.map(chip => `
            <button type="button" class="req-chip" onclick="applyRequestChip('reqCommentInput', '${esc(chip)}')">${esc(chip)}</button>
          `).join('')}
        </div>
        <textarea id="reqCommentInput" style="min-height:74px;" placeholder="Что именно нужно добавить или уточнить..."></textarea>
      </div>

      <div id="reqModalMsg" class="msg"></div>

      <div class="row" style="justify-content:flex-end; gap:8px; margin-top:4px;">
        <button class="btn secondary sm" onclick="closeModal()">Отмена</button>
        <button id="sendHwReqBtn" class="btn sm" onclick="submitHwRequestFromModal()">
          ${ICON.send}
          <span>Отправить админам</span>
        </button>
      </div>
    </div>
  `;

  updateReqLessonOptions(preLessonId);
  openModal();
}

function updateReqLessonOptions(preLessonId = null) {
  const day = Number(document.getElementById('reqDaySelect')?.value) || selectedDay;
  const select = document.getElementById('reqLessonSelect');
  if (!select) return;

  const dayLessons = lessonsCache
    .filter(l => l.day_of_week === day && !isWindowLesson(l))
    .sort((a, b) => a.lesson_number - b.lesson_number || a.id - b.id);

  const opts = dayLessons.map(l => {
    const emptyHw = !String(l.homework || '').trim() && !(l.photo_urls || []).length;
    return `<option value="${l.id}">${l.lesson_number}. ${esc(l.subject)}${emptyHw ? ' (нет ДЗ)' : ''}</option>`;
  });
  opts.push('<option value="custom">Другой предмет / весь день</option>');
  select.innerHTML = opts.join('');

  if (preLessonId && dayLessons.some(l => l.id === preLessonId)) {
    select.value = String(preLessonId);
  } else if (dayLessons.length) {
    const firstWithoutHw = dayLessons.find(l => !String(l.homework || '').trim() && !(l.photo_urls || []).length);
    select.value = String((firstWithoutHw || dayLessons[0]).id);
  } else {
    select.value = 'custom';
  }

  handleReqLessonChange();
}

function handleReqLessonChange() {
  const select = document.getElementById('reqLessonSelect');
  const wrap = document.getElementById('reqCustomSubjectWrap');
  if (!select || !wrap) return;
  wrap.classList.toggle('hidden', select.value !== 'custom');
}

async function submitHwRequestFromModal() {
  const btn = document.getElementById('sendHwReqBtn');
  const msg = document.getElementById('reqModalMsg');
  if (msg) msg.textContent = '';

  const dayOfWeek = Number(document.getElementById('reqDaySelect')?.value);
  const lessonVal = document.getElementById('reqLessonSelect')?.value;
  const comment = document.getElementById('reqCommentInput')?.value || '';

  let lessonId = null;
  let lessonNumber = null;
  let subject = '';

  if (lessonVal && lessonVal !== 'custom') {
    const lesson = lessonsCache.find(l => l.id === Number(lessonVal));
    if (lesson) {
      lessonId = lesson.id;
      lessonNumber = lesson.lesson_number;
      subject = lesson.subject;
    }
  } else {
    subject = document.getElementById('reqCustomSubjectInput')?.value.trim() || '';
  }

  if (!subject) {
    if (msg) msg.textContent = 'Выберите урок или введите название предмета';
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Отправка...';
  }

  try {
    await createHwRequest({ lessonId, dayOfWeek, lessonNumber, subject, comment });
    closeModal();
    showToast('Уведомление отправлено админам');
  } catch (err) {
    if (msg) msg.textContent = err.message;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `${ICON.send}<span>Отправить админам</span>`;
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

  if (!isAdmin() || !('Notification' in window) || Notification.permission === 'denied') {
    banner.innerHTML = '';
    return;
  }

  if (Notification.permission === 'default') {
    banner.innerHTML = `
      <div class="req-banner">
        <div>
          <div class="req-banner-text"><strong>Уведомления браузера</strong></div>
          <div class="req-banner-sub">Покажут новый запрос ДЗ, пока приложение открыто</div>
        </div>
        <button type="button" class="btn sm" onclick="requestBrowserNotifPermission()">Включить</button>
      </div>
    `;
    return;
  }

  const enabled = isBrowserNotifEnabled();
  banner.innerHTML = `
    <div class="req-banner">
      <div>
        <div class="req-banner-text">Уведомления браузера: <strong>${enabled ? 'включены' : 'выключены'}</strong></div>
        <div class="req-banner-sub">${enabled ? 'Новые запросы ДЗ будут приходить всплывающим окном' : 'Сейчас видны только внутри приложения'}</div>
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
      ? (hwRequestFilter === 'active' ? 'Нет активных запросов на ДЗ' : 'Запросов ДЗ пока не было')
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
    const dayFull = DAYS.find(d => d.id === r.day_of_week)?.full || '';
    const lessonParts = [
      dayFull,
      r.lesson_number ? `${r.lesson_number} урок` : '',
      r.subject
    ].filter(Boolean);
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

        <div class="request-lesson-pill">
          ${ICON.clock}
          <span>${lessonParts.map(esc).join(' · ')}</span>
        </div>

        ${r.comment ? `<div class="request-comment">${linkifyText(r.comment)}</div>` : ''}

        ${handlerName && r.status !== 'pending' ? `
          <div class="request-meta-note">
            ${r.status === 'done' ? `ДЗ добавил(а): ${esc(handlerName)}` : `Принял(а): ${esc(handlerName)}`}
          </div>
        ` : ''}

        <div class="request-actions">
          ${admin ? `
            ${r.status !== 'done' ? `
              <button type="button" class="btn sm" onclick="openLessonFromRequest(${r.id})">${ICON.edit}<span>Добавить ДЗ</span></button>
            ` : `
              <button type="button" class="btn secondary sm" onclick="openLessonFromRequest(${r.id})">Открыть урок</button>
            `}
            ${r.status === 'pending' ? `
              <button type="button" class="btn secondary sm" onclick="updateHwRequestStatus(${r.id}, 'in_progress')">Принять</button>
            ` : ''}
            ${r.status !== 'done' ? `
              <button type="button" class="btn secondary sm" onclick="updateHwRequestStatus(${r.id}, 'done')">Готово</button>
            ` : ''}
            <span class="req-spacer"></span>
            <button type="button" class="btn danger sm bug-del-btn" onclick="deleteHwRequest(${r.id})" title="Удалить">
              ${ICON.trash}
            </button>
          ` : `
            ${r.status === 'done' ? `
              <button type="button" class="btn sm" onclick="openLessonFromRequest(${r.id})">Открыть урок</button>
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
