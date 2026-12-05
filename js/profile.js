let currentUser = null;
let currentProfile = null;

const isAdmin = () => currentProfile && (currentProfile.role === 'admin' || currentProfile.role === 'super_admin');
const isSuperAdmin = () => currentProfile && currentProfile.role === 'super_admin';

async function loadMyProfile() {
  const { data } = await db.from('profiles').select('*').eq('id', currentUser.id).single();
  currentProfile = data || { id: currentUser.id, email: currentUser.email, full_name: currentUser.email, role: 'user' };
  const admin = isAdmin();
  document.getElementById('adminHwBar')?.classList.toggle('hidden', !admin);
  document.getElementById('studentHwBar')?.classList.toggle('hidden', admin);
  document.getElementById('notifToggleBtn')?.classList.toggle('hidden', !admin);
  document.getElementById('addRequestBtn')?.classList.toggle('hidden', admin);
  document.getElementById('addBugBtn')?.classList.toggle('hidden', admin);
  const reqLabel = document.getElementById('menuItemRequestsLabel');
  if (reqLabel) reqLabel.textContent = admin ? 'Уведомления ДЗ' : 'Запросы ДЗ';
  if (typeof updateRequestsBadges === 'function') updateRequestsBadges();
  if (typeof renderDayIndicators === 'function') renderDayIndicators();
}

function renderProfilePage() {
  const container = document.getElementById('profileContent');
  if (!container || !currentProfile) return;

  const name = safeFullName(currentProfile);
  const roleLabels = { super_admin: 'Главный админ', admin: 'Админ', user: 'Ученик' };
  const roleCls = 'badge ' + (currentProfile.role === 'super_admin' ? 'orange' : currentProfile.role === 'admin' ? 'blue' : 'gray');
  const avatarHtml = currentProfile.avatar_url
    ? `<img src="${esc(currentProfile.avatar_url)}" alt="${esc(name)}" onclick="openLightbox('${esc(currentProfile.avatar_url)}')" />`
    : esc(name[0].toUpperCase());

  const logoutIcon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`;

  container.innerHTML = `
    <div class="profile-hero">
      <button type="button" class="profile-logout-btn" onclick="signOut()" title="Выйти из аккаунта" aria-label="Выйти из аккаунта">
        ${logoutIcon}
      </button>
      <div class="profile-hero-avatar">${avatarHtml}</div>
      <div class="profile-hero-name">${esc(name)}</div>
      <span class="${roleCls}">${roleLabels[currentProfile.role] || 'Ученик'}</span>
    </div>

    <button class="btn pill profile-edit-btn" onclick="openProfileEditModal()">
      ${ICON.edit}
      <span>Изменить</span>
    </button>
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
      <input type="file" accept="image/*" class="hidden" onchange="uploadAvatar(this.files[0])" />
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

  document.getElementById('modalContent').innerHTML = `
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
}

async function uploadAvatar(file) {
  if (!file) return;
  // Запоминаем введённое имя до открытия кроппера в том же окне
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
  msg.className = 'msg';
  msg.textContent = 'Загрузка фото...';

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

    msg.className = 'msg ok';
    msg.textContent = 'Фото обновлено';
  } catch (err) {
    msg.textContent = 'Ошибка: ' + err.message;
  }
}

async function saveProfileName() {
  const msg = document.getElementById('profMsg');
  const btn = document.getElementById('saveProfBtn');
  msg.className = 'msg';
  msg.textContent = '';

  const newName = document.getElementById('profNameInput').value.trim();
  if (!newName) { msg.textContent = 'Имя не может быть пустым'; return; }

  if (btn) { btn.disabled = true; btn.textContent = 'Сохранение...'; }

  const { error } = await db.from('profiles').update({ full_name: newName }).eq('id', currentUser.id);
  if (error) {
    msg.textContent = error.message;
    if (btn) { btn.disabled = false; btn.textContent = 'Сохранить'; }
    return;
  }

  await loadMyProfile();
  renderProfilePage();
  loadMembers(true);
  closeModal();
  showToast('Профиль обновлён');
}

async function uploadAvatar(file) {
  if (!file) return;
  const croppedBlob = await openImageCropper(file, { circle: true, aspect: 1, maxSize: 500 });
  if (!croppedBlob) return; // пользователь нажал «Отмена»

  const msg = document.getElementById('profMsg');
  msg.className = 'msg';
  msg.textContent = 'Загрузка фото...';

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

    msg.className = 'msg ok';
    msg.textContent = 'Фото обновлено';
  } catch (err) {
    msg.textContent = 'Ошибка: ' + err.message;
  }
}

async function deleteAvatar() {
  const msg = document.getElementById('profMsg');
  const btn = document.getElementById('delAvatarBtn');
  if (btn) btn.disabled = true;
  msg.className = 'msg';
  msg.textContent = '';

  try {
    const { error } = await db.from('profiles').update({ avatar_url: null }).eq('id', currentUser.id);
    if (error) throw error;

    await loadMyProfile();
    renderProfilePage();
    renderProfilePhotoRow();
    loadMembers(true);

    msg.className = 'msg ok';
    msg.textContent = 'Фото удалено';
  } catch (err) {
    msg.textContent = 'Ошибка: ' + err.message;
    if (btn) btn.disabled = false;
  }
}

async function saveProfileName() {
  const msg = document.getElementById('profMsg');
  const btn = document.getElementById('saveProfBtn');
  const topBtn = document.getElementById('saveProfTopBtn');
  msg.className = 'msg';
  msg.textContent = '';

  const newName = document.getElementById('profNameInput').value.trim();
  if (!newName) { msg.textContent = 'Имя не может быть пустым'; return; }

  if (btn) { btn.disabled = true; btn.textContent = 'Сохранение...'; }
  if (topBtn) topBtn.disabled = true;

  const { error } = await db.from('profiles').update({ full_name: newName }).eq('id', currentUser.id);
  if (error) {
    msg.textContent = error.message;
    if (btn) { btn.disabled = false; btn.textContent = 'Сохранить'; }
    if (topBtn) topBtn.disabled = false;
    return;
  }

  await loadMyProfile();
  renderProfilePage();
  loadMembers(true);
  closeSlideScreen();
  showToast('Профиль обновлён');
}