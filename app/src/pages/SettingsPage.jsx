import React, { useEffect, useState } from 'react';
import {
  Bell,
  Bug,
  Camera,
  ChevronRight,
  ExternalLink,
  ImagePlus,
  Info,
  LogOut,
  Trash2,
  X
} from 'lucide-react';
import Avatar from '../components/Avatar';
import BottomSheet from '../components/BottomSheet';
import IosSwitch from '../components/IosSwitch';
import {
  AVATAR_COLORS,
  compressImage,
  pickAvatarColor,
  safeFullName,
  supabase
} from '../lib/supabase';
import { logAppActivity } from '../services/analytics';
import {
  getPushStatus,
  isIosDevice,
  isStandalonePwa,
  sendLocalTestNotification,
  subscribeDeviceToPush,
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
  themeMode,
  onChangeTheme,
  myBugs,
  onReloadProfile,
  onReloadBugs,
  onShowToast,
  onOpenLightbox
}) {
  const [profileSheetOpen, setProfileSheetOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftColor, setDraftColor] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [pushState, setPushState] = useState({ supported: true, permission: 'default', subscribed: false });
  const [pushBusy, setPushBusy] = useState(false);

  const [bugSheetOpen, setBugSheetOpen] = useState(false);
  const [bugTitle, setBugTitle] = useState('');
  const [bugDesc, setBugDesc] = useState('');
  const [bugSteps, setBugSteps] = useState('');
  const [bugMedia, setBugMedia] = useState([]);
  const [bugSending, setBugSending] = useState(false);

  const [myBugsOpen, setMyBugsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);

  useEffect(() => {
    getPushStatus().then(setPushState);
  }, []);

  const openProfileSheet = () => {
    setDraftName(safeFullName(currentProfile));
    setDraftColor(pickAvatarColor(currentUser?.id, currentProfile?.avatar_color));
    setProfileSheetOpen(true);
  };

  const handleUploadAvatar = async file => {
    if (!file || !currentUser?.id) return;
    setUploadingAvatar(true);
    try {
      const compressed = await compressImage(file, 512, 0.88);
      const path = `${currentUser.id}/${Date.now()}.jpg`;
      const { error: upErr } = await supabase.storage.from('avatars').upload(path, compressed, {
        contentType: 'image/jpeg',
        cacheControl: '3600',
        upsert: true
      });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path);
      const { error: dbErr } = await supabase.from('profiles').update({ avatar_url: pub.publicUrl }).eq('id', currentUser.id);
      if (dbErr) throw dbErr;
      await onReloadProfile();
      onShowToast('Фото профиля обновлено');
    } catch (err) {
      onShowToast('Ошибка загрузки фото: ' + err.message);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleDeleteAvatar = async () => {
    if (!currentUser?.id) return;
    const { error } = await supabase.from('profiles').update({ avatar_url: null }).eq('id', currentUser.id);
    if (error) {
      onShowToast('Ошибка: ' + error.message);
      return;
    }
    await onReloadProfile();
    onShowToast('Фото удалено');
  };

  const handleSaveProfile = async () => {
    const clean = draftName.trim();
    if (!clean) {
      onShowToast('Введите имя');
      return;
    }
    setSavingProfile(true);
    try {
      let { error } = await supabase
        .from('profiles')
        .update({ full_name: clean, avatar_color: draftColor })
        .eq('id', currentUser.id);
      if (error && /avatar_color|column/i.test(error.message || '')) {
        const res = await supabase.from('profiles').update({ full_name: clean }).eq('id', currentUser.id);
        error = res.error;
      }
      if (error) throw error;
      setProfileSheetOpen(false);
      await onReloadProfile();
      onShowToast('Профиль сохранён');
    } catch (err) {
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
      setPushState(await getPushStatus());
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
    const picked = Array.from(files || []).map(file => ({
      file,
      type: file.type.startsWith('video/') ? 'video' : 'image',
      preview: URL.createObjectURL(file)
    }));
    setBugMedia(prev => [...prev, ...picked]);
  };

  const handleSubmitBug = async () => {
    if (!bugTitle.trim() || bugSending) {
      onShowToast('Укажите заголовок сообщения');
      return;
    }
    setBugSending(true);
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
      onShowToast('Ошибка отправки: ' + err.message);
    } finally {
      setBugSending(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await unsubscribeDeviceFromPush(currentUser?.id);
    } catch (e) {}
    await supabase.auth.signOut();
  };

  const roleText =
    currentProfile?.role === 'super_admin'
      ? 'Главный админ'
      : currentProfile?.role === 'admin'
        ? 'Админ'
        : 'Ученик';

  const themeIdx = themeMode === 'dark' ? 1 : themeMode === 'auto' ? 2 : 0;

  return (
    <div className="page-wrap">
      <div className="page-header">
        <div className="page-title-block">
          <h1 className="page-title">Настройки</h1>
        </div>
      </div>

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
          <button type="button" className="ios-row" onClick={() => setMyBugsOpen(true)}>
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
        <button type="button" className="ios-row" onClick={handleSignOut}>
          <div className="ios-row-left">
            <LogOut size={18} color="var(--red)" />
            <span className="ios-row-title" style={{ color: 'var(--red)', fontWeight: 600 }}>
              Выйти из аккаунта
            </span>
          </div>
        </button>
      </div>

      {/* Profile Edit Sheet */}
      <BottomSheet
        open={profileSheetOpen}
        onClose={() => setProfileSheetOpen(false)}
        title="Редактировать профиль"
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={handleSaveProfile} disabled={savingProfile || uploadingAvatar}>
            {savingProfile ? '...' : 'Сохранить'}
          </button>
        }
      >
        <div className="stack">
          <div className="row" style={{ gap: 14, paddingBottom: 4 }}>
            <Avatar profile={currentProfile} size={64} />
            <div className="stack" style={{ gap: 8, flex: 1 }}>
              <label className="btn sm accent-soft" style={{ cursor: 'pointer' }}>
                <Camera size={15} />
                <span>{uploadingAvatar ? 'Загрузка...' : 'Выбрать фото'}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={e => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadAvatar(f);
                    e.target.value = '';
                  }}
                />
              </label>
              {currentProfile?.avatar_url && (
                <button type="button" className="btn sm danger-soft" onClick={handleDeleteAvatar}>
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

      {/* My Bug Reports Sheet */}
      <BottomSheet open={myBugsOpen} onClose={() => setMyBugsOpen(false)} title="Мои обращения">
        <div className="stack">
          {myBugs.map(b => {
            const st = BUG_STATUS_META[b.status] || BUG_STATUS_META.pending;
            return (
              <div key={b.id} className="ios-group" style={{ marginBottom: 0, padding: 14 }}>
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                  <strong>{b.title}</strong>
                  <span className={`badge ${st.badge}`}>{st.label}</span>
                </div>
                {b.description && <div style={{ fontSize: 14, color: 'var(--text-secondary)' }}>{b.description}</div>}
              </div>
            );
          })}
        </div>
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
    </div>
  );
}
