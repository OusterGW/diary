import { getSmartDefaultDay } from '../config.js';

const CACHE_KEY = 'diary_v2_cache';
const THEME_KEY = 'diary_theme';

function loadCachedPayload() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function getInitialTheme() {
  try {
    const t = localStorage.getItem(THEME_KEY);
    if (t === 'light' || t === 'dark' || t === 'auto') return t;
  } catch (e) {}
  return 'auto';
}

const cached = loadCachedPayload();

const state = {
  booting: true,
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  loadingDiary: false,

  user: null,
  profile: null,

  activeTab: 'diary', // 'diary' | 'overview' | 'profile'
  selectedDay: getSmartDefaultDay(cached?.lessons || []),
  onlyUndone: false,
  studentPreview: false,

  lessons: Array.isArray(cached?.lessons) ? cached.lessons : [],
  completions: new Set(Array.isArray(cached?.completions) ? cached.completions : []),
  announcements: Array.isArray(cached?.announcements) ? cached.announcements : [],
  requests: [],
  members: [],

  searchQuery: '',
  searchDay: 0, // 0 = all days, 1..5 = specific weekday
  searchType: 'all', // 'all' | 'undone' | 'photos' | 'files'
  overviewFilter: 'undone', // 'undone' | 'requests' | 'photos'

  theme: getInitialTheme(),
  pushEnabled: false,
  pushSupported: false
};

const listeners = new Set();

export function getState() {
  return state;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setState(patch) {
  const next = typeof patch === 'function' ? patch(state) : patch;
  if (!next || typeof next !== 'object') return;
  Object.assign(state, next);
  for (const listener of listeners) {
    try {
      listener(state);
    } catch (e) {
      console.error('Store listener error:', e);
    }
  }
}

export function persistDiaryCache() {
  try {
    const payload = {
      lessons: state.lessons,
      completions: Array.from(state.completions),
      announcements: state.announcements,
      savedAt: Date.now()
    };
    localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch (e) {}
}

export function clearDiaryCache() {
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch (e) {}
}

export function isRealAdmin(profile = state.profile) {
  const role = profile?.role;
  return role === 'admin' || role === 'super_admin';
}

export function isAdmin() {
  if (state.studentPreview) return false;
  return isRealAdmin(state.profile);
}

export function isSuperAdmin() {
  if (state.studentPreview) return false;
  return state.profile?.role === 'super_admin';
}

export function applyTheme(theme = state.theme) {
  const next = theme === 'light' || theme === 'dark' ? theme : 'auto';
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch (e) {}

  if (next === 'auto') {
    document.documentElement.removeAttribute('data-theme');
  } else {
    document.documentElement.setAttribute('data-theme', next);
  }

  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const dark = next === 'dark' || (next === 'auto' && prefersDark);
  const bg = dark ? '#000000' : '#f2f2f7';
  document.documentElement.style.backgroundColor = bg;
  const meta = document.getElementById('themeColorMeta');
  if (meta) meta.setAttribute('content', bg);

  if (state.theme !== next) {
    setState({ theme: next });
  }
}
