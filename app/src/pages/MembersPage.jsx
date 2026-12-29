import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Crop,
  MoreHorizontal,
  Search,
  ShieldCheck,
  ShieldOff,
  Trash2,
  UserCog,
  Users,
  WifiOff,
  X
} from 'lucide-react';
import Avatar from '../components/Avatar';
import BottomSheet from '../components/BottomSheet';
import ImageCropModal from '../components/ImageCropModal';
import StickyPageHeader from '../components/StickyPageHeader';
import { triggerHaptic } from '../lib/haptics';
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
import '../styles/members.css';

export default function MembersPage({
  currentUser,
  currentProfile,
  members = [],
  unconfirmedIds,
  onReloadMembers,
  onShowToast,
  onOpenLightbox,
  isOffline = false,
  isSyncing = false,
  onRetrySync = null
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
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState('all'); // 'all' | 'admins' | 'students' | 'unconfirmed'

  const mountedRef = useRef(true);
  const saveLockRef = useRef(false);
  const roleUpdateLockRef = useRef(false);
  const moreBtnRefs = useRef(new Map());

  const cropFileSrcRef = useRef(cropFileSrc);
  cropFileSrcRef.current = cropFileSrc;
  const draftAvatarRef = useRef(draftAvatar);
  draftAvatarRef.current = draftAvatar;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (
        cropFileSrcRef.current &&
        cropFileSrcRef.current.startsWith('blob:') &&
        cropFileSrcRef.current !== draftAvatarRef.current?.preview
      ) {
        URL.revokeObjectURL(cropFileSrcRef.current);
      }
      if (draftAvatarRef.current?.preview) {
        URL.revokeObjectURL(draftAvatarRef.current.preview);
      }
    };
  }, []);

  const isSuperAdmin = currentProfile?.role === 'super_admin';
  const isAdmin = currentProfile?.role === 'admin' || isSuperAdmin;

  useEffect(() => {
    if (!openMenuId) return;
    const closedById = openMenuId;

    const onPointerDown = e => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target || (!target.closest('.context-menu') && !target.closest('.more-btn'))) {
        setOpenMenuId(null);
      }
    };

    const onKeyDown = e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpenMenuId(null);
        const triggerBtn = moreBtnRefs.current.get(closedById);
        if (triggerBtn && triggerBtn.isConnected) {
          triggerBtn.focus({ preventScroll: true });
        }
      }
    };

    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenuId]);

  useEffect(() => {
    setOpenMenuId(null);
  }, [query, activeFilter]);

  const roleOrder = { super_admin: 0, admin: 1, user: 2 };
  const sorted = [...members].sort((a, b) => {
    const diff = (roleOrder[a.role] ?? 2) - (roleOrder[b.role] ?? 2);
    if (diff !== 0) return diff;
    return safeFullName(a).localeCompare(safeFullName(b), 'ru');
  });

  const adminTotalCount = sorted.filter(u => u.role === 'super_admin' || u.role === 'admin').length;
  const studentTotalCount = sorted.filter(u => u.role !== 'super_admin' && u.role !== 'admin').length;
  const unconfirmedTotalCount = isAdmin ? sorted.filter(u => unconfirmedIds?.has(u.id)).length : 0;

  const effectiveFilter =
    activeFilter === 'unconfirmed' && unconfirmedTotalCount === 0
      ? 'all'
      : activeFilter === 'admins' && adminTotalCount === 0
        ? 'all'
        : activeFilter === 'students' && studentTotalCount === 0
          ? 'all'
          : activeFilter;

  const normQuery = query.trim().toLowerCase();
  const filtered = sorted.filter(u => {
    if (effectiveFilter === 'admins' && u.role !== 'super_admin' && u.role !== 'admin') return false;
    if (effectiveFilter === 'students' && (u.role === 'super_admin' || u.role === 'admin')) return false;
    if (effectiveFilter === 'unconfirmed' && !unconfirmedIds?.has(u.id)) return false;
    if (normQuery && !safeFullName(u).toLowerCase().includes(normQuery)) return false;
    return true;
  });

  const adminMembers = filtered.filter(u => u.role === 'super_admin' || u.role === 'admin');
  const studentMembers = filtered.filter(u => u.role !== 'super_admin' && u.role !== 'admin');

  const filterOptions = [
    { id: 'all', label: 'Все', count: sorted.length },
    ...(adminTotalCount > 0 ? [{ id: 'admins', label: 'Администрация', count: adminTotalCount }] : []),
    ...(studentTotalCount > 0 ? [{ id: 'students', label: 'Ученики', count: studentTotalCount }] : []),
    ...(isAdmin && unconfirmedTotalCount > 0
      ? [{ id: 'unconfirmed', label: 'Неподтверждённые', count: unconfirmedTotalCount, warn: true }]
      : [])
  ];

  const handleToggleAdmin = async member => {
    if (!member || roleUpdateLockRef.current || roleUpdating) return;
    if (!isSuperAdmin || !currentUser?.id || member.id === currentUser.id || member.role === 'super_admin') return;
    if (isOffline) {
      onShowToast?.('Нет подключения к интернету');
      return;
    }

    roleUpdateLockRef.current = true;
    setRoleUpdating(true);
    const nextRole = member.role === 'admin' ? 'user' : 'admin';
    try {
      const { data, error } = await supabase
        .from('profiles')
        .update({ role: nextRole })
        .eq('id', member.id)
        .select('id');
      if (error) {
        onShowToast?.('Ошибка: ' + error.message);
        return;
      }
      if (!Array.isArray(data) || !data.length) {
        onShowToast?.('Нет прав на изменение роли');
        return;
      }
      if (mountedRef.current) setConfirmRoleMember(null);
      triggerHaptic('success');
      onShowToast?.(nextRole === 'admin' ? `${safeFullName(member)} теперь админ` : 'Права админа сняты');
      triggerRoleChangedPush(member.id, nextRole);
      await onReloadMembers?.();
    } catch (err) {
      onShowToast?.('Ошибка сети: ' + (err?.message || 'попробуйте позже'));
    } finally {
      roleUpdateLockRef.current = false;
      if (mountedRef.current) setRoleUpdating(false);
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
    if (!editingMember || saveLockRef.current || saving) return;
    if (isOffline) {
      onShowToast?.('Нет подключения к интернету');
      return;
    }
    const cleanName = draftName.trim();
    if (!cleanName) {
      onShowToast?.('Имя не может быть пустым');
      return;
    }

    saveLockRef.current = true;
    setSaving(true);
    const targetMember = editingMember;
    const oldAvatarUrl = targetMember.avatar_url;
    let uploadedAvatarPath = null;
    try {
      const updatePayload = { full_name: cleanName, avatar_color: draftColor };

      if (draftAvatar?.blob) {
        const fileName = `${Date.now()}.jpg`;
        let path = `${targetMember.id}/${fileName}`;
        let { error: upErr } = await supabase.storage.from('avatars').upload(path, draftAvatar.blob, {
          contentType: 'image/jpeg',
          cacheControl: '3600',
          upsert: true
        });
        if (upErr && currentUser?.id && targetMember.id !== currentUser.id) {
          path = `${currentUser.id}/member_${targetMember.id}_${fileName}`;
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
        .eq('id', targetMember.id)
        .select('id');
      if (error && /avatar_color|column/i.test(error.message || '')) {
        const { avatar_color: _ignored, ...fallbackPayload } = updatePayload;
        const res = await supabase.from('profiles').update(fallbackPayload).eq('id', targetMember.id).select('id');
        data = res.data;
        error = res.error;
      }
      if (error) {
        if (uploadedAvatarPath) removeStoragePaths('avatars', [uploadedAvatarPath]);
        onShowToast?.('Нет прав или ошибка: ' + error.message);
        return;
      }
      if (!Array.isArray(data) || !data.length) {
        if (uploadedAvatarPath) removeStoragePaths('avatars', [uploadedAvatarPath]);
        onShowToast?.('Нет прав на изменение профиля');
        return;
      }
      if ((uploadedAvatarPath || draftAvatarRemoved) && oldAvatarUrl) {
        removeStorageUrls('avatars', [oldAvatarUrl]);
      }
      saveLocalAvatarColor(targetMember.id, draftColor);
      if (mountedRef.current) closeEditSheet();
      triggerHaptic('success');
      onShowToast?.('Профиль обновлён');
      await onReloadMembers?.();
    } catch (err) {
      if (uploadedAvatarPath) removeStoragePaths('avatars', [uploadedAvatarPath]);
      onShowToast?.('Ошибка загрузки: ' + (err?.message || 'проверьте права'));
    } finally {
      saveLockRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  };

  const renderMemberGrid = list => (
    <div className="members-grid">
      {list.map((u, idx) => {
        const isMe = u.id === currentUser?.id;
        const canToggleRole = isSuperAdmin && !isMe && u.role !== 'super_admin';
        const canEditUser = isAdmin && !isMe && (isSuperAdmin || u.role === 'user');
        const hasActions = isMe || canToggleRole || canEditUser;
        const isUnconfirmed = isAdmin && unconfirmedIds?.has(u.id);
        const name = safeFullName(u);
        const openUp = list.length > 2 && idx >= list.length - 2;
        const alignLeft = idx % 2 === 0;
        const menuOpen = openMenuId === u.id;

        return (
          <div
            key={u.id}
            className={`member-card ${isMe ? 'is-me' : ''}`}
            style={menuOpen ? { zIndex: 85 } : undefined}
          >
            {isMe && <span className="member-me-pill">Вы</span>}

            <div className="member-avatar-ring">
              <Avatar
                profile={u}
                size={74}
                onClick={u.avatar_url && onOpenLightbox ? () => onOpenLightbox([u.avatar_url], 0) : undefined}
              />
            </div>

            <div className="member-info">
              <div className="member-name">{name}</div>
              {(u.role === 'super_admin' || u.role === 'admin' || isUnconfirmed) && (
                <div className="member-badges">
                  {u.role === 'super_admin' && <span className="badge purple">Главный админ</span>}
                  {u.role === 'admin' && <span className="badge red">Админ</span>}
                  {isUnconfirmed && <span className="badge orange">Почта не подтверждена</span>}
                </div>
              )}
            </div>

            {hasActions && (
              <button
                ref={el => {
                  if (el) moreBtnRefs.current.set(u.id, el);
                  else moreBtnRefs.current.delete(u.id);
                }}
                type="button"
                className="more-btn"
                aria-label={`Действия: ${name}`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={e => {
                  e.stopPropagation();
                  triggerHaptic('light');
                  setOpenMenuId(prev => (prev === u.id ? null : u.id));
                }}
              >
                <MoreHorizontal size={18} />
              </button>
            )}

            {menuOpen && (
              <div
                role="menu"
                aria-label={`Действия для ${name}`}
                className={`context-menu ${openUp ? 'open-up' : ''} ${alignLeft ? 'menu-align-left' : ''}`}
                onClick={e => e.stopPropagation()}
              >
                {canToggleRole && (
                  <button
                    type="button"
                    role="menuitem"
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
                  <button type="button" role="menuitem" className="context-menu-item" onClick={() => openEditSheet(u)}>
                    <UserCog size={16} />
                    <span>Изменить профиль</span>
                  </button>
                )}

                {canEditUser && (
                  <button type="button" role="menuitem" className="context-menu-item" onClick={() => openEditSheet(u)}>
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

  const hasActiveFilterOrSearch = Boolean(normQuery) || effectiveFilter !== 'all';

  return (
    <div className="page-wrap members-page">
      <StickyPageHeader
        eyebrow={`Класс · ${sorted.length}${adminTotalCount > 0 ? ` · ${adminTotalCount} адм.` : ''}`}
        title="Участники"
        isOffline={isOffline}
        isSyncing={isSyncing}
        onRetrySync={onRetrySync}
      />

      {openMenuId && (
        <div className="members-menu-backdrop" aria-hidden="true" onClick={() => setOpenMenuId(null)} />
      )}

      {members.length > 0 && (
        <div className="members-controls">
          <div className="members-search">
            <Search size={16} className="members-search-icon" />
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
                onClick={() => {
                  triggerHaptic('light');
                  setQuery('');
                }}
                aria-label="Очистить поиск"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {filterOptions.length > 1 && (
            <div className="members-filters" role="tablist" aria-label="Фильтр участников">
              {filterOptions.map(opt => {
                const isSelected = effectiveFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`members-filter-chip ${isSelected ? 'is-active' : ''} ${opt.warn ? 'is-warn' : ''}`}
                    onClick={() => {
                      if (effectiveFilter !== opt.id) {
                        triggerHaptic('light');
                        setActiveFilter(opt.id);
                      }
                    }}
                  >
                    <span>{opt.label}</span>
                    <span className="members-filter-count">{opt.count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {members.length === 0 ? (
        <div className="members-empty">
          <div className="members-empty-icon">
            <Users size={24} />
          </div>
          <div className="members-empty-title">Пока нет участников</div>
          <div className="members-empty-sub">Список класса появится здесь сразу после загрузки данных.</div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="members-empty">
          <div className="members-empty-icon">
            <Search size={24} />
          </div>
          <div className="members-empty-title">Участники не найдены</div>
          <div className="members-empty-sub">
            {normQuery
              ? `По запросу «${query.trim()}» совпадений нет.`
              : 'В выбранной категории пока нет участников.'}
          </div>
          {hasActiveFilterOrSearch && (
            <button
              type="button"
              className="members-empty-btn"
              onClick={() => {
                triggerHaptic('light');
                setQuery('');
                setActiveFilter('all');
              }}
            >
              <X size={14} />
              <span>Сбросить фильтры</span>
            </button>
          )}
        </div>
      ) : effectiveFilter === 'all' && adminMembers.length > 0 && studentMembers.length > 0 ? (
        <>
          <div className="members-section">
            <div className="ios-section-label">
              <span>Администрация</span>
              <span className="members-section-count">{adminMembers.length}</span>
            </div>
            {renderMemberGrid(adminMembers)}
          </div>
          <div className="members-section">
            <div className="ios-section-label">
              <span>Ученики</span>
              <span className="members-section-count">{studentMembers.length}</span>
            </div>
            {renderMemberGrid(studentMembers)}
          </div>
        </>
      ) : (
        renderMemberGrid(filtered)
      )}

      <BottomSheet
        open={Boolean(editingMember)}
        onClose={() => {
          if (!saving) closeEditSheet();
        }}
        title={editingMember?.id === currentUser?.id ? 'Мой профиль' : 'Профиль участника'}
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={handleSaveProfile} disabled={saving}>
            {saving ? '...' : 'Сохранить'}
          </button>
        }
      >
        {editingMember && (
          <div className="stack">
            {isOffline && (
              <div className="members-sheet-offline">
                <WifiOff size={15} />
                <span>Нет сети — сохранение недоступно в офлайн-режиме</span>
              </div>
            )}

            <div className="members-edit-hero">
              <Avatar
                profile={{
                  ...editingMember,
                  full_name: draftName || editingMember.full_name,
                  avatar_color: draftColor || editingMember.avatar_color,
                  avatar_url: draftAvatarRemoved ? null : (draftAvatar?.preview || editingMember.avatar_url)
                }}
                size={64}
              />
              <div className="members-edit-actions">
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
                  <div className="members-edit-subrow">
                    <button
                      type="button"
                      className="btn sm soft"
                      onClick={() => setCropFileSrc(draftAvatar?.preview || editingMember.avatar_url)}
                    >
                      <Crop size={14} />
                      <span>Обрезать</span>
                    </button>
                    <button
                      type="button"
                      className="btn sm danger-soft"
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
              <label htmlFor="members-draft-name">Имя и фамилия</label>
              <input
                id="members-draft-name"
                className="input"
                type="text"
                value={draftName}
                onChange={e => setDraftName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveProfile();
                  }
                }}
                placeholder="Введите имя..."
              />
            </div>

            <div className="field">
              <label>Цвет инициалов</label>
              <div className="members-swatch-grid">
                {AVATAR_COLORS.map(color => {
                  const isSelected = draftColor === color;
                  return (
                    <button
                      key={color}
                      type="button"
                      className={`members-swatch ${isSelected ? 'is-selected' : ''}`}
                      aria-label={`Цвет ${color}`}
                      aria-pressed={isSelected}
                      onClick={() => {
                        triggerHaptic('light');
                        setDraftColor(color);
                      }}
                      style={{ background: color }}
                    >
                      {isSelected && <Check size={16} strokeWidth={2.8} />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </BottomSheet>

      <BottomSheet
        open={Boolean(confirmRoleMember)}
        onClose={() => {
          if (!roleUpdating) setConfirmRoleMember(null);
        }}
        title={confirmRoleMember?.role === 'admin' ? 'Снять права админа?' : 'Сделать админом?'}
      >
        {confirmRoleMember && (
          <div className="stack">
            {isOffline && (
              <div className="members-sheet-offline">
                <WifiOff size={15} />
                <span>Нет сети — изменение роли недоступно в офлайн-режиме</span>
              </div>
            )}

            <div className="members-role-preview">
              <Avatar profile={confirmRoleMember} size={44} />
              <div className="members-role-preview-info">
                <div className="members-role-preview-name">{safeFullName(confirmRoleMember)}</div>
                <div className="members-role-preview-sub">
                  {confirmRoleMember.role === 'admin' ? 'Текущая роль: Админ' : 'Текущая роль: Ученик'}
                </div>
              </div>
            </div>

            <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 14.5, lineHeight: 1.45 }}>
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
