let currentUser = null;
let currentProfile = null;
const STUDENT_VIEW_STORAGE_KEY = 'diary_student_preview';
let avatarUploading = false;
let avatarPreviewUrl = null;
let draftAvatarColor = '';
let avatarPaletteOpen = false;
let avatarHsv = { h: 210, s: 0.96, v: 1 };
const AVATAR_ACCENT_PRESETS = ['#0a84ff', '#af52de', '#ff2d55', '#ff9500', '#30d158', '#32ade6', '#5856d6'];

function hsvToHex(h, s, v) {
  const hue = ((Number(h) || 0) % 360 + 360) % 360;
  const sat = Math.max(0, Math.min(1, Number(s) || 0));
  const val = Math.max(0, Math.min(1, Number(v) || 0));
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  let r1 = 0, g1 = 0, b1 = 0;
  if (hue < 60) [r1, g1, b1] = [c, x, 0];
  else if (hue < 120) [r1, g1, b1] = [x, c, 0];
  else if (hue < 180) [r1, g1, b1] = [0, c, x];
  else if (hue < 240) [r1, g1, b1] = [0, x, c];
  else if (hue < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  const toHex = n => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}

function hexToHsv(hex) {
  const c = normalizeAvatarColor(hex) || '#0a84ff';
  const r = parseInt(c.slice(1, 3), 16) / 255;
  const g = parseInt(c.slice(3, 5), 16) / 255;
  const b = parseInt(c.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * (((b - r) / d) + 2);
    else h = 60 * (((r - g) / d) + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

function normalizeAvatarColor(val) {
  const s = String(val || '').trim();
  return /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : '';
}

function getLocalAvatarColor(uid) {
  if (!uid) return '';
  try {
    return normalizeAvatarColor(localStorage.getItem(`diary_avatar_color_${uid}`));
  } catch (e) {
    return '';
  }
}

function setLocalAvatarColor(uid, color) {
  if (!uid) return;
  const clean = normalizeAvatarColor(color);
  try {
    if (clean) localStorage.setItem(`diary_avatar_color_${uid}`, clean);
    else localStorage.removeItem(`diary_avatar_color_${uid}`);
  } catch (e) {}
}

function getProfileAvatarColor(profile) {
  if (!profile) return '';
  const fromRow = normalizeAvatarColor(profile.avatar_color);
  if (fromRow) return fromRow;
  if (typeof currentUser !== 'undefined' && currentUser?.id && profile.id === currentUser.id) {
    return getLocalAvatarColor(profile.id);
  }
  return '';
}

function buildAvatarAccentStyle(color, withRing = false) {
  const c = normalizeAvatarColor(color);
  if (!c) return '';
  const r = parseInt(c.slice(1, 3), 16);
  const g = parseInt(c.slice(3, 5), 16);
  const b = parseInt(c.slice(5, 7), 16);
  if (withRing) {
    return `background: rgba(${r}, ${g}, ${b}, 0.16); color: ${c}; box-shadow: 0 0 0 3px var(--bg), 0 0 0 5px ${c}, 0 0 18px 2px rgba(${r}, ${g}, ${b}, 0.22);`;
  }
  return `background: rgba(${r}, ${g}, ${b}, 0.16); color: ${c};`;
}

function syncProfileSaveBtnState() {
  const btn = document.getElementById('saveProfBtn');
  if (btn) btn.disabled = avatarUploading;
}

function isRealAdmin() {
  return Boolean(currentProfile && (currentProfile.role === 'admin' || currentProfile.role === 'super_admin'));
}

function isStudentViewMode() {
  if (!isRealAdmin()) return false;
  try {
    return localStorage.getItem(STUDENT_VIEW_STORAGE_KEY) === '1';
  } catch (e) {
    return false;
  }
}

function isAdmin() {
  return isRealAdmin() && !isStudentViewMode();
}

function isSuperAdmin() {
  return Boolean(currentProfile && currentProfile.role === 'super_admin') && !isStudentViewMode();
}

function applyRoleUI(opts = {}) {
  const admin = isAdmin();
  const realAdmin = isRealAdmin();
  const studentView = isStudentViewMode();
  const superAdmin = isSuperAdmin();
  document.getElementById('adminHwBar')?.classList.toggle('hidden', !admin);
  document.getElementById('studentHwBar')?.classList.toggle('hidden', admin);
  if (typeof updateDayEditMenuUI === 'function') updateDayEditMenuUI();
  if (admin) document.getElementById('addRequestBtn')?.classList.add('hidden');
  document.getElementById('addBugBtn')?.classList.toggle('hidden', admin);

  const previewBtn = document.getElementById('studentPreviewTopBtn');
  if (previewBtn) {
    previewBtn.classList.toggle('hidden', !realAdmin);
    previewBtn.classList.toggle('active', realAdmin && studentView);
    previewBtn.setAttribute('aria-pressed', (realAdmin && studentView) ? 'true' : 'false');
    previewBtn.title = studentView ? 'Режим ученика (вернуть админа)' : 'Посмотреть глазами ученика';
  }

  const reqLabel = document.getElementById('menuItemRequestsLabel');
  if (reqLabel) reqLabel.textContent = admin ? 'Уведомления ДЗ' : 'Запросы ДЗ';

  const bugsLabel = document.getElementById('menuItemBugsLabel');
  if (bugsLabel) bugsLabel.textContent = superAdmin ? 'Баги и отзывы' : 'Отправить баг';

  const bugsTitle = document.getElementById('bugsPageTitle');
  if (bugsTitle) bugsTitle.textContent = superAdmin ? 'Все баги и отзывы' : 'Отправить баг';
  document.getElementById('menuBugsDivider')?.classList.toggle('hidden', superAdmin);
  document.getElementById('menuItemBugs')?.classList.toggle('hidden', superAdmin);
  document.getElementById('menuSuperAdminDivider')?.classList.toggle('hidden', !superAdmin);
  document.getElementById('menuItemSuperAdmin')?.classList.toggle('hidden', !superAdmin);
  if (typeof updateBugsBadges === 'function') updateBugsBadges();

  if (opts.skipRerender) return;
  if (typeof updateRequestsBadges === 'function') updateRequestsBadges();
  if (typeof renderDayIndicators === 'function') renderDayIndicators();
  if (typeof renderDayAnnouncements === 'function') renderDayAnnouncements();
  if (typeof renderLessons === 'function') renderLessons();
  if (typeof renderRequestsPage === 'function') renderRequestsPage();
  if (typeof renderMembers === 'function') renderMembers();
  if (typeof renderBugs === 'function') renderBugs();
  if (typeof currentPage !== 'undefined' && currentPage === 'bugs' && typeof loadBugs === 'function') {
    loadBugs(true);
  }
  renderProfilePage();
}

function setStudentViewMode(asStudent) {
  if (!isRealAdmin()) return;
  const next = Boolean(asStudent);
  try {
    if (next) localStorage.setItem(STUDENT_VIEW_STORAGE_KEY, '1');
    else localStorage.removeItem(STUDENT_VIEW_STORAGE_KEY);
  } catch (e) {}
  applyRoleUI();
  if (typeof showToast === 'function') {
    showToast(next ? 'Просмотр: обычный участник' : 'Просмотр: режим админа');
  }
}

function toggleStudentViewFromTopbar() {
  if (!isRealAdmin()) return;
  setStudentViewMode(!isStudentViewMode());
}

function openSuperAdminHubModal() {
  if (!isSuperAdmin()) return;
  if (typeof closeTopMenu === 'function') closeTopMenu();
  const modal = document.getElementById('modalContent');
  if (!modal || typeof openModal !== 'function') return;

  modal.innerHTML = `
    <div class="modal-head">
      <div class="modal-head-left">
        <button type="button" class="close-x" onclick="closeModal()" aria-label="Закрыть">${ICON.close}</button>
      </div>
      <h3>Админ-панель</h3>
      <div class="modal-head-right"></div>
    </div>
    <div class="super-admin-hub-grid">
      <button type="button" class="super-admin-hub-card" onclick="closeModal(); openVisitStatsModal?.()">
        <strong>Статистика заходов</strong>
        <span>Кто заходил сегодня, за 7 дней и лог действий</span>
      </button>
      <button type="button" class="super-admin-hub-card" onclick="closeModal(); openBellScheduleModal?.()">
        <strong>Расписание звонков</strong>
        <span>Начало уроков, длительность и перемены на все дни</span>
      </button>
      <button type="button" class="super-admin-hub-card" onclick="closeModal(); switchPage?.('bugs')">
        <strong>Все баги и отзывы</strong>
        <span>Заявки от класса и ответы</span>
      </button>
      <button type="button" class="super-admin-hub-card" onclick="closeModal(); if (currentPage !== 'hw') switchPage?.('hw'); setTimeout(() => toggleDayEditMenu?.(), 60)">
        <strong>Основное расписание дня</strong>
        <span>Сохранить, загрузить или посмотреть шаблон дня</span>
      </button>
    </div>
  `;
  openModal();
}

async function loadMyProfile() {
  try {
    const { data, error } = await db.from('profiles').select('*').eq('id', currentUser.id).single();
    if (error && !data && typeof loadOfflineSnapshot === 'function') {
      const snap = loadOfflineSnapshot(currentUser.id);
      if (snap?.profile) currentProfile = snap.profile;
      else currentProfile = { id: currentUser.id, email: currentUser.email, full_name: currentUser.email, role: 'user' };
    } else {
      currentProfile = data || { id: currentUser.id, email: currentUser.email, full_name: currentUser.email, role: 'user' };
      if (data && typeof saveOfflineSnapshot === 'function') {
        saveOfflineSnapshot(currentUser.id, { profile: data });
      }
    }
  } catch (e) {
    const snap = typeof loadOfflineSnapshot === 'function' ? loadOfflineSnapshot(currentUser.id) : null;
    currentProfile = snap?.profile || { id: currentUser.id, email: currentUser.email, full_name: currentUser.email, role: 'user' };
  }
  if (currentProfile && !normalizeAvatarColor(currentProfile.avatar_color)) {
    const localColor = getLocalAvatarColor(currentProfile.id);
    if (localColor) currentProfile.avatar_color = localColor;
  }
  applyRoleUI({ skipRerender: true });
  if (typeof updateRequestsBadges === 'function') updateRequestsBadges();
  if (typeof renderDayIndicators === 'function') renderDayIndicators();
}

function renderProfilePage() {
  const container = document.getElementById('profileContent');
  if (!container || !currentProfile) return;

  const name = safeFullName(currentProfile);
  const roleLabels = { super_admin: 'Главный админ', admin: 'Админ', user: 'Ученик' };
  const roleCls = 'badge ' + (currentProfile.role === 'super_admin' ? 'orange' : currentProfile.role === 'admin' ? 'blue' : 'gray');
  const avatarAccent = !currentProfile.avatar_url ? getProfileAvatarColor(currentProfile) : '';
  const avatarStyle = avatarAccent ? buildAvatarAccentStyle(avatarAccent, true) : '';
  const avatarHtml = currentProfile.avatar_url
    ? `<img src="${esc(currentProfile.avatar_url)}" alt="${esc(name)}" decoding="async" onclick="openLightbox('${esc(currentProfile.avatar_url)}')" />`
    : esc(name[0].toUpperCase());

  const logoutIcon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`;

  container.innerHTML = `
    <div class="profile-hero">
      <div class="profile-hero-avatar"${avatarStyle ? ` style="${avatarStyle}"` : ''}>${avatarHtml}</div>
      <div class="profile-hero-name">${esc(name)}</div>
      <div class="profile-badges-row">
        <span class="${roleCls}">${roleLabels[currentProfile.role] || 'Ученик'}</span>
      </div>
    </div>

    <div class="profile-actions-row">
      <button type="button" class="btn pill profile-edit-btn" onclick="openProfileEditModal()">
        ${ICON.edit}
        <span>Изменить</span>
      </button>
      <button type="button" class="btn danger pill profile-logout-inline-btn" onclick="signOut()" aria-label="Выйти из аккаунта">
        ${logoutIcon}
        <span>Выйти</span>
      </button>
    </div>
  `;
}

function renderProfilePhotoRow() {
  const slot = document.getElementById('photoRowSlot');
  if (!slot || !currentProfile) return;
  const displayUrl = avatarPreviewUrl || currentProfile.avatar_url || '';
  const hasDisplayPhoto = Boolean(displayUrl);
  const hasSavedPhoto = Boolean(currentProfile.avatar_url);

  slot.innerHTML = `
    <label class="photo-input-trigger${avatarUploading ? ' is-uploading' : ''}">
      <span class="photo-input-avatar-wrap${avatarUploading ? ' is-uploading' : ''}">
        ${hasDisplayPhoto ? `<img class="photo-input-thumb" src="${esc(displayUrl)}" alt="" />` : ICON.photo}
      </span>
      <span>${hasDisplayPhoto ? 'Изменить фото' : 'Выбрать фото'}</span>
      <input type="file" accept="image/*" class="hidden" ${avatarUploading ? 'disabled' : ''} onchange="uploadAvatar(this.files[0]); this.value='';" />
    </label>
    ${hasSavedPhoto ? `
      <button type="button" id="delAvatarBtn" class="photo-input-del" ${avatarUploading ? 'disabled' : ''} onclick="deleteAvatar()">
        ${ICON.trash}
        <span>Удалить</span>
      </button>
    ` : ''}
  `;
  syncProfileSaveBtnState();
  const colorWrap = document.getElementById('avatarColorFieldWrap');
  if (colorWrap) colorWrap.classList.toggle('hidden', hasDisplayPhoto);
}

function renderAvatarColorPicker() {
  const slot = document.getElementById('avatarColorPickerSlot');
  if (!slot || !currentProfile) return;
  const active = normalizeAvatarColor(draftAvatarColor);
  const isCustom = Boolean(active && !AVATAR_ACCENT_PRESETS.includes(active));
  const letter = esc(safeFullName(currentProfile)[0].toUpperCase());
  const previewStyle = active ? buildAvatarAccentStyle(active, false) : '';
  const activeHex = active || '#0a84ff';

  slot.innerHTML = `
    <div class="avatar-color-picker">
      <div id="profAvatarColorPreview" class="avatar-color-preview"${previewStyle ? ` style="${previewStyle}"` : ''}>${letter}</div>
      <div class="avatar-color-swatches">
        ${AVATAR_ACCENT_PRESETS.map(c => `
          <button type="button" class="avatar-color-swatch ${active === c ? 'active' : ''}"
                  style="background:${c};" onclick="selectAvatarAccentColor('${c}')"
                  aria-label="Цвет ${c}"></button>
        `).join('')}
        <button type="button" id="avatarPaletteToggleBtn" class="avatar-color-swatch avatar-color-custom ${avatarPaletteOpen || isCustom ? 'active' : ''}"
                style="${isCustom ? `box-shadow:0 0 0 2px var(--surface-solid),0 0 0 4px ${active};` : ''}"
                onclick="toggleAvatarPalette()" title="Свой цвет" aria-expanded="${avatarPaletteOpen ? 'true' : 'false'}"></button>
      </div>
      ${active ? `<button type="button" class="avatar-color-reset" onclick="selectAvatarAccentColor('')">Сброс</button>` : ''}
    </div>
    ${avatarPaletteOpen ? `
      <div class="avatar-palette-panel">
        <div id="avatarSvPad" class="avatar-sv-pad" style="background-color: hsl(${Math.round(avatarHsv.h)}, 100%, 50%);">
          <span id="avatarSvThumb" class="avatar-sv-thumb" style="left:${(avatarHsv.s * 100).toFixed(1)}%; top:${((1 - avatarHsv.v) * 100).toFixed(1)}%; background:${activeHex};"></span>
        </div>
        <input type="range" id="avatarHueRange" class="avatar-hue-slider" min="0" max="360" value="${Math.round(avatarHsv.h)}" oninput="onAvatarHueInput(this.value)" aria-label="Оттенок" />
        <div class="avatar-palette-foot">
          <input type="text" id="avatarHexInput" class="avatar-hex-input" value="${activeHex.toUpperCase()}" maxlength="7" spellcheck="false" oninput="onAvatarHexInput(this.value)" aria-label="HEX код цвета" />
          <button type="button" class="btn sm secondary" onclick="toggleAvatarPalette(false)">Готово</button>
        </div>
      </div>
    ` : ''}
  `;
  if (avatarPaletteOpen) bindAvatarSvPad();
}

function updateAvatarColorInPlace(updateHexInput = true) {
  const hex = hsvToHex(avatarHsv.h, avatarHsv.s, avatarHsv.v);
  draftAvatarColor = hex;
  const preview = document.getElementById('profAvatarColorPreview');
  if (preview) {
    preview.setAttribute?.('style', buildAvatarAccentStyle(hex, false));
  }
  const pad = document.getElementById('avatarSvPad');
  if (pad) pad.style.backgroundColor = `hsl(${Math.round(avatarHsv.h)}, 100%, 50%)`;
  const thumb = document.getElementById('avatarSvThumb');
  if (thumb) {
    thumb.style.left = `${(avatarHsv.s * 100).toFixed(1)}%`;
    thumb.style.top = `${((1 - avatarHsv.v) * 100).toFixed(1)}%`;
    thumb.style.backgroundColor = hex;
  }
  const toggleBtn = document.getElementById('avatarPaletteToggleBtn');
  if (toggleBtn) {
    toggleBtn.classList.add('active');
    toggleBtn.style.boxShadow = `0 0 0 2px var(--surface-solid),0 0 0 4px ${hex}`;
  }
  if (updateHexInput) {
    const hexInp = document.getElementById('avatarHexInput');
    if (hexInp) hexInp.value = hex.toUpperCase();
  }
  document.querySelectorAll?.('.avatar-color-swatch:not(.avatar-color-custom)').forEach(el => {
    el.classList.remove('active');
  });
}

function bindAvatarSvPad() {
  const pad = document.getElementById('avatarSvPad');
  if (!pad || typeof pad.addEventListener !== 'function') return;
  let dragging = false;

  const pickPoint = (clientX, clientY) => {
    const rect = pad.getBoundingClientRect?.();
    if (!rect || !rect.width || !rect.height) return;
    const s = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    avatarHsv.s = s;
    avatarHsv.v = v;
    updateAvatarColorInPlace(true);
  };

  pad.addEventListener('pointerdown', (e) => {
    dragging = true;
    pad.setPointerCapture?.(e.pointerId);
    pickPoint(e.clientX, e.clientY);
  });
  pad.addEventListener('pointermove', (e) => {
    if (dragging) pickPoint(e.clientX, e.clientY);
  });
  const stopDrag = () => { dragging = false; };
  pad.addEventListener('pointerup', stopDrag);
  pad.addEventListener('pointercancel', stopDrag);
}

function toggleAvatarPalette(force) {
  const modal = document.getElementById('modalContent');
  const backdrop = document.getElementById('modalBackdrop');
  const prevH = backdrop?.classList.contains('open') ? (modal?.offsetHeight || 0) : 0;
  avatarPaletteOpen = typeof force === 'boolean' ? force : !avatarPaletteOpen;
  if (avatarPaletteOpen) {
    avatarHsv = hexToHsv(draftAvatarColor || '#0a84ff');
  }
  renderAvatarColorPicker();
  if (prevH > 0 && modal && typeof animateModalHeight === 'function') {
    animateModalHeight(modal, prevH);
  }
}

function onAvatarHueInput(h) {
  avatarHsv.h = ((Number(h) || 0) % 360 + 360) % 360;
  updateAvatarColorInPlace(true);
}

function onAvatarHexInput(val) {
  const raw = String(val || '').trim();
  const withHash = raw.startsWith('#') ? raw : `#${raw}`;
  const clean = normalizeAvatarColor(withHash);
  if (!clean) return;
  avatarHsv = hexToHsv(clean);
  updateAvatarColorInPlace(false);
  const hueInp = document.getElementById('avatarHueRange');
  if (hueInp) hueInp.value = String(Math.round(avatarHsv.h));
}

function selectAvatarAccentColor(color) {
  draftAvatarColor = normalizeAvatarColor(color);
  if (draftAvatarColor) avatarHsv = hexToHsv(draftAvatarColor);
  renderAvatarColorPicker();
}

function openProfileEditModal() {
  if (!currentProfile) return;
  const name = safeFullName(currentProfile);
  draftAvatarColor = getProfileAvatarColor(currentProfile);
  avatarPaletteOpen = false;
  avatarHsv = hexToHsv(draftAvatarColor || '#0a84ff');
  const modal = document.getElementById('modalContent');
  const backdrop = document.getElementById('modalBackdrop');
  const prevHeight = backdrop?.classList.contains('open') ? (modal?.offsetHeight || 0) : 0;

  modal.innerHTML = `
    <div class="modal-head">
      <div class="modal-head-left">
        <button type="button" class="close-x" onclick="closeModal()" aria-label="Отмена">${ICON.close}</button>
      </div>
      <h3>Профиль</h3>
      <div class="modal-head-right">
        <button type="button" id="saveProfBtn" class="btn modal-head-save" onclick="saveProfileName()">Сохранить</button>
      </div>
    </div>
    <div class="stack">
      <div class="field">
        <label>Фото</label>
        <div id="photoRowSlot" class="photo-input-row"></div>
      </div>

      <div id="avatarColorFieldWrap" class="field ${currentProfile.avatar_url ? 'hidden' : ''}">
        <label>Цвет аватарки</label>
        <div id="avatarColorPickerSlot"></div>
      </div>

      <div class="field">
        <label>Имя</label>
        <input id="profNameInput" type="text" value="${esc(name)}" placeholder="Ваше имя" />
      </div>

      <div id="profMsg" class="msg"></div>
    </div>
  `;
  renderProfilePhotoRow();
  renderAvatarColorPicker();
  openModal();
  syncProfileSaveBtnState();
  if (typeof animateModalHeight === 'function') animateModalHeight(modal, prevHeight);
}

async function uploadAvatar(file) {
  if (!file || avatarUploading) return;
  const draftName = document.getElementById('profNameInput')?.value;

  const croppedBlob = await openImageCropper(file, { circle: true, aspect: 1, maxSize: 500 });

  if (!croppedBlob) {
    openProfileEditModal();
    if (typeof draftName === 'string') {
      const input = document.getElementById('profNameInput');
      if (input) input.value = draftName;
    }
    return;
  }

  avatarUploading = true;
  if (avatarPreviewUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(avatarPreviewUrl);
  }
  avatarPreviewUrl = (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function')
    ? URL.createObjectURL(croppedBlob)
    : null;

  // Возвращаем шторку редактирования профиля, восстанавливаем имя и включаем спиннер вокруг фото
  openProfileEditModal();
  if (typeof draftName === 'string') {
    const input = document.getElementById('profNameInput');
    if (input) input.value = draftName;
  }

  const msg = document.getElementById('profMsg');
  if (msg) {
    msg.className = 'msg';
    msg.textContent = '';
  }

  try {
    const path = `${currentUser.id}/${Date.now()}.jpg`;
    const { error: upErr } = await db.storage.from('avatars').upload(path, croppedBlob, {
      contentType: 'image/jpeg',
      cacheControl: '3600',
      upsert: true
    });
    if (upErr) throw upErr;

    const { data: pub } = db.storage.from('avatars').getPublicUrl(path);
    const { error: dbErr } = await db.from('profiles').update({ avatar_url: pub.publicUrl }).eq('id', currentUser.id);
    if (dbErr) throw dbErr;

    await loadMyProfile();
    renderProfilePage();
    loadMembers(true);

    avatarUploading = false;
    if (avatarPreviewUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(avatarPreviewUrl);
    }
    avatarPreviewUrl = null;
    renderProfilePhotoRow();

    const okMsg = document.getElementById('profMsg');
    if (okMsg) {
      okMsg.className = 'msg';
      okMsg.textContent = '';
    }
    if (typeof showToast === 'function') {
      showToast('Фотография загружена');
    }
  } catch (err) {
    avatarUploading = false;
    if (avatarPreviewUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(avatarPreviewUrl);
    }
    avatarPreviewUrl = null;
    renderProfilePhotoRow();

    const errMsg = document.getElementById('profMsg');
    if (errMsg) errMsg.textContent = 'Ошибка: ' + err.message;
  }
}

async function deleteAvatar() {
  const msg = document.getElementById('profMsg');
  const btn = document.getElementById('delAvatarBtn');
  if (btn) btn.disabled = true;
  if (msg) {
    msg.className = 'msg';
    msg.textContent = '';
  }

  try {
    const { error } = await db.from('profiles').update({ avatar_url: null }).eq('id', currentUser.id);
    if (error) throw error;

    await loadMyProfile();
    renderProfilePage();
    renderProfilePhotoRow();
    loadMembers(true);

    if (msg) {
      msg.className = 'msg ok';
      msg.textContent = 'Фото удалено';
    }
  } catch (err) {
    if (msg) msg.textContent = 'Ошибка: ' + err.message;
    if (btn) btn.disabled = false;
  }
}

async function saveProfileName() {
  if (avatarUploading) return;
  const msg = document.getElementById('profMsg');
  const btn = document.getElementById('saveProfBtn');
  if (msg) {
    msg.className = 'msg';
    msg.textContent = '';
  }

  const newName = document.getElementById('profNameInput')?.value.trim();
  if (!newName) {
    if (msg) msg.textContent = 'Имя не может быть пустым';
    return;
  }

  if (btn) { btn.disabled = true; btn.textContent = 'Сохранение...'; }

  const nextColor = normalizeAvatarColor(draftAvatarColor) || null;
  let { error } = await db.from('profiles').update({ full_name: newName, avatar_color: nextColor }).eq('id', currentUser.id);
  if (error && /avatar_color|column .* does not exist/i.test(error.message || '')) {
    const fallbackRes = await db.from('profiles').update({ full_name: newName }).eq('id', currentUser.id);
    error = fallbackRes.error;
  }
  if (error) {
    if (msg) msg.textContent = error.message;
    if (btn) { btn.disabled = false; btn.textContent = 'Сохранить'; }
    return;
  }

  setLocalAvatarColor(currentUser.id, nextColor || '');
  await loadMyProfile();
  if (currentProfile) currentProfile.avatar_color = nextColor;
  if (typeof membersCache !== 'undefined' && Array.isArray(membersCache)) {
    const me = membersCache.find(m => m && m.id === currentUser.id);
    if (me) {
      me.full_name = newName;
      me.avatar_color = nextColor;
    }
  }
  renderProfilePage();
  if (typeof renderMembers === 'function') renderMembers();
  loadMembers(true);
  closeModal();
  showToast('Профиль обновлён');
}