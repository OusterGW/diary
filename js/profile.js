let currentUser = null;
let currentProfile = null;
const STUDENT_VIEW_STORAGE_KEY = 'diary_student_preview';
let avatarUploading = false;
let avatarPreviewUrl = null;
let draftAvatarColor = '';
const AVATAR_ACCENT_PRESETS = ['#0a84ff', '#af52de', '#ff2d55', '#ff9500', '#30d158', '#32ade6', '#5856d6'];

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
  const superAdmin = isSuperAdmin();
  document.getElementById('adminHwBar')?.classList.toggle('hidden', !admin);
  document.getElementById('studentHwBar')?.classList.toggle('hidden', admin);
  if (typeof updateDayEditMenuUI === 'function') updateDayEditMenuUI();
  if (admin) document.getElementById('addRequestBtn')?.classList.add('hidden');
  document.getElementById('addBugBtn')?.classList.toggle('hidden', admin);

  const reqLabel = document.getElementById('menuItemRequestsLabel');
  if (reqLabel) reqLabel.textContent = admin ? 'Уведомления ДЗ' : 'Запросы ДЗ';

  const bugsLabel = document.getElementById('menuItemBugsLabel');
  if (bugsLabel) bugsLabel.textContent = superAdmin ? 'Баги и отзывы' : 'Отправить баг';

  const bugsTitle = document.getElementById('bugsPageTitle');
  if (bugsTitle) bugsTitle.textContent = superAdmin ? 'Все баги и отзывы' : 'Отправить баг';
  if (typeof updateBugsBadges === 'function') updateBugsBadges();

  if (opts.skipRerender) return;
  if (typeof updateRequestsBadges === 'function') updateRequestsBadges();
  if (typeof renderDayIndicators === 'function') renderDayIndicators();
  if (typeof renderDayAnnouncements === 'function') renderDayAnnouncements();
  if (typeof renderLessons === 'function') renderLessons();
  if (typeof renderRequestsPage === 'function') renderRequestsPage();
  if (typeof renderMembers === 'function') renderMembers();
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
  const realAdmin = isRealAdmin();
  const studentView = isStudentViewMode();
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

    ${realAdmin ? `
      <div class="settings-card profile-role-switch-card">
        <div class="settings-row" style="margin-bottom: 10px;">
          <div class="settings-row-body">
            <div class="settings-row-title">Режим просмотра</div>
            <div class="settings-row-sub">${studentView
              ? 'Сейчас интерфейс и ДЗ показаны глазами обычного участника. Роль во вкладке «Участники» остаётся прежней.'
              : 'Сейчас открыт полный интерфейс админа. Можно переключиться, чтобы проверить ДЗ глазами участника.'}</div>
          </div>
        </div>
        <div class="segmented" style="--cols:2;">
          <div class="seg-slider" style="--idx:${studentView ? 1 : 0};"></div>
          <button type="button" class="${!studentView ? 'active' : ''}" onclick="setStudentViewMode(false)">Админ</button>
          <button type="button" class="${studentView ? 'active' : ''}" onclick="setStudentViewMode(true)">Участник</button>
        </div>
      </div>
    ` : ''}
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

  slot.innerHTML = `
    <div class="avatar-color-picker">
      <div id="profAvatarColorPreview" class="avatar-color-preview"${previewStyle ? ` style="${previewStyle}"` : ''}>${letter}</div>
      <div class="avatar-color-swatches">
        ${AVATAR_ACCENT_PRESETS.map(c => `
          <button type="button" class="avatar-color-swatch ${active === c ? 'active' : ''}"
                  style="background:${c};" onclick="selectAvatarAccentColor('${c}')"
                  aria-label="Цвет ${c}"></button>
        `).join('')}
        <label class="avatar-color-swatch avatar-color-custom ${isCustom ? 'active' : ''}"
               style="${isCustom ? `box-shadow:0 0 0 2px var(--surface-solid),0 0 0 4px ${active};` : ''}"
               title="Выбрать любой цвет">
          <input type="color" id="profAvatarColorInput" value="${active || '#0a84ff'}" oninput="selectAvatarAccentColor(this.value)" />
        </label>
      </div>
      ${active ? `<button type="button" class="avatar-color-reset" onclick="selectAvatarAccentColor('')">Сброс</button>` : ''}
    </div>
  `;
}

function selectAvatarAccentColor(color) {
  draftAvatarColor = normalizeAvatarColor(color);
  renderAvatarColorPicker();
}

function openProfileEditModal() {
  if (!currentProfile) return;
  const name = safeFullName(currentProfile);
  draftAvatarColor = getProfileAvatarColor(currentProfile);
  const modal = document.getElementById('modalContent');
  const backdrop = document.getElementById('modalBackdrop');
  const prevHeight = backdrop?.classList.contains('open') ? (modal?.offsetHeight || 0) : 0;

  modal.innerHTML = `
    <div class="modal-head">
      <h3>Редактировать профиль</h3>
      <button type="button" class="close-x" onclick="closeModal()">${ICON.close}</button>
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

      <div class="row" style="gap:8px; margin-top:4px;">
        <button type="button" class="btn secondary" style="flex:1;" onclick="closeModal()">Отмена</button>
        <button type="button" id="saveProfBtn" class="btn" style="flex:1;" onclick="saveProfileName()">Сохранить</button>
      </div>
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
  renderProfilePage();
  loadMembers(true);
  closeModal();
  showToast('Профиль обновлён');
}