import { supabase, withTimeout } from '../lib/supabase';

export const EVENING_REMINDER_PRESETS = ['17:00', '18:00', '19:00', '20:00', '21:00'];
export const DEFAULT_REMIND_TIME = '19:00';
const REMIND_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function getStorageKey(userId) {
  return userId ? `diary_evening_reminder_v1_${userId}` : '';
}

export function normalizeRemindTime(value) {
  const str = String(value || '').trim();
  return REMIND_TIME_RE.test(str) ? str : DEFAULT_REMIND_TIME;
}

export function detectLocalTimeZone() {
  let timezone = '';
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch (e) {
    timezone = '';
  }
  const utcOffsetMin = -new Date().getTimezoneOffset();
  return { timezone, utcOffsetMin };
}

export function isMissingTableError(err) {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('evening_reminders') && (msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('not find'))
  );
}

export function readLocalEveningReminder(userId) {
  const key = getStorageKey(userId);
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const tz = detectLocalTimeZone();
    return {
      configured: Boolean(parsed.configured),
      enabled: Boolean(parsed.enabled),
      remindTime: normalizeRemindTime(parsed.remindTime),
      timezone: typeof parsed.timezone === 'string' && parsed.timezone ? parsed.timezone : tz.timezone,
      utcOffsetMin: Number.isFinite(parsed.utcOffsetMin) ? parsed.utcOffsetMin : tz.utcOffsetMin
    };
  } catch (e) {
    return null;
  }
}

export function writeLocalEveningReminder(userId, cfg) {
  const key = getStorageKey(userId);
  if (!key || !cfg) return;
  try {
    localStorage.setItem(
      key,
      JSON.stringify({
        configured: Boolean(cfg.configured),
        enabled: Boolean(cfg.enabled),
        remindTime: normalizeRemindTime(cfg.remindTime),
        timezone: String(cfg.timezone || ''),
        utcOffsetMin: Number.isFinite(cfg.utcOffsetMin) ? cfg.utcOffsetMin : 0
      })
    );
  } catch (e) {}
}

export async function loadEveningReminder(userId) {
  const tz = detectLocalTimeZone();
  if (!userId) {
    return {
      loaded: false,
      configured: false,
      enabled: false,
      remindTime: DEFAULT_REMIND_TIME,
      ...tz
    };
  }

  const local = readLocalEveningReminder(userId);

  try {
    const { data, error } = await withTimeout(
      supabase
        .from('evening_reminders')
        .select('enabled, remind_time, timezone, utc_offset_min, configured')
        .eq('user_id', userId)
        .maybeSingle(),
      7000
    );

    if (error) {
      if (local) return { ...local, loaded: true, missingTable: isMissingTableError(error) };
      return {
        loaded: true,
        configured: false,
        enabled: false,
        remindTime: DEFAULT_REMIND_TIME,
        ...tz,
        missingTable: isMissingTableError(error)
      };
    }

    if (data) {
      const normalized = {
        loaded: true,
        configured: data.configured !== false,
        enabled: Boolean(data.enabled),
        remindTime: normalizeRemindTime(data.remind_time),
        timezone: data.timezone || tz.timezone,
        utcOffsetMin: Number.isFinite(data.utc_offset_min) ? data.utc_offset_min : tz.utcOffsetMin
      };
      writeLocalEveningReminder(userId, normalized);
      return normalized;
    }

    if (local?.configured) {
      // Синхронизируем локальный выбор в базу, если таблица уже создана
      supabase
        .from('evening_reminders')
        .upsert(
          {
            user_id: userId,
            enabled: Boolean(local.enabled),
            remind_time: normalizeRemindTime(local.remindTime),
            timezone: tz.timezone,
            utc_offset_min: tz.utcOffsetMin,
            configured: true,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'user_id' }
        )
        .then(() => {})
        .catch(() => {});
      return { ...local, loaded: true };
    }

    return {
      loaded: true,
      configured: false,
      enabled: false,
      remindTime: DEFAULT_REMIND_TIME,
      ...tz
    };
  } catch (e) {
    if (local) return { ...local, loaded: true };
    return {
      loaded: true,
      configured: false,
      enabled: false,
      remindTime: DEFAULT_REMIND_TIME,
      ...tz
    };
  }
}

export async function saveEveningReminder(userId, { enabled = false, remindTime = DEFAULT_REMIND_TIME, configured = true } = {}) {
  const tz = detectLocalTimeZone();
  const next = {
    configured: Boolean(configured),
    enabled: Boolean(enabled),
    remindTime: normalizeRemindTime(remindTime),
    timezone: tz.timezone,
    utcOffsetMin: tz.utcOffsetMin
  };

  if (userId) {
    writeLocalEveningReminder(userId, next);
  }

  if (!userId) {
    return { ...next, synced: false };
  }

  try {
    const { error } = await withTimeout(
      supabase
        .from('evening_reminders')
        .upsert(
          {
            user_id: userId,
            enabled: next.enabled,
            remind_time: next.remindTime,
            timezone: next.timezone,
            utc_offset_min: next.utcOffsetMin,
            configured: next.configured,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'user_id' }
        ),
      8000
    );

    if (error) {
      return {
        ...next,
        synced: false,
        missingTable: isMissingTableError(error),
        error
      };
    }

    return { ...next, synced: true };
  } catch (err) {
    return { ...next, synced: false, error: err };
  }
}
