import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BellRing,
  Bug,
  Camera,
  Check,
  ChevronRight,
  Clock,
  Crop,
  ExternalLink,
  Eye,
  EyeOff,
  ImagePlus,
  Info,
  KeyRound,
  Layers,
  LogOut,
  Mail,
  MessageSquare,
  Monitor,
  Moon,
  Send,
  ShieldCheck,
  Sun,
  Trash2,
  User,
  X
} from 'lucide-react';
import Avatar from '../components/Avatar';
import BottomSheet from '../components/BottomSheet';
import ImageCropModal from '../components/ImageCropModal';
import IosSwitch from '../components/IosSwitch';
import PageHeader from '../components/PageHeader';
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
  translateAuthError,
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
  triggerEveningReminderTest,
  unsubscribeDeviceFromPush
} from '../services/push';
import {
  DEFAULT_REMIND_TIME,
  detectLocalTimeZone,
  EVENING_REMINDER_PRESETS,
  normalizeRemindTime
} from '../services/eveningReminder';
import '../styles/settings.css';

const BUG_STATUS_META = {
  pending: { label: 'Новое', badge: 'orange' },
  in_progress: { label: 'В работе', badge: 'blue' },
  resolved: { label: 'Исправлено', badge: 'green' },
  cancelled: { label: 'Отменено', badge: 'gray' }
};

const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const MAX_BUG_MEDIA_COUNT = 6;

const THEME_OPTIONS = [
  { id: 'auto', label: 'Авто', icon: Monitor },
  { id: 'light', label: 'Светлая', icon: Sun },
  { id: 'dark', label: 'Тёмная', icon: Moon },
  { id: 'material', label: 'Material', icon: Layers }
];

function formatShortDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export default function SettingsPage({
  currentUser,
  currentProfile,
  canToggleAdminView = false,
  viewAsUser = false,
  onToggleViewAsUser,
  pushState = { supported: true, permission: 'default', subscribed: false },
  onUpdatePushState,
  eveningReminder = null,
  onSaveEveningReminder = null,
  themeMode,
  onChangeTheme,
  myBugs = [],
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
  const safeMyBugs = Array.isArray(myBugs) ? myBugs : [];

  const [profileSheetOpen, setProfileSheetOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftColor, setDraftColor] = useState('');
  const [draftAvatar, setDraftAvatar] = useState(null); // { blob, preview }
  const [draftAvatarRemoved, setDraftAvatarRemoved] = useState(false);
  const [cropFileSrc, setCropFileSrc] = useState(null);
  const [profileError, setProfileError] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const [passwordSheetOpen, setPasswordSheetOpen] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [passError, setPassError] = useState('');
  const [savingPass, setSavingPass] = useState(false);

  const [pushBusy, setPushBusy] = useState(false);
  const [testPushBusy, setTestPushBusy] = useState(false);
  const pushBusyRef = useRef(false);

  const [reminderSheetOpen, setReminderSheetOpen] = useState(false);
  const [draftReminderEnabled, setDraftReminderEnabled] = useState(false);
  const [draftReminderTime, setDraftReminderTime] = useState(DEFAULT_REMIND_TIME);
  const [savingReminder, setSavingReminder] = useState(false);
  const [testingReminder, setTestingReminder] = useState(false);

  const [bugSheetOpen, setBugSheetOpen] = useState(false);
  const [bugTitle, setBugTitle] = useState('');
  const [bugDesc, setBugDesc] = useState('');
  const [bugSteps, setBugSteps] = useState('');
  const [bugMedia, setBugMedia] = useState([]);
  const [bugError, setBugError] = useState('');
  const [bugSending, setBugSending] = useState(false);

  const [myBugsOpen, setMyBugsOpen] = useState(false);
  const [selectedMyBugId, setSelectedMyBugId] = useState(null);
  const [bugNavDir, setBugNavDir] = useState('push');
  const [myCommentInputs, setMyCommentInputs] = useState({});
  const [sendingMyComment, setSendingMyComment] = useState(false);
  const [confirmCancelBugId, setConfirmCancelBugId] = useState(null);
  const [cancellingBug, setCancellingBug] = useState(false);

  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const handledBugSeqRef = useRef(0);

  const cropFileSrcRef = useRef(cropFileSrc);
  cropFileSrcRef.current = cropFileSrc;
  const draftAvatarRef = useRef(draftAvatar);
  draftAvatarRef.current = draftAvatar;
  const bugMediaRef = useRef(bugMedia);
  bugMediaRef.current = bugMedia;

  const selectedMyBug = useMemo(
    () => safeMyBugs.find(b => b.id === selectedMyBugId) || null,
    [safeMyBugs, selectedMyBugId]
  );

  const openBugsCount = useMemo(
    () => safeMyBugs.filter(b => b.status === 'pending' || b.status === 'in_progress').length,
    [safeMyBugs]
  );

  useEffect(() => () => {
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
    bugMediaRef.current.forEach(m => m.preview && URL.revokeObjectURL(m.preview));
  }, []);

  useEffect(() => {
    if (!openMyBugsReq?.seq || openMyBugsReq.seq <= handledBugSeqRef.current) return;
    if (!safeMyBugs.length) return;
    handledBugSeqRef.current = openMyBugsReq.seq;
    const targetBugId =
      openMyBugsReq.bugId && safeMyBugs.some(b => b.id === openMyBugsReq.bugId)
        ? openMyBugsReq.bugId
        : null;
    setBugNavDir('push');
    setSelectedMyBugId(targetBugId);
    setConfirmCancelBugId(null);
    setMyBugsOpen(true);
  }, [openMyBugsReq, safeMyBugs]);

  useEffect(() => {
    let active = true;
    getPushStatus()
      .then(next => {
        if (active) onUpdatePushState?.(next);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [onUpdatePushState]);

  const safeRevokeCropSrc = (url, previewUrl) => {
    if (url && url.startsWith('blob:') && url !== previewUrl) {
      URL.revokeObjectURL(url);
    }
  };

  const resetProfileDraft = () => {
    safeRevokeCropSrc(cropFileSrcRef.current, draftAvatarRef.current?.preview);
    if (draftAvatarRef.current?.preview) URL.revokeObjectURL(draftAvatarRef.current.preview);
    setDraftAvatar(null);
    setDraftAvatarRemoved(false);
    setCropFileSrc(null);
    setProfileError('');
  };

  const openProfileSheet = () => {
    resetProfileDraft();
    setDraftName(safeFullName(currentProfile));
    setDraftColor(pickAvatarColor(currentUser?.id, currentProfile?.avatar_color));
    setProfileSheetOpen(true);
  };

  const closeProfileSheet = () => {
    if (savingProfile) return;
    resetProfileDraft();
    setProfileSheetOpen(false);
  };

  const handlePickAvatarFile = file => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onShowToast('Выберите файл изображения');
      return;
    }
    if (file.size > MAX_MEDIA_BYTES) {
      onShowToast('Размер фото не должен превышать 25 МБ');
      return;
    }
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
    if (savingProfile || !currentUser?.id) return;
    const clean = draftName.trim();
    if (!clean) {
      setProfileError('Введите имя и фамилию');
      onShowToast('Введите имя');
      return;
    }
    if (clean.length < 2) {
      setProfileError('Имя должно содержать минимум 2 символа');
      return;
    }
    if (isOffline) {
      setProfileError('Нет подключения к интернету');
      onShowToast('Нет подключения к интернету');
      return;
    }

    setProfileError('');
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
      saveLocalAvatarColor(currentUser.id, draftColor);
      resetProfileDraft();
      setProfileSheetOpen(false);
      await onReloadProfile?.();
      triggerHaptic('light');
      onShowToast('Профиль сохранён');
    } catch (err) {
      if (uploadedAvatarPath) removeStoragePaths('avatars', [uploadedAvatarPath]);
      const msg = err?.message || 'Не удалось сохранить профиль';
      setProfileError(msg);
      onShowToast('Ошибка: ' + msg);
    } finally {
      setSavingProfile(false);
    }
  };

  const openPasswordSheet = () => {
    setNewPassword('');
    setConfirmPassword('');
    setShowNewPass(false);
    setShowConfirmPass(false);
    setPassError('');
    setPasswordSheetOpen(true);
  };

  const closePasswordSheet = () => {
    if (savingPass) return;
    setPasswordSheetOpen(false);
  };

  const handleSavePassword = async () => {
    if (savingPass) return;
    if (isOffline) {
      setPassError('Нет подключения к интернету');
      onShowToast('Нет подключения к интернету');
      return;
    }
    if (newPassword.length < 6) {
      setPassError('Пароль должен содержать минимум 6 символов');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPassError('Пароли не совпадают');
      return;
    }

    setPassError('');
    setSavingPass(true);
    try {
      const { error } = await withTimeout(supabase.auth.updateUser({ password: newPassword }), 15000);
      if (error) {
        const msg = translateAuthError(error.message);
        setPassError(msg);
        onShowToast(msg);
        return;
      }
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSheetOpen(false);
      triggerHaptic('light');
      onShowToast('Пароль успешно обновлён');
    } catch (err) {
      const msg = translateAuthError(err?.message || String(err));
      setPassError(msg);
      onShowToast(msg);
    } finally {
      setSavingPass(false);
    }
  };

  const handleTogglePush = async next => {
    if (pushBusyRef.current || pushBusy || !currentUser?.id) return;
    if (isOffline) {
      onShowToast('Нет подключения к интернету');
      return;
    }
    if (!pushState.supported) {
      if (isIosDevice() && !isStandalonePwa()) {
        onShowToast('Добавьте сайт на экран «Домой» в Safari, чтобы включить уведомления');
      } else {
        onShowToast('Push-уведомления не поддерживаются в этом браузере');
      }
      return;
    }
    if (next && typeof Notification !== 'undefined' && Notification.permission === 'denied') {
      onShowToast('Уведомления заблокированы. Разрешите их в настройках браузера или сайта');
      return;
    }

    pushBusyRef.current = true;
    setPushBusy(true);
    try {
      if (next) {
        const ok = await subscribeDeviceToPush(currentUser.id);
        if (ok) {
          onShowToast('Уведомления включены');
        } else if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
          onShowToast('Доступ к уведомлениям запрещён. Разрешите их в настройках браузера');
        } else {
          onShowToast('Не удалось включить уведомления (проверьте разрешения браузера)');
        }
      } else {
        await unsubscribeDeviceFromPush(currentUser.id);
        onShowToast('Уведомления отключены');
      }
      onUpdatePushState?.(await getPushStatus());
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось обновить настройки'));
    } finally {
      pushBusyRef.current = false;
      setPushBusy(false);
    }
  };

  const handleTestPush = async () => {
    if (testPushBusy) return;
    setTestPushBusy(true);
    try {
      const ok = await sendLocalTestNotification();
      if (!ok) onShowToast('Сначала включите Push-уведомления');
      else onShowToast('Тестовое уведомление отправлено');
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось отправить тест'));
    } finally {
      setTestPushBusy(false);
    }
  };

  const openReminderSheet = () => {
    setDraftReminderEnabled(Boolean(eveningReminder?.enabled));
    setDraftReminderTime(normalizeRemindTime(eveningReminder?.remindTime || DEFAULT_REMIND_TIME));
    setReminderSheetOpen(true);
  };

  const handleSaveReminder = async () => {
    if (savingReminder || !onSaveEveningReminder) return;
    setSavingReminder(true);
    try {
      let note = '';
      if (draftReminderEnabled && currentUser?.id && pushState.supported && !pushState.subscribed) {
        if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
          note = ' (разрешите уведомления в настройках браузера)';
        } else {
          try {
            const ok = await subscribeDeviceToPush(currentUser.id);
            if (!ok) note = ' (разрешите Push в настройках)';
            onUpdatePushState?.(await getPushStatus());
          } catch (e) {
            note = ' (не удалось подключить Push)';
          }
        }
      }

      const res = await onSaveEveningReminder({
        enabled: draftReminderEnabled,
        remindTime: draftReminderTime,
        configured: true
      });
      triggerHaptic('light');
      if (draftReminderEnabled) {
        const tableWarn = res?.missingTable ? ' (нужна SQL-миграция)' : '';
        onShowToast(`Напоминание включено в ${draftReminderTime}${note || tableWarn}`);
      } else {
        onShowToast('Вечерние напоминания выключены');
      }
      setReminderSheetOpen(false);
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось сохранить'));
    } finally {
      setSavingReminder(false);
    }
  };

  const handleTestReminder = async () => {
    if (testingReminder) return;
    if (isOffline) {
      onShowToast('Нет подключения к интернету');
      return;
    }
    setTestingReminder(true);
    try {
      const tz = detectLocalTimeZone();
      const res = await triggerEveningReminderTest(tz);
      if (res?.ok && res?.sent > 0) {
        onShowToast('Тестовое напоминание отправлено');
      } else if (res?.ok && res?.sent === 0) {
        onShowToast('Нет активной Push-подписки на сервере');
      } else {
        onShowToast('Ошибка: ' + (res?.error || 'не удалось отправить'));
      }
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось отправить'));
    } finally {
      setTestingReminder(false);
    }
  };

  const handlePickBugMedia = files => {
    const incoming = Array.from(files || []);
    if (!incoming.length) return;
    const availableSlots = Math.max(0, MAX_BUG_MEDIA_COUNT - bugMediaRef.current.length);
    if (availableSlots <= 0) {
      onShowToast(`Можно прикрепить не более ${MAX_BUG_MEDIA_COUNT} файлов`);
      return;
    }

    const picked = [];
    for (const file of incoming.slice(0, availableSlots)) {
      const isVideo = file.type.startsWith('video/');
      const isImage = file.type.startsWith('image/');
      if (!isImage && !isVideo) {
        onShowToast(`Файл «${file.name}» не является фото или видео`);
        continue;
      }
      if (file.size > MAX_MEDIA_BYTES) {
        onShowToast(`Файл «${file.name}» больше 25 МБ`);
        continue;
      }
      picked.push({
        file,
        type: isVideo ? 'video' : 'image',
        preview: URL.createObjectURL(file)
      });
    }
    if (incoming.length > availableSlots) {
      onShowToast(`Добавлены первые ${availableSlots} файла (максимум ${MAX_BUG_MEDIA_COUNT})`);
    }
    if (picked.length) setBugMedia(prev => [...prev, ...picked]);
  };

  const handleSubmitBug = async () => {
    if (bugSending || !currentUser?.id) return;
    if (!bugTitle.trim()) {
      setBugError('Укажите тему обращения');
      onShowToast('Укажите заголовок сообщения');
      return;
    }
    if (isOffline) {
      setBugError('Нет подключения к интернету');
      onShowToast('Нет подключения к интернету');
      return;
    }

    setBugError('');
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
      setBugError('');
      setBugSheetOpen(false);
      triggerHaptic('light');
      onShowToast('Спасибо! Отчёт отправлен');
      await onReloadBugs?.();
    } catch (err) {
      if (uploadedPaths.length) removeStoragePaths('bug-media', uploadedPaths);
      const msg = err?.message || 'Не удалось отправить обращение';
      setBugError(msg);
      onShowToast('Ошибка отправки: ' + msg);
    } finally {
      setBugSending(false);
    }
  };

  const handleSendMyComment = async bugId => {
    const body = (myCommentInputs[bugId] || '').trim();
    if (!body || sendingMyComment || !currentUser?.id) return;
    if (isOffline) {
      onShowToast('Нет подключения к интернету');
      return;
    }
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
      await onReloadBugs?.();
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось отправить сообщение'));
    } finally {
      setSendingMyComment(false);
    }
  };

  const handleCancelMyBug = async bugId => {
    if (!bugId || cancellingBug || !currentUser?.id) return;
    if (isOffline) {
      onShowToast('Нет подключения к интернету');
      return;
    }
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
      setConfirmCancelBugId(null);
      triggerHaptic('light');
      onShowToast('Обращение отменено');
      await onReloadBugs?.();
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось отменить обращение'));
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
      } else {
        setSignOutConfirmOpen(false);
      }
    } catch (err) {
      onShowToast('Не удалось выйти: ' + (err?.message || 'проверьте соединение'));
    } finally {
      setSigningOut(false);
    }
  };

  const heroTint = pickAvatarColor(currentUser?.id, currentProfile?.avatar_color);
  const roleMeta = viewAsUser
    ? { label: 'Ученик · режим просмотра', cls: 'is-preview' }
    : currentProfile?.role === 'super_admin'
      ? { label: 'Главный админ', cls: 'is-super' }
      : currentProfile?.role === 'admin'
        ? { label: 'Администратор', cls: 'is-admin' }
        : { label: 'Ученик', cls: '' };

  const themeIdx = Math.max(0, THEME_OPTIONS.findIndex(opt => opt.id === themeMode));

  const pushSubText = !pushState.supported
    ? isIosDevice() && !isStandalonePwa()
      ? 'Добавьте сайт на экран «Домой» в Safari'
      : 'Не поддерживается в этом браузере'
    : pushState.subscribed
      ? 'Подключены на этом устройстве'
      : pushState.permission === 'denied'
        ? 'Заблокированы в настройках браузера'
        : 'Новое ДЗ, отмены и объявления';

  return (
    <div className="page-wrap">
      <PageHeader
        title="Настройки"
        isOffline={isOffline}
        isSyncing={isSyncing}
        onRetrySync={onRetrySync}
      />

      {/* Profile Hero Card */}
      <button
        type="button"
        className="settings-hero-card"
        style={{ '--hero-tint': heroTint }}
        onClick={openProfileSheet}
        aria-label="Редактировать профиль"
      >
        <div className="settings-hero-avatar-wrap">
          <Avatar profile={currentProfile} size={80} />
          <span className="settings-hero-cam-badge" aria-hidden="true">
            <Camera size={14} />
          </span>
        </div>

        <div className="settings-hero-info">
          <div className="settings-hero-name">{safeFullName(currentProfile)}</div>
          {currentUser?.email && <div className="settings-hero-email">{currentUser.email}</div>}
          <div className="settings-hero-meta">
            <span className={`settings-role-pill ${roleMeta.cls}`}>
              <ShieldCheck size={12} />
              <span>{roleMeta.label}</span>
            </span>
            <span className="settings-hero-edit-pill">
              <span>Профиль</span>
              <ChevronRight size={12} />
            </span>
          </div>
        </div>
      </button>

      {/* Admin Preview Mode */}
      {canToggleAdminView && (
        <>
          <div className="settings-section-label">Режим просмотра</div>
          <div className="settings-group">
            <div className="settings-row has-icon">
              <div className="settings-row-left">
                <div className="settings-icon-tile tile-indigo" aria-hidden="true">
                  <Eye size={16} />
                </div>
                <div className="settings-row-text">
                  <div className="settings-row-title">Режим участника</div>
                  <div className="settings-row-sub">
                    {viewAsUser
                      ? 'Вы смотрите как обычный ученик (права сохранены)'
                      : 'Скрыть права админа для проверки интерфейса'}
                  </div>
                </div>
              </div>
              <IosSwitch
                checked={viewAsUser}
                onChange={onToggleViewAsUser}
                label="Режим участника"
              />
            </div>
          </div>
        </>
      )}

      {/* Appearance */}
      <div className="settings-section-label">Оформление</div>
      <div className="settings-group is-padded">
        <div className="settings-theme-seg" role="group" aria-label="Тема оформления">
          <div className="settings-theme-slider" style={{ '--idx': themeIdx }} />
          {THEME_OPTIONS.map(opt => {
            const IconComp = opt.icon;
            const active = themeMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                className={`settings-theme-btn ${active ? 'active' : ''}`}
                onClick={() => {
                  if (themeMode !== opt.id) {
                    triggerHaptic('light');
                    onChangeTheme?.(opt.id);
                  }
                }}
              >
                <IconComp size={15} />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Notifications */}
      <div className="settings-section-label">Уведомления</div>
      <div className="settings-group">
        <div className="settings-row has-icon">
          <div className="settings-row-left">
            <div className="settings-icon-tile tile-red" aria-hidden="true">
              <Bell size={16} />
            </div>
            <div className="settings-row-text">
              <div className="settings-row-title">Push-уведомления</div>
              <div className="settings-row-sub">{pushSubText}</div>
            </div>
          </div>
          <div className="settings-row-right">
            {pushBusy && <span className="spinner xs" aria-hidden="true" />}
            <IosSwitch
              checked={pushState.subscribed}
              disabled={!pushState.supported || pushBusy}
              onChange={handleTogglePush}
              label="Push-уведомления"
            />
          </div>
        </div>

        <button type="button" className="settings-row has-icon" onClick={openReminderSheet}>
          <div className="settings-row-left">
            <div className="settings-icon-tile tile-indigo" aria-hidden="true">
              <Clock size={16} />
            </div>
            <div className="settings-row-text">
              <div className="settings-row-title">Вечернее напоминание о ДЗ</div>
              <div className="settings-row-sub">
                {eveningReminder?.enabled
                  ? `В ${normalizeRemindTime(eveningReminder.remindTime)}, если на завтра есть ДЗ или контрольная`
                  : 'Выключено · напомним о ДЗ на завтра'}
              </div>
            </div>
          </div>
          <div className="settings-row-right">
            <span className="settings-row-value">
              {eveningReminder?.enabled ? normalizeRemindTime(eveningReminder.remindTime) : 'Выкл'}
            </span>
            <ChevronRight size={18} color="var(--muted)" />
          </div>
        </button>

        {!pushState.supported && isIosDevice() && !isStandalonePwa() && (
          <div className="settings-hint-banner">
            <Info size={15} />
            <span>
              Для работы Push-уведомлений на iPhone и iPad нажмите «Поделиться» в Safari и выберите «На экран „Домой“».
            </span>
          </div>
        )}

        {pushState.supported && pushState.permission === 'denied' && (
          <div className="settings-hint-banner">
            <AlertCircle size={15} />
            <span>
              Доступ к уведомлениям запрещён. Откройте настройки сайта в браузере и разрешите показ уведомлений.
            </span>
          </div>
        )}

        {pushState.subscribed && (
          <button
            type="button"
            className="settings-row has-icon"
            onClick={handleTestPush}
            disabled={testPushBusy}
          >
            <div className="settings-row-left">
              <div className="settings-icon-tile tile-green" aria-hidden="true">
                <BellRing size={16} />
              </div>
              <div className="settings-row-text">
                <div className="settings-row-title is-accent">
                  {testPushBusy ? 'Отправка теста...' : 'Отправить тестовое уведомление'}
                </div>
              </div>
            </div>
          </button>
        )}
      </div>

      {/* Account & Security */}
      <div className="settings-section-label">Аккаунт и безопасность</div>
      <div className="settings-group">
        <button type="button" className="settings-row has-icon" onClick={openProfileSheet}>
          <div className="settings-row-left">
            <div className="settings-icon-tile tile-blue" aria-hidden="true">
              <User size={16} />
            </div>
            <div className="settings-row-text">
              <div className="settings-row-title">Личные данные и аватар</div>
              <div className="settings-row-sub">Имя, фото и цвет профиля</div>
            </div>
          </div>
          <div className="settings-row-right">
            <span className="settings-row-value">{safeFullName(currentProfile)}</span>
            <ChevronRight size={18} color="var(--muted)" />
          </div>
        </button>

        <button type="button" className="settings-row has-icon" onClick={openPasswordSheet}>
          <div className="settings-row-left">
            <div className="settings-icon-tile tile-teal" aria-hidden="true">
              <KeyRound size={16} />
            </div>
            <div className="settings-row-text">
              <div className="settings-row-title">Сменить пароль</div>
              <div className="settings-row-sub">Обновить пароль от аккаунта</div>
            </div>
          </div>
          <ChevronRight size={18} color="var(--muted)" />
        </button>

        {currentUser?.email && (
          <div className="settings-row has-icon">
            <div className="settings-row-left">
              <div className="settings-icon-tile tile-indigo" aria-hidden="true">
                <Mail size={16} />
              </div>
              <div className="settings-row-text">
                <div className="settings-row-title">Почта</div>
              </div>
            </div>
            <div className="settings-row-right">
              <span className="settings-row-value">{currentUser.email}</span>
            </div>
          </div>
        )}
      </div>

      {/* Feedback & About */}
      <div className="settings-section-label">Обратная связь и информация</div>
      <div className="settings-group">
        <button
          type="button"
          className="settings-row has-icon"
          onClick={() => {
            setBugError('');
            setBugSheetOpen(true);
          }}
        >
          <div className="settings-row-left">
            <div className="settings-icon-tile tile-orange" aria-hidden="true">
              <Bug size={16} />
            </div>
            <div className="settings-row-text">
              <div className="settings-row-title">Сообщить о баге или идее</div>
              <div className="settings-row-sub">Написать разработчику</div>
            </div>
          </div>
          <ChevronRight size={18} color="var(--muted)" />
        </button>

        {safeMyBugs.length > 0 && (
          <button
            type="button"
            className="settings-row has-icon"
            onClick={() => {
              setBugNavDir('push');
              setSelectedMyBugId(null);
              setConfirmCancelBugId(null);
              setMyBugsOpen(true);
            }}
          >
            <div className="settings-row-left">
              <div className="settings-icon-tile tile-purple" aria-hidden="true">
                <MessageSquare size={16} />
              </div>
              <div className="settings-row-text">
                <div className="settings-row-title">Мои обращения</div>
                <div className="settings-row-sub">
                  {openBugsCount > 0 ? `Активных: ${openBugsCount}` : 'История переписки и статусы'}
                </div>
              </div>
            </div>
            <div className="settings-row-right">
              <span className={`settings-count-pill ${openBugsCount > 0 ? 'has-open' : ''}`}>
                {safeMyBugs.length}
              </span>
              <ChevronRight size={18} color="var(--muted)" />
            </div>
          </button>
        )}

        <button type="button" className="settings-row has-icon" onClick={() => setAboutOpen(true)}>
          <div className="settings-row-left">
            <div className="settings-icon-tile tile-blue" aria-hidden="true">
              <Info size={16} />
            </div>
            <div className="settings-row-text">
              <div className="settings-row-title">О приложении</div>
              <div className="settings-row-sub">Версия 2.0.0</div>
            </div>
          </div>
          <ChevronRight size={18} color="var(--muted)" />
        </button>
      </div>

      {/* Sign out */}
      <div className="settings-signout-group">
        <button
          type="button"
          className="settings-signout-btn"
          onClick={() => setSignOutConfirmOpen(true)}
          disabled={signingOut}
        >
          <LogOut size={18} />
          <span>{signingOut ? 'Выход...' : 'Выйти из аккаунта'}</span>
        </button>
      </div>

      {/* Profile Edit Sheet */}
      <BottomSheet
        open={profileSheetOpen}
        onClose={closeProfileSheet}
        title="Редактировать профиль"
        rightExtra={
          <button
            type="button"
            className="sheet-save-btn"
            onClick={handleSaveProfile}
            disabled={savingProfile}
          >
            {savingProfile ? '...' : 'Сохранить'}
          </button>
        }
      >
        <div className="stack">
          <div className="settings-profile-edit-top">
            <Avatar
              profile={{
                ...currentProfile,
                full_name: draftName || currentProfile?.full_name,
                avatar_color: draftColor || currentProfile?.avatar_color,
                avatar_url: draftAvatarRemoved ? null : (draftAvatar?.preview || currentProfile?.avatar_url)
              }}
              size={84}
            />
            <div className="settings-profile-actions">
              <label className="btn sm accent-soft" style={{ cursor: savingProfile ? 'default' : 'pointer' }}>
                <Camera size={15} />
                <span>Выбрать фото</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={savingProfile}
                  onChange={e => {
                    const f = e.target.files?.[0];
                    if (f) handlePickAvatarFile(f);
                    e.target.value = '';
                  }}
                />
              </label>
              {!draftAvatarRemoved && (draftAvatar?.preview || currentProfile?.avatar_url) && (
                <>
                  <button
                    type="button"
                    className="btn sm soft"
                    disabled={savingProfile}
                    onClick={() => setCropFileSrc(draftAvatar?.preview || currentProfile.avatar_url)}
                  >
                    <Crop size={14} />
                    <span>Обрезать</span>
                  </button>
                  <button
                    type="button"
                    className="btn sm danger-soft"
                    disabled={savingProfile}
                    onClick={handleMarkDeleteAvatar}
                  >
                    <Trash2 size={14} />
                    <span>Удалить</span>
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="field">
            <label htmlFor="settings-name-input">Имя и фамилия</label>
            <input
              id="settings-name-input"
              className="input"
              value={draftName}
              maxLength={80}
              disabled={savingProfile}
              onChange={e => {
                setDraftName(e.target.value);
                if (profileError) setProfileError('');
              }}
              onKeyDown={e => {
                if (e.key === 'Enter') handleSaveProfile();
              }}
              placeholder="Ваше имя"
            />
          </div>

          <div className="field">
            <label>Цвет инициалов</label>
            <div className="settings-color-grid" role="radiogroup" aria-label="Цвет аватара">
              {AVATAR_COLORS.map(color => {
                const selected = draftColor === color;
                return (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={`Цвет ${color}`}
                    disabled={savingProfile}
                    className={`settings-color-swatch ${selected ? 'is-selected' : ''}`}
                    style={{ background: color }}
                    onClick={() => {
                      triggerHaptic('light');
                      setDraftColor(color);
                    }}
                  >
                    {selected && <Check size={16} strokeWidth={2.8} />}
                  </button>
                );
              })}
            </div>
          </div>

          {profileError && <div className="settings-inline-error">{profileError}</div>}
        </div>
      </BottomSheet>

      {/* Password Change Sheet */}
      <BottomSheet
        open={passwordSheetOpen}
        onClose={closePasswordSheet}
        title="Сменить пароль"
        rightExtra={
          <button
            type="button"
            className="sheet-save-btn"
            onClick={handleSavePassword}
            disabled={savingPass}
          >
            {savingPass ? '...' : 'Сохранить'}
          </button>
        }
      >
        <div className="stack">
          <div className="field">
            <label htmlFor="settings-new-pass">Новый пароль</label>
            <div className="settings-pass-wrap">
              <input
                id="settings-new-pass"
                className="input"
                type={showNewPass ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Минимум 6 символов"
                value={newPassword}
                disabled={savingPass}
                onChange={e => {
                  setNewPassword(e.target.value);
                  if (passError) setPassError('');
                }}
              />
              <button
                type="button"
                className="settings-pass-toggle"
                aria-label={showNewPass ? 'Скрыть пароль' : 'Показать пароль'}
                onClick={() => setShowNewPass(v => !v)}
              >
                {showNewPass ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <div className="field">
            <label htmlFor="settings-confirm-pass">Повторите пароль</label>
            <div className="settings-pass-wrap">
              <input
                id="settings-confirm-pass"
                className="input"
                type={showConfirmPass ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Введите пароль ещё раз"
                value={confirmPassword}
                disabled={savingPass}
                onChange={e => {
                  setConfirmPassword(e.target.value);
                  if (passError) setPassError('');
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleSavePassword();
                }}
              />
              <button
                type="button"
                className="settings-pass-toggle"
                aria-label={showConfirmPass ? 'Скрыть подтверждение пароля' : 'Показать подтверждение пароля'}
                onClick={() => setShowConfirmPass(v => !v)}
              >
                {showConfirmPass ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          {passError && <div className="settings-inline-error">{passError}</div>}
        </div>
      </BottomSheet>

      {/* Bug Report Create Sheet */}
      <BottomSheet
        open={bugSheetOpen}
        onClose={() => !bugSending && setBugSheetOpen(false)}
        title="Обратная связь"
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={handleSubmitBug} disabled={bugSending}>
            {bugSending ? '...' : 'Отправить'}
          </button>
        }
      >
        <div className="stack">
          <div className="settings-composer-tip">
            Опишите проблему или идею — статус и ответы появятся в разделе «Мои обращения».
          </div>

          <div className="field">
            <label htmlFor="settings-bug-title">Тема</label>
            <input
              id="settings-bug-title"
              className="input"
              value={bugTitle}
              maxLength={120}
              disabled={bugSending}
              onChange={e => {
                setBugTitle(e.target.value);
                if (bugError) setBugError('');
              }}
              placeholder="Кратко опишите проблему или идею"
            />
          </div>
          <div className="field">
            <label htmlFor="settings-bug-desc">Подробности</label>
            <textarea
              id="settings-bug-desc"
              className="textarea"
              value={bugDesc}
              disabled={bugSending}
              onChange={e => setBugDesc(e.target.value)}
              placeholder="Что случилось или что хотелось бы улучшить?"
            />
          </div>
          <div className="field">
            <label htmlFor="settings-bug-steps">Шаги (если это ошибка)</label>
            <input
              id="settings-bug-steps"
              className="input"
              value={bugSteps}
              disabled={bugSending}
              onChange={e => setBugSteps(e.target.value)}
              placeholder="Например: Открыл расписание → нажал на урок..."
            />
          </div>
          <div className="field">
            <label>Скриншоты или видео (до {MAX_BUG_MEDIA_COUNT} шт., до 25 МБ)</label>
            <div className="settings-media-grid">
              {bugMedia.map((m, idx) => (
                <div key={m.preview || idx} className="settings-media-card">
                  {m.type === 'video' ? (
                    <video src={m.preview} controls />
                  ) : (
                    <img
                      src={m.preview}
                      alt={`Вложение ${idx + 1}`}
                      onClick={() => {
                        const imgs = bugMedia.filter(x => x.type !== 'video').map(x => x.preview);
                        onOpenLightbox?.(imgs, Math.max(0, imgs.indexOf(m.preview)));
                      }}
                    />
                  )}
                  <button
                    type="button"
                    className="settings-media-del"
                    aria-label="Удалить вложение"
                    disabled={bugSending}
                    onClick={() => {
                      URL.revokeObjectURL(m.preview);
                      setBugMedia(prev => prev.filter((_, i) => i !== idx));
                    }}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
            {bugMedia.length < MAX_BUG_MEDIA_COUNT && (
              <label className="upload-zone" style={{ opacity: bugSending ? 0.55 : 1 }}>
                <ImagePlus size={16} />
                <span>Прикрепить фото или видео</span>
                <input
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  disabled={bugSending}
                  className="hidden"
                  onChange={e => {
                    handlePickBugMedia(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
          </div>

          {bugError && <div className="settings-inline-error">{bugError}</div>}
        </div>
      </BottomSheet>

      {/* Nested My Bug Reports & Detail Sheet */}
      <BottomSheet
        open={myBugsOpen}
        expandable
        onClose={() => {
          setMyBugsOpen(false);
          setSelectedMyBugId(null);
          setConfirmCancelBugId(null);
        }}
        title={selectedMyBug ? selectedMyBug.title : 'Мои обращения'}
        onBack={
          selectedMyBug
            ? () => {
                setBugNavDir('back');
                setSelectedMyBugId(null);
                setConfirmCancelBugId(null);
              }
            : null
        }
        backLabel="Назад"
        viewKey={selectedMyBug ? `detail-${selectedMyBug.id}` : 'list'}
        viewDir={bugNavDir}
      >
        {!selectedMyBug ? (
          safeMyBugs.length === 0 ? (
            <div className="settings-empty-bugs">
              <MessageSquare size={28} />
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>Обращений пока нет</div>
              <div style={{ fontSize: 13.5 }}>Вы можете сообщить об ошибке или предложить улучшение.</div>
              <button
                type="button"
                className="btn sm accent-soft"
                onClick={() => {
                  setMyBugsOpen(false);
                  setBugSheetOpen(true);
                }}
              >
                Написать обращение
              </button>
            </div>
          ) : (
            <div className="settings-bug-list">
              {safeMyBugs.map(b => {
                const st = BUG_STATUS_META[b.status] || BUG_STATUS_META.pending;
                const commentsCount = (bugComments[b.id] || []).length;
                const mediaCount = Array.isArray(b.media_urls) ? b.media_urls.length : 0;
                return (
                  <button
                    key={b.id}
                    type="button"
                    className="settings-bug-card"
                    onClick={() => {
                      triggerHaptic('light');
                      setBugNavDir('push');
                      setConfirmCancelBugId(null);
                      setSelectedMyBugId(b.id);
                    }}
                  >
                    <div className="settings-bug-card-top">
                      <strong className="settings-bug-card-title">{b.title}</strong>
                      <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                        <span className={`badge ${st.badge}`}>{st.label}</span>
                        <ChevronRight size={16} color="var(--muted)" />
                      </div>
                    </div>

                    {b.description && <div className="settings-bug-card-desc">{b.description}</div>}

                    <div className="settings-bug-card-meta">
                      <span>{formatShortDateTime(b.created_at)}</span>
                      <div className="settings-bug-card-stats">
                        {mediaCount > 0 && <span>Файлов: {mediaCount}</span>}
                        {commentsCount > 0 && <span>Ответов: {commentsCount}</span>}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )
        ) : (() => {
          const st = BUG_STATUS_META[selectedMyBug.status] || BUG_STATUS_META.pending;
          const media = Array.isArray(selectedMyBug.media_urls) ? selectedMyBug.media_urls : [];
          const comments = bugComments[selectedMyBug.id] || [];
          const isBugClosed = selectedMyBug.status === 'resolved' || selectedMyBug.status === 'cancelled';
          const commentDraft = myCommentInputs[selectedMyBug.id] || '';
          const confirmingCancel = confirmCancelBugId === selectedMyBug.id;

          return (
            <div className="stack">
              <div className="settings-bug-detail-meta">
                <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                  {formatShortDateTime(selectedMyBug.created_at)}
                </span>
                <span className={`badge ${st.badge}`}>{st.label}</span>
              </div>

              {selectedMyBug.description && (
                <div className="settings-bug-desc-box">{selectedMyBug.description}</div>
              )}

              {selectedMyBug.steps && (
                <div className="settings-bug-steps-box">
                  <div className="settings-bug-steps-label">Шаги воспроизведения</div>
                  <div>{selectedMyBug.steps}</div>
                </div>
              )}

              {media.length > 0 && (
                <div className="lesson-media-strip">
                  {media.map((m, idx) =>
                    m.type === 'video' ? (
                      <video
                        key={m.url || idx}
                        src={m.url}
                        controls
                        style={{ maxWidth: '100%', borderRadius: 12, maxHeight: 220 }}
                      />
                    ) : (
                      <button
                        key={m.url || idx}
                        type="button"
                        className="lesson-thumb-btn"
                        aria-label={`Открыть вложение ${idx + 1}`}
                        onClick={() => {
                          const imgs = media.filter(x => x.type !== 'video').map(x => x.url);
                          onOpenLightbox?.(imgs, Math.max(0, imgs.indexOf(m.url)));
                        }}
                      >
                        <img src={m.url} alt="" />
                      </button>
                    )
                  )}
                </div>
              )}

              <div className="settings-chat-section-label">Обсуждение</div>
              <div className="settings-chat-thread">
                {comments.length === 0 ? (
                  <div className="settings-chat-empty">
                    Комментариев пока нет. Вы можете дописать детали ниже.
                  </div>
                ) : (
                  comments.map(c => {
                    const isMine = c.user_id === currentUser?.id;
                    return (
                      <div key={c.id} className={`settings-chat-msg ${isMine ? 'is-mine' : 'is-other'}`}>
                        {!isMine && <Avatar profile={c.profiles} size={28} />}
                        <div className="settings-chat-bubble-wrap">
                          {!isMine && <div className="settings-chat-sender">{safeFullName(c.profiles)}</div>}
                          <div className="settings-chat-bubble">{c.body}</div>
                          {c.created_at && (
                            <div className="settings-chat-time">{formatShortDateTime(c.created_at)}</div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {!isBugClosed ? (
                <>
                  <div className="settings-chat-composer">
                    <input
                      className="input"
                      placeholder="Написать комментарий..."
                      value={commentDraft}
                      disabled={sendingMyComment}
                      onChange={e =>
                        setMyCommentInputs(prev => ({ ...prev, [selectedMyBug.id]: e.target.value }))
                      }
                      onKeyDown={e => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSendMyComment(selectedMyBug.id);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="settings-chat-send-btn"
                      disabled={sendingMyComment || !commentDraft.trim()}
                      onClick={() => handleSendMyComment(selectedMyBug.id)}
                      aria-label="Отправить комментарий"
                    >
                      <Send size={16} />
                    </button>
                  </div>

                  <div className="settings-cancel-box">
                    {!confirmingCancel ? (
                      <button
                        type="button"
                        className="btn sm danger-soft"
                        disabled={cancellingBug}
                        onClick={() => setConfirmCancelBugId(selectedMyBug.id)}
                      >
                        Отменить обращение
                      </button>
                    ) : (
                      <div className="settings-cancel-confirm">
                        <button
                          type="button"
                          className="btn sm danger-soft"
                          style={{ flex: 1 }}
                          disabled={cancellingBug}
                          onClick={() => handleCancelMyBug(selectedMyBug.id)}
                        >
                          {cancellingBug ? 'Отмена...' : 'Подтвердить отмену'}
                        </button>
                        <button
                          type="button"
                          className="btn sm soft"
                          disabled={cancellingBug}
                          onClick={() => setConfirmCancelBugId(null)}
                        >
                          Назад
                        </button>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="settings-closed-banner">
                  {selectedMyBug.status === 'resolved'
                    ? 'Обращение отмечено как исправленное'
                    : 'Обращение отменено'}
                </div>
              )}
            </div>
          );
        })()}
      </BottomSheet>

      {/* Sign Out Confirm Sheet */}
      <BottomSheet
        open={signOutConfirmOpen}
        onClose={() => !signingOut && setSignOutConfirmOpen(false)}
        title="Выход из аккаунта"
      >
        <div className="stack">
          <div style={{ fontSize: 15, color: 'var(--text-secondary)', textAlign: 'center', padding: '4px 6px' }}>
            Вы уверены, что хотите выйти? Push-уведомления на этом устройстве будут отключены.
          </div>
          <button
            type="button"
            className="btn danger-soft"
            disabled={signingOut}
            onClick={handleSignOut}
          >
            <LogOut size={17} />
            <span>{signingOut ? 'Выход...' : 'Выйти из аккаунта'}</span>
          </button>
          <button
            type="button"
            className="btn soft"
            disabled={signingOut}
            onClick={() => setSignOutConfirmOpen(false)}
          >
            Отмена
          </button>
        </div>
      </BottomSheet>

      {/* Evening Reminder Sheet */}
      <BottomSheet
        open={reminderSheetOpen}
        onClose={() => {
          if (!savingReminder) setReminderSheetOpen(false);
        }}
        title="Вечернее напоминание"
        rightExtra={
          <button
            type="button"
            className="sheet-save-btn"
            disabled={savingReminder}
            onClick={handleSaveReminder}
          >
            {savingReminder ? '...' : 'Сохранить'}
          </button>
        }
      >
        <div className="stack" style={{ gap: 14 }}>
          <div className="reminder-time-row">
            <span>Включить напоминания</span>
            <IosSwitch
              checked={draftReminderEnabled}
              onChange={next => setDraftReminderEnabled(Boolean(next))}
              label="Включить вечерние напоминания"
            />
          </div>

          <div className="stack" style={{ gap: 8, opacity: draftReminderEnabled ? 1 : 0.6 }}>
            <div className="reminder-section-label">Время отправки</div>
            <div className="reminder-presets" role="group" aria-label="Время вечернего напоминания">
              {EVENING_REMINDER_PRESETS.map(preset => (
                <button
                  key={preset}
                  type="button"
                  className={`reminder-preset-btn ${draftReminderTime === preset ? 'active' : ''}`}
                  onClick={() => {
                    triggerHaptic('light');
                    setDraftReminderTime(preset);
                    if (!draftReminderEnabled) setDraftReminderEnabled(true);
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>

            <label className="reminder-time-row">
              <span>Своё время</span>
              <input
                type="time"
                className="input reminder-time-input"
                value={draftReminderTime}
                onChange={e => {
                  if (e.target.value) {
                    setDraftReminderTime(e.target.value);
                    if (!draftReminderEnabled) setDraftReminderEnabled(true);
                  }
                }}
              />
            </label>
          </div>

          <div className="reminder-note">
            Приходит с воскресенья по четверг — только если на следующий учебный день осталось невыполненное ДЗ или контрольная.
          </div>

          {draftReminderEnabled && !pushState.subscribed && (
            <div className="reminder-hint">
              <Info size={15} />
              <span>
                {!pushState.supported && isIosDevice() && !isStandalonePwa()
                  ? 'На iPhone уведомления работают только после добавления сайта на экран «Домой» в Safari.'
                  : pushState.permission === 'denied'
                    ? 'Уведомления заблокированы в настройках браузера — разрешите их, чтобы получать напоминания.'
                    : 'При сохранении приложение автоматически запросит разрешение на Push-уведомления.'}
              </span>
            </div>
          )}

          {eveningReminder?.enabled && pushState.subscribed && (
            <button
              type="button"
              className="btn soft"
              disabled={testingReminder}
              onClick={handleTestReminder}
            >
              <BellRing size={16} />
              <span>{testingReminder ? 'Отправка теста...' : 'Проверить напоминание'}</span>
            </button>
          )}
        </div>
      </BottomSheet>

      {/* About App Sheet */}
      <BottomSheet open={aboutOpen} onClose={() => setAboutOpen(false)} title="О приложении">
        <div className="settings-about-hero">
          <img src="./icon.png" alt="Diary" className="settings-about-logo" />
          <div>
            <h3 style={{ margin: 0, fontSize: 20 }}>Diary 2.0</h3>
            <div style={{ fontSize: 13.5, color: 'var(--muted)', marginTop: 2 }}>
              Школьный электронный дневник и расписание класса
            </div>
          </div>

          <div className="settings-group" style={{ width: '100%', textAlign: 'left', marginTop: 10, marginBottom: 0 }}>
            <div className="settings-row">
              <span className="settings-row-title">Версия</span>
              <span style={{ color: 'var(--muted)', fontSize: 14 }}>2.0.0 (React + Vite)</span>
            </div>
            <div className="settings-row">
              <span className="settings-row-title">Разработчик</span>
              <span style={{ color: 'var(--muted)', fontSize: 14 }}>OusterGW</span>
            </div>
            <button
              type="button"
              className="settings-row"
              onClick={() => {
                setAboutOpen(false);
                onOpenOnboarding?.();
              }}
            >
              <span className="settings-row-title is-accent">Показать приветственный экран</span>
              <ChevronRight size={16} color="var(--muted)" />
            </button>
            <a
              className="settings-row"
              href="https://github.com/OusterGW/diary"
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="settings-row-title is-accent">Исходный код на GitHub</span>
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
