import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = 'https://cvjobvwcnuiplvwmvewv.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_IUujdNZtYjJNoGhrtgabHQ_70qDfFys';
export const VAPID_PUBLIC_KEY = 'BLBsRw5AxJq7lJZ9-WrF_p7_NNqlKn8T6FLY7uZOYgtgAwdI7KF9BjCF-kBQoFihEbCpIGsyNYBkh3iS-2oFfBE';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true
  }
});

export const DAYS = [
  { id: 1, short: 'Пн', full: 'Понедельник' },
  { id: 2, short: 'Вт', full: 'Вторник' },
  { id: 3, short: 'Ср', full: 'Среда' },
  { id: 4, short: 'Чт', full: 'Четверг' },
  { id: 5, short: 'Пт', full: 'Пятница' }
];

export const SUBJECT_SUGGESTIONS = [
  'Алгебра',
  'Геометрия',
  'Вероятность и статистика',
  'Физика',
  'Химия',
  'Биология',
  'Информатика',
  'Русский язык',
  'Литература',
  'Англ. язык',
  'История',
  'Обществознание',
  'География',
  'ОБЗР',
  'Физкультура',
  'Проектная деятельность',
  'Разговор о важном',
  'Россия — мои горизонты'
];

export const TEACHER_RULES = [
  { keys: ['разговор о важном', 'разговоры о важном', 'разговор', 'ров'], teacher: 'Захарова И.Б.' },
  { keys: ['англ язык', 'английский язык', 'английский', 'англ', 'иностранный язык'], teacher: 'Милова В.В.' },
  { keys: ['русский язык', 'русский', 'рус'], teacher: 'Тихонькова Т.Н.' },
  { keys: ['физкультура', 'физическая культура', 'физк', 'физра', 'фк'], teacher: 'Захарова И.Б.' },
  { keys: ['физика', 'физ'], teacher: 'Некратова Е.Ф.' },
  { keys: ['литература', 'литра', 'лит'], teacher: 'Тихонькова Т.Н.' },
  { keys: ['алгебра', 'алг'], teacher: 'Некратова Е.Ф.' },
  { keys: ['проектная деятельность', 'индивидуальный проект', 'проект'], teacher: 'Вахрушева О.В.' },
  { keys: ['обществознание', 'общество', 'общага', 'общ'], teacher: 'Бурнашова Н.Г.' },
  { keys: ['геометрия', 'геом'], teacher: 'Некратова Е.Ф.' },
  { keys: ['география', 'геог'], teacher: 'Ветрова Е.В.' },
  { keys: ['информатика', 'инфа', 'инф', 'икт'], teacher: 'Григорьева Н.В.' },
  { keys: ['история', 'ист'], teacher: 'Бурнашова Н.Г.' },
  { keys: ['биология', 'био'], teacher: 'Ефимова Г.В.' },
  { keys: ['химия', 'хим'], teacher: 'Авдеева Т.Д.' },
  { keys: ['россия мои горизонты', 'россия', 'горизонты', 'рмг'], teacher: 'Захарова И.Б.' },
  { keys: ['обзр', 'обж'], teacher: 'Мазильникова Л.' },
  { keys: ['вероятность и статистика', 'вероятность', 'вер и ст', 'статистика', 'вис'], teacher: 'Некратова Е.Ф.' }
];

export const BELL_SCHEDULE_STORAGE_KEY = 'diary_bell_schedule_v1';
export const DEFAULT_BELL_SCHEDULE = {
  firstStart: '08:15',
  lessonDuration: 40,
  lessonCount: 10,
  breaks: [10, 10, 15, 15, 10, 10, 10, 10, 10]
};

export const DEFAULT_BASE_SCHEDULE = {
  1: [
    { lesson_number: 1, subject: 'Разговор о важном', teacher: 'Захарова И.Б.', lesson_time: '08:15 - 08:55' },
    { lesson_number: 2, subject: 'Нет урока', teacher: '', lesson_time: '09:05 - 09:45' },
    { lesson_number: 3, subject: 'Англ. язык', teacher: 'Милова В.В.', lesson_time: '09:55 - 10:35' },
    { lesson_number: 4, subject: 'Русский язык', teacher: 'Тихонькова Т.Н.', lesson_time: '10:50 - 11:30' },
    { lesson_number: 5, subject: 'Физика', teacher: 'Некратова Е.Ф.', lesson_time: '11:45 - 12:25' },
    { lesson_number: 6, subject: 'Алгебра', teacher: 'Некратова Е.Ф.', lesson_time: '12:35 - 13:15' },
    { lesson_number: 7, subject: 'Литература', teacher: 'Тихонькова Т.Н.', lesson_time: '13:25 - 14:05' },
    { lesson_number: 8, subject: 'Алгебра', teacher: 'Некратова Е.Ф.', lesson_time: '14:15 - 14:55' }
  ],
  2: [
    { lesson_number: 1, subject: 'Нет урока', teacher: '', lesson_time: '08:15 - 08:55' },
    { lesson_number: 2, subject: 'Проектная деятельность', teacher: 'Вахрушева О.В.', lesson_time: '09:05 - 09:45' },
    { lesson_number: 3, subject: 'Обществознание', teacher: 'Бурнашова Н.Г.', lesson_time: '09:55 - 10:35' },
    { lesson_number: 4, subject: 'Англ. язык', teacher: 'Милова В.В.', lesson_time: '10:50 - 11:30' },
    { lesson_number: 5, subject: 'Физика', teacher: 'Некратова Е.Ф.', lesson_time: '11:45 - 12:25' },
    { lesson_number: 6, subject: 'Физкультура', teacher: 'Захарова И.Б.', lesson_time: '12:35 - 13:15' },
    { lesson_number: 7, subject: 'Геометрия', teacher: 'Некратова Е.Ф.', lesson_time: '13:25 - 14:05' },
    { lesson_number: 8, subject: 'Геометрия', teacher: 'Некратова Е.Ф.', lesson_time: '14:15 - 14:55' }
  ],
  3: [
    { lesson_number: 1, subject: 'Англ. язык', teacher: 'Милова В.В.', lesson_time: '08:15 - 08:55' },
    { lesson_number: 2, subject: 'Литература', teacher: 'Тихонькова Т.Н.', lesson_time: '09:05 - 09:45' },
    { lesson_number: 3, subject: 'Алгебра', teacher: 'Некратова Е.Ф.', lesson_time: '09:55 - 10:35' },
    { lesson_number: 4, subject: 'История', teacher: 'Бурнашова Н.Г.', lesson_time: '10:50 - 11:30' },
    { lesson_number: 5, subject: 'Обществознание', teacher: 'Бурнашова Н.Г.', lesson_time: '11:45 - 12:25' },
    { lesson_number: 6, subject: 'Физика', teacher: 'Некратова Е.Ф.', lesson_time: '12:35 - 13:15' },
    { lesson_number: 7, subject: 'Информатика', teacher: 'Григорьева Н.В.', lesson_time: '13:25 - 14:05' }
  ],
  4: [
    { lesson_number: 1, subject: 'Нет урока', teacher: '', lesson_time: '08:15 - 08:55' },
    { lesson_number: 2, subject: 'Нет урока', teacher: '', lesson_time: '09:05 - 09:45' },
    { lesson_number: 3, subject: 'Биология', teacher: 'Ефимова Г.В.', lesson_time: '09:55 - 10:35' },
    { lesson_number: 4, subject: 'Русский язык', teacher: 'Тихонькова Т.Н.', lesson_time: '10:50 - 11:30' },
    { lesson_number: 5, subject: 'Литература', teacher: 'Тихонькова Т.Н.', lesson_time: '11:45 - 12:25' },
    { lesson_number: 6, subject: 'Химия', teacher: 'Авдеева Т.Д.', lesson_time: '12:35 - 13:15' },
    { lesson_number: 7, subject: 'Физика', teacher: 'Некратова Е.Ф.', lesson_time: '13:25 - 14:05' },
    { lesson_number: 8, subject: 'Геометрия', teacher: 'Некратова Е.Ф.', lesson_time: '14:15 - 14:55' },
    { lesson_number: 9, subject: 'Россия — мои горизонты', teacher: 'Захарова И.Б.', lesson_time: '15:05 - 15:45' }
  ],
  5: [
    { lesson_number: 1, subject: 'Физика', teacher: 'Некратова Е.Ф.', lesson_time: '08:15 - 08:55' },
    { lesson_number: 2, subject: 'Нет урока', teacher: '', lesson_time: '09:05 - 09:45' },
    { lesson_number: 3, subject: 'История', teacher: 'Бурнашова Н.Г.', lesson_time: '09:55 - 10:35' },
    { lesson_number: 4, subject: 'География', teacher: 'Ветрова Е.В.', lesson_time: '10:50 - 11:30' },
    { lesson_number: 5, subject: 'ОБЗР', teacher: 'Мазильникова Л.', lesson_time: '11:45 - 12:25' },
    { lesson_number: 6, subject: 'Алгебра', teacher: 'Некратова Е.Ф.', lesson_time: '12:35 - 13:15' },
    { lesson_number: 7, subject: 'Вероятность и статистика', teacher: 'Некратова Е.Ф.', lesson_time: '13:25 - 14:05' },
    { lesson_number: 8, subject: 'Физкультура', teacher: 'Захарова И.Б.', lesson_time: '14:15 - 14:55' }
  ]
};

export const AVATAR_COLORS = [
  '#007aff',
  '#5856d6',
  '#af52de',
  '#ff2d55',
  '#ff3b30',
  '#ff9500',
  '#30b0c7',
  '#34c759'
];

export const LESSON_FILES_BUCKET = 'lesson-files';
export const MAX_LESSON_FILE_MB = 25;
export const SMART_DAY_SWITCH_OFFSET_MIN = 10;
export const FALLBACK_AFTER_SCHOOL_MIN = 15 * 60 + 30;
export const PUBLIC_PROFILE_COLS = 'id, full_name, role, avatar_url, avatar_color, created_at';
export const PUBLIC_PROFILE_FALLBACK_COLS = 'id, full_name, role, avatar_url, created_at';

export function isNetworkFetchError(err) {
  const m = String(err?.message || err || '').toLowerCase();
  return (
    m.includes('failed to fetch') ||
    m.includes('networkerror') ||
    m.includes('load failed') ||
    m.includes('network request failed') ||
    m.includes('auth_timeout') ||
    m.includes('aborted')
  );
}

export function normSubj(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isWindowLesson(lesson) {
  const s = String(lesson?.subject || '').trim().toLowerCase();
  return !s || s === 'нет урока' || s === 'окно';
}

export function findTeacherForSubject(subject, lessonsList = []) {
  const q = normSubj(subject);
  if (!q) return '';
  for (const rule of TEACHER_RULES) {
    if (rule.keys.some(k => k === q || q.startsWith(k))) {
      return rule.teacher;
    }
  }
  for (const l of lessonsList) {
    if (!l?.subject || !l?.teacher || isWindowLesson(l)) continue;
    const s = normSubj(l.subject);
    if (s === q || (q.length >= 3 && s.startsWith(q))) {
      return l.teacher.trim();
    }
  }
  return '';
}

function formatMinutesToHHMM(totalMin) {
  const safe = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(safe / 60)).padStart(2, '0');
  const mm = String(safe % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function normalizeBellSchedule(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const match = String(src.firstStart || DEFAULT_BELL_SCHEDULE.firstStart).trim().match(/^(\d{1,2}):(\d{2})$/);
  const hh = match ? Math.min(23, Math.max(0, Number(match[1]))) : 8;
  const mm = match ? Math.min(59, Math.max(0, Number(match[2]))) : 15;
  const firstStart = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;

  const dur = Number(src.lessonDuration);
  const lessonDuration = Number.isFinite(dur) ? Math.min(90, Math.max(15, Math.round(dur))) : DEFAULT_BELL_SCHEDULE.lessonDuration;

  const cnt = Number(src.lessonCount);
  const lessonCount = Number.isFinite(cnt) ? Math.min(12, Math.max(4, Math.round(cnt))) : DEFAULT_BELL_SCHEDULE.lessonCount;

  const srcBreaks = Array.isArray(src.breaks) ? src.breaks : [];
  const breaks = [];
  for (let i = 0; i < Math.max(1, lessonCount - 1); i++) {
    const val = srcBreaks[i] !== undefined ? Number(srcBreaks[i]) : (DEFAULT_BELL_SCHEDULE.breaks[i] ?? 10);
    breaks.push(Number.isFinite(val) ? Math.min(60, Math.max(0, Math.round(val))) : 10);
  }

  return { firstStart, lessonDuration, lessonCount, breaks };
}

export function computeLessonTimes(cfg) {
  const norm = normalizeBellSchedule(cfg);
  const [hStr, mStr] = norm.firstStart.split(':');
  let cursor = Number(hStr) * 60 + Number(mStr);
  const map = {};
  for (let i = 1; i <= norm.lessonCount; i++) {
    const startStr = formatMinutesToHHMM(cursor);
    const endMin = cursor + norm.lessonDuration;
    map[i] = `${startStr} - ${formatMinutesToHHMM(endMin)}`;
    if (i < norm.lessonCount) {
      cursor = endMin + (norm.breaks[i - 1] ?? 10);
    }
  }
  return map;
}

export function getBellScheduleConfig() {
  try {
    const raw = localStorage.getItem(BELL_SCHEDULE_STORAGE_KEY);
    if (raw) return normalizeBellSchedule(JSON.parse(raw));
  } catch (e) {}
  return normalizeBellSchedule(DEFAULT_BELL_SCHEDULE);
}

export function saveBellScheduleConfigLocal(cfg) {
  const norm = normalizeBellSchedule(cfg);
  try {
    localStorage.setItem(BELL_SCHEDULE_STORAGE_KEY, JSON.stringify(norm));
  } catch (e) {}
  return norm;
}

export function parseLessonTimeRange(str) {
  const match = String(str || '').match(/(\d{1,2})[:.](\d{2})\s*[-–—]\s*(\d{1,2})[:.](\d{2})/);
  if (!match) return null;
  const startMin = Number(match[1]) * 60 + Number(match[2]);
  const endMin = Number(match[3]) * 60 + Number(match[4]);
  return { startMin, endMin };
}

export function getDayMaxEndMin(dayLessons = [], lessonTimes = computeLessonTimes(getBellScheduleConfig())) {
  let maxEndMin = null;
  for (const l of dayLessons) {
    if (!l || l.is_cancelled || isWindowLesson(l)) continue;
    const range = parseLessonTimeRange(l.lesson_time || lessonTimes[l.lesson_number] || '');
    if (range && (maxEndMin === null || range.endMin > maxEndMin)) {
      maxEndMin = range.endMin;
    }
  }
  return maxEndMin;
}

export function isFridayAfterSchool(lessonsList = [], lessonTimes = computeLessonTimes(getBellScheduleConfig()), nowDate = new Date()) {
  if (nowDate.getDay() !== 5) return false;
  const source = lessonsList.length
    ? lessonsList.filter(l => Number(l.day_of_week) === 5)
    : (DEFAULT_BASE_SCHEDULE[5] || []);
  const maxEndMin = getDayMaxEndMin(source, lessonTimes);
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  const switchAt = maxEndMin !== null ? maxEndMin + SMART_DAY_SWITCH_OFFSET_MIN : FALLBACK_AFTER_SCHOOL_MIN;
  return nowMin >= switchAt;
}

export function getSmartDefaultDay(lessonsList = [], lessonTimes = computeLessonTimes(getBellScheduleConfig()), nowDate = new Date()) {
  const dow = nowDate.getDay();
  if (dow === 0 || dow === 6) return 1;

  const source = lessonsList.length
    ? lessonsList.filter(l => Number(l.day_of_week) === dow)
    : (DEFAULT_BASE_SCHEDULE[dow] || []);

  const maxEndMin = getDayMaxEndMin(source, lessonTimes);
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  const switchAt = maxEndMin !== null ? maxEndMin + SMART_DAY_SWITCH_OFFSET_MIN : FALLBACK_AFTER_SCHOOL_MIN;
  if (nowMin >= switchAt) {
    return dow === 5 ? 1 : dow + 1;
  }
  return dow;
}

export function getDateForWeekday(dayOfWeek, now = new Date(), options = {}) {
  const ref = now instanceof Date && !Number.isNaN(now.getTime()) ? new Date(now.getTime()) : new Date();
  const hour = ref.getHours();
  ref.setHours(12, 0, 0, 0);
  const dow = ref.getDay();
  const targetDow = Math.min(6, Math.max(1, Number(dayOfWeek) || (dow === 0 ? 1 : dow)));
  const isFriEvening = dow === 5 && hour >= 18;
  const isFriAfterSchoolNext = dow === 5 && hour < 18 && Boolean(options?.afterFriSchool) && targetDow < 5;
  const monday = new Date(ref);
  if (dow === 6) monday.setDate(ref.getDate() + 2);
  else if (dow === 0) monday.setDate(ref.getDate() + 1);
  else if (isFriEvening || isFriAfterSchoolNext) monday.setDate(ref.getDate() + 3);
  else monday.setDate(ref.getDate() - (dow - 1));
  monday.setDate(monday.getDate() + (targetDow - 1));
  return monday;
}

export function getSchoolWeekInfo(now = new Date()) {
  const ref = now instanceof Date && !Number.isNaN(now.getTime()) ? new Date(now.getTime()) : new Date();
  const hour = ref.getHours();
  ref.setHours(0, 0, 0, 0);
  const dow = ref.getDay();
  const isFriEvening = dow === 5 && hour >= 18;
  const monday = new Date(ref);
  if (dow === 6) monday.setDate(ref.getDate() + 2);
  else if (dow === 0) monday.setDate(ref.getDate() + 1);
  else if (isFriEvening) monday.setDate(ref.getDate() + 3);
  else monday.setDate(ref.getDate() - (dow - 1));
  monday.setHours(0, 0, 0, 0);

  const cycleStart = new Date(monday);
  cycleStart.setDate(monday.getDate() - 3);
  cycleStart.setHours(18, 0, 0, 0);

  const yyyy = monday.getFullYear();
  const mm = String(monday.getMonth() + 1).padStart(2, '0');
  const dd = String(monday.getDate()).padStart(2, '0');

  return {
    weekKey: `${yyyy}-${mm}-${dd}`,
    cycleStartMs: cycleStart.getTime()
  };
}

export function formatDayDateRu(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  } catch (e) {
    return '';
  }
}

export function formatDayDateShort(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}`;
}

export function getCurrentLessonLiveInfo(lesson, lessonTimes = {}, nowDate = new Date()) {
  if (!lesson || lesson.is_cancelled || isWindowLesson(lesson)) return null;
  const dow = nowDate.getDay();
  if (dow < 1 || dow > 5 || Number(lesson.day_of_week) !== dow) return null;
  const range = parseLessonTimeRange(lessonTimes[lesson.lesson_number] || lesson.lesson_time || '');
  if (!range) return null;

  const nowSec = nowDate.getHours() * 3600 + nowDate.getMinutes() * 60 + nowDate.getSeconds();
  const startSec = range.startMin * 60;
  const endSec = range.endMin * 60;
  if (nowSec < startSec || nowSec >= endSec) return null;

  const remainingMin = Math.max(1, Math.ceil((endSec - nowSec) / 60));
  return {
    remainingMin,
    signature: `${lesson.id}:${remainingMin}`
  };
}

export function getNextLessonBreakInfo(dayLessons = [], lessonTimes = {}, nowDate = new Date()) {
  const dow = nowDate.getDay();
  if (dow < 1 || dow > 5) return null;
  if (dayLessons.some(l => getCurrentLessonLiveInfo(l, lessonTimes, nowDate))) return null;

  const nowSec = nowDate.getHours() * 3600 + nowDate.getMinutes() * 60 + nowDate.getSeconds();
  let hasFinishedSlot = false;
  let activeWindow = null;
  let nextCandidate = null;

  for (const l of dayLessons) {
    if (!l || Number(l.day_of_week) !== dow) continue;
    const range = parseLessonTimeRange(lessonTimes[l.lesson_number] || l.lesson_time || '');
    if (!range) continue;
    const startSec = range.startMin * 60;
    const endSec = range.endMin * 60;

    if (endSec <= nowSec) {
      if (!l.is_cancelled) hasFinishedSlot = true;
      continue;
    }

    if (isWindowLesson(l) || l.is_cancelled) {
      if (startSec <= nowSec && nowSec < endSec) {
        activeWindow = { lesson: l, startSec, endSec, isCancelled: Boolean(l.is_cancelled) };
      }
      continue;
    }

    if (startSec > nowSec && (!nextCandidate || startSec < nextCandidate.startSec)) {
      nextCandidate = { lesson: l, startSec };
    }
  }

  if (!nextCandidate) return null;
  const minutesLeft = Math.max(1, Math.ceil((nextCandidate.startSec - nowSec) / 60));
  if (!hasFinishedSlot && !activeWindow && minutesLeft > 60) return null;

  const isRealBreak = !activeWindow && hasFinishedSlot;
  const isSoon = !activeWindow && minutesLeft <= 3;

  const label = activeWindow
    ? (activeWindow.isCancelled ? `Урок отменён · до след. ${minutesLeft} мин` : `Окно · до урока ${minutesLeft} мин`)
    : (isRealBreak ? `Перемена · ${minutesLeft} мин` : `До урока ${minutesLeft} мин`);

  return {
    lessonId: nextCandidate.lesson.id,
    minutesLeft,
    isBreak: isRealBreak,
    isWindowActive: Boolean(activeWindow),
    isSoon,
    label,
    signature: `brk:${nextCandidate.lesson.id}:${minutesLeft}:${activeWindow ? 'w' : (isRealBreak ? 'b' : 'p')}`
  };
}

export function safeFullName(profile) {
  const name = String(profile?.full_name || '').trim();
  if (name) return name;
  const email = String(profile?.email || '').trim();
  if (email) return email.split('@')[0];
  return 'Ученик';
}

const AVATAR_COLOR_STORAGE_KEY = 'diary_avatar_colors_v1';

export function getLocalAvatarColor(userId) {
  if (!userId) return '';
  try {
    const map = JSON.parse(localStorage.getItem(AVATAR_COLOR_STORAGE_KEY) || '{}');
    const val = map?.[userId];
    return typeof val === 'string' && /^#[0-9a-f]{3,8}$/i.test(val) ? val : '';
  } catch (e) {
    return '';
  }
}

export function saveLocalAvatarColor(userId, color) {
  if (!userId || !color) return;
  try {
    const map = JSON.parse(localStorage.getItem(AVATAR_COLOR_STORAGE_KEY) || '{}');
    map[userId] = color;
    localStorage.setItem(AVATAR_COLOR_STORAGE_KEY, JSON.stringify(map));
  } catch (e) {}
}

export function pickAvatarColor(userId, explicitColor) {
  if (explicitColor && /^#[0-9a-f]{3,8}$/i.test(explicitColor)) return explicitColor;
  const localColor = getLocalAvatarColor(userId);
  if (localColor) return localColor;
  const str = String(userId || 'diary');
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export async function compressImage(file, maxSize = 1280, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      const maxDim = Math.max(width, height);
      if (maxDim > maxSize) {
        const ratio = maxSize / maxDim;
        width = Math.max(1, Math.round(width * ratio));
        height = Math.max(1, Math.round(height * ratio));
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        blob => (blob ? resolve(blob) : reject(new Error('Не удалось сжать фото'))),
        'image/jpeg',
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Не удалось прочитать изображение'));
    };
    img.src = url;
  });
}

export function isSafeHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

export function extractStoragePath(publicUrl, bucket) {
  if (typeof publicUrl !== 'string' || !bucket) return null;
  const marker = `/storage/v1/object/public/${bucket}/`;
  const idx = publicUrl.indexOf(marker);
  if (idx === -1) return null;
  const raw = publicUrl.slice(idx + marker.length).split(/[?#]/)[0];
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch (e) {
    return raw;
  }
}

export async function removeStoragePaths(bucket, paths = []) {
  if (!bucket || !Array.isArray(paths) || !paths.length) return;
  const unique = [...new Set(paths.map(p => (typeof p === 'string' ? p.trim() : '')).filter(Boolean))];
  if (!unique.length) return;
  try {
    await supabase.storage.from(bucket).remove(unique);
  } catch (e) {}
}

export async function removeStorageUrls(bucket, urls = []) {
  if (!bucket || !Array.isArray(urls) || !urls.length) return;
  const paths = urls.map(u => extractStoragePath(u, bucket)).filter(Boolean);
  if (!paths.length) return;
  await removeStoragePaths(bucket, paths);
}

export function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} КБ`;
  return `${(n / (1024 * 1024)).toFixed(1)} МБ`;
}

export function getFileExtLabel(name) {
  const ext = String(name || '').split('.').pop()?.trim().toUpperCase() || '';
  return ext.length > 6 ? ext.slice(0, 6) : ext || 'FILE';
}

export function translateAuthError(message = '') {
  const raw = String(message || '').trim();
  const m = raw.toLowerCase();
  if (!m) return 'Произошла ошибка. Попробуйте ещё раз';
  if (m.includes('auth_timeout')) {
    return 'Сервер не ответил вовремя. Проверьте интернет или VPN и попробуйте снова';
  }
  if (
    m.includes('failed to fetch') ||
    m.includes('networkerror') ||
    m.includes('load failed') ||
    m.includes('network request failed')
  ) {
    return 'Ошибка сети (нет ответа от сервера). Проверьте интернет или VPN и попробуйте снова';
  }
  const secMatch = raw.match(/after\s+(\d+)\s+seconds?/i);
  if (secMatch) {
    return `Подождите ${secMatch[1]} сек. перед повторной отправкой`;
  }
  if (m.includes('token has expired') || (m.includes('otp') && m.includes('invalid')) || m.includes('expired or is invalid')) {
    return 'Неверный или просроченный код подтверждения';
  }
  if (m.includes('rate limit') || m.includes('too many requests')) {
    return 'Слишком много попыток отправки писем. Подождите минуту и попробуйте снова';
  }
  if (m.includes('error sending confirmation email') || m.includes('smtp')) {
    return 'Не удалось отправить письмо подтверждения. Попробуйте нажать «Отправить код повторно» через минуту';
  }
  if (m.includes('invalid login credentials')) return 'Неверный email или пароль';
  if (m.includes('email not confirmed')) return 'Почта ещё не подтверждена — введите 8-значный код или откройте ссылку из письма';
  if (m.includes('user already registered')) return 'Аккаунт с этим email уже существует. Попробуйте войти';
  if (m.includes('at least 6 characters')) return 'Пароль должен содержать минимум 6 символов';
  if (m.includes('invalid email')) return 'Введите корректный адрес электронной почты';
  return raw;
}

export function withTimeout(promise, ms = 45000) {
  let timerId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => reject(new Error('AUTH_TIMEOUT')), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timerId !== null) clearTimeout(timerId);
  });
}
