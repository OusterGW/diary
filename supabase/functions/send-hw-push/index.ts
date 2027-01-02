import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const DAY_NAMES: Record<number, string> = {
  1: 'Понедельник',
  2: 'Вторник',
  3: 'Среда',
  4: 'Четверг',
  5: 'Пятница'
};

const textEncoder = new TextEncoder();
const recentDispatches = new Map<string, number>();

function isDuplicateDispatch(key: string, ttlMs = 15000): boolean {
  const now = Date.now();
  for (const [k, ts] of recentDispatches) {
    if (now - ts > ttlMs) recentDispatches.delete(k);
  }
  const prev = recentDispatches.get(key);
  if (prev && now - prev < ttlMs) return true;
  recentDispatches.set(key, now);
  return false;
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
  });
}

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(str: string): Uint8Array {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function padTo32(bytes: Uint8Array): Uint8Array {
  if (bytes.length === 32) return bytes;
  if (bytes.length > 32) return bytes.slice(bytes.length - 32);
  const out = new Uint8Array(32);
  out.set(bytes, 32 - bytes.length);
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function importVapidPrivateKey(vapidPublicB64: string, vapidPrivateB64: string): Promise<CryptoKey> {
  const pubRaw = base64UrlDecode(vapidPublicB64.trim());
  if (pubRaw.length !== 65 || pubRaw[0] !== 0x04) {
    throw new Error('Invalid VAPID_PUBLIC_KEY format (expected 65-byte uncompressed P-256 key)');
  }
  const privRaw = padTo32(base64UrlDecode(vapidPrivateB64.trim()));
  const jwk: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x: base64UrlEncode(pubRaw.slice(1, 33)),
    y: base64UrlEncode(pubRaw.slice(33, 65)),
    d: base64UrlEncode(privRaw),
    ext: true
  };
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

async function createVapidJwt(endpoint: string, subject: string, signingKey: CryptoKey): Promise<string> {
  const audience = new URL(endpoint).origin;
  const header = base64UrlEncode(textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = base64UrlEncode(textEncoder.encode(JSON.stringify({
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: subject
  })));
  const unsigned = `${header}.${payload}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signingKey,
      textEncoder.encode(unsigned)
    )
  );
  return `${unsigned}.${base64UrlEncode(sig)}`;
}

async function encryptWebPushPayload(p256dhB64: string, authB64: string, payloadJson: string): Promise<Uint8Array> {
  const uaPubRaw = base64UrlDecode(p256dhB64);
  const authSecret = base64UrlDecode(authB64);
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));
  const uaPubKey = await crypto.subtle.importKey(
    'raw',
    uaPubRaw,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPubKey },
      asKeyPair.privateKey,
      256
    )
  );

  const ikmKey = await crypto.subtle.importKey('raw', sharedSecret, 'HKDF', false, ['deriveBits']);
  const keyInfo = concatBytes(textEncoder.encode('WebPush: info\0'), uaPubRaw, asPubRaw);
  const ikm = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: authSecret, info: keyInfo },
    ikmKey,
    256
  );

  const prkKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const cekBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: textEncoder.encode('Content-Encoding: aes128gcm\0') },
    prkKey,
    128
  );
  const nonce = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt, info: textEncoder.encode('Content-Encoding: nonce\0') },
      prkKey,
      96
    )
  );

  const paddedPlaintext = concatBytes(textEncoder.encode(payloadJson), Uint8Array.of(2));
  const aesKey = await crypto.subtle.importKey('raw', cekBits, 'AES-GCM', false, ['encrypt']);
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, paddedPlaintext)
  );

  const header = new Uint8Array(21 + asPubRaw.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPubRaw.length;
  header.set(asPubRaw, 21);

  return concatBytes(header, encrypted);
}

async function sendWebPushMessage(
  sub: { endpoint: string; p256dh: string; auth: string },
  payloadJson: string,
  vapidPublicB64: string,
  vapidSubject: string,
  signingKey: CryptoKey
): Promise<{ ok: boolean; status: number; gone: boolean }> {
  const jwt = await createVapidJwt(sub.endpoint, vapidSubject, signingKey);
  const body = await encryptWebPushPayload(sub.p256dh, sub.auth, payloadJson);

  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${vapidPublicB64}`,
      TTL: '86400',
      Urgency: 'high',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream'
    },
    body
  });

  return {
    ok: res.ok,
    status: res.status,
    gone: res.status === 404 || res.status === 410
  };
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
    const vapidPublicKey = (Deno.env.get('VAPID_PUBLIC_KEY') || '').trim();
    const vapidPrivateKey = (Deno.env.get('VAPID_PRIVATE_KEY') || '').trim();
    const vapidSubject = (Deno.env.get('VAPID_SUBJECT') || 'https://oustergw.github.io/diary/').trim();
    const webhookSecret = Deno.env.get('PUSH_WEBHOOK_SECRET') || '';

    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: 'Missing Supabase server env vars' }, 500);
    }
    if (!vapidPublicKey || !vapidPrivateKey) {
      return jsonResponse({ error: 'Missing VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY secrets' }, 500);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const body = await req.json().catch(() => ({}));

    const signingKeyPromise = importVapidPrivateKey(vapidPublicKey, vapidPrivateKey);

    async function dispatchPushToSubscriptions(
      subs: Array<{ id: number; user_id: string; endpoint: string; p256dh: string; auth: string; user_agent?: string }>,
      pushPayload: Record<string, unknown>
    ) {
      if (!subs.length) return { sent: 0, total: 0, cleaned: 0 };

      // Оставляем только самую свежую подписку для каждой связки (user_id + устройство), чтобы не слать дубли
      const uniqueSubs: typeof subs = [];
      const seenDevice = new Set<string>();
      const seenEndpoint = new Set<string>();
      const duplicateIds: number[] = [];

      for (const sub of subs) {
        if (seenEndpoint.has(sub.endpoint)) continue;
        seenEndpoint.add(sub.endpoint);

        const hasDevId = Boolean(sub.user_agent && sub.user_agent.includes('|dev:'));
        const deviceKey = hasDevId ? `${sub.user_id}:${sub.user_agent}` : `${sub.user_id}:${sub.endpoint}`;
        if (seenDevice.has(deviceKey)) {
          duplicateIds.push(sub.id);
          continue;
        }
        seenDevice.add(deviceKey);
        uniqueSubs.push(sub);
      }

      const signingKey = await signingKeyPromise;
      const payloadStr = JSON.stringify(pushPayload);
      const staleEndpoints: string[] = [];
      const failedStatuses: number[] = [];
      let sent = 0;

      const results = await Promise.allSettled(
        uniqueSubs.map(sub => sendWebPushMessage(sub, payloadStr, vapidPublicKey, vapidSubject, signingKey))
      );

      results.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          if (res.value.ok) sent++;
          else {
            failedStatuses.push(res.value.status);
            if (res.value.gone) staleEndpoints.push(uniqueSubs[idx].endpoint);
          }
        }
      });

      if (failedStatuses.length) {
        console.error('Push delivery errors:', failedStatuses);
      }

      if (staleEndpoints.length) {
        await adminClient.from('push_subscriptions').delete().in('endpoint', staleEndpoints);
      }
      if (duplicateIds.length) {
        await adminClient.from('push_subscriptions').delete().in('id', duplicateIds);
      }

      return { sent, total: uniqueSubs.length, cleaned: staleEndpoints.length + duplicateIds.length, failed: failedStatuses.length };
    }

    async function processDueScheduledBroadcasts() {
      const nowIso = new Date().toISOString();
      const { data: dueRows, error: dueErr } = await adminClient
        .from('scheduled_broadcasts')
        .select('id, created_by, title, description, include_self')
        .eq('status', 'pending')
        .lte('scheduled_at', nowIso)
        .order('scheduled_at', { ascending: true })
        .limit(10);

      if (dueErr) {
        const msg = String(dueErr.message || '').toLowerCase();
        if (dueErr.code === '42P01' || dueErr.code === 'PGRST205' || msg.includes('scheduled_broadcasts')) {
          return { processed: 0, sent: 0 };
        }
        throw dueErr;
      }

      if (!dueRows?.length) {
        return { processed: 0, sent: 0 };
      }

      let processed = 0;
      let totalSent = 0;

      for (const row of dueRows) {
        const { data: claimed, error: claimErr } = await adminClient
          .from('scheduled_broadcasts')
          .update({ status: 'processing', updated_at: new Date().toISOString() })
          .eq('id', row.id)
          .eq('status', 'pending')
          .select('id')
          .maybeSingle();

        if (claimErr || !claimed) continue;

        try {
          let subsQuery = adminClient
            .from('push_subscriptions')
            .select('id, user_id, endpoint, p256dh, auth, user_agent, updated_at')
            .order('updated_at', { ascending: false });

          if (!row.include_self && row.created_by) {
            subsQuery = subsQuery.neq('user_id', row.created_by);
          }

          const { data: subs, error: subsErr } = await subsQuery;
          if (subsErr) throw subsErr;

          const recipients = new Set((subs || []).map(s => s.user_id)).size;
          const stats = await dispatchPushToSubscriptions(subs || [], {
            title: String(row.title || '').trim().slice(0, 120),
            body: String(row.description || '').trim().slice(0, 500),
            page: 'hw',
            tag: `diary-update-${row.id}`
          });

          await adminClient
            .from('scheduled_broadcasts')
            .update({
              status: 'sent',
              sent_at: new Date().toISOString(),
              sent_count: stats.sent,
              total_count: stats.total,
              recipients_count: recipients,
              error_message: null
            })
            .eq('id', row.id);

          processed++;
          totalSent += stats.sent;
        } catch (err) {
          await adminClient
            .from('scheduled_broadcasts')
            .update({
              status: 'failed',
              error_message: err instanceof Error ? err.message : 'Send error'
            })
            .eq('id', row.id);
        }
      }

      return { processed, sent: totalSent };
    }

    // Режим 3: уведомление всем пользователям о добавленном или обновлённом ДЗ по предмету
    if (body?.type === 'lesson_hw') {
      const authHeader = req.headers.get('authorization') || '';
      if (!authHeader) return jsonResponse({ error: 'Unauthorized' }, 401);

      const userClient = createClient(supabaseUrl, supabaseAnonKey || serviceRoleKey, {
        global: { headers: { Authorization: authHeader } }
      });
      const { data: userRes, error: authErr } = await userClient.auth.getUser();
      const caller = userRes?.user;
      if (authErr || !caller) return jsonResponse({ error: 'Invalid user token' }, 401);

      const { data: callerProfile } = await adminClient
        .from('profiles')
        .select('role')
        .eq('id', caller.id)
        .single();

      const callerIsAdmin = callerProfile?.role === 'admin' || callerProfile?.role === 'super_admin';
      if (!callerIsAdmin) return jsonResponse({ error: 'Forbidden' }, 403);

      const lessonId = Number(body?.lessonId);
      if (!lessonId) return jsonResponse({ error: 'lessonId is required' }, 400);

      const { data: lesson, error: lessonErr } = await adminClient
        .from('lessons')
        .select('id, day_of_week, subject, homework, photo_urls, attachments')
        .eq('id', lessonId)
        .single();

      if (lessonErr || !lesson) return jsonResponse({ error: 'Lesson not found' }, 404);

      const hwText = String(lesson.homework || '').trim();
      const photosCount = Array.isArray(lesson.photo_urls) ? lesson.photo_urls.length : 0;
      const attachCount = Array.isArray(lesson.attachments) ? lesson.attachments.length : 0;
      if (!hwText && !photosCount && !attachCount) {
        return jsonResponse({ ok: true, sent: 0 });
      }

      if (isDuplicateDispatch(`lesson:${lesson.id}:${hwText}:${photosCount}:${attachCount}`, 5000)) {
        return jsonResponse({ ok: true, sent: 0, deduplicated: true });
      }

      const dayName = DAY_NAMES[lesson.day_of_week] || 'День';
      const isUpdate = Boolean(body?.isUpdate);
      const title = String(lesson.subject || '').trim() || 'Домашнее задание';

      let preview = hwText.replace(/\s+/g, ' ');
      if (preview.length > 90) preview = preview.slice(0, 87) + '...';
      let extraDesc = '';
      if (photosCount && attachCount) extraDesc = `добавлены фото (${photosCount}) и файлы (${attachCount})`;
      else if (photosCount) extraDesc = `добавлены фото (${photosCount})`;
      else if (attachCount) extraDesc = `добавлены материалы (${attachCount})`;
      const statusLabel = isUpdate ? 'Обновлено ДЗ' : 'Новое ДЗ';
      const bodyText = `${statusLabel} · ${dayName}: ${preview || extraDesc}`;

      const { data: subs, error: subsErr } = await adminClient
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth, user_agent, updated_at')
        .neq('user_id', caller.id)
        .order('updated_at', { ascending: false });

      if (subsErr) throw subsErr;
      const stats = await dispatchPushToSubscriptions(subs || [], {
        title,
        body: bodyText,
        page: 'hw',
        day: lesson.day_of_week,
        tag: `diary-lesson-hw-${lesson.id}`
      });
      return jsonResponse({ ok: true, ...stats });
    }

    // Режим 4: уведомление о новом/обновлённом объявлении
    if (body?.type === 'announcement') {
      const authHeader = req.headers.get('authorization') || '';
      if (!authHeader) return jsonResponse({ error: 'Unauthorized' }, 401);

      const userClient = createClient(supabaseUrl, supabaseAnonKey || serviceRoleKey, {
        global: { headers: { Authorization: authHeader } }
      });
      const { data: userRes, error: authErr } = await userClient.auth.getUser();
      const caller = userRes?.user;
      if (authErr || !caller) return jsonResponse({ error: 'Invalid user token' }, 401);

      const { data: callerProfile } = await adminClient
        .from('profiles')
        .select('role')
        .eq('id', caller.id)
        .single();

      if (callerProfile?.role !== 'admin' && callerProfile?.role !== 'super_admin') {
        return jsonResponse({ error: 'Forbidden' }, 403);
      }

      const announcementId = Number(body?.announcementId);
      if (!announcementId) return jsonResponse({ error: 'announcementId is required' }, 400);

      const { data: ann, error: annErr } = await adminClient
        .from('announcements')
        .select('id, day_of_week, subject, body')
        .eq('id', announcementId)
        .single();

      if (annErr || !ann) return jsonResponse({ error: 'Announcement not found' }, 404);
      const isUpdate = Boolean(body?.isUpdate);
      if (isDuplicateDispatch(`ann:${ann.id}:${ann.day_of_week}:${ann.subject}:${ann.body}:${isUpdate ? 'u' : 'n'}`, 5000)) {
        return jsonResponse({ ok: true, sent: 0, deduplicated: true });
      }

      const dayName = ann.day_of_week ? (DAY_NAMES[ann.day_of_week] || '') : '';
      const subj = String(ann.subject || '').trim();
      const title = subj || (isUpdate
        ? (dayName ? `Обновлено · ${dayName}` : 'Объявление обновлено')
        : (dayName ? `Объявление · ${dayName}` : 'Важное объявление'));
      let preview = String(ann.body || '').trim().replace(/\s+/g, ' ');
      if (preview.length > 100) preview = preview.slice(0, 97) + '...';
      const annLabel = isUpdate ? 'Обновлено объявление' : 'Объявление';
      const bodyText = subj
        ? `${annLabel}${dayName ? ` · ${dayName}` : ''}: ${preview}`
        : preview;

      const { data: subs, error: subsErr } = await adminClient
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth, user_agent, updated_at')
        .neq('user_id', caller.id)
        .order('updated_at', { ascending: false });

      if (subsErr) throw subsErr;
      const stats = await dispatchPushToSubscriptions(subs || [], {
        title,
        body: bodyText,
        page: 'hw',
        day: ann.day_of_week || 1,
        tag: `diary-announcement-${ann.id}`
      });
      return jsonResponse({ ok: true, ...stats });
    }

    // Режим 5: уведомление об отмене / восстановлении урока
    if (body?.type === 'lesson_cancelled') {
      const authHeader = req.headers.get('authorization') || '';
      if (!authHeader) return jsonResponse({ error: 'Unauthorized' }, 401);

      const userClient = createClient(supabaseUrl, supabaseAnonKey || serviceRoleKey, {
        global: { headers: { Authorization: authHeader } }
      });
      const { data: userRes, error: authErr } = await userClient.auth.getUser();
      const caller = userRes?.user;
      if (authErr || !caller) return jsonResponse({ error: 'Invalid user token' }, 401);

      const { data: callerProfile } = await adminClient
        .from('profiles')
        .select('role')
        .eq('id', caller.id)
        .single();

      if (callerProfile?.role !== 'admin' && callerProfile?.role !== 'super_admin') {
        return jsonResponse({ error: 'Forbidden' }, 403);
      }

      const lessonId = Number(body?.lessonId);
      if (!lessonId) return jsonResponse({ error: 'lessonId is required' }, 400);

      const { data: lesson, error: lessonErr } = await adminClient
        .from('lessons')
        .select('id, day_of_week, subject, is_cancelled')
        .eq('id', lessonId)
        .single();

      if (lessonErr || !lesson) return jsonResponse({ error: 'Lesson not found' }, 404);
      if (isDuplicateDispatch(`cancel:${lesson.id}:${lesson.is_cancelled}`, 5000)) {
        return jsonResponse({ ok: true, sent: 0, deduplicated: true });
      }

      const dayName = DAY_NAMES[lesson.day_of_week] || 'День';
      const title = String(lesson.subject || '').trim() || 'Расписание';
      const bodyText = lesson.is_cancelled
        ? `Урок отменён · ${dayName}`
        : `Урок снова в расписании · ${dayName}`;

      const { data: subs, error: subsErr } = await adminClient
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth, user_agent, updated_at')
        .neq('user_id', caller.id)
        .order('updated_at', { ascending: false });

      if (subsErr) throw subsErr;
      const stats = await dispatchPushToSubscriptions(subs || [], {
        title,
        body: bodyText,
        page: 'hw',
        day: lesson.day_of_week,
        tag: `diary-lesson-cancel-${lesson.id}`
      });
      return jsonResponse({ ok: true, ...stats });
    }

    // Режим 6: баг-репорты (новый баг -> главному админу, смена статуса -> автору)
    if (body?.type === 'bug_report' || body?.type === 'bug_status') {
      const authHeader = req.headers.get('authorization') || '';
      if (!authHeader) return jsonResponse({ error: 'Unauthorized' }, 401);

      const userClient = createClient(supabaseUrl, supabaseAnonKey || serviceRoleKey, {
        global: { headers: { Authorization: authHeader } }
      });
      const { data: userRes, error: authErr } = await userClient.auth.getUser();
      const caller = userRes?.user;
      if (authErr || !caller) return jsonResponse({ error: 'Invalid user token' }, 401);

      const bugId = Number(body?.bugId);
      if (!bugId) return jsonResponse({ error: 'bugId is required' }, 400);

      const { data: bug, error: bugErr } = await adminClient
        .from('bug_reports')
        .select('id, user_id, title, status')
        .eq('id', bugId)
        .single();

      if (bugErr || !bug) return jsonResponse({ error: 'Bug report not found' }, 404);

      if (body.type === 'bug_report') {
        const [{ data: supers }, { data: author }] = await Promise.all([
          adminClient.from('profiles').select('id').eq('role', 'super_admin'),
          adminClient.from('profiles').select('full_name, email').eq('id', bug.user_id).single()
        ]);
        const targetIds = (supers || []).map(x => x.id).filter(id => id !== caller.id);
        if (!targetIds.length) return jsonResponse({ ok: true, sent: 0 });

        const authorName = (author?.full_name || author?.email || 'Пользователь').trim();
        const { data: subs } = await adminClient
          .from('push_subscriptions')
          .select('id, user_id, endpoint, p256dh, auth, user_agent, updated_at')
          .in('user_id', targetIds)
          .order('updated_at', { ascending: false });

        const stats = await dispatchPushToSubscriptions(subs || [], {
          title: 'Новый баг-репорт',
          body: `${authorName}: ${bug.title}`,
          page: 'bugs',
          bugId: bug.id,
          tag: `diary-bug-${bug.id}`
        });
        return jsonResponse({ ok: true, ...stats });
      } else {
        const { data: callerProfile } = await adminClient.from('profiles').select('role').eq('id', caller.id).single();
        if (callerProfile?.role !== 'super_admin') return jsonResponse({ error: 'Forbidden' }, 403);
        if (bug.user_id === caller.id) return jsonResponse({ ok: true, sent: 0 });

        const statusMap: Record<string, string> = {
          pending: 'На проверке',
          in_progress: 'Решается',
          resolved: 'Решено',
          done: 'Решено',
          cancelled: 'Отменён'
        };
        const { data: subs } = await adminClient
          .from('push_subscriptions')
          .select('id, user_id, endpoint, p256dh, auth, user_agent, updated_at')
          .eq('user_id', bug.user_id)
          .order('updated_at', { ascending: false });

        const stats = await dispatchPushToSubscriptions(subs || [], {
          title: `Статус бага: ${statusMap[bug.status] || bug.status}`,
          body: bug.title,
          page: 'bugs',
          bugId: bug.id,
          tag: `diary-bug-status-${bug.id}`
        });
        return jsonResponse({ ok: true, ...stats });
      }
    }

    // Режим 6.5: комментарии в баг-репортах (ответ админа -> автору, ответ автора -> главному админу)
    if (body?.type === 'bug_comment') {
      const authHeader = req.headers.get('authorization') || '';
      if (!authHeader) return jsonResponse({ error: 'Unauthorized' }, 401);

      const userClient = createClient(supabaseUrl, supabaseAnonKey || serviceRoleKey, {
        global: { headers: { Authorization: authHeader } }
      });
      const { data: userRes, error: authErr } = await userClient.auth.getUser();
      const caller = userRes?.user;
      if (authErr || !caller) return jsonResponse({ error: 'Invalid user token' }, 401);

      const bugId = Number(body?.bugId);
      if (!bugId) return jsonResponse({ error: 'bugId is required' }, 400);
      const commentId = Number(body?.commentId || 0);

      const [{ data: bug, error: bugErr }, { data: callerProfile }] = await Promise.all([
        adminClient.from('bug_reports').select('id, user_id, title, status').eq('id', bugId).single(),
        adminClient.from('profiles').select('role, full_name, email').eq('id', caller.id).single()
      ]);

      if (bugErr || !bug) return jsonResponse({ error: 'Bug report not found' }, 404);
      const callerIsSuper = callerProfile?.role === 'super_admin';
      if (!callerIsSuper && caller.id !== bug.user_id) {
        return jsonResponse({ error: 'Forbidden' }, 403);
      }

      const commentQuery = adminClient
        .from('bug_comments')
        .select('id, user_id, body')
        .eq('bug_id', bugId);
      const { data: comment, error: cErr } = commentId > 0
        ? await commentQuery.eq('id', commentId).single()
        : await commentQuery.eq('user_id', caller.id).order('created_at', { ascending: false }).limit(1).maybeSingle();

      if (cErr || !comment) return jsonResponse({ error: 'Comment not found' }, 404);
      if (comment.user_id !== caller.id) return jsonResponse({ error: 'Forbidden' }, 403);

      if (isDuplicateDispatch(`bug_comment:${bug.id}:${comment.id}`, 5000)) {
        return jsonResponse({ ok: true, sent: 0, deduplicated: true });
      }

      let preview = String(comment.body || '').trim().replace(/\s+/g, ' ');
      if (preview.length > 100) preview = preview.slice(0, 97) + '...';

      if (callerIsSuper && bug.user_id !== caller.id) {
        const { data: subs } = await adminClient
          .from('push_subscriptions')
          .select('id, user_id, endpoint, p256dh, auth, user_agent, updated_at')
          .eq('user_id', bug.user_id)
          .order('updated_at', { ascending: false });

        const stats = await dispatchPushToSubscriptions(subs || [], {
          title: `Ответ по обращению: ${bug.title}`,
          body: preview,
          page: 'bugs',
          bugId: bug.id,
          tag: `diary-bug-comment-${bug.id}`
        });
        return jsonResponse({ ok: true, ...stats });
      }

      if (caller.id === bug.user_id) {
        const { data: supers } = await adminClient.from('profiles').select('id').eq('role', 'super_admin');
        const targetIds = (supers || []).map(x => x.id).filter(id => id !== caller.id);
        if (!targetIds.length) return jsonResponse({ ok: true, sent: 0 });

        const authorName = (callerProfile?.full_name || callerProfile?.email || 'Пользователь').trim();
        const { data: subs } = await adminClient
          .from('push_subscriptions')
          .select('id, user_id, endpoint, p256dh, auth, user_agent, updated_at')
          .in('user_id', targetIds)
          .order('updated_at', { ascending: false });

        const stats = await dispatchPushToSubscriptions(subs || [], {
          title: `Комментарий: ${bug.title}`,
          body: `${authorName}: ${preview}`,
          page: 'bugs',
          bugId: bug.id,
          tag: `diary-bug-comment-${bug.id}`
        });
        return jsonResponse({ ok: true, ...stats });
      }

      return jsonResponse({ ok: true, sent: 0 });
    }

    // Режим 7: выдача / снятие прав админа
    if (body?.type === 'role_changed') {
      const authHeader = req.headers.get('authorization') || '';
      if (!authHeader) return jsonResponse({ error: 'Unauthorized' }, 401);

      const userClient = createClient(supabaseUrl, supabaseAnonKey || serviceRoleKey, {
        global: { headers: { Authorization: authHeader } }
      });
      const { data: userRes, error: authErr } = await userClient.auth.getUser();
      const caller = userRes?.user;
      if (authErr || !caller) return jsonResponse({ error: 'Invalid user token' }, 401);

      const { data: callerProfile } = await adminClient.from('profiles').select('role').eq('id', caller.id).single();
      if (callerProfile?.role !== 'super_admin') return jsonResponse({ error: 'Forbidden' }, 403);

      const targetUserId = String(body?.targetUserId || '');
      const newRole = String(body?.newRole || '');
      if (!targetUserId || targetUserId === caller.id) return jsonResponse({ ok: true, sent: 0 });

      const { data: subs } = await adminClient
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth, user_agent, updated_at')
        .eq('user_id', targetUserId)
        .order('updated_at', { ascending: false });

      const stats = await dispatchPushToSubscriptions(subs || [], {
        title: 'Права доступа в Diary',
        body: newRole === 'admin' ? 'Вам выданы права администратора' : 'Права администратора сняты',
        page: 'hw',
        tag: `diary-role-${targetUserId}`
      });
      return jsonResponse({ ok: true, ...stats });
    }

    // Режим 8: массовая отправка вечерних напоминаний о ДЗ на завтра (вызывается по cron / webhook)
    if (body?.type === 'evening_reminders') {
      const incomingSecret = req.headers.get('x-webhook-secret') || '';
      const authHeader = req.headers.get('authorization') || '';
      const isServiceAuth = authHeader === `Bearer ${serviceRoleKey}`;
      const isSecretValid = webhookSecret && incomingSecret === webhookSecret;

      if (!isServiceAuth && !isSecretValid) {
        return jsonResponse({ error: 'Unauthorized cron call' }, 401);
      }

      const scheduledBroadcasts = await processDueScheduledBroadcasts().catch(() => ({ processed: 0, sent: 0 }));

      const getLocalParts = (now: Date, timezone: string, utcOffsetMin: number) => {
        if (timezone) {
          try {
            const parts = new Intl.DateTimeFormat('en-US', {
              timeZone: timezone,
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              weekday: 'short',
              hour12: false
            }).formatToParts(now);
            const map: Record<string, string> = {};
            for (const p of parts) map[p.type] = p.value;
            const wdMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
            const hh = Number(map.hour === '24' ? '0' : map.hour);
            const mm = Number(map.minute);
            return {
              dateStr: `${map.year}-${map.month}-${map.day}`,
              dow: wdMap[map.weekday] ?? now.getUTCDay(),
              minutes: hh * 60 + mm
            };
          } catch (_e) {}
        }
        const shifted = new Date(now.getTime() + (Number.isFinite(utcOffsetMin) ? utcOffsetMin : 0) * 60000);
        const yyyy = shifted.getUTCFullYear();
        const mo = String(shifted.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(shifted.getUTCDate()).padStart(2, '0');
        return {
          dateStr: `${yyyy}-${mo}-${dd}`,
          dow: shifted.getUTCDay(),
          minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes()
        };
      };

      const getLocalCycleStartMs = (dateStr: string, dow: number, minutes: number, utcOffsetMin: number, timezone: string) => {
        const [y, m, d] = dateStr.split('-').map(Number);
        const localNowMidnight = Date.UTC(y, m - 1, d, 0, 0, 0);
        const isFriEvening = dow === 5 && minutes >= 18 * 60;
        let daysToMon = 0;
        if (dow === 6) daysToMon = 2;
        else if (dow === 0) daysToMon = 1;
        else if (isFriEvening) daysToMon = 3;
        else daysToMon = -(dow - 1);
        const cycleStartFakeUtc = localNowMidnight + (daysToMon - 3) * 86400000 + 18 * 3600000;
        let offsetMin = Number.isFinite(utcOffsetMin) ? utcOffsetMin : 0;
        if (timezone) {
          try {
            const p = getLocalParts(new Date(cycleStartFakeUtc), timezone, offsetMin);
            const [py, pm, pd] = p.dateStr.split('-').map(Number);
            const asUtc = Date.UTC(py, pm - 1, pd, Math.floor(p.minutes / 60), p.minutes % 60, 0);
            offsetMin = Math.round((asUtc - cycleStartFakeUtc) / 60000);
          } catch (_e) {}
        }
        return cycleStartFakeUtc - offsetMin * 60000;
      };

      const isWindow = (subject: string) => {
        const s = String(subject || '').trim().toLowerCase();
        return !s || s === 'нет урока' || s === 'окно';
      };

      const buildTomorrowPayload = (
        tomorrowDow: number,
        allLessons: Array<{
          id: number;
          day_of_week: number;
          subject: string;
          homework?: string;
          is_cancelled?: boolean;
          photo_urls?: unknown[];
          attachments?: Array<{ type?: string }>;
        }>,
        doneIds: Set<number>
      ) => {
        const dayLessons = allLessons.filter(
          l => Number(l.day_of_week) === tomorrowDow && !l.is_cancelled && !isWindow(l.subject)
        );
        const undoneHw: string[] = [];
        const exams: string[] = [];
        for (const l of dayLessons) {
          const hasHw =
            Boolean(String(l.homework || '').trim()) ||
            (Array.isArray(l.photo_urls) && l.photo_urls.length > 0) ||
            (Array.isArray(l.attachments) && l.attachments.some(a => a && a.type !== 'exam'));
          const hasExam = Array.isArray(l.attachments) && l.attachments.some(a => a && a.type === 'exam');
          if (hasExam) exams.push(String(l.subject || '').trim());
          if (hasHw && !doneIds.has(Number(l.id))) {
            undoneHw.push(String(l.subject || '').trim());
          }
        }
        if (!undoneHw.length && !exams.length) return null;

        const dayLabel = DAY_NAMES[tomorrowDow] || 'Завтра';
        const parts: string[] = [];
        if (undoneHw.length > 0) {
          const preview = undoneHw.slice(0, 3).join(', ');
          parts.push(`Не сделано ДЗ (${undoneHw.length}): ${preview}${undoneHw.length > 3 ? '...' : ''}`);
        }
        if (exams.length > 0) {
          parts.push(`Контрольная: ${exams.join(', ')}`);
        }
        return {
          title: `Напоминание на ${dayLabel.toLowerCase()}`,
          body: parts.join(' · '),
          page: 'hw',
          day: tomorrowDow,
          tag: `diary-evening-reminder-${tomorrowDow}`
        };
      };

      const { data: reminders, error: remErr } = await adminClient
        .from('evening_reminders')
        .select('user_id, remind_time, timezone, utc_offset_min, last_sent_date')
        .eq('enabled', true);

      if (remErr) {
        return jsonResponse({ error: remErr.message }, 500);
      }
      if (!reminders?.length) {
        return jsonResponse({ ok: true, checked: 0, sent: 0, scheduledBroadcasts });
      }

      const now = new Date();
      const due = reminders
        .map(r => {
          const local = getLocalParts(now, String(r.timezone || ''), Number(r.utc_offset_min || 0));
          const [hh, mm] = String(r.remind_time || '19:00').split(':').map(Number);
          const targetMin = (Number.isFinite(hh) ? hh : 19) * 60 + (Number.isFinite(mm) ? mm : 0);
          return { ...r, local, targetMin };
        })
        .filter(item => {
          if (item.last_sent_date === item.local.dateStr) return false;
          // Отправляем только с воскресенья (0) по четверг (4), когда завтра учебный день (пн-пт)
          if (item.local.dow < 0 || item.local.dow > 4) return false;
          return item.local.minutes >= item.targetMin && item.local.minutes < item.targetMin + 60;
        });

      if (!due.length) {
        return jsonResponse({ ok: true, checked: reminders.length, due: 0, sent: 0, scheduledBroadcasts });
      }

      const userIds = due.map(d => d.user_id);
      const [lessonsRes, compsRes, subsRes] = await Promise.all([
        adminClient.from('lessons').select('id, day_of_week, subject, homework, is_cancelled, photo_urls, attachments'),
        adminClient.from('user_completions').select('user_id, lesson_id, completed, updated_at').in('user_id', userIds).eq('completed', true),
        adminClient.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth, user_agent, updated_at').in('user_id', userIds).order('updated_at', { ascending: false })
      ]);

      const allLessons = Array.isArray(lessonsRes.data) ? lessonsRes.data : [];
      const allComps = Array.isArray(compsRes.data) ? compsRes.data : [];
      const allSubs = Array.isArray(subsRes.data) ? subsRes.data : [];

      let sentUsers = 0;
      let totalPushes = 0;
      const markedDates: Array<{ user_id: string; dateStr: string }> = [];

      for (const item of due) {
        const userSubs = allSubs.filter(s => s.user_id === item.user_id);
        if (!userSubs.length) continue;

        const tomorrowDow = item.local.dow === 0 ? 1 : item.local.dow + 1;
        const cycleStartMs = getLocalCycleStartMs(
          item.local.dateStr,
          item.local.dow,
          item.local.minutes,
          Number(item.utc_offset_min || 0),
          String(item.timezone || '')
        );

        const doneIds = new Set<number>();
        for (const c of allComps) {
          if (c.user_id !== item.user_id) continue;
          const updMs = c.updated_at ? new Date(c.updated_at).getTime() : NaN;
          if (!Number.isFinite(updMs) || updMs >= cycleStartMs) {
            doneIds.add(Number(c.lesson_id));
          }
        }

        const payload = buildTomorrowPayload(tomorrowDow, allLessons, doneIds);
        if (!payload) {
          markedDates.push({ user_id: item.user_id, dateStr: item.local.dateStr });
          continue;
        }

        const stats = await dispatchPushToSubscriptions(userSubs, payload);
        if (stats.sent > 0) {
          sentUsers++;
          totalPushes += stats.sent;
          markedDates.push({ user_id: item.user_id, dateStr: item.local.dateStr });
        }
      }

      if (markedDates.length > 0) {
        await Promise.allSettled(
          markedDates.map(m =>
            adminClient.from('evening_reminders').update({ last_sent_date: m.dateStr }).eq('user_id', m.user_id)
          )
        );
      }

      return jsonResponse({
        ok: true,
        checked: reminders.length,
        due: due.length,
        sentUsers,
        sent: totalPushes,
        scheduledBroadcasts
      });
    }

    // Режим 9: тест вечернего напоминания для текущего пользователя
    if (body?.type === 'evening_reminder_test') {
      const authHeader = req.headers.get('authorization') || '';
      if (!authHeader) return jsonResponse({ error: 'Unauthorized' }, 401);

      const userClient = createClient(supabaseUrl, supabaseAnonKey || serviceRoleKey, {
        global: { headers: { Authorization: authHeader } }
      });
      const { data: userRes, error: authErr } = await userClient.auth.getUser();
      const caller = userRes?.user;
      if (authErr || !caller) return jsonResponse({ error: 'Invalid user token' }, 401);

      const tz = String(body?.timezone || '');
      const offsetMin = Number.isFinite(Number(body?.utcOffsetMin)) ? Number(body.utcOffsetMin) : 0;
      const now = new Date();
      let dow = now.getUTCDay();
      if (tz) {
        try {
          const wd = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(now);
          const wdMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
          dow = wdMap[wd] ?? dow;
        } catch (_e) {}
      } else {
        dow = new Date(now.getTime() + offsetMin * 60000).getUTCDay();
      }
      const previewDow = dow === 0 || dow === 5 || dow === 6 ? 1 : dow + 1;

      const [lessonsRes, compsRes, subsRes] = await Promise.all([
        adminClient.from('lessons').select('id, day_of_week, subject, homework, is_cancelled, photo_urls, attachments').eq('day_of_week', previewDow),
        adminClient.from('user_completions').select('lesson_id, completed').eq('user_id', caller.id).eq('completed', true),
        adminClient.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth, user_agent, updated_at').eq('user_id', caller.id).order('updated_at', { ascending: false })
      ]);

      const doneIds = new Set<number>((compsRes.data || []).map(c => Number(c.lesson_id)));
      const isWin = (s: string) => {
        const v = String(s || '').trim().toLowerCase();
        return !v || v === 'нет урока' || v === 'окно';
      };
      const undoneHw: string[] = [];
      const exams: string[] = [];
      for (const l of lessonsRes.data || []) {
        if (l.is_cancelled || isWin(l.subject)) continue;
        const hasHw =
          Boolean(String(l.homework || '').trim()) ||
          (Array.isArray(l.photo_urls) && l.photo_urls.length > 0) ||
          (Array.isArray(l.attachments) && l.attachments.some((a: { type?: string }) => a && a.type !== 'exam'));
        const hasExam = Array.isArray(l.attachments) && l.attachments.some((a: { type?: string }) => a && a.type === 'exam');
        if (hasExam) exams.push(String(l.subject || '').trim());
        if (hasHw && !doneIds.has(Number(l.id))) undoneHw.push(String(l.subject || '').trim());
      }

      const dayLabel = DAY_NAMES[previewDow] || 'Завтра';
      let title = `Тест · Напоминание на ${dayLabel.toLowerCase()}`;
      let bodyText = 'Всё ДЗ на этот день выполнено! Вечерние напоминания работают.';
      if (undoneHw.length > 0 || exams.length > 0) {
        const parts: string[] = [];
        if (undoneHw.length > 0) {
          parts.push(`Не сделано ДЗ (${undoneHw.length}): ${undoneHw.slice(0, 3).join(', ')}${undoneHw.length > 3 ? '...' : ''}`);
        }
        if (exams.length > 0) {
          parts.push(`Контрольная: ${exams.join(', ')}`);
        }
        bodyText = parts.join(' · ');
      }

      const stats = await dispatchPushToSubscriptions(subsRes.data || [], {
        title,
        body: bodyText,
        page: 'hw',
        day: previewDow,
        tag: 'diary-evening-reminder-test'
      });

      return jsonResponse({ ok: true, previewTitle: title, previewBody: bodyText, ...stats });
    }

    // Режим 10: массовая рассылка push-уведомлений об обновлениях от главного админа
    if (body?.type === 'broadcast_update') {
      const authHeader = req.headers.get('authorization') || '';
      if (!authHeader) return jsonResponse({ error: 'Unauthorized' }, 401);

      const userClient = createClient(supabaseUrl, supabaseAnonKey || serviceRoleKey, {
        global: { headers: { Authorization: authHeader } }
      });
      const { data: userRes, error: authErr } = await userClient.auth.getUser();
      const caller = userRes?.user;
      if (authErr || !caller) return jsonResponse({ error: 'Invalid user token' }, 401);

      const { data: callerProfile } = await adminClient
        .from('profiles')
        .select('role')
        .eq('id', caller.id)
        .single();

      if (callerProfile?.role !== 'super_admin') {
        return jsonResponse({ error: 'Forbidden' }, 403);
      }

      const title = String(body?.title || '').trim().slice(0, 120);
      const description = String(body?.description || body?.body || '').trim().slice(0, 500);
      if (!title || !description) {
        return jsonResponse({ error: 'Заголовок и описание обязательны' }, 400);
      }

      const includeSelf = body?.includeSelf !== false;

      if (isDuplicateDispatch(`broadcast:${caller.id}:${title}:${description}`, 10000)) {
        return jsonResponse({ ok: true, sent: 0, total: 0, recipients: 0, deduplicated: true });
      }

      let subsQuery = adminClient
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth, user_agent, updated_at')
        .order('updated_at', { ascending: false });

      if (!includeSelf) {
        subsQuery = subsQuery.neq('user_id', caller.id);
      }

      const { data: subs, error: subsErr } = await subsQuery;
      if (subsErr) throw subsErr;

      const recipients = new Set((subs || []).map(s => s.user_id)).size;
      const stats = await dispatchPushToSubscriptions(subs || [], {
        title,
        body: description,
        page: 'hw',
        tag: `diary-update-${Date.now()}`
      });

      return jsonResponse({ ok: true, recipients, ...stats });
    }

    // Режим 11: обработка наступивших отложенных рассылок (cron или ручной вызов супер-админа)
    if (body?.type === 'process_scheduled_broadcasts') {
      const incomingSecret = req.headers.get('x-webhook-secret') || '';
      const authHeader = req.headers.get('authorization') || '';
      const isServiceAuth = authHeader === `Bearer ${serviceRoleKey}`;
      const isSecretValid = Boolean(webhookSecret && incomingSecret === webhookSecret);

      if (!isServiceAuth && !isSecretValid) {
        if (!authHeader) return jsonResponse({ error: 'Unauthorized' }, 401);
        const userClient = createClient(supabaseUrl, supabaseAnonKey || serviceRoleKey, {
          global: { headers: { Authorization: authHeader } }
        });
        const { data: userRes, error: authErr } = await userClient.auth.getUser();
        const caller = userRes?.user;
        if (authErr || !caller) return jsonResponse({ error: 'Invalid user token' }, 401);

        const { data: callerProfile } = await adminClient
          .from('profiles')
          .select('role')
          .eq('id', caller.id)
          .single();

        if (callerProfile?.role !== 'super_admin') {
          return jsonResponse({ error: 'Forbidden' }, 403);
        }
      }

      const result = await processDueScheduledBroadcasts();
      return jsonResponse({ ok: true, ...result });
    }

    let hwRequest: {
      id: number;
      user_id: string;
      day_of_week: number;
      comment?: string;
      status: string;
      handled_by?: string | null;
    } | null = null;
    let callerId: string | null = null;

    // Режим 1: вызов из Database Webhook
    if (body?.table === 'homework_requests' && body?.record) {
      const incomingSecret = req.headers.get('x-webhook-secret') || '';
      const authHeader = req.headers.get('authorization') || '';
      const isServiceAuth = authHeader === `Bearer ${serviceRoleKey}`;
      const isSecretValid = webhookSecret && incomingSecret === webhookSecret;

      if (!isServiceAuth && !isSecretValid) {
        return jsonResponse({ error: 'Unauthorized webhook call' }, 401);
      }
      if (body.type === 'UPDATE' && body.old_record?.status === body.record.status) {
        return jsonResponse({ ok: true, sent: 0 });
      }
      hwRequest = body.record;
    } else {
      // Режим 2: вызов от авторизованного клиента через supabase.functions.invoke
      const authHeader = req.headers.get('authorization') || '';
      if (!authHeader) return jsonResponse({ error: 'Unauthorized' }, 401);

      const userClient = createClient(supabaseUrl, supabaseAnonKey || serviceRoleKey, {
        global: { headers: { Authorization: authHeader } }
      });
      const { data: userRes, error: authErr } = await userClient.auth.getUser();
      const caller = userRes?.user;
      if (authErr || !caller) return jsonResponse({ error: 'Invalid user token' }, 401);
      callerId = caller.id;

      const requestId = Number(body?.requestId);
      if (!requestId) return jsonResponse({ error: 'requestId is required' }, 400);

      const { data: row, error: rowErr } = await adminClient
        .from('homework_requests')
        .select('id, user_id, day_of_week, comment, status, handled_by')
        .eq('id', requestId)
        .single();

      if (rowErr || !row) return jsonResponse({ error: 'Request not found' }, 404);

      const { data: callerProfile } = await adminClient
        .from('profiles')
        .select('role')
        .eq('id', caller.id)
        .single();

      const callerIsAdmin = callerProfile?.role === 'admin' || callerProfile?.role === 'super_admin';
      if (row.status === 'pending' && row.user_id !== caller.id && !callerIsAdmin) {
        return jsonResponse({ error: 'Forbidden' }, 403);
      }
      if ((row.status === 'done' || row.status === 'in_progress') && !callerIsAdmin) {
        return jsonResponse({ error: 'Forbidden' }, 403);
      }

      hwRequest = row;
    }

    if (!hwRequest || !['pending', 'in_progress', 'done'].includes(hwRequest.status)) {
      return jsonResponse({ ok: true, sent: 0 });
    }

    const dedupKey = `${hwRequest.id}:${hwRequest.status}`;
    if (isDuplicateDispatch(dedupKey)) {
      return jsonResponse({ ok: true, sent: 0, deduplicated: true });
    }

    const dayName = DAY_NAMES[hwRequest.day_of_week] || 'День';
    let targetUserIds: string[] = [];
    let pushPayload: Record<string, unknown>;

    if (hwRequest.status === 'pending') {
      const [{ data: admins }, { data: author }, { count: pendingCount }] = await Promise.all([
        adminClient.from('profiles').select('id').in('role', ['admin', 'super_admin']),
        adminClient.from('profiles').select('full_name, email').eq('id', hwRequest.user_id).single(),
        adminClient.from('homework_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending')
      ]);

      // Никогда не отправляем push на аккаунт отправителя запроса
      targetUserIds = (admins || [])
        .map(a => a.id)
        .filter(id => id !== hwRequest.user_id && (!callerId || id !== callerId));
      const authorName = (author?.full_name || author?.email || 'Ученик').trim();
      const comment = (hwRequest.comment || '').trim();

      pushPayload = {
        title: `Запрос ДЗ · ${dayName}`,
        body: comment ? `${authorName}: ${comment}` : `${authorName} просит добавить ДЗ`,
        page: 'requests',
        day: hwRequest.day_of_week,
        tag: `diary-hw-req-${hwRequest.id}`,
        badgeCount: typeof pendingCount === 'number' ? pendingCount : 1
      };
    } else if (hwRequest.status === 'in_progress') {
      const handledBySelf = (hwRequest.handled_by && hwRequest.handled_by === hwRequest.user_id)
        || (callerId && callerId === hwRequest.user_id);
      targetUserIds = handledBySelf ? [] : [hwRequest.user_id];
      pushPayload = {
        title: `Запрос ДЗ принят · ${dayName}`,
        body: 'Админ взял ваш запрос в работу',
        page: 'requests',
        day: hwRequest.day_of_week,
        tag: `diary-hw-progress-${hwRequest.id}`
      };
    } else {
      const handledBySelf = (hwRequest.handled_by && hwRequest.handled_by === hwRequest.user_id)
        || (callerId && callerId === hwRequest.user_id);
      targetUserIds = handledBySelf ? [] : [hwRequest.user_id];
      pushPayload = {
        title: `ДЗ добавлено · ${dayName}`,
        body: 'Админ отметил ваш запрос выполненным',
        page: 'hw',
        day: hwRequest.day_of_week,
        tag: `diary-hw-done-${hwRequest.id}`
      };
    }

    if (!targetUserIds.length) {
      return jsonResponse({ ok: true, sent: 0 });
    }

    const { data: subs, error: subsErr } = await adminClient
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth, user_agent, updated_at')
      .in('user_id', targetUserIds)
      .order('updated_at', { ascending: false });

    if (subsErr) throw subsErr;
    if (!subs?.length) {
      return jsonResponse({ ok: true, sent: 0 });
    }

    const stats = await dispatchPushToSubscriptions(subs, pushPayload);
    return jsonResponse({ ok: true, ...stats });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Internal error' }, 500);
  }
});
