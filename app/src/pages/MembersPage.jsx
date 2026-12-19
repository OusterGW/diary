import React, { useEffect, useRef, useState } from 'react';
import { Camera, Crop, MoreHorizontal, RefreshCw, Search, ShieldCheck, ShieldOff, Trash2, UserCog, X } from 'lucide-react';
import Avatar from '../components/Avatar';
import BottomSheet from '../components/BottomSheet';
import ImageCropModal from '../components/ImageCropModal';
import {
  AVATAR_COLORS,
  pickAvatarColor,
  removeStoragePaths,
  removeStorageUrls,
  safeFullName,
  saveLocalAvatarColor,
  supabase
} from '../lib/supabase';
import { triggerRoleChangedPush } from '../services/push';

const AVATAR_TINT_CACHE_KEY = 'diary_avatar_tint_cache_v1';
const avatarColorCache = new Map();
try {
  const saved = JSON.parse(localStorage.getItem(AVATAR_TINT_CACHE_KEY) || '{}');
  if (saved && typeof saved === 'object') {
    for (const [k, v] of Object.entries(saved)) {
      if (typeof v === 'string') avatarColorCache.set(k, v);
    }
  }
} catch (e) {}

function persistAvatarTintCache() {
  try {
    const entries = Array.from(avatarColorCache.entries()).slice(-80);
    localStorage.setItem(AVATAR_TINT_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch (e) {}
}

function extractAvatarDominantColor(url) {
  if (!url) return Promise.resolve(null);
  if (avatarColorCache.has(url)) return Promise.resolve(avatarColorCache.get(url));

  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 16;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let totalW = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 80) continue;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const sat = max > 0 ? (max - min) / max : 0;
          const lum = (r + g + b) / 3;
          const w = (0.25 + sat * 2.2) * (lum > 20 && lum < 245 ? 1 : 0.25);

          sumR += r * w;
          sumG += g * w;
          sumB += b * w;
          totalW += w;
        }

        if (!totalW) return resolve(null);
        let r = sumR / totalW;
        let g = sumG / totalW;
        let b = sumB / totalW;

        const peak = Math.max(r, g, b);
        if (peak > 0 && peak < 110) {
          const boost = 110 / peak;
          r = Math.min(255, r * boost);
          g = Math.min(255, g * boost);
          b = Math.min(255, b * boost);
        }

        const color = `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
        avatarColorCache.set(url, color);
        persistAvatarTintCache();
        resolve(color);
      } catch (e) {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export default function MembersPage({
  currentUser,
  currentProfile,
  members,
  unconfirmedIds,
  onReloadMembers,
  onShowToast,
  onOpenLightbox
}) {
  const [openMenuId, setOpenMenuId] = useState(null);
  const [editingMember, setEditingMember] = useState(null);
  const [draftName, setDraftName] = useState('');
  const [draftColor, setDraftColor] = useState('');
  const [draftAvatar, setDraftAvatar] = useState(null); // { blob, preview }
  const [draftAvatarRemoved, setDraftAvatarRemoved] = useState(false);
  const [cropFileSrc, setCropFileSrc] = useState(null);
  const [saving, setSaving] = useState(false);
  const [confirmRoleMember, setConfirmRoleMember] = useState(null);
  const [roleUpdating, setRoleUpdating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [query, setQuery] = useState('');
  const [photoTints, setPhotoTints] = useState(() => Object.fromEntries(avatarColorCache));

  const cropFileSrcRef = useRef(cropFileSrc);
  cropFileSrcRef.current = cropFileSrc;
  const draftAvatarRef = useRef(draftAvatar);
  draftAvatarRef.current = draftAvatar;

  useEffect(() => () => {
    if (cropFileSrcRef.current && cropFileSrcRef.current.startsWith('blob:') && cropFileSrcRef.current !== draftAvatarRef.current?.preview) {
      URL.revokeObjectURL(cropFileSrcRef.current);
    }
    if (draftAvatarRef.current?.preview) {
      URL.revokeObjectURL(draftAvatarRef.current.preview);
    }
  }, []);

  const isSuperAdmin = currentProfile?.role === 'super_admin';
  const isAdmin = currentProfile?.role === 'admin' || isSuperAdmin;

  useEffect(() => {
    const urls = [...new Set(members.map(m => m.avatar_url).filter(Boolean))].filter(url => !photoTints[url]);
    if (!urls.length) return;
    let active = true;
    Promise.all(urls.map(async url => [url, await extractAvatarDominantColor(url)])).then(pairs => {
      if (!active) return;
      const next = {};
      for (const [url, col] of pairs) {
        if (col) next[url] = col;
      }
      if (Object.keys(next).length > 0) {
        setPhotoTints(prev => ({ ...prev, ...next }));
      }
    });
    return () => {
      active = false;
    };
  }, [members]);

  useEffect(() => {
    if (!openMenuId) return;
    const close = e => {
      if (!e.target.closest('.context-menu') && !e.target.closest('.more-btn')) {
        setOpenMenuId(null);
      }
    };
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [openMenuId]);

  const roleOrder = { super_admin: 0, admin: 1, user: 2 };
  const sorted = [...members].sort((a, b) => {
    const diff = (roleOrder[a.role] ?? 2) - (roleOrder[b.role] ?? 2);
    if (diff !== 0) return diff;
    return safeFullName(a).localeCompare(safeFullName(b), 'ru');
  });

  const adminCount = sorted.filter(u => u.role === 'super_admin' || u.role === 'admin').length;
  const normQuery = query.trim().toLowerCase();
  const filtered = normQuery
    ? sorted.filter(u => safeFullName(u).toLowerCase().includes(normQuery))
    : sorted;
  const adminMembers = filtered.filter(u => u.role === 'super_admin' || u.role === 'admin');
  const studentMembers = filtered.filter(u => u.role !== 'super_admin' && u.role !== 'admin');

  const handleToggleAdmin = async member => {
    if (!member || roleUpdating) return;
    if (!isSuperAdmin || member.id === currentUser.id || member.role === 'super_admin') return;
    setRoleUpdating(true);
    const nextRole = member.role === 'admin' ? 'user' : 'admin';
    try {
      const { data, error } = await supabase
        .from('profiles')
        .update({ role: nextRole })
        .eq('id', member.id)
        .select('id');
      if (error) {
        onShowToast('Ошибка: ' + error.message);
        return;
      }
      if (!Array.isArray(data) || !data.length) {
        onShowToast('Нет прав на изменение роли');
        return;
      }
      setConfirmRoleMember(null);
      onShowToast(nextRole === 'admin' ? `${safeFullName(member)} теперь админ` : 'Права админа сняты');
      triggerRoleChangedPush(member.id, nextRole);
      await onReloadMembers();
    } finally {
      setRoleUpdating(false);
    }
  };

  const safeRevokeCropSrc = (url, previewUrl) => {
    if (url && url.startsWith('blob:') && url !== previewUrl) {
      URL.revokeObjectURL(url);
    }
  };

  const openEditSheet = member => {
    setOpenMenuId(null);
    safeRevokeCropSrc(cropFileSrc, draftAvatar?.preview);
    if (draftAvatar?.preview) URL.revokeObjectURL(draftAvatar.preview);
    setDraftAvatar(null);
    setDraftAvatarRemoved(false);
    setCropFileSrc(null);
    setEditingMember(member);
    setDraftName(safeFullName(member));
    setDraftColor(pickAvatarColor(member.id, member.avatar_color));
  };

  const closeEditSheet = () => {
    safeRevokeCropSrc(cropFileSrc, draftAvatar?.preview);
    if (draftAvatar?.preview) URL.revokeObjectURL(draftAvatar.preview);
    setDraftAvatar(null);
    setDraftAvatarRemoved(false);
    setCropFileSrc(null);
    setEditingMember(null);
  };

  const handlePickUserAvatar = file => {
    if (!file) return;
    safeRevokeCropSrc(cropFileSrc, draftAvatar?.preview);
    setCropFileSrc(URL.createObjectURL(file));
  };

  const handleConfirmUserCrop = blob => {
    safeRevokeCropSrc(cropFileSrc, draftAvatar?.preview);
    setCropFileSrc(null);
    if (!blob) return;
    if (draftAvatar?.preview) URL.revokeObjectURL(draftAvatar.preview);
    setDraftAvatar({ blob, preview: URL.createObjectURL(blob) });
    setDraftAvatarRemoved(false);
  };

  const handleMarkDeleteUserAvatar = () => {
    if (draftAvatar?.preview) URL.revokeObjectURL(draftAvatar.preview);
    setDraftAvatar(null);
    setDraftAvatarRemoved(true);
  };

  const handleSaveProfile = async () => {
    if (!editingMember || saving) return;
    const cleanName = draftName.trim();
    if (!cleanName) {
      onShowToast('Имя не может быть пустым');
      return;
    }
    setSaving(true);
    const oldAvatarUrl = editingMember.avatar_url;
    let uploadedAvatarPath = null;
    try {
      const updatePayload = { full_name: cleanName, avatar_color: draftColor };

      if (draftAvatar?.blob) {
        const fileName = `${Date.now()}.jpg`;
        let path = `${editingMember.id}/${fileName}`;
        let { error: upErr } = await supabase.storage.from('avatars').upload(path, draftAvatar.blob, {
          contentType: 'image/jpeg',
          cacheControl: '3600',
          upsert: true
        });
        if (upErr && currentUser?.id && editingMember.id !== currentUser.id) {
          path = `${currentUser.id}/member_${editingMember.id}_${fileName}`;
          const retry = await supabase.storage.from('avatars').upload(path, draftAvatar.blob, {
            contentType: 'image/jpeg',
            cacheControl: '3600',
            upsert: true
          });
          upErr = retry.error;
        }
        if (upErr) throw upErr;
        uploadedAvatarPath = path;
        const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path);
        updatePayload.avatar_url = pub.publicUrl;
      } else if (draftAvatarRemoved) {
        updatePayload.avatar_url = null;
      }

      let { data, error } = await supabase
        .from('profiles')
        .update(updatePayload)
        .eq('id', editingMember.id)
        .select('id');
      if (error && /avatar_color|column/i.test(error.message || '')) {
        const { avatar_color: _ignored, ...fallbackPayload } = updatePayload;
        const res = await supabase.from('profiles').update(fallbackPayload).eq('id', editingMember.id).select('id');
        data = res.data;
        error = res.error;
      }
      if (error) {
        if (uploadedAvatarPath) removeStoragePaths('avatars', [uploadedAvatarPath]);
        onShowToast('Нет прав или ошибка: ' + error.message);
        return;
      }
      if (!Array.isArray(data) || !data.length) {
        if (uploadedAvatarPath) removeStoragePaths('avatars', [uploadedAvatarPath]);
        onShowToast('Нет прав на изменение профиля');
        return;
      }
      if ((uploadedAvatarPath || draftAvatarRemoved) && oldAvatarUrl) {
        removeStorageUrls('avatars', [oldAvatarUrl]);
      }
      saveLocalAvatarColor(editingMember.id, draftColor);
      closeEditSheet();
      onShowToast('Профиль обновлён');
      await onReloadMembers();
    } catch (err) {
      if (uploadedAvatarPath) removeStoragePaths('avatars', [uploadedAvatarPath]);
      onShowToast('Ошибка загрузки: ' + (err?.message || 'проверьте права'));
    } finally {
      setSaving(false);
    }
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([onReloadMembers?.(), new Promise(r => setTimeout(r, 450))]);
      setRefreshKey(k => k + 1);
    } finally {
      setRefreshing(false);
    }
  };

  const renderMemberGrid = (list, offsetIdx = 0) => (
    <div key={`${refreshKey}-${offsetIdx}`} className="members-grid">
      {list.map((u, idx) => {
        const isMe = u.id === currentUser?.id;
        const canToggleRole = isSuperAdmin && !isMe && u.role !== 'super_admin';
        const canEditUser = isAdmin && !isMe && (isSuperAdmin || u.role === 'user');
        const hasActions = isMe || canToggleRole || canEditUser;
        const isUnconfirmed = isAdmin && unconfirmedIds?.has(u.id);
        const name = safeFullName(u);
        const openUp = list.length > 2 && idx >= list.length - 2;
        const alignLeft = idx % 2 === 0;
        const cardTint = (u.avatar_url && photoTints[u.avatar_url]) || pickAvatarColor(u.id, u.avatar_color);

        return (
          <div
            key={u.id}
            className={`member-card ${refreshKey > 0 ? 'is-entering' : ''}`}
            style={{
              '--member-tint': cardTint,
              ...(refreshKey > 0 ? { '--enter-delay': `${Math.min(idx + offsetIdx, 10) * 28}ms` } : {}),
              ...(openMenuId === u.id ? { zIndex: 85 } : {})
            }}
          >
            {isMe && <span className="member-me-pill">Вы</span>}

            <div className="member-avatar-ring">
              <Avatar
                profile={u}
                size={74}
                onClick={u.avatar_url ? () => onOpenLightbox([u.avatar_url], 0) : undefined}
              />
            </div>

            <div className="member-info">
              <div className="member-name">{name}</div>
              {(u.role === 'super_admin' || u.role === 'admin' || isUnconfirmed) && (
                <div className="member-badges">
                  {u.role === 'super_admin' && <span className="badge purple">Главный админ</span>}
                  {u.role === 'admin' && <span className="badge red">Админ</span>}
                  {isUnconfirmed && <span className="badge red">Почта не подтверждена</span>}
                </div>
              )}
            </div>

            {hasActions && (
              <button
                type="button"
                className="more-btn"
                aria-label="Действия"
                onClick={e => {
                  e.stopPropagation();
                  setOpenMenuId(prev => (prev === u.id ? null : u.id));
                }}
              >
                <MoreHorizontal size={18} />
              </button>
            )}

            {openMenuId === u.id && (
              <div
                className={`context-menu ${openUp ? 'open-up' : ''} ${alignLeft ? 'menu-align-left' : ''}`}
                onClick={e => e.stopPropagation()}
              >
                {canToggleRole && (
                  <button
                    type="button"
                    className={`context-menu-item ${u.role === 'admin' ? 'danger' : ''}`}
                    onClick={() => {
                      setOpenMenuId(null);
                      setConfirmRoleMember(u);
                    }}
                  >
                    {u.role === 'admin' ? <ShieldOff size={16} /> : <ShieldCheck size={16} />}
                    <span>{u.role === 'admin' ? 'Снять админа' : 'Сделать админом'}</span>
                  </button>
                )}

                {isMe && (
                  <button type="button" className="context-menu-item" onClick={() => openEditSheet(u)}>
                    <UserCog size={16} />
                    <span>Изменить профиль</span>
                  </button>
                )}

                {canEditUser && (
                  <button type="button" className="context-menu-item" onClick={() => openEditSheet(u)}>
                    <UserCog size={16} />
                    <span>Изменить профиль пользователя</span>
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="page-wrap">
      <div className="page-header">
        <div className="page-title-block">
          <div className="page-eyebrow">
            Класс · {sorted.length}
            {adminCount > 0 ? ` · ${adminCount} адм.` : ''}
          </div>
          <h1 className="page-title">Участники</h1>
        </div>
        <div className="header-actions">
          <button type="button" className="icon-pill-btn" onClick={handleRefresh} aria-label="Обновить">
            <RefreshCw size={16} className={refreshing ? 'spin-icon' : ''} />
          </button>
        </div>
      </div>

      {members.length > 0 && (
        <div className="members-search">
          <Search size={16} />
          <input
            type="text"
            enterKeyHint="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Поиск участника..."
            aria-label="Поиск участника"
          />
          {query && (
            <button
              type="button"
              className="members-search-clear"
              onClick={() => setQuery('')}
              aria-label="Очистить поиск"
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="empty-state">Участники не найдены</div>
      ) : adminMembers.length > 0 && studentMembers.length > 0 ? (
        <>
          <div className="members-section">
            <div className="ios-section-label">
              <span>Администрация</span>
              <span>{adminMembers.length}</span>
            </div>
            {renderMemberGrid(adminMembers, 0)}
          </div>
          <div className="members-section">
            <div className="ios-section-label">
              <span>Ученики</span>
              <span>{studentMembers.length}</span>
            </div>
            {renderMemberGrid(studentMembers, adminMembers.length)}
          </div>
        </>
      ) : (
        renderMemberGrid(filtered, 0)
      )}

      <BottomSheet
        open={Boolean(editingMember)}
        onClose={closeEditSheet}
        title={editingMember?.id === currentUser?.id ? 'Мой профиль' : 'Профиль участника'}
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={handleSaveProfile} disabled={saving}>
            {saving ? '...' : 'Сохранить'}
          </button>
        }
      >
        {editingMember && (
          <div className="stack">
            <div className="row" style={{ gap: 14, paddingBottom: 4 }}>
              <Avatar
                profile={{
                  ...editingMember,
                  full_name: draftName || editingMember.full_name,
                  avatar_color: draftColor || editingMember.avatar_color,
                  avatar_url: draftAvatarRemoved ? null : (draftAvatar?.preview || editingMember.avatar_url)
                }}
                size={64}
              />
              <div className="stack" style={{ gap: 8, flex: 1 }}>
                <label className="btn sm accent-soft" style={{ cursor: 'pointer' }}>
                  <Camera size={15} />
                  <span>Выбрать фото</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={e => {
                      const f = e.target.files?.[0];
                      if (f) handlePickUserAvatar(f);
                      e.target.value = '';
                    }}
                  />
                </label>
                {!draftAvatarRemoved && (draftAvatar?.preview || editingMember.avatar_url) && (
                  <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                    <button
                      type="button"
                      className="btn sm soft"
                      style={{ flex: 1, whiteSpace: 'nowrap' }}
                      onClick={() => setCropFileSrc(draftAvatar?.preview || editingMember.avatar_url)}
                    >
                      <Crop size={14} />
                      <span>Обрезать</span>
                    </button>
                    <button
                      type="button"
                      className="btn sm danger-soft"
                      style={{ flex: 1, whiteSpace: 'nowrap' }}
                      onClick={handleMarkDeleteUserAvatar}
                    >
                      <Trash2 size={14} />
                      <span>Удалить</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="field">
              <label>Имя и фамилия</label>
              <input
                className="input"
                type="text"
                value={draftName}
                onChange={e => setDraftName(e.target.value)}
                placeholder="Введите имя..."
              />
            </div>

            <div className="field">
              <label>Цвет инициалов</label>
              <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
                {AVATAR_COLORS.map(color => (
                  <button
                    key={color}
                    type="button"
                    aria-label={color}
                    onClick={() => setDraftColor(color)}
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: '50%',
                      background: color,
                      boxShadow: draftColor === color ? '0 0 0 3px var(--surface-solid), 0 0 0 5px var(--accent)' : 'none',
                      transition: 'box-shadow 0.18s ease'
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
      </BottomSheet>
      <BottomSheet
        open={Boolean(confirmRoleMember)}
        onClose={() => !roleUpdating && setConfirmRoleMember(null)}
        title={confirmRoleMember?.role === 'admin' ? 'Снять права админа?' : 'Сделать админом?'}
      >
        {confirmRoleMember && (
          <div className="stack">
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
              {confirmRoleMember.role === 'admin'
                ? `Убрать права администратора у «${safeFullName(confirmRoleMember)}»?`
                : `Выдать права администратора «${safeFullName(confirmRoleMember)}»? Он сможет редактировать расписание и ДЗ.`}
            </p>
            <div className="row" style={{ gap: 10 }}>
              <button
                type="button"
                className="btn soft"
                style={{ flex: 1 }}
                disabled={roleUpdating}
                onClick={() => setConfirmRoleMember(null)}
              >
                Отмена
              </button>
              <button
                type="button"
                className={`btn ${confirmRoleMember.role === 'admin' ? 'danger-soft' : ''}`}
                style={{ flex: 1 }}
                disabled={roleUpdating}
                onClick={() => handleToggleAdmin(confirmRoleMember)}
              >
                {roleUpdating ? 'Сохранение...' : (confirmRoleMember.role === 'admin' ? 'Снять' : 'Назначить')}
              </button>
            </div>
          </div>
        )}
      </BottomSheet>

      <ImageCropModal
        open={Boolean(cropFileSrc)}
        src={cropFileSrc || ''}
        aspect={1}
        title="Фото профиля"
        onCancel={() => {
          safeRevokeCropSrc(cropFileSrc, draftAvatar?.preview);
          setCropFileSrc(null);
        }}
        onConfirm={handleConfirmUserCrop}
      />
    </div>
  );
}
