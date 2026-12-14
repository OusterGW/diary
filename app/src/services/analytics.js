import { supabase } from '../lib/supabase';
import { isIosDevice, isStandalonePwa } from './push';

const VISIT_INTERVAL_MS = 90 * 1000;
let lastActSig = '';
let lastActTs = 0;

export function detectVisitPlatform() {
  const ua = navigator.userAgent || '';
  const standalone = isStandalonePwa();
  if (isIosDevice()) return standalone ? 'ios-pwa' : 'ios-web';
  if (/android/i.test(ua)) return standalone ? 'android-pwa' : 'android-web';
  return 'desktop';
}

export async function logAppActivity(userId, action, details = '') {
  if (!userId || !action || navigator.onLine === false) return false;
  const act = String(action).trim().slice(0, 60);
  const det = String(details || '').trim().slice(0, 160);
  if (!act) return false;

  const sig = `${userId}|${act}|${det}`;
  const now = Date.now();
  if (sig === lastActSig && now - lastActTs < 3000) return false;

  try {
    const { error } = await supabase.from('app_activity_logs').insert({
      user_id: userId,
      action: act,
      details: det
    });
    if (error) return false;
    lastActSig = sig;
    lastActTs = now;
    return true;
  } catch (e) {
    return false;
  }
}

export async function recordAppVisit(userId, force = false) {
  if (!userId || navigator.onLine === false) return false;
  const key = `diary_last_visit_log_${userId}`;
  const now = Date.now();
  if (!force) {
    try {
      const prev = Number(localStorage.getItem(key) || '0');
      if (prev > 0 && now - prev < VISIT_INTERVAL_MS) return false;
    } catch (e) {}
  }

  const platform = detectVisitPlatform();
  try {
    const { error } = await supabase.from('app_visits').insert({
      user_id: userId,
      platform
    });
    if (error) return false;
    try {
      localStorage.setItem(key, String(now));
    } catch (e) {}
    logAppActivity(userId, 'enter', platform).catch(() => {});
    return true;
  } catch (e) {
    return false;
  }
}
