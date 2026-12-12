import {
  DEFAULT_BASE_SCHEDULE,
  LESSON_TIMES,
  applyBellScheduleConfig,
  hasHomeworkContent,
  isWindowLesson,
  matchTeacherBySubject
} from '../config.js';
import { getState, persistDiaryCache, setState } from '../state/store.js';
import { compressImage, getDb } from './supabase.js';
import {
  triggerAnnouncementPush,
  triggerLessonCancelPush,
  triggerLessonHwPush
} from './push.js';

export async function loadBellSchedule() {
  try {
    const db = await getDb();
    const { data, error } = await db
      .from('app_settings')
      .select('value')
      .eq('key', 'bell_schedule')
      .maybeSingle();
    if (!error && data?.value) {
      applyBellScheduleConfig(data.value, { persist: true });
    }
  } catch (e) {}
}

export async function saveBellSchedule(config) {
  const db = await getDb();
  const norm = applyBellScheduleConfig(config, { persist: true });
  const userId = getState().user?.id || null;

  const { error } = await db.from('app_settings').upsert({
    key: 'bell_schedule',
    value: norm,
    updated_at: new Date().toISOString(),
    updated_by: userId
  });
  if (error) throw error;

  const lessons = getState().lessons;
  const times = {};
  for (let i = 1; i <= norm.lessonCount; i++) {
    times[i] = LESSON_TIMES[i] || '';
  }

  const updates = [];
  for (const l of lessons) {
    const nextTime = times[l.lesson_number];
    if (nextTime && l.lesson_time !== nextTime) {
      updates.push(db.from('lessons').update({ lesson_time: nextTime }).eq('id', l.id));
      l.lesson_time = nextTime;
    }
  }
  if (updates.length) {
    await Promise.allSettled(updates);
  }
  setState({ lessons: [...lessons] });
  persistDiaryCache();
  return norm;
}

export async function loadDiaryData({ silent = false } = {}) {
  const user = getState().user;
  if (!user) return;
  if (!silent && getState().lessons.length === 0) {
    setState({ loadingDiary: true });
  }

  try {
    const db = await getDb();
    const [lessonsRes, compRes, annRes] = await Promise.all([
      db
        .from('lessons')
        .select('*')
        .order('lesson_number', { ascending: true })
        .order('id', { ascending: true }),
      db
        .from('user_completions')
        .select('lesson_id')
        .eq('user_id', user.id)
        .eq('completed', true),
      db
        .from('announcements')
        .select('*')
        .order('created_at', { ascending: false })
    ]);

    if (lessonsRes.error) throw lessonsRes.error;
    const nextLessons = Array.isArray(lessonsRes.data) ? lessonsRes.data : [];
    const nextCompletions = new Set(
      (compRes.data || []).map(row => Number(row.lesson_id)).filter(Boolean)
    );
    const nextAnnouncements = annRes.error ? getState().announcements : (annRes.data || []);

    setState({
      lessons: nextLessons,
      completions: nextCompletions,
      announcements: nextAnnouncements,
      loadingDiary: false,
      online: true
    });
    persistDiaryCache();
  } catch (err) {
    setState({ loadingDiary: false });
    throw err;
  }
}

export async function toggleLessonCompletion(lessonId) {
  const { user, completions } = getState();
  if (!user) return;
  const id = Number(lessonId);
  const next = new Set(completions);
  const willComplete = !next.has(id);

  if (willComplete) next.add(id);
  else next.delete(id);

  // Optimistic UI update
  setState({ completions: next });
  persistDiaryCache();

  try {
    const db = await getDb();
    if (willComplete) {
      const { error } = await db
        .from('user_completions')
        .upsert({ user_id: user.id, lesson_id: id, completed: true });
      if (error) throw error;
    } else {
      const { error } = await db
        .from('user_completions')
        .delete()
        .eq('user_id', user.id)
        .eq('lesson_id', id);
      if (error) throw error;
    }
  } catch (err) {
    // Rollback on failure
    const rollback = new Set(getState().completions);
    if (willComplete) rollback.delete(id);
    else rollback.add(id);
    setState({ completions: rollback });
    persistDiaryCache();
    throw err;
  }
}

export async function uploadLessonPhotos(files = []) {
  if (!files.length) return [];
  const db = await getDb();
  const uploaded = [];
  for (const file of files) {
    const compressed = await compressImage(file, 2560, 0.92);
    const mime = compressed.type || 'image/jpeg';
    const ext = mime === 'image/webp' ? 'webp' : (mime === 'image/png' ? 'png' : 'jpg');
    const path = `${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
    const { error: upErr } = await db.storage
      .from('diary-photos')
      .upload(path, compressed, { contentType: mime });
    if (upErr) throw upErr;
    const { data: pub } = db.storage.from('diary-photos').getPublicUrl(path);
    if (pub?.publicUrl) uploaded.push(pub.publicUrl);
  }
  return uploaded;
}
export async function saveLesson({
  id = null,
  day_of_week,
  lesson_number,
  subject,
  teacher,
  lesson_time,
  homework = '',
  is_cancelled = false,
  photo_urls = [],
  attachments = [],
  newFiles = [],
  isWindow = false,
  silentPush = false
}) {
  const db = await getDb();
  const existing = id ? getState().lessons.find(l => l.id === id) : null;

  let finalPhotos = Array.isArray(photo_urls) ? [...photo_urls] : [];
  if (!isWindow && newFiles.length) {
    const uploaded = await uploadLessonPhotos(newFiles);
    finalPhotos = [...finalPhotos, ...uploaded];
  }

  const cleanSubject = isWindow ? 'Нет урока' : String(subject || '').trim();
  const resolvedTeacher = isWindow
    ? ''
    : String(teacher || '').trim() || matchTeacherBySubject(cleanSubject) || '';

  const payload = {
    day_of_week: Number(day_of_week),
    lesson_number: Number(lesson_number) || 1,
    subject: cleanSubject,
    teacher: resolvedTeacher,
    lesson_time: String(lesson_time || LESSON_TIMES[lesson_number] || '').trim(),
    homework: isWindow ? '' : String(homework || '').trim(),
    is_cancelled: isWindow ? false : Boolean(is_cancelled),
    photo_urls: isWindow ? [] : finalPhotos,
    attachments: isWindow ? [] : (Array.isArray(attachments) ? attachments : [])
  };

  let savedRow = null;
  if (id) {
    const { data, error } = await db
      .from('lessons')
      .update(payload)
      .eq('id', id)
      .select('*');
    if (error) throw error;
    savedRow = Array.isArray(data) ? data[0] : data;
    if (!savedRow) savedRow = { ...(existing || {}), ...payload, id };
  } else {
    const { data, error } = await db
      .from('lessons')
      .insert([payload])
      .select('*')
      .single();
    if (error) throw error;
    savedRow = data || payload;
  }

  await loadDiaryData({ silent: true });

  // Push notifications if content changed or lesson cancelled
  if (!silentPush && savedRow?.id && !isWindowLesson(payload)) {
    const prevHw = String(existing?.homework || '').trim();
    const prevPhotos = JSON.stringify(existing?.photo_urls || []);
    const nextPhotos = JSON.stringify(payload.photo_urls || []);
    const hwChanged = payload.homework !== prevHw || prevPhotos !== nextPhotos;
    const cancelChanged = Boolean(existing?.is_cancelled) !== Boolean(payload.is_cancelled);

    if (cancelChanged && payload.is_cancelled) {
      triggerLessonCancelPush(savedRow.id);
    } else if (hasHomeworkContent(payload) && hwChanged) {
      triggerLessonHwPush(savedRow.id, Boolean(existing && hasHomeworkContent(existing)));
    }
  }

  return savedRow;
}

export async function deleteLesson(lessonId) {
  const db = await getDb();
  const { error } = await db.from('lessons').delete().eq('id', lessonId);
  if (error) throw error;
  await loadDiaryData({ silent: true });
}

export async function clearDayHomework(dayId) {
  const db = await getDb();
  const { error } = await db
    .from('lessons')
    .update({ homework: '', photo_urls: [], attachments: [] })
    .eq('day_of_week', dayId);
  if (error) throw error;
  await loadDiaryData({ silent: true });
}

export async function saveDayAsBase(dayId) {
  const db = await getDb();
  const dayLessons = getState().lessons
    .filter(l => l.day_of_week === dayId)
    .sort((a, b) => a.lesson_number - b.lesson_number || a.id - b.id);

  if (!dayLessons.length) {
    throw new Error('На этот день нет уроков для сохранения');
  }

  const { error: delErr } = await db
    .from('base_lessons')
    .delete()
    .eq('day_of_week', dayId);
  if (delErr) throw delErr;

  const rows = dayLessons.map(l => ({
    day_of_week: dayId,
    lesson_number: l.lesson_number,
    subject: l.subject,
    teacher: isWindowLesson(l) ? '' : (l.teacher || matchTeacherBySubject(l.subject) || ''),
    lesson_time: LESSON_TIMES[l.lesson_number] || l.lesson_time || ''
  }));

  const { error: insErr } = await db.from('base_lessons').insert(rows);
  if (insErr) throw insErr;
}

export async function restoreDayFromBase(dayId) {
  const db = await getDb();
  let baseRows = [];
  try {
    const { data, error } = await db
      .from('base_lessons')
      .select('*')
      .eq('day_of_week', dayId)
      .order('lesson_number', { ascending: true });
    if (!error && Array.isArray(data) && data.length) {
      baseRows = data;
    }
  } catch (e) {}

  if (!baseRows.length) {
    baseRows = (DEFAULT_BASE_SCHEDULE[dayId] || []).map(item => ({
      ...item,
      day_of_week: dayId
    }));
  }

  const { error: delErr } = await db
    .from('lessons')
    .delete()
    .eq('day_of_week', dayId);
  if (delErr) throw delErr;

  if (baseRows.length) {
    const payload = baseRows.map(r => ({
      day_of_week: dayId,
      lesson_number: r.lesson_number,
      subject: r.subject,
      teacher: r.teacher || '',
      lesson_time: r.lesson_time || LESSON_TIMES[r.lesson_number] || '',
      homework: '',
      is_cancelled: false,
      photo_urls: [],
      attachments: []
    }));
    const { error: insErr } = await db.from('lessons').insert(payload);
    if (insErr) throw insErr;
  }

  await loadDiaryData({ silent: true });
}

export async function saveAnnouncement({ id = null, day_of_week = 0, subject = '', body }) {
  const db = await getDb();
  const userId = getState().user?.id;
  const cleanBody = String(body || '').trim();
  if (!cleanBody) throw new Error('Введите текст объявления');

  let savedId = id;
  if (id) {
    const { error } = await db
      .from('announcements')
      .update({ day_of_week: Number(day_of_week), subject: subject.trim(), body: cleanBody })
      .eq('id', id);
    if (error) throw error;
  } else {
    const { data, error } = await db
      .from('announcements')
      .insert([{
        user_id: userId,
        day_of_week: Number(day_of_week),
        subject: subject.trim(),
        body: cleanBody
      }])
      .select('id')
      .single();
    if (error) throw error;
    savedId = data?.id || null;
  }

  await loadDiaryData({ silent: true });
  if (!id && savedId) {
    triggerAnnouncementPush(savedId);
  }
}

export async function deleteAnnouncement(id) {
  const db = await getDb();
  const { error } = await db.from('announcements').delete().eq('id', id);
  if (error) throw error;
  await loadDiaryData({ silent: true });
}
