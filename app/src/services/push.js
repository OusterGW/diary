import { supabase, VAPID_PUBLIC_KEY } from '../lib/supabase';

let swRegPromise = null;

export function isIosDevice() {
  const ua = navigator.userAgent || '';
  return /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalonePwa() {
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator?.standalone === true
  );
}

export function supportsWebPush() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function isWebPushConfigured() {
  return typeof VAPID_PUBLIC_KEY === 'string' && VAPID_PUBLIC_KEY.trim().length > 20;
}

function getOrCreatePushDeviceId() {
  const key = 'diary_push_device_id';
  try {
    let id = localStorage.getItem(key);
    if (!id) {
      id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      localStorage.setItem(key, id);
    }
    return id;
  } catch (e) {
    return '';
  }
}

function getDeviceUserAgent() {
  const ua = (navigator.userAgent || '').slice(0, 160);
  const devId = getOrCreatePushDeviceId();
  return (devId ? `${ua}|dev:${devId}` : ua).slice(0, 200);
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const out = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) {
    out[i] = rawData.charCodeAt(i);
  }
  return out;
}

function uint8ArraysEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function subscribeSwNavigate(onNavigate) {
  if (!('serviceWorker' in navigator) || typeof onNavigate !== 'function') {
    return () => {};
  }
  const handler = event => {
    const data = event.data;
    if (data?.type === 'DIARY_NAVIGATE') {
      onNavigate(data);
    }
  };
  navigator.serviceWorker.addEventListener('message', handler);
  return () => navigator.serviceWorker.removeEventListener('message', handler);
}

export async function ensureServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  if (!swRegPromise) {
    swRegPromise = navigator.serviceWorker
      .register('./sw.js', { scope: './', updateViaCache: 'none' })
      .then(reg => {
        reg.update?.().catch(() => {});
        return navigator.serviceWorker.ready;
      })
      .catch(() => {
        swRegPromise = null;
        return null;
      });
  }
  return swRegPromise;
}

export async function getPushStatus() {
  if (!supportsWebPush() || !isWebPushConfigured()) {
    return { supported: false, permission: 'default', subscribed: false };
  }
  const permission = Notification.permission;
  if (permission !== 'granted') {
    return { supported: true, permission, subscribed: false };
  }
  try {
    const reg = await ensureServiceWorker();
    const sub = await reg?.pushManager?.getSubscription();
    return { supported: true, permission, subscribed: Boolean(sub) };
  } catch (e) {
    return { supported: true, permission, subscribed: false };
  }
}

export async function subscribeDeviceToPush(userId) {
  if (!userId || !supportsWebPush() || !isWebPushConfigured()) return false;
  if (Notification.permission === 'default') {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return false;
  }
  if (Notification.permission !== 'granted') return false;

  const reg = await ensureServiceWorker();
  if (!reg?.pushManager) return false;

  const appServerKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY.trim());
  let sub = await reg.pushManager.getSubscription();
  if (sub?.options?.applicationServerKey) {
    const currentKey = new Uint8Array(sub.options.applicationServerKey);
    if (!uint8ArraysEqual(currentKey, appServerKey)) {
      try { await sub.unsubscribe(); } catch (e) {}
      sub = null;
    }
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: appServerKey
    });
  }

  const json = sub.toJSON();
  const endpoint = json.endpoint || sub.endpoint;
  const p256dh = json.keys?.p256dh || '';
  const auth = json.keys?.auth || '';
  if (!endpoint || !p256dh || !auth) return false;

  const ua = getDeviceUserAgent();
  if (ua.includes('|dev:')) {
    try {
      await supabase
        .from('push_subscriptions')
        .delete()
        .eq('user_id', userId)
        .eq('user_agent', ua)
        .neq('endpoint', endpoint);
    } catch (e) {}
  }

  const { error } = await supabase.rpc('upsert_push_subscription', {
    p_endpoint: endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
    p_user_agent: ua
  });
  if (error) throw error;
  return true;
}

export async function unsubscribeDeviceFromPush(userId) {
  const ua = getDeviceUserAgent();
  let sub = null;
  if (supportsWebPush()) {
    try {
      const reg = await ensureServiceWorker();
      sub = (await reg?.pushManager?.getSubscription()) || null;
    } catch (e) {}
  }

  if (userId) {
    try {
      if (sub?.endpoint) {
        await supabase.from('push_subscriptions').delete().eq('user_id', userId).eq('endpoint', sub.endpoint);
      } else if (ua) {
        await supabase.from('push_subscriptions').delete().eq('user_id', userId).eq('user_agent', ua);
      }
    } catch (e) {}
  }

  if (sub) {
    await Promise.race([
      sub.unsubscribe().catch(() => {}),
      new Promise(r => setTimeout(r, 2000))
    ]);
  }
}

export async function sendLocalTestNotification() {
  if (!supportsWebPush() || Notification.permission !== 'granted') return false;
  const reg = await ensureServiceWorker();
  if (reg?.showNotification) {
    await reg.showNotification('Diary · Тест уведомлений', {
      body: 'Push-уведомления на этом устройстве работают исправно.',
      icon: './icon.png',
      badge: './icon.png',
      tag: 'diary-test'
    });
    return true;
  }
  return false;
}

async function invokePushFunction(body) {
  if (!isWebPushConfigured()) return;
  try {
    let { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) {
      const refreshed = await supabase.auth.refreshSession();
      session = refreshed?.data?.session || null;
    }
    if (!session?.access_token) return;
    await supabase.functions.invoke('send-hw-push', { body });
  } catch (e) {}
}

export async function clearPrivateMediaCache() {
  try {
    if ('caches' in window) {
      await window.caches.delete('diary-media-v3');
    }
  } catch (e) {}
  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.controller?.postMessage({ type: 'DIARY_CLEAR_MEDIA_CACHE' });
      const reg = await navigator.serviceWorker.getRegistration?.('./');
      reg?.active?.postMessage({ type: 'DIARY_CLEAR_MEDIA_CACHE' });
    }
  } catch (e) {}
}

export const triggerHwPushNotification = requestId => requestId && invokePushFunction({ requestId });
export const triggerLessonHwPush = (lessonId, isUpdate = false) => lessonId && invokePushFunction({ type: 'lesson_hw', lessonId, isUpdate });
export const triggerAnnouncementPush = (announcementId, isUpdate = false) => announcementId && invokePushFunction({ type: 'announcement', announcementId, isUpdate });
export const triggerLessonCancelPush = lessonId => lessonId && invokePushFunction({ type: 'lesson_cancelled', lessonId });
export const triggerBugReportPush = bugId => bugId && invokePushFunction({ type: 'bug_report', bugId });
export const triggerBugStatusPush = bugId => bugId && invokePushFunction({ type: 'bug_status', bugId });
export const triggerBugCommentPush = (bugId, commentId) => bugId && invokePushFunction({ type: 'bug_comment', bugId, commentId });
export const triggerRoleChangedPush = (targetUserId, newRole) => targetUserId && invokePushFunction({ type: 'role_changed', targetUserId, newRole });

export async function triggerEveningReminderTest({ timezone = '', utcOffsetMin = 0 } = {}) {
  if (!isWebPushConfigured()) return { ok: false, error: 'Push не настроен' };
  let { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    const refreshed = await supabase.auth.refreshSession();
    session = refreshed?.data?.session || null;
  }
  if (!session?.access_token) {
    return { ok: false, error: 'Нет активной сессии' };
  }
  const { data, error } = await supabase.functions.invoke('send-hw-push', {
    body: {
      type: 'evening_reminder_test',
      timezone,
      utcOffsetMin
    }
  });
  if (error) {
    return { ok: false, error: error.message || 'Не удалось отправить тест' };
  }
  return data || { ok: false, error: 'Пустой ответ сервера' };
}

export async function sendBroadcastUpdatePush({ title, description, includeSelf = true } = {}) {
  if (!isWebPushConfigured()) return { ok: false, error: 'Push не настроен' };
  let { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    const refreshed = await supabase.auth.refreshSession();
    session = refreshed?.data?.session || null;
  }
  if (!session?.access_token) {
    return { ok: false, error: 'Нет активной сессии' };
  }
  const { data, error } = await supabase.functions.invoke('send-hw-push', {
    body: {
      type: 'broadcast_update',
      title: String(title || '').trim(),
      description: String(description || '').trim(),
      includeSelf: Boolean(includeSelf)
    }
  });
  if (error) {
    return { ok: false, error: error.message || 'Не удалось отправить рассылку' };
  }
  return data || { ok: false, error: 'Пустой ответ сервера' };
}

export async function triggerProcessScheduledBroadcasts() {
  if (!isWebPushConfigured()) return { ok: false, error: 'Push не настроен' };
  let { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    const refreshed = await supabase.auth.refreshSession();
    session = refreshed?.data?.session || null;
  }
  if (!session?.access_token) {
    return { ok: false, error: 'Нет активной сессии' };
  }
  const { data, error } = await supabase.functions.invoke('send-hw-push', {
    body: { type: 'process_scheduled_broadcasts' }
  });
  if (error) {
    return { ok: false, error: error.message || 'Не удалось запустить отправку' };
  }
  return data || { ok: false, error: 'Пустой ответ сервера' };
}
