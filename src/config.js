export const SUPABASE_URL = 'https://cvjobvwcnuiplvwmvewv.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_IUujdNZtYjJNoGhrtgabHQ_70qDfFys';
export const VAPID_PUBLIC_KEY = 'BLBsRw5AxJq7lJZ9-WrF_p7_NNqlKn8T6FLY7uZOYgtgAwdI7KF9BjCF-kBQoFihEbCpIGsyNYBkh3iS-2oFfBE';

export const APP_VERSION = '2.0';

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

export const AVATAR_COLORS = [
  '#007aff',
  '#34c759',
  '#ff9500',
  '#ff3b30',
  '#af52de',
  '#5856d6',
  '#00c7be',
  '#ff2d55'
];

export const BELL_SCHEDULE_STORAGE_KEY = 'diary_bell_schedule_v1';

export const DEFAULT_BELL_SCHEDULE = {
  firstStart: '08:15',
  lessonDuration: 40,
  lessonCount: 10,
  breaks: [10, 10, 15, 15, 10, 10, 10, 10, 10]
};

export const LESSON_TIMES = {};

export function formatMinutesToHHMM(totalMin) {
  const safe = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(safe / 60)).padStart(2, '0');
  const mm = String(safe % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function normalizeBellSchedule(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const timeMatch = String(src.firstStart || DEFAULT_BELL_SCHEDULE.firstStart)
    .trim()
    .match(/^(\d{1,2}):(\d{2})$/);
  const hh = timeMatch ? Math.min(23, Math.max(0, Number(timeMatch[1]))) : 8;
  const mm = timeMatch ? Math.min(59, Math.max(0, Number(timeMatch[2]))) : 15;
  const firstStart = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;

  const durNum = Number(src.lessonDuration);
  const lessonDuration = Number.isFinite(durNum)
    ? Math.min(90, Math.max(15, Math.round(durNum)))
    : DEFAULT_BELL_SCHEDULE.lessonDuration;

  const countNum = Number(src.lessonCount);
  const lessonCount = Number.isFinite(countNum)
    ? Math.min(12, Math.max(4, Math.round(countNum)))
    : DEFAULT_BELL_SCHEDULE.lessonCount;

  const srcBreaks = Array.isArray(src.breaks) ? src.breaks : [];
  const breaks = [];
  for (let i = 0; i < Math.max(1, lessonCount - 1); i++) {
    const rawBr = srcBreaks[i] !== undefined ? Number(srcBreaks[i]) : (DEFAULT_BELL_SCHEDULE.breaks[i] ?? 10);
    breaks.push(Number.isFinite(rawBr) ? Math.min(60, Math.max(0, Math.round(rawBr))) : 10);
  }

  return { firstStart, lessonDuration, lessonCount, breaks };
}

export function computeLessonTimesFromBellSchedule(cfg) {
  const norm = normalizeBellSchedule(cfg);
  const [hStr, mStr] = norm.firstStart.split(':');
  let cursor = Number(hStr) * 60 + Number(mStr);
  const result = {};
  for (let i = 1; i <= norm.lessonCount; i++) {
    const startStr = formatMinutesToHHMM(cursor);
    const endMin = cursor + norm.lessonDuration;
    const endStr = formatMinutesToHHMM(endMin);
    result[i] = `${startStr} - ${endStr}`;
    if (i < norm.lessonCount) {
      cursor = endMin + (norm.breaks[i - 1] ?? 10);
    }
  }
  return result;
}

export function getBellScheduleConfig() {
  try {
    const raw = localStorage.getItem(BELL_SCHEDULE_STORAGE_KEY);
    if (raw) return normalizeBellSchedule(JSON.parse(raw));
  } catch (e) {}
  return normalizeBellSchedule(DEFAULT_BELL_SCHEDULE);
}

export function applyBellScheduleConfig(cfg, { persist = false } = {}) {
  const norm = normalizeBellSchedule(cfg);
  const times = computeLessonTimesFromBellSchedule(norm);
  Object.keys(LESSON_TIMES).forEach(k => delete LESSON_TIMES[k]);
  Object.assign(LESSON_TIMES, times);
  if (persist) {
    try {
      localStorage.setItem(BELL_SCHEDULE_STORAGE_KEY, JSON.stringify(norm));
    } catch (e) {}
  }
  return norm;
}

applyBellScheduleConfig(getBellScheduleConfig());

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

export function normSubject(val) {
  return String(val || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchTeacherBySubject(subject) {
  const norm = normSubject(subject);
  if (!norm) return '';
  for (const rule of TEACHER_RULES) {
    if (rule.keys.some(k => norm === k || norm.includes(k))) {
      return rule.teacher;
    }
  }
  return '';
}

export function isWindowLesson(lesson) {
  if (!lesson) return false;
  const subj = normSubject(lesson.subject);
  return subj === 'нет урока' || subj === 'окно';
}

export function hasHomeworkContent(lesson) {
  if (!lesson || isWindowLesson(lesson) || lesson.is_cancelled) return false;
  const hw = String(lesson.homework || '').trim();
  const photos = Array.isArray(lesson.photo_urls) ? lesson.photo_urls : [];
  const attach = Array.isArray(lesson.attachments) ? lesson.attachments : [];
  return Boolean(hw || photos.length || attach.length);
}

export function parseTimeRangeMinutes(timeStr) {
  const m = String(timeStr || '').match(/(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const start = Number(m[1]) * 60 + Number(m[2]);
  const end = Number(m[3]) * 60 + Number(m[4]);
  return { start, end };
}

export function getTodayWeekday() {
  const jsDay = new Date().getDay(); // 0=Sun..6=Sat
  return jsDay;
}

export function getSmartDefaultDay(lessons = []) {
  const now = new Date();
  const jsDay = now.getDay();
  if (jsDay === 0 || jsDay === 6) return 1; // Выходные -> Понедельник

  const nowMin = now.getHours() * 60 + now.getMinutes();
  const todayLessons = lessons.filter(l => l.day_of_week === jsDay && !isWindowLesson(l) && !l.is_cancelled);
  let lastEnd = 15 * 60; // fallback 15:00
  for (const l of todayLessons) {
    const t = parseTimeRangeMinutes(l.lesson_time || LESSON_TIMES[l.lesson_number]);
    if (t && t.end > lastEnd) lastEnd = t.end;
  }

  if (nowMin >= lastEnd) {
    return jsDay === 5 ? 1 : jsDay + 1;
  }
  return jsDay;
}

export function getDayRelationLabel(dayId, lessons = []) {
  const jsDay = getTodayWeekday();
  if (dayId === jsDay) return 'Сегодня';
  const tomorrowJs = jsDay === 5 ? 1 : (jsDay === 6 || jsDay === 0 ? 1 : jsDay + 1);
  if (dayId === tomorrowJs) return 'Завтра';
  const smart = getSmartDefaultDay(lessons);
  if (dayId === smart) return 'Ближайший день';
  return 'Учебный день';
}

export function getLessonRemainingMinutes(lesson, now = new Date()) {
  if (!lesson || isWindowLesson(lesson) || lesson.is_cancelled) return null;
  if (lesson.day_of_week !== now.getDay()) return null;
  const range = parseTimeRangeMinutes(lesson.lesson_time || LESSON_TIMES[lesson.lesson_number]);
  if (!range) return null;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  if (nowMin >= range.start && nowMin < range.end) {
    return Math.max(1, range.end - nowMin);
  }
  return null;
}

export function isLessonActiveNow(lesson) {
  return getLessonRemainingMinutes(lesson) !== null;
}

export function getCurrentBreakInfo(lessons = [], now = new Date()) {
  const jsDay = now.getDay();
  if (jsDay < 1 || jsDay > 5) return null;

  const dayLessons = lessons
    .filter(l => l.day_of_week === jsDay && !isWindowLesson(l) && !l.is_cancelled)
    .sort((a, b) => a.lesson_number - b.lesson_number || a.id - b.id);
  if (dayLessons.length < 2) return null;

  const nowMin = now.getHours() * 60 + now.getMinutes();
  for (let i = 0; i < dayLessons.length - 1; i++) {
    const cur = dayLessons[i];
    const next = dayLessons[i + 1];
    const rCur = parseTimeRangeMinutes(cur.lesson_time || LESSON_TIMES[cur.lesson_number]);
    const rNext = parseTimeRangeMinutes(next.lesson_time || LESSON_TIMES[next.lesson_number]);
    if (!rCur || !rNext) continue;
    if (nowMin >= rCur.end && nowMin < rNext.start) {
      return {
        remainingMin: Math.max(1, rNext.start - nowMin),
        totalMin: Math.max(1, rNext.start - rCur.end),
        afterLesson: cur.lesson_number,
        nextSubject: next.subject || ''
      };
    }
  }
  return null;
}

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function linkifyText(str) {
  const escaped = esc(str);
  return escaped.replace(/(https?:\/\/[^\s<]+)/g, url => {
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`;
  });
}
