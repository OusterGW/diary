let membersCache = [];

async function loadMembers(silent = false) {
  const list = document.getElementById('membersList');
  try {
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