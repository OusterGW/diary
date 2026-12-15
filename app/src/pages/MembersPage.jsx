import React, { useEffect, useState } from 'react';
import { Camera, Crop, MoreHorizontal, RefreshCw, ShieldCheck, ShieldOff, Trash2, UserCog } from 'lucide-react';
import Avatar from '../components/Avatar';
import BottomSheet from '../components/BottomSheet';
import ImageCropModal from '../components/ImageCropModal';
import { AVATAR_COLORS, pickAvatarColor, safeFullName, saveLocalAvatarColor, supabase } from '../lib/supabase';
import { triggerRoleChangedPush } from '../services/push';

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
  const [refreshing, setRefreshing] = useState(false);

  const isSuperAdmin = currentProfile?.role === 'super_admin';
  const isAdmin = currentProfile?.role === 'admin' || isSuperAdmin;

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

  const handleToggleAdmin = async member => {
    setOpenMenuId(null);
    if (!isSuperAdmin || member.id === currentUser.id || member.role === 'super_admin') return;
    const nextRole = member.role === 'admin' ? 'user' : 'admin';
    const { error } = await supabase.from('profiles').update({ role: nextRole }).eq('id', member.id);
    if (error) {
      onShowToast('Ошибка: ' + error.message);
      return;
    }
    onShowToast(nextRole === 'admin' ? `${safeFullName(member)} теперь админ` : 'Права админа сняты');
    triggerRoleChangedPush(member.id, nextRole);
    await onReloadMembers();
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
        const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path);
        updatePayload.avatar_url = pub.publicUrl;
      } else if (draftAvatarRemoved) {
        updatePayload.avatar_url = null;
      }

      let { error } = await supabase
        .from('profiles')
        .update(updatePayload)
        .eq('id', editingMember.id);
      if (error && /avatar_color|column/i.test(error.message || '')) {
        const { avatar_color: _ignored, ...fallbackPayload } = updatePayload;
        const res = await supabase.from('profiles').update(fallbackPayload).eq('id', editingMember.id);
        error = res.error;
      }
      if (error) {
        onShowToast('Нет прав или ошибка: ' + error.message);
        return;
      }
      saveLocalAvatarColor(editingMember.id, draftColor);
      closeEditSheet();
      onShowToast('Профиль обновлён');
      await onReloadMembers();
    } catch (err) {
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
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="page-wrap">
      <div className="page-header">
        <div className="page-title-block">
          <div className="page-eyebrow">Класс · {sorted.length}</div>
          <h1 className="page-title">Участники</h1>
        </div>
        <div className="header-actions">
          <button type="button" className="icon-pill-btn" onClick={handleRefresh} aria-label="Обновить">
            <RefreshCw size={16} className={refreshing ? 'spin-icon' : ''} />
          </button>
        </div>
      </div>

      <div className="members-grid">
        {sorted.map((u, idx) => {
          const isMe = u.id === currentUser?.id;
          const canToggleRole = isSuperAdmin && !isMe && u.role !== 'super_admin';
          const canEditUser = isAdmin && !isMe && (isSuperAdmin || u.role === 'user');
          const hasActions = isMe || canToggleRole || canEditUser;
          const isUnconfirmed = isAdmin && unconfirmedIds?.has(u.id);
          const name = safeFullName(u);
          const openUp = sorted.length > 2 && idx >= sorted.length - 2;
          const alignLeft = idx % 2 === 0;

          return (
            <div
              key={u.id}
              className="member-card"
              style={{ zIndex: openMenuId === u.id ? 85 : undefined }}
            >
              <Avatar
                profile={u}
                size={68}
                onClick={u.avatar_url ? () => onOpenLightbox([u.avatar_url], 0) : undefined}
              />
              <div className="member-info">
                <div className="member-name">
                  {name}
                  {isMe ? ' (Вы)' : ''}
                </div>
                {(u.role === 'super_admin' || u.role === 'admin' || isUnconfirmed) && (
                  <div className="member-badges">
                    {u.role === 'super_admin' && <span className="badge orange">Главный админ</span>}
                    {u.role === 'admin' && <span className="badge blue">Админ</span>}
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
                      onClick={() => handleToggleAdmin(u)}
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
