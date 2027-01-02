import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const USER_COOLDOWN_SEC = 20;
const ADMIN_COOLDOWN_SEC = 5;
const USER_DAILY_LIMIT = 10;
const ADMIN_DAILY_LIMIT = 30;

interface CachedResult {
  solution: string;
  updatedAt: string;
}

class HttpError extends Error {
  status: number;
  extra?: Record<string, unknown>;

  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const textEncoder = new TextEncoder();
const inFlight = new Map<string, Promise<CachedResult>>();

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
  });
}

async function computeSha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(input));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let part = '';
    for (let j = 0; j < chunk.length; j++) {
      part += String.fromCharCode(chunk[j]);
    }
    binary += part;
  }
  return btoa(binary);
}

function inferImageMimeType(contentType: string | null, url: string): string {
  const cleanType = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (cleanType.startsWith('image/')) {
    return cleanType === 'image/jpg' ? 'image/jpeg' : cleanType;
  }
  const cleanUrl = url.split(/[?#]/)[0].toLowerCase();
  if (cleanUrl.endsWith('.png')) return 'image/png';
  if (cleanUrl.endsWith('.webp')) return 'image/webp';
  if (cleanUrl.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

async function fetchImageInlinePart(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) {
    throw new HttpError(502, 'Не удалось загрузить прикреплённое фото задания');
  }
  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength > MAX_IMAGE_BYTES) {
    throw new HttpError(400, 'Прикреплённое фото слишком большое для обработки (максимум 8 МБ)');
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength === 0) {
    throw new HttpError(502, 'Прикреплённое фото пустое');
  }
  if (buf.byteLength > MAX_IMAGE_BYTES) {
    throw new HttpError(400, 'Прикреплённое фото слишком большое для обработки (максимум 8 МБ)');
  }
  const mimeType = inferImageMimeType(res.headers.get('content-type'), url);
  return {
    inlineData: {
      mimeType,
      data: uint8ToBase64(new Uint8Array(buf))
    }
  };
}

function buildGeminiEndpoint(model: string, useVertex: boolean): string {
  const encodedModel = encodeURIComponent(model);
  if (useVertex) {
    return `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodedModel}:generateContent`;
  }
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodedModel}:generateContent`;
}

function extractGeminiText(payload: Record<string, unknown>): string {
  const candidates = Array.isArray(payload?.candidates) ? payload.candidates : [];
  const first = candidates[0] as
    | { content?: { parts?: Array<{ text?: string; thought?: boolean }> } }
    | undefined;
  const parts = Array.isArray(first?.content?.parts) ? first.content.parts : [];
  return parts
    .filter(p => !p?.thought && typeof p?.text === 'string')
    .map(p => p.text as string)
    .join('')
    .trim();
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const geminiApiKey = (Deno.env.get('GEMINI_API_KEY') || '').trim();
    const geminiModel = (Deno.env.get('GEMINI_MODEL') || 'gemini-3.5-flash-lite').trim() || 'gemini-3.5-flash-lite';
    const useVertex = (Deno.env.get('GEMINI_USE_VERTEX') || '').trim() === '1';

    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: 'Отсутствуют серверные переменные Supabase' }, 500);
    }
    if (!geminiApiKey) {
      return jsonResponse({ error: 'Сервер ИИ не настроен (отсутствует GEMINI_API_KEY)' }, 500);
    }

    const authHeader = req.headers.get('authorization') || '';
    if (!authHeader) {
      return jsonResponse({ error: 'Требуется авторизация' }, 401);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey || serviceRoleKey, {
      global: { headers: { Authorization: authHeader } }
    });
    const { data: userRes, error: authErr } = await userClient.auth.getUser();
    const caller = userRes?.user;
    if (authErr || !caller) {
      return jsonResponse({ error: 'Недействительная сессия пользователя' }, 401);
    }

    const body = await req.json().catch(() => ({}));
    const lessonId = Number(body?.lessonId);
    if (!Number.isInteger(lessonId) || lessonId <= 0) {
      return jsonResponse({ error: 'Некорректный идентификатор урока' }, 400);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const [{ data: callerProfile }, { data: lesson, error: lessonErr }] = await Promise.all([
      adminClient.from('profiles').select('role').eq('id', caller.id).maybeSingle(),
      adminClient.from('lessons').select('id, subject, homework, photo_urls').eq('id', lessonId).maybeSingle()
    ]);

    if (lessonErr || !lesson) {
      return jsonResponse({ error: 'Урок не найден' }, 404);
    }

    const isAdmin = callerProfile?.role === 'admin' || callerProfile?.role === 'super_admin';
    const force = Boolean(body?.force) && isAdmin;

    const subject = String(lesson.subject || '').trim();
    const homework = String(lesson.homework || '').trim();
    const photoUrls = (Array.isArray(lesson.photo_urls) ? lesson.photo_urls : [])
      .filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))
      .map(u => u.trim())
      .slice(0, MAX_IMAGES);

    if (!homework && photoUrls.length === 0) {
      return jsonResponse({ error: 'В этом уроке нет текста задания или фото' }, 400);
    }

    const contentHash = await computeSha256Hex(
      JSON.stringify({ subject, homework, photoUrls })
    );

    if (!force) {
      const { data: cached } = await adminClient
        .from('ai_hw_solutions')
        .select('content_hash, solution, updated_at')
        .eq('lesson_id', lesson.id)
        .maybeSingle();

      if (cached && cached.content_hash === contentHash && cached.solution) {
        return jsonResponse({
          ok: true,
          solution: cached.solution,
          cached: true,
          updatedAt: cached.updated_at
        });
      }
    }

    const flightKey = `${lesson.id}:${contentHash}`;
    if (!force && inFlight.has(flightKey)) {
      const shared = await inFlight.get(flightKey)!;
      return jsonResponse({
        ok: true,
        solution: shared.solution,
        cached: true,
        updatedAt: shared.updatedAt
      });
    }

    // Проверка лимитов только при новом запросе к Gemini (на кэш лимит не тратится)
    const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data: usageRows, error: usageErr } = await adminClient
      .from('ai_solve_usage')
      .select('created_at')
      .eq('user_id', caller.id)
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false });

    if (usageErr) {
      console.error('ai_solve_usage read error:', usageErr);
      return jsonResponse({ error: 'Не удалось проверить лимит запросов' }, 500);
    }

    const recentRows = usageRows || [];
    const cooldownSec = isAdmin ? ADMIN_COOLDOWN_SEC : USER_COOLDOWN_SEC;
    if (recentRows.length > 0) {
      const lastMs = new Date(recentRows[0].created_at).getTime();
      const elapsedSec = Math.floor((Date.now() - lastMs) / 1000);
      if (Number.isFinite(elapsedSec) && elapsedSec < cooldownSec) {
        const retryAfterSec = Math.max(1, cooldownSec - elapsedSec);
        return jsonResponse(
          {
            error: `Подождите ${retryAfterSec} сек. перед следующим запросом`,
            retryAfterSec
          },
          429
        );
      }
    }

    const dailyLimit = isAdmin ? ADMIN_DAILY_LIMIT : USER_DAILY_LIMIT;
    if (recentRows.length >= dailyLimit) {
      return jsonResponse(
        {
          error: `Достигнут дневной лимит запросов к ИИ (${dailyLimit} в сутки). Попробуйте позже.`
        },
        429
      );
    }

    const solveTask = (async (): Promise<CachedResult> => {
      const prompt = [
        `Предмет: ${subject || 'Школьный предмет'}`,
        `Задание: ${homework || '(смотри прикреплённые фото)'}`,
        '',
        'Реши задание. Дай сразу чёткое, краткое решение и ответ на русском языке, без лишних вступлений и длинных объяснений. Если на фото несколько заданий, реши их по порядку.'
      ].join('\n');

      const imageParts = photoUrls.length
        ? await Promise.all(photoUrls.map(url => fetchImageInlinePart(url)))
        : [];

      const endpoint = buildGeminiEndpoint(geminiModel, useVertex);
      const aiRes = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': geminiApiKey
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: prompt }, ...imageParts]
            }
          ],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 4096
          }
        }),
        signal: AbortSignal.timeout(45000)
      });

      if (!aiRes.ok) {
        const errBody = await aiRes.text().catch(() => '');
        console.error('Gemini API error:', aiRes.status, errBody.slice(0, 500));
        if (aiRes.status === 403 && errBody.includes('aiplatform.googleapis.com')) {
          throw new HttpError(
            502,
            'В Google Cloud не включён Vertex AI API (aiplatform.googleapis.com) для этого ключа.'
          );
        }
        if (aiRes.status === 403) {
          throw new HttpError(
            502,
            'Доступ к Gemini API отклонён (проверьте API-ключ или ограничения региона).'
          );
        }
        if (aiRes.status === 429) {
          throw new HttpError(429, 'Превышен лимит Gemini API. Попробуйте через минуту.');
        }
        throw new HttpError(502, 'Ошибка ИИ-сервиса. Попробуйте позже.');
      }

      const aiJson = (await aiRes.json()) as Record<string, unknown>;
      const solution = extractGeminiText(aiJson);
      if (!solution) {
        throw new HttpError(502, 'ИИ не смог сформировать ответ');
      }

      const nowIso = new Date().toISOString();
      const { error: upsertErr } = await adminClient
        .from('ai_hw_solutions')
        .upsert(
          {
            lesson_id: lesson.id,
            content_hash: contentHash,
            solution,
            model: geminiModel,
            created_by: caller.id,
            updated_at: nowIso
          },
          { onConflict: 'lesson_id' }
        );

      if (upsertErr) {
        console.error('ai_hw_solutions upsert error:', upsertErr);
      }

      const { error: usageInsertErr } = await adminClient
        .from('ai_solve_usage')
        .insert({ user_id: caller.id, lesson_id: lesson.id });

      if (usageInsertErr) {
        console.error('ai_solve_usage insert error:', usageInsertErr);
      }

      return { solution, updatedAt: nowIso };
    })();

    if (!force) {
      inFlight.set(flightKey, solveTask);
    }

    try {
      const result = await solveTask;
      return jsonResponse({
        ok: true,
        solution: result.solution,
        cached: false,
        updatedAt: result.updatedAt
      });
    } finally {
      if (!force && inFlight.get(flightKey) === solveTask) {
        inFlight.delete(flightKey);
      }
    }
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ error: err.message, ...(err.extra || {}) }, err.status);
    }
    console.error('solve-hw unhandled error:', err);
    return jsonResponse({ error: 'Внутренняя ошибка при решении задания' }, 500);
  }
});
