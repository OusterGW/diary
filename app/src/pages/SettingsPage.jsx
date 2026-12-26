import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Bug,
  Camera,
  ChevronRight,
  Crop,
  ExternalLink,
  Eye,
  ImagePlus,
  Info,
  LogOut,
  Send,
  Trash2,
  X
} from 'lucide-react';
import Avatar from '../components/Avatar';
import BottomSheet from '../components/BottomSheet';
import ImageCropModal from '../components/ImageCropModal';
import IosSwitch from '../components/IosSwitch';
import StickyPageHeader from '../components/StickyPageHeader';
import { triggerHaptic } from '../lib/haptics';
import {
  AVATAR_COLORS,
  compressImage,
  pickAvatarColor,
  removeStoragePaths,
  removeStorageUrls,
  safeFullName,
  saveLocalAvatarColor,
  supabase,
  withTimeout
} from '../lib/supabase';
import { logAppActivity } from '../services/analytics';
import {
  clearPrivateMediaCache,
  getPushStatus,
  isIosDevice,
  isStandalonePwa,
  sendLocalTestNotification,
  subscribeDeviceToPush,
  triggerBugCommentPush,
  triggerBugReportPush,
  unsubscribeDeviceFromPush
} from '../services/push';

const BUG_STATUS_META = {
  pending: { label: 'Новое', badge: 'orange' },
  in_progress: { label: 'В работе', badge: 'blue' },
  resolved: { label: 'Исправлено', badge: 'green' },
  cancelled: { label: 'Отменено', badge: 'gray' }
};

export default function SettingsPage({
  currentUser,
  currentProfile,
  canToggleAdminView = false,
  viewAsUser = false,
  onToggleViewAsUser,
  pushState = { supported: true, permission: 'default', subscribed: false },
  onUpdatePushState,
  themeMode,
  onChangeTheme,
  myBugs,
  bugComments = {},
  openMyBugsReq = null,
  onReloadProfile,
  onReloadBugs,
  onOpenOnboarding,
  onShowToast,
  onOpenLightbox,
  isOffline = false,
  isSyncing = false,
  onRetrySync = null
}) {
  const [profileSheetOpen, setProfileSheetOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftColor, setDraftColor] = useState('');
  const [draftAvatar, setDraftAvatar] = useState(null); // { blob, preview }
  const [draftAvatarRemoved, setDraftAvatarRemoved] = useState(false);
  const [cropFileSrc, setCropFileSrc] = useState(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [pushBusy, setPushBusy] = useState(false);

  const [bugSheetOpen, setBugSheetOpen] = useState(false);
  const [bugTitle, setBugTitle] = useState('');
  const [bugDesc, setBugDesc] = useState('');
  const [bugSteps, setBugSteps] = useState('');
  const [bugMedia, setBugMedia] = useState([]);
  const [bugSending, setBugSending] = useState(false);

  const [myBugsOpen, setMyBugsOpen] = useState(false);
  const [selectedMyBugId, setSelectedMyBugId] = useState(null);
  const [bugNavDir, setBugNavDir] = useState('push');
  const [myCommentInputs, setMyCommentInputs] = useState({});
  const [sendingMyComment, setSendingMyComment] = useState(false);
  const [cancellingBug, setCancellingBug] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const handledBugSeqRef = useRef(0);

  const cropFileSrcRef = useRef(cropFileSrc);
  cropFileSrcRef.current = cropFileSrc;
  const draftAvatarRef = useRef(draftAvatar);
  draftAvatarRef.current = draftAvatar;
  const bugMediaRef = useRef(bugMedia);
  bugMediaRef.current = bugMedia;

  const selectedMyBug = myBugs.find(b => b.id === selectedMyBugId) || null;

  useEffect(() => () => {
    if (cropFileSrcRef.current && cropFileSrcRef.current.startsWith('blob:') && cropFileSrcRef.current !== draftAvatarRef.current?.preview) {
      URL.revokeObjectURL(cropFileSrcRef.current);
    }
    if (draftAvatarRef.current?.preview) {
      URL.revokeObjectURL(draftAvatarRef.current.preview);
    }
    bugMediaRef.current.forEach(m => m.preview && URL.revokeObjectURL(m.preview));
  }, []);

  useEffect(() => {
    if (!openMyBugsReq?.seq || openMyBugsReq.seq <= handledBugSeqRef.current) return;
    if (!myBugs.length) return;
    handledBugSeqRef.current = openMyBugsReq.seq;
    const targetBugId =
      openMyBugsReq.bugId && myBugs.some(b => b.id === openMyBugsReq.bugId)
        ? openMyBugsReq.bugId
        : null;
    setBugNavDir('push');
    setSelectedMyBugId(targetBugId);
    setMyBugsOpen(true);
  }, [openMyBugsReq, myBugs]);

  useEffect(() => {
    getPushStatus().then(next => onUpdatePushState?.(next));
  }, [onUpdatePushState]);

  const safeRevokeCropSrc = (url, previewUrl) => {
    if (url && url.startsWith('blob:') && url !== previewUrl) {
      URL.revokeObjectURL(url);
    }
  };

  const openProfileSheet = () => {
    safeRevokeCropSrc(cropFileSrc, draftAvatar?.preview);
    if (draftAvatar?.preview) URL.revokeObjectURL(draftAvatar.preview);
    setDraftAvatar(null);
    setDraftAvatarRemoved(false);
    setCropFileSrc(null);
    setDraftName(safeFullName(currentProfile));
    setDraftColor(pickAvatarColor(currentUser?.id, currentProfile?.avatar_color));
    setProfileSheetOpen(true);
  };

  const closeProfileSheet = () => {
    safeRevokeCropSrc(cropFileSrc, draftAvatar?.preview);
    if (draftAvatar?.preview) URL.revokeObjectURL(draftAvatar.preview);
    setDraftAvatar(null);
    setDraftAvatarRemoved(false);
    setCropFileSrc(null);
    setProfileSheetOpen(false);
  };

  const handlePickAvatarFile = file => {
    if (!file) return;
    safeRevokeCropSrc(cropFileSrc, draftAvatar?.preview);
    setCropFileSrc(URL.createObjectURL(file));
  };

  const handleConfirmAvatarCrop = blob => {
    safeRevokeCropSrc(cropFileSrc, draftAvatar?.preview);
    setCropFileSrc(null);
    if (!blob) return;
    if (draftAvatar?.preview) URL.revokeObjectURL(draftAvatar.preview);
    setDraftAvatar({ blob, preview: URL.createObjectURL(blob) });
    setDraftAvatarRemoved(false);
  };

  const handleMarkDeleteAvatar = () => {
    if (draftAvatar?.preview) URL.revokeObjectURL(draftAvatar.preview);
    setDraftAvatar(null);
    setDraftAvatarRemoved(true);
  };

  const handleSaveProfile = async () => {
    if (savingProfile) return;
    const clean = draftName.trim();
    if (!clean) {
      onShowToast('Введите имя');
      return;
    }
    setSavingProfile(true);
    const oldAvatarUrl = currentProfile?.avatar_url;
    let uploadedAvatarPath = null;
    try {
      const updatePayload = { full_name: clean, avatar_color: draftColor };

      if (draftAvatar?.blob && currentUser?.id) {
        const path = `${currentUser.id}/${Date.now()}.jpg`;
        const { error: upErr } = await supabase.storage.from('avatars').upload(path, draftAvatar.blob, {
          contentType: 'image/jpeg',
          cacheControl: '3600',
          upsert: true
        });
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
        .eq('id', currentUser.id)
        .select('id');
      if (error && /avatar_color|column/i.test(error.message || '')) {
        const { avatar_color: _ignored, ...fallbackPayload } = updatePayload;
        const res = await supabase.from('profiles').update(fallbackPayload).eq('id', currentUser.id).select('id');
        data = res.data;
        error = res.error;
      }
      if (error) throw error;
      if (!Array.isArray(data) || !data.length) throw new Error('Нет прав на обновление профиля');

      if ((uploadedAvatarPath || draftAvatarRemoved) && oldAvatarUrl) {
        removeStorageUrls('avatars', [oldAvatarUrl]);
      }
      saveLocalAvatarColor(currentUser?.id, draftColor);
      closeProfileSheet();
      await onReloadProfile();
      onShowToast('Профиль сохранён');
    } catch (err) {
      if (uploadedAvatarPath) removeStoragePaths('avatars', [uploadedAvatarPath]);
      onShowToast('Ошибка: ' + err.message);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleTogglePush = async next => {
    if (pushBusy || !currentUser?.id) return;
    setPushBusy(true);
    try {
      if (next) {
        const ok = await subscribeDeviceToPush(currentUser.id);
        if (ok) onShowToast('Уведомления включены');
        else onShowToast('Не удалось включить уведомления (проверьте разрешения браузера)');
      } else {
        await unsubscribeDeviceFromPush(currentUser.id);
        onShowToast('Уведомления отключены');
      }
      onUpdatePushState?.(await getPushStatus());
    } catch (err) {
      onShowToast('Ошибка: ' + err.message);
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestPush = async () => {
    try {
      const ok = await sendLocalTestNotification();
      if (!ok) onShowToast('Сначала включите Push-уведомления');
      else onShowToast('Тестовое уведомление отправлено');
    } catch (err) {
      onShowToast('Ошибка: ' + err.message);
    }
  };

  const handlePickBugMedia = files => {
    const maxBytes = 25 * 1024 * 1024;
    const picked = [];
    for (const file of Array.from(files || [])) {
      if (file.size > maxBytes) {
        onShowToast(`Файл «${file.name}» больше 25 МБ`);
        continue;
      }
      picked.push({
        file,
        type: file.type.startsWith('video/') ? 'video' : 'image',
        preview: URL.createObjectURL(file)
      });
    }
    if (picked.length) setBugMedia(prev => [...prev, ...picked]);
  };

  const handleSubmitBug = async () => {
    if (bugSending) return;
    if (!bugTitle.trim()) {
      onShowToast('Укажите заголовок сообщения');
      return;
    }
    setBugSending(true);
    const uploadedPaths = [];
    try {
      const uploadedMedia = [];
      for (const item of bugMedia) {
        let bodyToUpload = item.file;
        let ext = (item.file.name.split('.').pop() || 'bin').toLowerCase();
        let contentType = item.file.type || 'application/octet-stream';
        if (item.type === 'image') {
          bodyToUpload = await compressImage(item.file, 2560, 0.92);
          ext = 'jpg';
          contentType = 'image/jpeg';
        }
        const path = `${currentUser.id}/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
        const { error: upErr } = await supabase.storage.from('bug-media').upload(path, bodyToUpload, { contentType });
        if (upErr) throw upErr;
        uploadedPaths.push(path);
        const { data: pub } = supabase.storage.from('bug-media').getPublicUrl(path);
        uploadedMedia.push({ url: pub.publicUrl, type: item.type });
      }

      const { data: inserted, error } = await supabase
        .from('bug_reports')
        .insert([
          {
            user_id: currentUser.id,
            title: bugTitle.trim(),
            description: bugDesc.trim(),
            steps: bugSteps.trim(),
            media_urls: uploadedMedia,
            status: 'pending'
          }
        ])
        .select('id')
        .single();
      if (error) throw error;

      if (inserted?.id) triggerBugReportPush(inserted.id);
      logAppActivity(currentUser.id, 'bug_report', bugTitle.trim());

      bugMedia.forEach(m => m.preview && URL.revokeObjectURL(m.preview));
      setBugMedia([]);
      setBugTitle('');
      setBugDesc('');
      setBugSteps('');
      setBugSheetOpen(false);
      onShowToast('Спасибо! Отчёт отправлен');
      await onReloadBugs();
    } catch (err) {
      if (uploadedPaths.length) removeStoragePaths('bug-media', uploadedPaths);
      onShowToast('Ошибка отправки: ' + err.message);
    } finally {
      setBugSending(false);
    }
  };

  const handleSendMyComment = async bugId => {
    const body = (myCommentInputs[bugId] || '').trim();
    if (!body || sendingMyComment || !currentUser?.id) return;
    setSendingMyComment(true);
    try {
      const { data: inserted, error } = await supabase
        .from('bug_comments')
        .insert([{ bug_id: bugId, user_id: currentUser.id, body }])
        .select('id')
        .single();
      if (error) {
        onShowToast('Ошибка: ' + error.message);
        return;
      }
      triggerHaptic('light');
      if (inserted?.id) triggerBugCommentPush(bugId, inserted.id);
      setMyCommentInputs(prev => ({ ...prev, [bugId]: '' }));
      await onReloadBugs();
    } finally {
      setSendingMyComment(false);
    }
  };

  const handleCancelMyBug = async bugId => {
    if (!bugId || cancellingBug || !currentUser?.id) return;
    setCancellingBug(true);
    try {
      const { data, error } = await supabase
        .from('bug_reports')
        .update({ status: 'cancelled' })
        .eq('id', bugId)
        .eq('user_id', currentUser.id)
        .select('id, status');
      if (error) {
        onShowToast('Ошибка: ' + error.message);
        return;
      }
      if (!Array.isArray(data) || !data.length) {
        onShowToast('Не удалось отменить обращение');
        return;
      }
      onShowToast('Обращение отменено');
      await onReloadBugs();
    } finally {
      setCancellingBug(false);
    }
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      try {
        await withTimeout(unsubscribeDeviceFromPush(currentUser?.id), 3000);
      } catch (e) {}
      await clearPrivateMediaCache();
      const { error } = await withTimeout(supabase.auth.signOut(), 10000);
      if (error) {
        onShowToast('Ошибка выхода: ' + error.message);
      }
    } catch (err) {
      onShowToast('Не удалось выйти: ' + (err?.message || 'проверьте соединение'));
    } finally {
      setSigningOut(false);
    }
  };

  const roleText = viewAsUser
    ? 'Ученик (режим просмотра)'
    : currentProfile?.role === 'super_admin'
      ? 'Главный админ'
      : currentProfile?.role === 'admin'
        ? 'Админ'
        : 'Ученик';

  const themeIdx = themeMode === 'dark' ? 1 : themeMode === 'auto' ? 2 : 0;

  return (
    <div className="page-wrap">
      <StickyPageHeader
        title="Настройки"
        isOffline={isOffline}
        isSyncing={isSyncing}
        onRetrySync={onRetrySync}
      />

      {/* Profile Group */}
      <div className="ios-group">
        <button type="button" className="ios-row" onClick={openProfileSheet} style={{ paddingTop: 14, paddingBottom: 14 }}>
          <div className="ios-row-left">
            <Avatar profile={currentProfile} size={54} />
            <div className="ios-row-text">
              <div style={{ fontSize: 17, fontWeight: 700 }}>{safeFullName(currentProfile)}</div>
              <div className="ios-row-sub">
                {currentUser?.email} · {roleText}
              </div>
            </div>
          </div>
          <ChevronRight size={18} color="var(--muted)" />
        </button>

        {canToggleAdminView && (
          <div className="ios-row">
            <div className="ios-row-left">
              <div className="ios-row-icon" style={{ background: '#5856d6' }}>
                <Eye size={16} />
              </div>
              <div className="ios-row-text">
                <div className="ios-row-title">Режим участника</div>
                <div className="ios-row-sub">
                  {viewAsUser
                    ? 'Вы смотрите как обычный ученик (права сохранены)'
                    : 'Скрыть права админа для просмотра'}
                </div>
              </div>
            </div>
            <IosSwitch
              checked={viewAsUser}
              onChange={onToggleViewAsUser}
              label="Режим участника"
            />
          </div>
        )}
      </div>

      {/* Appearance */}
      <div className="ios-section-label">Оформление</div>
      <div className="ios-group" style={{ padding: 12 }}>
        <div className="segmented" style={{ '--cols': 3 }}>
          <div className="seg-slider" style={{ '--idx': themeIdx }} />
          <button
            type="button"
            className={`seg-btn ${themeMode === 'light' ? 'active' : ''}`}
            onClick={() => onChangeTheme('light')}
          >
            Светлая
          </button>
          <button
            type="button"
            className={`seg-btn ${themeMode === 'dark' ? 'active' : ''}`}
            onClick={() => onChangeTheme('dark')}
          >
            Тёмная
          </button>
          <button
            type="button"
            className={`seg-btn ${themeMode === 'auto' ? 'active' : ''}`}
            onClick={() => onChangeTheme('auto')}
          >
            Авто
          </button>
        </div>
      </div>

      {/* Notifications */}
      <div className="ios-section-label">Уведомления</div>
      <div className="ios-group">
        <div className="ios-row">
          <div className="ios-row-left">
            <div className="ios-row-icon" style={{ background: '#ff3b30' }}>
              <Bell size={16} />
            </div>
            <div className="ios-row-text">
              <div className="ios-row-title">Push-уведомления</div>
              <div className="ios-row-sub">
                {!pushState.supported
                  ? isIosDevice() && !isStandalonePwa()
                    ? 'Добавьте сайт на экран «Домой» в Safari'
                    : 'Не поддерживается в этом браузере'
                  : pushState.subscribed
                    ? 'Подключены на этом устройстве'
                    : pushState.permission === 'denied'
                      ? 'Заблокированы в настройках браузера'
                      : 'Новое ДЗ, отмены и объявления'}
              </div>
            </div>
          </div>
          <IosSwitch
            checked={pushState.subscribed}
            disabled={!pushState.supported || pushBusy}
            onChange={handleTogglePush}
            label="Push-уведомления"
          />
        </div>

        {pushState.subscribed && (
          <button type="button" className="ios-row" onClick={handleTestPush}>
            <div className="ios-row-left">
              <span className="ios-row-title" style={{ color: 'var(--accent)' }}>
                Отправить тестовое уведомление
              </span>
            </div>
          </button>
        )}
      </div>

      {/* Feedback & About */}
      <div className="ios-section-label">Обратная связь и информация</div>
      <div className="ios-group">
        <button type="button" className="ios-row" onClick={() => setBugSheetOpen(true)}>
          <div className="ios-row-left">
            <div className="ios-row-icon" style={{ background: '#ff9500' }}>
              <Bug size={16} />
            </div>
            <div className="ios-row-text">
              <div className="ios-row-title">Сообщить о баге или идее</div>
            </div>
          </div>
          <ChevronRight size={18} color="var(--muted)" />
        </button>

        {myBugs.length > 0 && (
          <button
            type="button"
            className="ios-row"
            onClick={() => {
              setBugNavDir('push');
              setSelectedMyBugId(null);
              setMyBugsOpen(true);
            }}
          >
            <div className="ios-row-left">
              <div className="ios-row-text">
                <div className="ios-row-title">Мои обращения ({myBugs.length})</div>
              </div>
            </div>
            <ChevronRight size={18} color="var(--muted)" />
          </button>
        )}

        <button type="button" className="ios-row" onClick={() => setAboutOpen(true)}>
          <div className="ios-row-left">
            <div className="ios-row-icon" style={{ background: '#007aff' }}>
              <Info size={16} />
            </div>
            <div className="ios-row-text">
              <div className="ios-row-title">О приложении</div>
            </div>
          </div>
          <ChevronRight size={18} color="var(--muted)" />
        </button>
      </div>

      {/* Sign out */}
      <div className="ios-group">
        <button type="button" className="ios-row" onClick={handleSignOut} disabled={signingOut}>
          <div className="ios-row-left">
            <LogOut size={18} color="var(--red)" />
            <span className="ios-row-title" style={{ color: 'var(--red)', fontWeight: 600 }}>
              {signingOut ? 'Выход...' : 'Выйти из аккаунта'}
            </span>
          </div>
        </button>
      </div>

      {/* Profile Edit Sheet */}
      <BottomSheet
        open={profileSheetOpen}
        onClose={closeProfileSheet}
        title="Редактировать профиль"
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={handleSaveProfile} disabled={savingProfile}>
            {savingProfile ? '...' : 'Сохранить'}
          </button>
        }
      >
        <div className="stack">
          <div className="row" style={{ gap: 14, paddingBottom: 4 }}>
            <Avatar
              profile={{
                ...currentProfile,
                full_name: draftName || currentProfile?.full_name,
                avatar_color: draftColor || currentProfile?.avatar_color,
                avatar_url: draftAvatarRemoved ? null : (draftAvatar?.preview || currentProfile?.avatar_url)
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
                    if (f) handlePickAvatarFile(f);
                    e.target.value = '';
                  }}
                />
              </label>
              {!draftAvatarRemoved && (draftAvatar?.preview || currentProfile?.avatar_url) && (
                <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                  <button
                    type="button"
                    className="btn sm soft"
                    style={{ flex: 1, whiteSpace: 'nowrap' }}
                    onClick={() => setCropFileSrc(draftAvatar?.preview || currentProfile.avatar_url)}
                  >
                    <Crop size={14} />
                    <span>Обрезать</span>
                  </button>
                  <button
                    type="button"
                    className="btn sm danger-soft"
                    style={{ flex: 1, whiteSpace: 'nowrap' }}
                    onClick={handleMarkDeleteAvatar}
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
              value={draftName}
              onChange={e => setDraftName(e.target.value)}
              placeholder="Ваше имя"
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
                    boxShadow: draftColor === color ? '0 0 0 3px var(--surface-solid), 0 0 0 5px var(--accent)' : 'none'
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      </BottomSheet>

      {/* Bug Report Create Sheet */}
      <BottomSheet
        open={bugSheetOpen}
        onClose={() => setBugSheetOpen(false)}
        title="Обратная связь"
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={handleSubmitBug} disabled={bugSending}>
            {bugSending ? '...' : 'Отправить'}
          </button>
        }
      >
        <div className="stack">
          <div className="field">
            <label>Тема</label>
            <input
              className="input"
              value={bugTitle}
              onChange={e => setBugTitle(e.target.value)}
              placeholder="Кратко опишите проблему или идею"
            />
          </div>
          <div className="field">
            <label>Подробности</label>
            <textarea
              className="textarea"
              value={bugDesc}
              onChange={e => setBugDesc(e.target.value)}
              placeholder="Что случилось или что хотелось бы улучшить?"
            />
          </div>
          <div className="field">
            <label>Шаги (если это ошибка)</label>
            <input
              className="input"
              value={bugSteps}
              onChange={e => setBugSteps(e.target.value)}
              placeholder="Например: Открыл расписание → нажал на урок..."
            />
          </div>
          <div className="field">
            <label>Скриншоты или видео (необязательно)</label>
            <div className="photo-grid">
              {bugMedia.map((m, idx) => (
                <div key={idx} className="photo-item">
                  {m.type === 'video' ? (
                    <video src={m.preview} controls style={{ width: '100%', maxHeight: 240 }} />
                  ) : (
                    <img src={m.preview} alt="" onClick={() => onOpenLightbox([m.preview], 0)} />
                  )}
                  <button
                    type="button"
                    className="photo-del-btn"
                    onClick={() => {
                      URL.revokeObjectURL(m.preview);
                      setBugMedia(prev => prev.filter((_, i) => i !== idx));
                    }}
                  >
                    <X size={15} />
                  </button>
                </div>
              ))}
            </div>
            <label className="upload-zone">
              <ImagePlus size={16} />
              <span>Прикрепить медиа</span>
              <input
                type="file"
                accept="image/*,video/*"
                multiple
                className="hidden"
                onChange={e => {
                  handlePickBugMedia(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>
      </BottomSheet>

      {/* Nested My Bug Reports & Detail Sheet */}
      <BottomSheet
        open={myBugsOpen}
        onClose={() => {
          setMyBugsOpen(false);
          setSelectedMyBugId(null);
        }}
        title={selectedMyBug ? selectedMyBug.title : 'Мои обращения'}
        onBack={
          selectedMyBug
            ? () => {
                setBugNavDir('back');
                setSelectedMyBugId(null);
              }
            : null
        }
        backLabel="Назад"
        viewKey={selectedMyBug ? `detail-${selectedMyBug.id}` : 'list'}
        viewDir={bugNavDir}
      >
        {!selectedMyBug ? (
          <div className="stack">
            {myBugs.map(b => {
              const st = BUG_STATUS_META[b.status] || BUG_STATUS_META.pending;
              const commentsCount = (bugComments[b.id] || []).length;
              return (
                <button
                  key={b.id}
                  type="button"
                  className="ios-group"
                  style={{ marginBottom: 0, padding: 14, width: '100%', textAlign: 'left' }}
                  onClick={() => {
                    triggerHaptic('light');
                    setBugNavDir('push');
                    setSelectedMyBugId(b.id);
                  }}
                >
                  <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                    <strong style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {b.title}
                    </strong>
                    <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                      <span className={`badge ${st.badge}`}>{st.label}</span>
                      <ChevronRight size={16} color="var(--muted)" />
                    </div>
                  </div>
                  {b.description && (
                    <div style={{ fontSize: 14, color: 'var(--text-secondary)', marginBottom: commentsCount > 0 ? 6 : 0 }}>
                      {b.description}
                    </div>
                  )}
                  {commentsCount > 0 && (
                    <div style={{ fontSize: 12.5, color: 'var(--accent)', fontWeight: 500 }}>
                      Комментариев: {commentsCount}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        ) : (() => {
          const st = BUG_STATUS_META[selectedMyBug.status] || BUG_STATUS_META.pending;
          const media = Array.isArray(selectedMyBug.media_urls) ? selectedMyBug.media_urls : [];
          const comments = bugComments[selectedMyBug.id] || [];
          const isBugClosed = selectedMyBug.status === 'resolved' || selectedMyBug.status === 'cancelled';

          return (
            <div className="stack">
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                  {new Date(selectedMyBug.created_at).toLocaleString('ru-RU', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit'
                  })}
                </span>
                <span className={`badge ${st.badge}`}>{st.label}</span>
              </div>

              {selectedMyBug.description && (
                <div
                  style={{
                    padding: 14,
                    borderRadius: 16,
                    background: 'var(--bg)',
                    fontSize: 14.5,
                    lineHeight: 1.45,
                    color: 'var(--text-secondary)',
                    whiteSpace: 'pre-wrap'
                  }}
                >
                  {selectedMyBug.description}
                </div>
              )}

              {selectedMyBug.steps && (
                <div style={{ fontSize: 13.5, color: 'var(--muted)' }}>
                  <strong style={{ color: 'var(--text-secondary)' }}>Шаги:</strong> {selectedMyBug.steps}
                </div>
              )}

              {media.length > 0 && (
                <div className="lesson-media-strip">
                  {media.map((m, idx) =>
                    m.type === 'video' ? (
                      <video key={idx} src={m.url} controls style={{ maxWidth: '100%', borderRadius: 12, maxHeight: 220 }} />
                    ) : (
                      <button
                        key={idx}
                        type="button"
                        className="lesson-thumb-btn"
                        onClick={() => {
                          const imgs = media.filter(x => x.type !== 'video').map(x => x.url);
                          onOpenLightbox(imgs, Math.max(0, imgs.indexOf(m.url)));
                        }}
                      >
                        <img src={m.url} alt="" />
                      </button>
                    )
                  )}
                </div>
              )}

              {comments.length > 0 && (
                <div className="stack" style={{ gap: 6 }}>
                  {comments.map(c => (
                    <div key={c.id} style={{ padding: '9px 12px', borderRadius: 12, background: 'var(--bg)', fontSize: 13.5 }}>
                      <strong>{safeFullName(c.profiles)}:</strong> {c.body}
                    </div>
                  ))}
                </div>
              )}

              {!isBugClosed && (
                <>
                  <div className="row">
                    <input
                      className="input"
                      style={{ padding: '10px 12px', fontSize: 16 }}
                      placeholder="Написать комментарий..."
                      value={myCommentInputs[selectedMyBug.id] || ''}
                      onChange={e => setMyCommentInputs(prev => ({ ...prev, [selectedMyBug.id]: e.target.value }))}
                      onKeyDown={e => {
                        if (e.key === 'Enter') handleSendMyComment(selectedMyBug.id);
                      }}
                    />
                    <button
                      type="button"
                      className="btn sm"
                      disabled={sendingMyComment}
                      onClick={() => handleSendMyComment(selectedMyBug.id)}
                      aria-label="Отправить комментарий"
                    >
                      <Send size={15} />
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn sm danger-soft"
                    disabled={cancellingBug}
                    onClick={() => handleCancelMyBug(selectedMyBug.id)}
                  >
                    {cancellingBug ? 'Отмена...' : 'Отменить обращение'}
                  </button>
                </>
              )}
            </div>
          );
        })()}
      </BottomSheet>

      {/* About App Sheet */}
      <BottomSheet open={aboutOpen} onClose={() => setAboutOpen(false)} title="О приложении">
        <div className="stack" style={{ alignItems: 'center', textAlign: 'center', paddingTop: 6 }}>
          <img src="./icon.png" alt="Diary" style={{ width: 72, height: 72, borderRadius: 18 }} />
          <div>
            <h3 style={{ margin: 0, fontSize: 20 }}>Diary 2.0</h3>
            <div style={{ fontSize: 13.5, color: 'var(--muted)', marginTop: 2 }}>
              Школьный электронный дневник и расписание класса
            </div>
          </div>

          <div className="ios-group" style={{ width: '100%', textAlign: 'left', marginTop: 8, marginBottom: 0 }}>
            <div className="ios-row">
              <span className="ios-row-title">Версия</span>
              <span style={{ color: 'var(--muted)' }}>2.0.0 (React + Vite)</span>
            </div>
            <div className="ios-row">
              <span className="ios-row-title">Разработчик</span>
              <span style={{ color: 'var(--muted)' }}>OusterGW</span>
            </div>
            <button
              type="button"
              className="ios-row"
              onClick={() => {
                setAboutOpen(false);
                onOpenOnboarding?.();
              }}
            >
              <span className="ios-row-title" style={{ color: 'var(--accent)' }}>
                Показать приветственный экран
              </span>
            </button>
            <a
              className="ios-row"
              href="https://github.com/OusterGW/diary"
              target="_blank"
              rel="noopener noreferrer"
              style={{ textDecoration: 'none' }}
            >
              <span className="ios-row-title" style={{ color: 'var(--accent)' }}>
                Исходный код на GitHub
              </span>
              <ExternalLink size={16} color="var(--accent)" />
            </a>
          </div>
        </div>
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
        onConfirm={handleConfirmAvatarCrop}
      />
    </div>
  );
}
