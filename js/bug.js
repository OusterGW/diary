let bugsCache = [];
let bugsLoadedOnce = false;
let pendingBugMedia = [];
let bugsPollTimer = null;
let bugsChannel = null;
let bugsRealtimeTimer = null;
let bugsInFlight = 0;
let lastBugsPollAt = 0;
let bugCommentsByBugId = {};
let bugCommentsSchemaMissing = false;
const notifiedBugIds = new Set();
const expandedResolvedBugIds = new Set();

function toggleResolvedBugCard(bugId) {
  if (expandedResolvedBugIds.has(bugId)) expandedResolvedBugIds.delete(bugId);
  else expandedResolvedBugIds.add(bugId);
  renderBugs();
}


const BUG_STATUSES = {
  pending: { label: 'На проверке', badgeClass: 'orange' },
  in_progress: { label: 'Решается', badgeClass: 'blue' },
  resolved: { label: 'Решено', badgeClass: 'green' },
  cancelled: { label: 'Отменён', badgeClass: 'gray' }
};

function getPendingBugsCount() {
  return bugsCache.filter(b => b && b.status === 'pending').length;
}

function updateBugsBadges() {
  const owner = typeof isSuperAdmin === 'function' && isSuperAdmin();
  const pendingCount = owner ? getPendingBugsCount() : 0;
  const badgeEl = document.getElementById('menuBugsBadge');
  if (badgeEl) {
    badgeEl.textContent = pendingCount > 99 ? '99+' : String(pendingCount);
    badgeEl.classList.toggle('hidden', !owner || pendingCount === 0);
  }
  if (typeof updateNotificationWarningBadges === 'function') {
    updateNotificationWarningBadges();
  }
}

function scheduleBugsRefresh() {
  clearTimeout(bugsRealtimeTimer);
  bugsRealtimeTimer = setTimeout(() => {
    if (!db || !currentUser || currentProfile?.role !== 'super_admin') return;
    loadBugs(true);
  }, 200);
}

function startBugsNotifications() {
  stopBugsNotifications();
  if (!db || !currentUser || currentProfile?.role !== 'super_admin') return;
  if (typeof db.channel === 'function') {
    try {
      bugsChannel = db
        .channel('bugs-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bug_reports' }, () => scheduleBugsRefresh())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bug_comments' }, () => scheduleBugsRefresh())
        .subscribe();
    } catch (e) {
      bugsChannel = null;
    }
  }
  bugsPollTimer = setInterval(() => {
    if (!db || !currentUser || currentProfile?.role !== 'super_admin' || bugsInFlight > 0) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    loadBugs(true);
  }, 60000);
}

function stopBugsNotifications() {
  clearTimeout(bugsRealtimeTimer);
  bugsRealtimeTimer = null;
  if (bugsChannel) {
    try { db?.removeChannel?.(bugsChannel); } catch (e) {}
    bugsChannel = null;
  }
  if (bugsPollTimer) {
    clearInterval(bugsPollTimer);
    bugsPollTimer = null;
  }
}

function resetBugsState() {
  stopBugsNotifications();
  bugsCache = [];
  bugsLoadedOnce = false;
  bugCommentsByBugId = {};
  bugCommentsSchemaMissing = false;
  notifiedBugIds.clear();
  expandedResolvedBugIds.clear();
  updateBugsBadges();
}

function handleBugsResume() {
  if (!db || !currentUser || !appReady || currentProfile?.role !== 'super_admin' || bugsInFlight > 0) return;
  if (typeof document !== 'undefined' && document.visibilityState && document.visibilityState !== 'visible') return;
  if (Date.now() - lastBugsPollAt < 5000) return;
  loadBugs(true);
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', handleBugsResume);
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('focus', handleBugsResume);
}

function formatBugTime(iso) {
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

function normalizeBugMedia(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList.map(item => {
    if (typeof item === 'string') {
      const isVid = /\.(mp4|mov|webm|m4v|ogg)(\?|$)/i.test(item);
      return { url: item, type: isVid ? 'video' : 'image' };
    }
    return {
      url: item?.url || '',
      type: item?.type === 'video' ? 'video' : 'image'
    };
  }).filter(x => x.url);
}

async function loadBugComments(bugIds) {
  if (!db || !currentUser || !Array.isArray(bugIds) || !bugIds.length) {
    bugCommentsByBugId = {};
    return;
  }
  try {
    let q = db.from('bug_comments').select('*, profiles(full_name, avatar_url, role)');
    if (typeof q.in === 'function') q = q.in('bug_id', bugIds);
    const { data, error } = await q.order('created_at', { ascending: true });
    if (error) {
      if (/bug_comments|does not exist|42P01|PGRST205/i.test(error.message || '')) {
        bugCommentsSchemaMissing = true;
      }
      return;
    }
    bugCommentsSchemaMissing = false;
    const grouped = {};
    for (const c of (data || [])) {
      if (!c || c.bug_id == null) continue;
      if (!grouped[c.bug_id]) grouped[c.bug_id] = [];
      grouped[c.bug_id].push(c);
    }
    bugCommentsByBugId = grouped;
  } catch (e) {}
}

async function loadBugs(silent = false) {
  if (!db || !currentUser) return;
  const list = document.getElementById('bugsList');
  bugsInFlight++;
  lastBugsPollAt = Date.now();
  try {
    const { data, error } = await db
      .from('bug_reports')
      .select('*, profiles(full_name, avatar_url)')
      .order('created_at', { ascending: false });

    if (error) {
      if (!silent && list) list.innerHTML = `<div class="empty">${esc(error.message)}</div>`;
      return;
    }

    const rows = data || [];
    const prevCommentsSig = JSON.stringify(bugCommentsByBugId);
    await loadBugComments(rows.map(b => b.id));
    const commentsChanged = JSON.stringify(bugCommentsByBugId) !== prevCommentsSig;
    const changed = commentsChanged || !bugsLoadedOnce || !silent || JSON.stringify(rows) !== JSON.stringify(bugsCache);

    if (bugsLoadedOnce && typeof isSuperAdmin === 'function' && isSuperAdmin()) {
      const prevIds = new Set(bugsCache.map(b => b.id));
      const newPending = rows.filter(b =>
        !prevIds.has(b.id)
        && b.status === 'pending'
        && b.user_id !== currentUser?.id
        && !notifiedBugIds.has(b.id)
      );
      if (newPending.length) {
        newPending.forEach(b => notifiedBugIds.add(b.id));
        const first = newPending[0];
        const authorName = (first.profiles?.full_name || 'Пользователь').trim();
        const toastMsg = newPending.length === 1
          ? `Новый баг от ${authorName}: ${first.title}`
          : `Новых багов и отзывов: ${newPending.length}`;
        showToast(toastMsg);
        if (typeof fireBrowserNotification === 'function') {
          const notifBody = newPending.length === 1
            ? `${authorName}: ${first.title}`
            : `Поступило новых отчётов: ${newPending.length}`;
          fireBrowserNotification('Новый баг или отзыв', notifBody, 'bugs', `diary-bug-live-${first.id}`);
        }
      }
    }

    if (!changed) {
      updateBugsBadges();
      if (list && !list.innerHTML.trim() && (typeof currentPage === 'undefined' || currentPage === 'bugs' || !silent)) {
        renderBugs();
      }
      return;
    }

    bugsLoadedOnce = true;
    bugsCache = rows;
    updateBugsBadges();
    if (typeof currentPage === 'undefined' || currentPage === 'bugs' || !silent) {
      renderBugs();
    }
  } finally {
    bugsInFlight = Math.max(0, bugsInFlight - 1);
  }
}

function renderBugs() {
  updateBugsBadges();
  const list = document.getElementById('bugsList');
  if (!list) return;

  const ownerView = isSuperAdmin();
  const statusRank = s => (s === 'resolved' ? 1 : (s === 'cancelled' ? 2 : 0));
  let visibleBugs = ownerView
    ? bugsCache
    : bugsCache.filter(b => b.user_id === currentUser.id && b.status !== 'cancelled');
  visibleBugs = visibleBugs.slice().sort((a, b) => statusRank(a.status) - statusRank(b.status));

  if (!visibleBugs.length) {
    list.innerHTML = `
      <div class="empty">
        <div>${ownerView ? 'Пока никто не отправлял баги' : 'Вы ещё не отправляли баги'}</div>
      </div>
    `;
    return;
  }

  list.innerHTML = visibleBugs.map(b => {
    const st = BUG_STATUSES[b.status] || BUG_STATUSES.pending;
    const media = normalizeBugMedia(b.media_urls);
    const authorName = (b.profiles?.full_name || 'Пользователь').trim();
    const authorAvatar = b.profiles?.avatar_url
      ? `<img src="${esc(b.profiles.avatar_url)}" alt="${esc(authorName)}" loading="lazy" decoding="async" onclick="openLightbox('${esc(b.profiles.avatar_url)}')" />`
      : esc(authorName[0].toUpperCase());

    const mediaHtml = media.length ? `
      <div class="bug-media-grid">
        ${media.map(m => m.type === 'video'
      ? `<div class="bug-media-item video"><video src="${esc(m.url)}" controls playsinline preload="metadata"></video></div>`
      : `<div class="bug-media-item is-loading"><img src="${esc(m.url)}" alt="Фото бага" loading="lazy" decoding="async" onclick="openLightbox('${esc(m.url)}')" /></div>`
    ).join('')}
      </div>
    ` : '';

    const comments = bugCommentsByBugId[b.id] || [];
    const commentsListHtml = comments.length ? `
      <div class="bug-comments-list">
        ${comments.map(c => {
          const cAuthor = (c.profiles?.full_name || 'Пользователь').trim();
          const cRole = c.profiles?.role === 'super_admin'
            ? '<span class="bug-comment-role">Главный админ</span>'
            : '';
          const canDel = ownerView || c.user_id === currentUser.id;
          return `
            <div class="bug-comment-item">
              <div class="bug-comment-head">
                <div class="bug-comment-meta">
                  <span class="bug-comment-author">${esc(cAuthor)}</span>
                  ${cRole}
                  <span class="bug-comment-time">${esc(formatBugTime(c.created_at))}</span>
                </div>
                ${canDel ? `<button type="button" class="bug-comment-del" onclick="deleteBugComment(${b.id}, ${c.id})" aria-label="Удалить комментарий">&times;</button>` : ''}
              </div>
              <div class="bug-comment-body">${linkifyText(c.body)}</div>
            </div>
          `;
        }).join('')}
      </div>
    ` : '';

    const commentsSectionHtml = `
      <div class="bug-comments-section">
        ${commentsListHtml}
        ${b.status !== 'cancelled' ? `
          <div class="bug-comment-form">
            <input type="text" id="bugCommentInput_${b.id}" class="bug-comment-input" placeholder="Добавить комментарий..." onkeydown="if(event.key==='Enter'){event.preventDefault();submitBugComment(${b.id});}" />
            <button type="button" id="bugCommentSend_${b.id}" class="btn sm bug-comment-send" onclick="submitBugComment(${b.id})">Отправить</button>
          </div>
        ` : ''}
      </div>
    `;

    if (b.status === 'resolved' && !expandedResolvedBugIds.has(b.id)) {
      return `
        <article class="bug-card is-resolved" onclick="toggleResolvedBugCard(${b.id})" role="button" tabindex="0">
          <div class="bug-resolved-compact-row">
            <div class="bug-resolved-main">
              <div class="bug-resolved-title">${esc(b.title)}</div>
              <div class="bug-resolved-meta">${ownerView ? `${esc(authorName)} · ` : ''}${esc(formatBugTime(b.created_at))}</div>
            </div>
            <div class="bug-resolved-right">
              <span class="badge ${st.badgeClass}">${st.label}</span>
              <span class="bug-resolved-chev" aria-hidden="true">⌄</span>
            </div>
          </div>
        </article>
      `;
    }

    return `
      <article class="bug-card ${b.status === 'cancelled' ? 'is-cancelled' : ''} ${b.status === 'resolved' ? 'is-resolved is-expanded' : ''}">
        <div class="bug-card-top">
          ${ownerView ? `
            <div class="bug-author">
              <div class="bug-avatar">${authorAvatar}</div>
              <div>
                <div class="bug-author-name">${esc(authorName)}</div>
                <div class="bug-time">${esc(formatBugTime(b.created_at))}</div>
              </div>
            </div>
          ` : `
            <div class="bug-time">${esc(formatBugTime(b.created_at))}</div>
          `}
          <div class="row" style="gap:6px; align-items:center;">
            <span class="badge ${st.badgeClass}">${st.label}</span>
            ${b.status === 'resolved' ? `<button type="button" class="bug-resolved-collapse-btn" onclick="event.stopPropagation(); toggleResolvedBugCard(${b.id})">Свернуть</button>` : ''}
          </div>
        </div>

        <div class="bug-title">${esc(b.title)}</div>

        ${b.description ? `<div class="bug-text">${linkifyText(b.description)}</div>` : ''}

        ${b.steps ? `
          <div class="bug-steps">
            <div class="bug-steps-label">Путь воспроизведения</div>
            <div>${esc(b.steps)}</div>
          </div>
        ` : ''}

        ${mediaHtml}

        ${commentsSectionHtml}

        ${ownerView ? `
          <div class="bug-admin-bar">
            <div class="segmented bug-status-seg" style="--cols:3;">
              <div class="seg-slider" style="--idx:${b.status === 'in_progress' ? 1 : b.status === 'resolved' ? 2 : 0}; opacity:${b.status === 'cancelled' ? 0 : 1};"></div>
              <button type="button" class="${b.status === 'pending' ? 'active' : ''}" onclick="updateBugStatus(${b.id}, 'pending')">На проверке</button>
              <button type="button" class="${b.status === 'in_progress' ? 'active' : ''}" onclick="updateBugStatus(${b.id}, 'in_progress')">Решается</button>
              <button type="button" class="${b.status === 'resolved' ? 'active' : ''}" onclick="updateBugStatus(${b.id}, 'resolved')">Решено</button>
            </div>
            <button type="button" class="btn danger sm bug-del-btn" onclick="deleteBug(${b.id})" title="Удалить">
              ${ICON.trash}
            </button>
          </div>
        ` : `
          <div class="bug-user-actions">
            <button type="button" class="btn danger sm" onclick="cancelOwnBug(${b.id})">
              ${ICON.trash}
              <span>Удалить</span>
            </button>
          </div>
        `}
      </article>
    `;
  }).join('');

  if (typeof bindSmoothPhotoContainers === 'function') {
    bindSmoothPhotoContainers(list, '.bug-media-item');
  }
}

function openBugModal() {
  pendingBugMedia = [];

  document.getElementById('modalContent').innerHTML = `
    <div class="modal-head">
      <h3>Отправить баг</h3>
      <button class="close-x" onclick="closeModal()">${ICON.close}</button>
    </div>
    <div class="stack">
      <div class="field">
        <label>Название бага</label>
        <input id="bugTitleInput" type="text" placeholder="Коротко: что сломалось" />
      </div>

      <div class="field">
        <label>Описание</label>
        <textarea id="bugDescInput" placeholder="Опишите проблему подробнее..."></textarea>
      </div>

      <div class="field">
        <label>Путь воспроизведения</label>
        <textarea id="bugStepsInput" style="min-height:74px;" placeholder="1. Открыл вкладку...&#10;2. Нажал на...&#10;3. Произошло..."></textarea>
      </div>

      <div class="field">
        <label>Фото или видео</label>
        <div id="bugMediaPreview" class="photo-grid"></div>
        <label class="upload-zone">
          ${ICON.photoSm}
          <span>Прикрепить фото или видео</span>
          <input type="file" accept="image/*,video/*" multiple class="hidden" onchange="handleBugMediaSelect(this.files); this.value='';" />
        </label>
      </div>

      <div id="bugMsg" class="msg"></div>

      <div class="row" style="justify-content:flex-end; gap:8px; margin-top:4px;">
        <button class="btn secondary sm" onclick="closeModal()">Отмена</button>
        <button id="sendBugBtn" class="btn sm" onclick="submitBugReport()">Отправить</button>
      </div>
    </div>
  `;
  openModal();
}

function handleBugMediaSelect(fileList) {
  const msg = document.getElementById('bugMsg');
  if (msg) msg.textContent = '';

  for (const file of fileList) {
    const isVideo = file.type.startsWith('video/');
    if (isVideo && file.size > 45 * 1024 * 1024) {
      if (msg) msg.textContent = 'Видео должно быть не больше 45 МБ';
      continue;
    }
    pendingBugMedia.push({
      file,
      type: isVideo ? 'video' : 'image',
      preview: URL.createObjectURL(file)
    });
  }
  renderBugMediaPreview();
}

function renderBugMediaPreview() {
  const grid = document.getElementById('bugMediaPreview');
  if (!grid) return;
  const backdrop = document.getElementById('modalBackdrop');
  const modal = document.getElementById('modalContent');
  const isOpen = Boolean(backdrop?.classList.contains('open') && modal);
  const prevH = isOpen ? (modal.offsetHeight || 0) : 0;

  grid.innerHTML = pendingBugMedia.map((item, idx) => `
    <div class="photo-item">
      ${item.type === 'video'
      ? `<video src="${item.preview}" muted playsinline controls style="width:100%;max-height:280px;display:block;"></video><span class="video-pill">Видео</span>`
      : `<img src="${item.preview}" onclick="openLightbox('${item.preview}')" alt="" />`
    }
      <button type="button" class="photo-del" onclick="removePendingBugMedia(${idx})">${ICON.close}</button>
    </div>
  `).join('');

  if (modal && typeof bindModalPhotoExpand === 'function') {
    bindModalPhotoExpand(modal);
  }
  if (isOpen && prevH > 0 && typeof animateModalHeight === 'function') {
    animateModalHeight(modal, prevH);
  }
}

function removePendingBugMedia(idx) {
  const item = pendingBugMedia[idx];
  if (item?.preview) URL.revokeObjectURL(item.preview);
  pendingBugMedia.splice(idx, 1);
  renderBugMediaPreview();
}

async function submitBugReport() {
  const btn = document.getElementById('sendBugBtn');
  const msg = document.getElementById('bugMsg');
  msg.textContent = '';

  const title = document.getElementById('bugTitleInput').value.trim();
  const description = document.getElementById('bugDescInput').value.trim();
  const steps = document.getElementById('bugStepsInput').value.trim();

  if (!title) {
    msg.textContent = 'Введите название бага';
    return;
  }

  btn.disabled = true;
  btn.textContent = pendingBugMedia.length ? 'Загрузка файлов...' : 'Отправка...';

  try {
    const uploadedMedia = [];

    for (const item of pendingBugMedia) {
      let bodyToUpload = item.file;
      let ext = (item.file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
      let contentType = item.file.type || 'application/octet-stream';

      if (item.type === 'image') {
        bodyToUpload = await compressImage(item.file, 1280, 0.78);
        ext = 'jpg';
        contentType = 'image/jpeg';
      }

      const path = `${currentUser.id}/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
      const { error: upErr } = await db.storage.from('bug-media').upload(path, bodyToUpload, { contentType });
      if (upErr) throw upErr;

      const { data: pub } = db.storage.from('bug-media').getPublicUrl(path);
      uploadedMedia.push({ url: pub.publicUrl, type: item.type });
    }

    const { data: insertedBug, error } = await db.from('bug_reports').insert([{
      user_id: currentUser.id,
      title,
      description,
      steps,
      media_urls: uploadedMedia,
      status: 'pending'
    }]).select('id').single();

    if (error) throw error;

    pendingBugMedia.forEach(i => i.preview && URL.revokeObjectURL(i.preview));
    pendingBugMedia = [];
    closeModal();
    await loadBugs();
    showToast('Баг отправлен — статус «На проверке»');
    if (insertedBug?.id && typeof triggerBugReportPush === 'function') {
      triggerBugReportPush(insertedBug.id);
    }
  } catch (err) {
    msg.textContent = err.message;
    btn.disabled = false;
    btn.textContent = 'Отправить';
  }
}

async function updateBugStatus(bugId, newStatus) {
  const item = bugsCache.find(b => b.id === bugId);
  if (!item || item.status === newStatus) return;

  const prevStatus = item.status;
  item.status = newStatus;
  renderBugs();

  const { error } = await db.from('bug_reports').update({ status: newStatus }).eq('id', bugId);
  if (error) {
    item.status = prevStatus;
    renderBugs();
    await showIosAlert('Не удалось обновить статус: ' + error.message, 'Ошибка');
  } else {
    showToast(`Статус: ${BUG_STATUSES[newStatus].label}`);
    if (typeof triggerBugStatusPush === 'function') {
      triggerBugStatusPush(bugId);
    }
  }
}

async function cancelOwnBug(bugId) {
  const item = bugsCache.find(b => b.id === bugId);
  if (!item) return;
  const ok = await showIosConfirm('Удалить этот отчёт о баге?', { title: 'Удаление отчёта', danger: true });
  if (!ok) return;

  const prevStatus = item.status;
  item.status = 'cancelled';
  renderBugs();

  const { error } = await db
    .from('bug_reports')
    .update({ status: 'cancelled' })
    .eq('id', bugId)
    .eq('user_id', currentUser.id);

  if (error) {
    item.status = prevStatus;
    renderBugs();
    const isConstraintErr = /bug_reports_status_check|violates check constraint|row-level security/i.test(error.message || '');
    const text = isConstraintErr
      ? 'База данных ещё не обновлена для отмены багов. Нужно выполнить SQL из sql/bug_reports_cancel.sql в Supabase.'
      : 'Не удалось удалить отчёт: ' + error.message;
    await showIosAlert(text, 'Ошибка');
    return;
  }
  showToast('Отчёт удалён');
}

async function deleteBug(bugId) {
  const ok = await showIosConfirm('Удалить этот отчёт о баге?', { title: 'Удаление отчёта', danger: true });
  if (!ok) return;
  const { error } = await db.from('bug_reports').delete().eq('id', bugId);
  if (error) {
    await showIosAlert('Ошибка удаления: ' + error.message, 'Ошибка');
    return;
  }
  await loadBugs();
  showToast('Отчёт удалён');
}

async function submitBugComment(bugId) {
  const input = document.getElementById(`bugCommentInput_${bugId}`);
  const btn = document.getElementById(`bugCommentSend_${bugId}`);
  const body = (input?.value || '').trim();
  if (!body || !db || !currentUser) return;

  if (input) input.disabled = true;
  if (btn) btn.disabled = true;

  try {
    const { data, error } = await db
      .from('bug_comments')
      .insert([{ bug_id: bugId, user_id: currentUser.id, body }])
      .select('*, profiles(full_name, avatar_url, role)')
      .single();

    if (error) {
      const missing = /bug_comments|does not exist|42P01|PGRST205/i.test(error.message || '');
      if (missing) bugCommentsSchemaMissing = true;
      await showIosAlert(
        missing
          ? 'Для комментариев нужно выполнить SQL из sql/bug_comments.sql в Supabase.'
          : ('Ошибка: ' + error.message),
        missing ? 'Обновите базу данных' : 'Ошибка'
      );
      if (input) input.disabled = false;
      if (btn) btn.disabled = false;
      return;
    }

    const row = data || {
      id: Date.now(),
      bug_id: bugId,
      user_id: currentUser.id,
      body,
      created_at: new Date().toISOString(),
      profiles: {
        full_name: currentProfile?.full_name || 'Пользователь',
        avatar_url: currentProfile?.avatar_url || null,
        role: currentProfile?.role || 'user'
      }
    };
    if (!bugCommentsByBugId[bugId]) bugCommentsByBugId[bugId] = [];
    bugCommentsByBugId[bugId].push(row);
    if (input) input.value = '';
    renderBugs();
    showToast('Комментарий добавлен');
  } catch (err) {
    await showIosAlert('Ошибка: ' + (err?.message || 'не удалось отправить комментарий'), 'Ошибка');
    if (input) input.disabled = false;
    if (btn) btn.disabled = false;
  }
}

async function deleteBugComment(bugId, commentId) {
  const ok = await showIosConfirm('Удалить комментарий?', {
    title: 'Удалить комментарий',
    okText: 'Удалить',
    danger: true
  });
  if (!ok || !db) return;

  const { error } = await db.from('bug_comments').delete().eq('id', commentId);
  if (error) {
    await showIosAlert('Ошибка: ' + error.message, 'Ошибка');
    return;
  }

  if (Array.isArray(bugCommentsByBugId[bugId])) {
    bugCommentsByBugId[bugId] = bugCommentsByBugId[bugId].filter(c => c.id !== commentId);
  }
  renderBugs();
  showToast('Комментарий удалён');
}