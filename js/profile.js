let currentUser = null;
let currentProfile = null;
const STUDENT_VIEW_STORAGE_KEY = 'diary_student_preview';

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
  document.getElementById('notifToggleBtn')?.classList.toggle('hidden', !admin);
  if (admin) document.getElementById('addRequestBtn')?.classList.add('hidden');
  document.getElementById('addBugBtn')?.classList.toggle('hidden', admin);

  const reqLabel = document.getElementById('menuItemRequestsLabel');
  if (reqLabel) reqLabel.textContent = admin ? 'Уведомления ДЗ' : 'Запросы ДЗ';

  const bugsTitle = document.getElementById('bugsPageTitle');
  if (bugsTitle) bugsTitle.textContent = superAdmin ? 'Все баги и отзывы' : 'Отправить баг';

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
  const avatarHtml = currentProfile.avatar_url
    ? `<img src="${esc(currentProfile.avatar_url)}" alt="${esc(name)}" onclick="openLightbox('${esc(currentProfile.avatar_url)}')" />`
    : esc(name[0].toUpperCase());

  const logoutIcon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`;

  container.innerHTML = `
    <div class="profile-hero">
      <div class="profile-hero-avatar">${avatarHtml}</div>
      <div class="profile-hero-name">${esc(name)}</div>
      <div class="profile-badges-row">
        <span class="${roleCls}">${roleLabels[currentProfile.role] || 'Ученик'}</span>
        ${studentView ? '<span class="badge gray">Просмотр: Участник</span>' : ''}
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
  const hasPhoto = Boolean(currentProfile.avatar_url);

  slot.innerHTML = `
    <label class="photo-input-trigger">
      ${hasPhoto ? `<img class="photo-input-thumb" src="${esc(currentProfile.avatar_url)}" alt="" />` : ICON.photo}
      <span>${hasPhoto ? 'Изменить фото' : 'Выбрать фото'}</span>
      <input type="file" accept="image/*" class="hidden" onchange="uploadAvatar(this.files[0]); this.value='';" />
    </label>
    ${hasPhoto ? `
      <button type="button" id="delAvatarBtn" class="photo-input-del" onclick="deleteAvatar()">
        ${ICON.trash}
        <span>Удалить</span>
      </button>
    ` : ''}
  `;
}

function openProfileEditModal() {
  if (!currentProfile) return;
  const name = safeFullName(currentProfile);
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
  openModal();
  if (typeof animateModalHeight === 'function') animateModalHeight(modal, prevHeight);
}

async function uploadAvatar(file) {
  if (!file) return;
  const draftName = document.getElementById('profNameInput')?.value;

  const croppedBlob = await openImageCropper(file, { circle: true, aspect: 1, maxSize: 500 });

  // Возвращаем шторку редактирования профиля и восстанавливаем введённое имя
  openProfileEditModal();
  if (typeof draftName === 'string') {
    const input = document.getElementById('profNameInput');
    if (input) input.value = draftName;
  }

  if (!croppedBlob) return;

  const msg = document.getElementById('profMsg');
  if (msg) {
    msg.className = 'msg';
    msg.textContent = 'Загрузка фото...';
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
    renderProfilePhotoRow();
    loadMembers(true);

    if (msg) {
      msg.className = 'msg ok';
      msg.textContent = 'Фото обновлено';
    }
  } catch (err) {
    if (msg) msg.textContent = 'Ошибка: ' + err.message;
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

  const { error } = await db.from('profiles').update({ full_name: newName }).eq('id', currentUser.id);
  if (error) {
    if (msg) msg.textContent = error.message;
    if (btn) { btn.disabled = false; btn.textContent = 'Сохранить'; }
    return;
  }

  await loadMyProfile();
  renderProfilePage();
  loadMembers(true);
  closeModal();
  showToast('Профиль обновлён');
}