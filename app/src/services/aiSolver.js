import { supabase } from '../lib/supabase';

const memoryCache = new Map();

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

async function extractInvokeErrorMessage(error) {
  try {
    const ctx = error?.context;
    if (ctx && typeof ctx.json === 'function') {
      const payload = await ctx.json();
      if (payload?.error) return String(payload.error);
    }
  } catch (e) {}
  return String(error?.message || 'Не удалось решить задание');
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

  const { data, error } = await supabase.functions.invoke('solve-hw', {
    body: { lessonId: lesson.id, force }
  });

  if (error) {
    const msg = await extractInvokeErrorMessage(error);
    throw new Error(msg);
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
