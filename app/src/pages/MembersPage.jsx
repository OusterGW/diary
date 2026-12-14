import React, { useEffect, useState } from 'react';
import { Camera, MoreHorizontal, RefreshCw, ShieldCheck, ShieldOff, Trash2, UserCog } from 'lucide-react';
import Avatar from '../components/Avatar';
import BottomSheet from '../components/BottomSheet';
import { AVATAR_COLORS, compressImage, pickAvatarColor, safeFullName, supabase } from '../lib/supabase';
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
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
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

  const openEditSheet = member => {
    setOpenMenuId(null);
    setEditingMember(member);
    setDraftName(safeFullName(member));
    setDraftColor(pickAvatarColor(member.id, member.avatar_color));
  };

  const handleUploadUserAvatar = async file => {
    if (!file || !editingMember?.id || uploadingPhoto) return;
    setUploadingPhoto(true);
    try {
      const compressed = await compressImage(file, 512, 0.88);
      const fileName = `${Date.now()}.jpg`;
      let path = `${editingMember.id}/${fileName}`;
      let { error: upErr } = await supabase.storage.from('avatars').upload(path, compressed, {
        contentType: 'image/jpeg',
        cacheControl: '3600',
        upsert: true
      });
      if (upErr && currentUser?.id && editingMember.id !== currentUser.id) {
        path = `${currentUser.id}/member_${editingMember.id}_${fileName}`;
        const retry = await supabase.storage.from('avatars').upload(path, compressed, {
          contentType: 'image/jpeg',
          cacheControl: '3600',
          upsert: true
        });
        upErr = retry.error;
      }
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path);
      const { error: dbErr } = await supabase
        .from('profiles')
        .update({ avatar_url: pub.publicUrl })
        .eq('id', editingMember.id);
      if (dbErr) throw dbErr;
      setEditingMember(prev => (prev ? { ...prev, avatar_url: pub.publicUrl } : null));
      onShowToast('Фото профиля обновлено');
      await onReloadMembers();
    } catch (err) {
      onShowToast('Ошибка загрузки фото: ' + (err?.message || 'проверьте права'));
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleDeleteUserAvatar = async () => {
    if (!editingMember?.id || uploadingPhoto) return;
    setUploadingPhoto(true);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ avatar_url: null })
        .eq('id', editingMember.id);
      if (error) throw error;
      setEditingMember(prev => (prev ? { ...prev, avatar_url: null } : null));
      onShowToast('Фото удалено');
      await onReloadMembers();
    } catch (err) {
      onShowToast('Ошибка удаления фото: ' + (err?.message || 'проверьте права'));
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!editingMember || saving || uploadingPhoto) return;
    const cleanName = draftName.trim();
    if (!cleanName) {
      onShowToast('Имя не может быть пустым');
      return;
    }
    setSaving(true);
    try {
      let { error } = await supabase
        .from('profiles')
        .update({ full_name: cleanName, avatar_color: draftColor })
        .eq('id', editingMember.id);
      if (error && /avatar_color|column/i.test(error.message || '')) {
        const res = await supabase.from('profiles').update({ full_name: cleanName }).eq('id', editingMember.id);
        error = res.error;
      }
      if (error) {
        onShowToast('Нет прав или ошибка: ' + error.message);
        return;
      }
      setEditingMember(null);
      onShowToast('Профиль обновлён');
      await onReloadMembers();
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

      <div className="stack">
        {sorted.map(u => {
          const isMe = u.id === currentUser?.id;
          const canToggleRole = isSuperAdmin && !isMe && u.role !== 'super_admin';
          const canEditUser = isAdmin && !isMe && (isSuperAdmin || u.role === 'user');
          const hasActions = isMe || canToggleRole || canEditUser;
          const isUnconfirmed = isAdmin && unconfirmedIds?.has(u.id);
          const name = safeFullName(u);

          return (
            <div key={u.id} className="member-card">
              <Avatar
                profile={u}
                size={44}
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
                <div className="context-menu" onClick={e => e.stopPropagation()}>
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
        onClose={() => setEditingMember(null)}
        title={editingMember?.id === currentUser?.id ? 'Мой профиль' : 'Профиль участника'}
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={handleSaveProfile} disabled={saving || uploadingPhoto}>
            {saving ? '...' : 'Сохранить'}
          </button>
        }
      >
        {editingMember && (
          <div className="stack">
            <div className="row" style={{ gap: 14, paddingBottom: 4 }}>
              <Avatar profile={editingMember} size={64} />
              <div className="stack" style={{ gap: 8, flex: 1 }}>
                <label className="btn sm accent-soft" style={{ cursor: 'pointer' }}>
                  <Camera size={15} />
                  <span>{uploadingPhoto ? 'Загрузка...' : 'Выбрать фото'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={e => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadUserAvatar(f);
                      e.target.value = '';
                    }}
                  />
                </label>
                {editingMember.avatar_url && (
                  <button type="button" className="btn sm danger-soft" onClick={handleDeleteUserAvatar} disabled={uploadingPhoto}>
                    <Trash2 size={14} />
                    <span>Удалить фото</span>
                  </button>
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
    </div>
  );
}
