import { supabase } from '../lib/supabase';

const memoryCache = new Map();
const AI_BLOCKED_STORAGE_KEY = 'diary_ai_blocked_until';

export function buildLessonAiKey(lesson) {
  if (!lesson?.id) return '';
  const subject = String(lesson.subject || '').trim();
  const hw = String(lesson.homework || '').trim();
  const photos = Array.isArray(lesson.photo_urls)
    ? lesson.photo_urls.filter(Boolean).join('|')
    : '';
  return `${lesson.id}:${subject}:${hw}:${photos}`;
}

export function getMemoryAiSolution(lesson) {
  const key = buildLessonAiKey(lesson);
  if (!key) return null;
  return memoryCache.get(key) || null;
}

export function getLocalBlockedUntilMs() {
  try {
    const raw = localStorage.getItem(AI_BLOCKED_STORAGE_KEY);
    if (!raw) return 0;
    const ms = Number(raw);
    if (!Number.isFinite(ms) || ms <= Date.now()) {
      localStorage.removeItem(AI_BLOCKED_STORAGE_KEY);
      return 0;
    }
    return ms;
  } catch (e) {
    return 0;
  }
}

export function saveLocalBlockedUntil(blockedUntilIso) {
  try {
    if (!blockedUntilIso) {
      localStorage.removeItem(AI_BLOCKED_STORAGE_KEY);
      return 0;
    }
    const ms = new Date(blockedUntilIso).getTime();
    if (!Number.isFinite(ms) || ms <= Date.now()) {
      localStorage.removeItem(AI_BLOCKED_STORAGE_KEY);
      return 0;
    }
    localStorage.setItem(AI_BLOCKED_STORAGE_KEY, String(ms));
    return ms;
  } catch (e) {
    return 0;
  }
}

async function getAccessSession() {
  let {
    data: { session }
  } = await supabase.auth.getSession();
  if (!session?.access_token) {
    const refreshed = await supabase.auth.refreshSession();
    session = refreshed?.data?.session || null;
  }
  if (!session?.access_token) {
    throw new Error('Войдите в аккаунт, чтобы использовать ИИ');
  }
  return session;
}

async function extractInvokeError(error, fallbackMsg = 'Не удалось выполнить запрос к ИИ') {
  try {
    const ctx = error?.context;
    if (ctx && typeof ctx.json === 'function') {
      const payload = await ctx.json();
      if (payload && typeof payload === 'object') {
        return {
          message: String(payload.error || fallbackMsg),
          details: payload
        };
      }
    }
  } catch (e) {}
  return {
    message: String(error?.message || fallbackMsg),
    details: null
  };
}

export async function solveLessonHomework(lesson, { force = false } = {}) {
  const key = buildLessonAiKey(lesson);
  if (!key) {
    throw new Error('Урок не выбран');
  }

  if (!force) {
    const cached = memoryCache.get(key);
    if (cached) return cached;
  }

  await getAccessSession();

  const { data, error } = await supabase.functions.invoke('solve-hw', {
    body: { action: 'solve', lessonId: lesson.id, force }
  });

  if (error) {
    const parsed = await extractInvokeError(error, 'Не удалось решить задание');
    const err = new Error(parsed.message);
    err.details = parsed.details;
    throw err;
  }

  if (!data?.solution) {
    throw new Error(data?.error || 'ИИ вернул пустой ответ');
  }

  const result = {
    solution: String(data.solution),
    cached: Boolean(data.cached),
    updatedAt: data.updatedAt || null
  };
  memoryCache.set(key, result);
  return result;
}

export async function getAiAskStatus() {
  await getAccessSession();
  const { data, error } = await supabase.functions.invoke('solve-hw', {
    body: { action: 'status' }
  });
  if (error) {
    const parsed = await extractInvokeError(error, 'Не удалось проверить статус');
    const err = new Error(parsed.message);
    err.details = parsed.details;
    throw err;
  }
  const blockedUntilMs = saveLocalBlockedUntil(data?.blockedUntil || null);
  return {
    strikes: Number(data?.strikes || 0),
    blockedUntil: data?.blockedUntil || null,
    blockedUntilMs,
    remainingSec: Number(data?.remainingSec || 0)
  };
}

export async function askAiQuestion({ question = '', lessonId = null, history = [], images = [] }) {
  const q = String(question || '').trim();
  const cleanImages = Array.isArray(images)
    ? images
        .filter(i => i?.data && i?.mimeType)
        .slice(0, 4)
        .map(i => ({ mimeType: i.mimeType, data: i.data }))
    : [];

  if (!q && !cleanImages.length) {
    throw new Error('Введите вопрос или прикрепите фото');
  }

  await getAccessSession();

  const body = {
    action: 'ask',
    question: q,
    lessonId: lessonId || null,
    history
  };
  if (cleanImages.length > 0) {
    body.images = cleanImages;
  }

  const { data, error } = await supabase.functions.invoke('solve-hw', { body });

  if (error) {
    const parsed = await extractInvokeError(error, 'Не удалось получить ответ от ИИ');
    if (parsed.details?.blockedUntil) {
      saveLocalBlockedUntil(parsed.details.blockedUntil);
    }
    const err = new Error(parsed.message);
    err.details = parsed.details;
    throw err;
  }

  if (!data?.answer) {
    throw new Error(data?.error || 'ИИ вернул пустой ответ');
  }

  return String(data.answer);
}
