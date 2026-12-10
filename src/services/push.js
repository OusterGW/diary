import { VAPID_PUBLIC_KEY } from '../config.js';
import { getState, setState } from '../state/store.js';
import { getDb } from './supabase.js';

let swRegPromise = null;
let swMessageBound = false;

export function supportsWebPush() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    typeof VAPID_PUBLIC_KEY === 'string' &&
    VAPID_PUBLIC_KEY.trim().length > 20
  );
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

function getPushDeviceId() {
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
  const devId = getPushDeviceId();
  return (devId ? `${ua}|dev:${devId}` : ua).slice(0, 200);
}

export function bindServiceWorkerNavigation(onNavigate) {
  if (swMessageBound || !('serviceWorker' in navigator)) return;
  swMessageBound = true;
  navigator.serviceWorker.addEventListener('message', event => {
    const data = event.data;
    if (data && data.type === 'DIARY_NAVIGATE') {
      onNavigate(data);
    }
  });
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

export async function refreshPushStatus() {
  const supported = supportsWebPush();
  if (!supported) {
    setState({ pushSupported: false, pushEnabled: false });
    return false;
  }

  try {
    const reg = await ensureServiceWorker();
    const sub = await reg?.pushManager?.getSubscription();
    const enabled = Notification.permission === 'granted' && Boolean(sub);
    setState({ pushSupported: true, pushEnabled: enabled });
    return enabled;
  } catch (e) {
    setState({ pushSupported: supported, pushEnabled: false });
    return false;
  }
}

export async function enablePushNotifications() {
  if (!supportsWebPush()) {
    throw new Error('На этом устройстве Web Push не поддерживается (на iOS откройте с экрана «Домой»)');
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    throw new Error('Доступ к уведомлениям запрещён в настройках браузера');
  }

  const reg = await ensureServiceWorker();
  if (!reg?.pushManager) throw new Error('Service Worker не готов');

  const appServerKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY.trim());
  let sub = await reg.pushManager.getSubscription();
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
  if (!endpoint || !p256dh || !auth) throw new Error('Не удалось получить ключи подписки');

  const db = await getDb();
  const { error } = await db.rpc('upsert_push_subscription', {
    p_endpoint: endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
    p_user_agent: getDeviceUserAgent()
  });
  if (error) throw error;

  setState({ pushEnabled: true });
  return true;
}

export async function disablePushNotifications() {
  const user = getState().user;
  const ua = getDeviceUserAgent();
  let sub = null;

  try {
    const reg = await ensureServiceWorker();
    sub = (await reg?.pushManager?.getSubscription()) || null;
  } catch (e) {}

  if (user) {
    try {
      const db = await getDb();
      if (sub?.endpoint) {
        await db
          .from('push_subscriptions')
          .delete()
          .eq('user_id', user.id)
          .eq('endpoint', sub.endpoint);
      } else if (ua) {
        await db
          .from('push_subscriptions')
          .delete()
          .eq('user_id', user.id)
          .eq('user_agent', ua);
      }
    } catch (e) {}
  }

  if (sub) {
    try {
      await sub.unsubscribe();
    } catch (e) {}
  }

  setState({ pushEnabled: false });
}

async function invokePush(body) {
  try {
    const db = await getDb();
    const { data: { session } } = await db.auth.getSession();
    if (!session?.access_token) return;
    await db.functions.invoke('send-hw-push', { body });
  } catch (e) {}
}

export function triggerHwPushNotification(requestId) {
  if (requestId) invokePush({ requestId });
}

export function triggerLessonHwPush(lessonId, isUpdate = false) {
  if (lessonId) invokePush({ type: 'lesson_hw', lessonId, isUpdate });
}

export function triggerAnnouncementPush(announcementId) {
  if (announcementId) invokePush({ type: 'announcement', announcementId });
}

export function triggerLessonCancelPush(lessonId) {
  if (lessonId) invokePush({ type: 'lesson_cancelled', lessonId });
}

export function triggerRoleChangedPush(targetUserId, newRole) {
  if (targetUserId) invokePush({ type: 'role_changed', targetUserId, newRole });
}
