let swRegistrationPromise = null;
let swMessageBound = false;
let pushSchemaMissing = false;
let pushSubscribedActive = false;

function isIosDevice() {
  const ua = navigator.userAgent || '';
  return /iphone|ipad|ipod/i.test(ua)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandalonePwa() {
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)')?.matches
    || window.navigator?.standalone === true
  );
}

function isWebPushConfigured() {
  return typeof VAPID_PUBLIC_KEY === 'string' && VAPID_PUBLIC_KEY.trim().length > 20;
}

function supportsWebPush() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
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

function isMissingPushSchemaError(error) {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || '').toLowerCase();
  return code === 'PGRST202'
    || code === 'PGRST205'
    || code === '42883'
    || code === '42P01'
    || msg.includes('upsert_push_subscription')
    || msg.includes('push_subscriptions');
}

function bindServiceWorkerMessages() {
  if (swMessageBound || !('serviceWorker' in navigator)) return;
  swMessageBound = true;
  navigator.serviceWorker.addEventListener('message', event => {
    const data = event.data;
    if (!data || data.type !== 'DIARY_NAVIGATE') return;
    if (data.day && Number(data.day) >= 1 && Number(data.day) <= 5) {
      selectedDay = Number(data.day);
      updateDaysUI();
      renderLessons();
    }
    if (data.page && ['hw', 'members', 'profile', 'bugs', 'requests'].includes(data.page)) {
      switchPage(data.page);
    }
  });
}

async function ensureServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  bindServiceWorkerMessages();
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('./sw.js', { scope: './', updateViaCache: 'none' })
      .then(reg => {
        reg.update?.().catch(() => {});
        return navigator.serviceWorker.ready;
      })
      .catch(() => {
        swRegistrationPromise = null;
        return null;
      });
  }
  return swRegistrationPromise;
}

async function getActiveServiceWorkerRegistration() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const scopeUrl = new URL('./', window.location.href).href;
    const byScope = await navigator.serviceWorker.getRegistration(scopeUrl);
    if (byScope) return byScope;
    const defaultReg = await navigator.serviceWorker.getRegistration();
    if (defaultReg) return defaultReg;
  } catch (e) {}
  return ensureServiceWorker();
}

async function subscribeDeviceToPush() {
  if (!db || !currentUser || !supportsWebPush() || !isWebPushConfigured()) return false;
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
  } else if (!pushSchemaMissing) {
    pushSubscribedActive = true;
  }

  const json = sub.toJSON();
  const endpoint = json.endpoint || sub.endpoint;
  const p256dh = json.keys?.p256dh || '';
  const auth = json.keys?.auth || '';
  if (!endpoint || !p256dh || !auth) return false;

  const ua = getDeviceUserAgent();

  if (ua.includes('|dev:')) {
    try {
      await db
        .from('push_subscriptions')
        .delete()
        .eq('user_id', currentUser.id)
        .eq('user_agent', ua)
        .neq('endpoint', endpoint);
    } catch (e) {}
  }

  const { error } = await db.rpc('upsert_push_subscription', {
    p_endpoint: endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
    p_user_agent: ua
  });

  if (error) {
    if (isMissingPushSchemaError(error)) {
      pushSchemaMissing = true;
      pushSubscribedActive = false;
      return false;
    }
    throw error;
  }

  pushSchemaMissing = false;
  pushSubscribedActive = true;
  return true;
}

async function syncPushSubscriptionIfEnabled() {
  if (!db || !currentUser || !supportsWebPush()) return;
  await ensureServiceWorker();

  if (!isWebPushConfigured()) return;
  if (Notification.permission !== 'granted') return;
  if (typeof isBrowserNotifEnabled === 'function' && !isBrowserNotifEnabled()) return;

  try {
    await subscribeDeviceToPush();
  } catch (e) {}
}

async function unsubscribeDeviceFromPush(removeBrowserSub = true) {
  pushSubscribedActive = false;
  const userId = currentUser?.id || null;
  const ua = getDeviceUserAgent();

  let sub = null;
  if (supportsWebPush()) {
    try {
      const reg = await getActiveServiceWorkerRegistration();
      sub = (await reg?.pushManager?.getSubscription()) || null;
    } catch (e) {}
  }

  if (db && userId) {
    try {
      if (sub?.endpoint) {
        await db
          .from('push_subscriptions')
          .delete()
          .eq('user_id', userId)
          .eq('endpoint', sub.endpoint);
      }
      if (ua) {
        await db
          .from('push_subscriptions')
          .delete()
          .eq('user_id', userId)
          .eq('user_agent', ua);
      } else if (!sub?.endpoint) {
        await db
          .from('push_subscriptions')
          .delete()
          .eq('user_id', userId);
      }
    } catch (e) {}
  }

  if (removeBrowserSub && sub) {
    try {
      await Promise.race([
        sub.unsubscribe(),
        new Promise(resolve => setTimeout(resolve, 2500))
      ]);
    } catch (e) {}
  }
}

function resetPushState() {
  pushSubscribedActive = false;
}

async function invokePushFunction(body) {
  if (!db || !isWebPushConfigured()) return;
  try {
    let { data: { session } } = await db.auth.getSession();
    if (!session?.access_token) {
      const refreshed = await db.auth.refreshSession();
      session = refreshed?.data?.session || null;
    }
    if (!session?.access_token) return;
    await db.functions.invoke('send-hw-push', { body });
  } catch (e) {}
}

function triggerHwPushNotification(requestId) {
  if (!requestId) return;
  invokePushFunction({ requestId });
}

function triggerLessonHwPush(lessonId, isUpdate = false) {
  if (!lessonId) return;
  invokePushFunction({ type: 'lesson_hw', lessonId, isUpdate });
}

function triggerAnnouncementPush(announcementId) {
  if (!announcementId) return;
  invokePushFunction({ type: 'announcement', announcementId });
}

function triggerLessonCancelPush(lessonId) {
  if (!lessonId) return;
  invokePushFunction({ type: 'lesson_cancelled', lessonId });
}

function triggerBugReportPush(bugId) {
  if (!bugId) return;
  invokePushFunction({ type: 'bug_report', bugId });
}

function triggerBugStatusPush(bugId) {
  if (!bugId) return;
  invokePushFunction({ type: 'bug_status', bugId });
}

function triggerRoleChangedPush(targetUserId, newRole) {
  if (!targetUserId) return;
  invokePushFunction({ type: 'role_changed', targetUserId, newRole });
}