import { DAYS } from '../config.js';
import { getState, setState } from '../state/store.js';
import { getDb } from './supabase.js';
import { triggerHwPushNotification } from './push.js';
import { loadDiaryData } from './diary.js';

let realtimeChannel = null;

export async function loadRequests() {
  const user = getState().user;
  if (!user) return;
  try {
    const db = await getDb();
    const { data, error } = await db
      .from('homework_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);
    if (!error && Array.isArray(data)) {
      setState({ requests: data });
    }
  } catch (e) {}
}

export async function createHomeworkRequest({ day_of_week, comment = '' }) {
  const user = getState().user;
  if (!user) throw new Error('Необходима авторизация');
  const day = Number(day_of_week);
  const dayFull = DAYS.find(d => d.id === day)?.full || `День ${day}`;

  const existing = getState().requests.find(
    r => r.user_id === user.id && r.day_of_week === day && r.status !== 'done'
  );
  if (existing) {
    throw new Error(`Запрос на ${dayFull} уже отправлен`);
  }

  const db = await getDb();
  const { data, error } = await db
    .from('homework_requests')
    .insert([{
      lesson_id: null,
      user_id: user.id,
      day_of_week: day,
      lesson_number: null,
      subject: dayFull,
      comment: String(comment || '').trim(),
      status: 'pending'
    }])
    .select('id')
    .single();

  if (error) throw error;
  if (data?.id) {
    triggerHwPushNotification(data.id);
  }
  await loadRequests();
}

export async function updateRequestStatus(reqId, status) {
  const user = getState().user;
  if (!user) return;
  const db = await getDb();
  const { error } = await db
    .from('homework_requests')
    .update({ status, handled_by: user.id })
    .eq('id', reqId);
  if (error) throw error;

  if (status === 'in_progress' || status === 'done') {
    triggerHwPushNotification(reqId);
  }
  await loadRequests();
}

export async function resolveRequestsForDay(dayId) {
  const user = getState().user;
  if (!user) return 0;
  const active = getState().requests.filter(
    r => r.day_of_week === dayId && r.status !== 'done'
  );
  if (!active.length) return 0;

  const ids = active.map(r => r.id);
  const db = await getDb();
  const { error } = await db
    .from('homework_requests')
    .update({ status: 'done', handled_by: user.id })
    .in('id', ids);
  if (error) throw error;

  ids.forEach(id => triggerHwPushNotification(id));
  await loadRequests();
  return ids.length;
}

export async function deleteHomeworkRequest(reqId) {
  const db = await getDb();
  const { error } = await db.from('homework_requests').delete().eq('id', reqId);
  if (error) throw error;
  await loadRequests();
}

export async function startRealtimeSubscriptions() {
  stopRealtimeSubscriptions();
  try {
    const db = await getDb();
    realtimeChannel = db
      .channel('diary-live-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'homework_requests' },
        () => {
          loadRequests();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'lessons' },
        () => {
          loadDiaryData({ silent: true }).catch(() => {});
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'announcements' },
        () => {
          loadDiaryData({ silent: true }).catch(() => {});
        }
      )
      .subscribe();
  } catch (e) {}
}

export async function stopRealtimeSubscriptions() {
  if (!realtimeChannel) return;
  try {
    const db = await getDb();
    await db.removeChannel(realtimeChannel);
  } catch (e) {}
  realtimeChannel = null;
}
