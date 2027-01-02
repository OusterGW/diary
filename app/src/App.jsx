import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, GraduationCap, Inbox, Shield, Settings, Users } from 'lucide-react';
import BottomSheet from './components/BottomSheet';
import PullToRefresh from './components/PullToRefresh';
import Toast from './components/Toast';
import { triggerHaptic } from './lib/haptics';
import {
  computeLessonTimes,
  getBellScheduleConfig,
  getSchoolWeekInfo,
  getSmartDefaultDay,
  isNetworkFetchError,
  normalizeBellSchedule,
  PUBLIC_PROFILE_COLS,
  PUBLIC_PROFILE_FALLBACK_COLS,
  saveBellScheduleConfigLocal,
  supabase,
  translateAuthError,
  withTimeout
} from './lib/supabase';
import SchedulePage from './pages/SchedulePage';
import { logAppActivity, recordAppVisit } from './services/analytics';
import { ensureServiceWorker, getPushStatus, subscribeDeviceToPush, subscribeSwNavigate } from './services/push';
import {
  DEFAULT_REMIND_TIME,
  loadEveningReminder,
  readLocalEveningReminder,
  saveEveningReminder
} from './services/eveningReminder';

const AdminPage = lazy(() => import('./pages/AdminPage'));
const AuthPage = lazy(() => import('./pages/AuthPage'));
const MembersPage = lazy(() => import('./pages/MembersPage'));
const RequestsPage = lazy(() => import('./pages/RequestsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const TeachersPage = lazy(() => import('./pages/TeachersPage'));
const Lightbox = lazy(() => import('./components/Lightbox'));
const OnboardingOverlay = lazy(() => import('./components/OnboardingOverlay'));
const EveningReminderPromptSheet = lazy(() => import('./components/EveningReminderPromptSheet'));

const VALID_TABS = new Set(['schedule', 'teachers', 'members', 'requests', 'admin', 'settings']);
const LAST_UID_KEY = 'diary_last_uid_v2';

let memCacheUid = null;
let memCacheData = null;
let memFlushTimer = 0;
let cacheFlushBound = false;

function getBootstrapCacheKey(userId) {
  return `diary_bootstrap_cache_v2_${userId}`;
}

function flushBootstrapCache() {
  if (memFlushTimer) {
    clearTimeout(memFlushTimer);
    memFlushTimer = 0;
  }
  if (!memCacheUid || !memCacheData) return;
  try {
    localStorage.setItem(getBootstrapCacheKey(memCacheUid), JSON.stringify(memCacheData));
  } catch (e) {}
}

function ensureCacheFlushListeners() {
  if (cacheFlushBound || typeof document === 'undefined' || typeof window === 'undefined') return;
  cacheFlushBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushBootstrapCache();
  });
  window.addEventListener('pagehide', flushBootstrapCache);
}

function readJsonStorage(key) {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function readBootstrapCache(userId) {
  if (!userId) return null;
  if (memCacheUid === userId && memCacheData) return memCacheData;
  const data = readJsonStorage(getBootstrapCacheKey(userId)) || readJsonStorage(`diary_bootstrap_cache_v1_${userId}`);
  if (data) {
    memCacheUid = userId;
    memCacheData = data;
  }
  return data;
}

function writeBootstrapCache(userId, patch) {
  if (!userId || !patch) return;
  if (memCacheUid && memCacheUid !== userId) {
    flushBootstrapCache();
  }
  const prev = readBootstrapCache(userId) || {};
  memCacheUid = userId;
  memCacheData = { ...prev, ...patch };
  ensureCacheFlushListeners();
  if (memFlushTimer) clearTimeout(memFlushTimer);
  memFlushTimer = setTimeout(flushBootstrapCache, 300);
}

function removeBootstrapCache(userId) {
  if (!userId) return;
  if (memCacheUid === userId) {
    if (memFlushTimer) {
      clearTimeout(memFlushTimer);
      memFlushTimer = 0;
    }
    memCacheUid = null;
    memCacheData = null;
  }
  try {
    localStorage.removeItem(getBootstrapCacheKey(userId));
    localStorage.removeItem(`diary_bootstrap_cache_v1_${userId}`);
  } catch (e) {}
}

function scheduleIdleTask(fn, timeoutMs = 1500) {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(() => fn(), { timeout: timeoutMs });
    return () => window.cancelIdleCallback?.(id);
  }
  const id = setTimeout(fn, 600);
  return () => clearTimeout(id);
}

function readStoredAuthUser() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && /^sb-.*-auth-token$/.test(k)) {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const u = parsed?.user || parsed?.currentSession?.user || null;
        if (u?.id) return u;
      }
    }
  } catch (e) {}
  return null;
}

function readInitialSessionBootstrap() {
  try {
    const authUser = readStoredAuthUser();
    const uid = authUser?.id || '';
    if (!uid) return null;
    localStorage.setItem(LAST_UID_KEY, uid);
    const cached = readBootstrapCache(uid);
    return {
      user: cached?.user?.id === uid ? cached.user : { id: authUser.id, email: authUser.email || '' },
      cached: cached || null
    };
  } catch (e) {
    return null;
  }
}

function readInitialUrlParams() {
  try {
    const params = new URLSearchParams(window.location.search);
    const d = Number(params.get('day'));
    const b = Number(params.get('bug'));
    return {
      day: d >= 1 && d <= 5 ? d : null,
      page: params.get('page') || '',
      bugId: Number.isFinite(b) && b > 0 ? b : null
    };
  } catch (e) {
    return { day: null, page: '', bugId: null };
  }
}

function clearUrlQueryParams() {
  try {
    if (window.location.search) {
      window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    }
  } catch (e) {}
}

function readInitialTab() {
  try {
    const hash = window.location.hash.replace(/^#\/?/, '').trim();
    if (VALID_TABS.has(hash)) return hash;
    const { page } = readInitialUrlParams();
    if (page === 'teachers') return 'teachers';
    if (page === 'members') return 'members';
    if (page === 'profile' || page === 'settings') return 'settings';
  } catch (e) {}
  return 'schedule';
}

export default function App() {
  const initialUrlRef = useRef(null);
  if (!initialUrlRef.current) {
    initialUrlRef.current = readInitialUrlParams();
  }

  const initialBootRef = useRef(undefined);
  if (initialBootRef.current === undefined) {
    initialBootRef.current = readInitialSessionBootstrap();
  }
  const boot = initialBootRef.current;

  const [authReady, setAuthReady] = useState(() => Boolean(boot?.user?.id));
  const [user, setUser] = useState(() => boot?.user || null);
  const [profile, setProfile] = useState(() => boot?.cached?.profile || null);

  const [isOffline, setIsOffline] = useState(
    () => typeof navigator !== 'undefined' && navigator.onLine === false
  );
  const [bgSyncing, setBgSyncing] = useState(false);

  const [tab, setTab] = useState(readInitialTab);
  const [bellConfig, setBellConfig] = useState(() =>
    boot?.cached?.bellConfig ? normalizeBellSchedule(boot.cached.bellConfig) : getBellScheduleConfig()
  );
  const [selectedDay, setSelectedDay] = useState(() => {
    if (initialUrlRef.current.day) return initialUrlRef.current.day;
    if (Array.isArray(boot?.cached?.lessons) && boot.cached.lessons.length > 0) {
      const bells = boot?.cached?.bellConfig
        ? normalizeBellSchedule(boot.cached.bellConfig)
        : getBellScheduleConfig();
      return getSmartDefaultDay(boot.cached.lessons, computeLessonTimes(bells));
    }
    return getSmartDefaultDay();
  });

  const dayPickedExplicitRef = useRef(Boolean(initialUrlRef.current.day));
  const pendingPushRouteRef = useRef(
    initialUrlRef.current.page || initialUrlRef.current.day || initialUrlRef.current.bugId
      ? { ...initialUrlRef.current }
      : null
  );
  const [adminNavReq, setAdminNavReq] = useState(null);
  const [settingsMyBugsReq, setSettingsMyBugsReq] = useState(null);
  const [pullRefreshSeq, setPullRefreshSeq] = useState(0);

  const [themeMode, setThemeMode] = useState(() => {
    try {
      const saved = localStorage.getItem('diary_theme');
      return saved === 'light' || saved === 'dark' || saved === 'material' || saved === 'auto' ? saved : 'auto';
    } catch (e) {
      return 'auto';
    }
  });

  // App Data (Local-First hydrated from cache)
  const [lessons, setLessons] = useState(() =>
    Array.isArray(boot?.cached?.lessons) ? boot.cached.lessons : []
  );
  const [scheduleLoaded, setScheduleLoaded] = useState(() =>
    Boolean(Array.isArray(boot?.cached?.lessons) && boot.cached.lessons.length > 0)
  );
  const [announcements, setAnnouncements] = useState(() =>
    Array.isArray(boot?.cached?.announcements) ? boot.cached.announcements : []
  );
  const [completedIds, setCompletedIds] = useState(() =>
    new Set(Array.isArray(boot?.cached?.completedIds) ? boot.cached.completedIds : [])
  );
  const [members, setMembers] = useState(() =>
    Array.isArray(boot?.cached?.members) ? boot.cached.members : []
  );
  const [unconfirmedIds, setUnconfirmedIds] = useState(new Set());
  const [bugs, setBugs] = useState(() =>
    Array.isArray(boot?.cached?.bugs) ? boot.cached.bugs : []
  );
  const [bugComments, setBugComments] = useState(() =>
    boot?.cached?.bugComments && typeof boot.cached.bugComments === 'object' ? boot.cached.bugComments : {}
  );
  const [hwRequests, setHwRequests] = useState(() =>
    Array.isArray(boot?.cached?.hwRequests) ? boot.cached.hwRequests : []
  );
  const [teachers, setTeachers] = useState([]);
  const [teacherReviews, setTeacherReviews] = useState([]);
  const [teachersLoaded, setTeachersLoaded] = useState(false);
  const [teachersMissingTable, setTeachersMissingTable] = useState(false);
  const [requestsSheetOpen, setRequestsSheetOpen] = useState(false);

  const bellConfigRef = useRef(bellConfig);
  bellConfigRef.current = bellConfig;
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const activeUserIdRef = useRef(boot?.user?.id || null);
  const bootstrappedUserIdRef = useRef(boot?.user?.id || null);
  const membersLoadedRef = useRef(false);
  const bugsLoadedRef = useRef(false);
  const teachersLoadedRef = useRef(false);
  const tabRef = useRef(tab);
  tabRef.current = tab;

  // Global UI overlays
  const [toastMsg, setToastMsg] = useState('');
  const toastTimerRef = useRef(null);
  const [lightboxState, setLightboxState] = useState({ images: [], index: 0 });
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryPass, setRecoveryPass] = useState('');
  const [recoverySaving, setRecoverySaving] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [reminderPromptOpen, setReminderPromptOpen] = useState(false);
  const [eveningReminder, setEveningReminder] = useState(() => {
    const local = readLocalEveningReminder(boot?.user?.id);
    if (local) return { ...local, loaded: false };
    return {
      loaded: false,
      configured: false,
      enabled: false,
      remindTime: DEFAULT_REMIND_TIME,
      timezone: '',
      utcOffsetMin: 0
    };
  });
  const [dockHidden, setDockHidden] = useState(false);
  const [pushState, setPushState] = useState({ supported: true, permission: 'default', subscribed: false });
  const [viewAsUser, setViewAsUser] = useState(() => {
    try {
      return localStorage.getItem('diary_view_as_user') === '1';
    } catch (e) {
      return false;
    }
  });

  const showToast = useCallback(msg => {
    setToastMsg(String(msg || ''));
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(''), 2800);
  }, []);

  useEffect(() => () => clearTimeout(toastTimerRef.current), []);

  const handleToggleViewAsUser = useCallback(
    next => {
      const enabled = Boolean(next);
      setViewAsUser(enabled);
      try {
        localStorage.setItem('diary_view_as_user', enabled ? '1' : '0');
      } catch (e) {}
      showToast(enabled ? 'Режим обычного участника включён' : 'Права администратора возвращены');
    },
    [showToast]
  );

  const openLightbox = useCallback((images, index = 0) => {
    if (!Array.isArray(images) || !images.length) return;
    setLightboxState({ images, index });
  }, []);

  // Theme sync
  useEffect(() => {
    try {
      localStorage.setItem('diary_theme', themeMode);
    } catch (e) {}

    const apply = () => {
      const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
      const isMaterial = themeMode === 'material';
      const isDark = themeMode === 'dark' || ((themeMode === 'auto' || isMaterial) && prefersDark);
      const bg = isMaterial ? (prefersDark ? '#141218' : '#fef7ff') : isDark ? '#000000' : '#f2f2f7';
      if (themeMode === 'light' || themeMode === 'dark' || themeMode === 'material') {
        document.documentElement.setAttribute('data-theme', themeMode);
      } else {
        document.documentElement.removeAttribute('data-theme');
      }
      document.documentElement.style.backgroundColor = bg;
      document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
      document.getElementById('themeColorMeta')?.setAttribute('content', bg);
    };

    apply();
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener?.('change', apply);
    return () => mq?.removeEventListener?.('change', apply);
  }, [themeMode]);

  // Hash routing sync
  const navigateTab = useCallback(
    nextTab => {
      if (!VALID_TABS.has(nextTab)) return;
      if (nextTab !== tab) triggerHaptic('light');
      setDockHidden(false);
      setTab(nextTab);
      try {
        window.location.hash = `#/${nextTab}`;
      } catch (e) {}
      if (user?.id && nextTab !== 'schedule') {
        logAppActivity(user.id, 'switch_page', nextTab);
      }
    },
    [user?.id, tab]
  );

  // Auto-hide / compact bottom dock on scroll down, expand on scroll up
  useEffect(() => {
    if (!user) return;
    let lastY = window.scrollY || 0;
    let rafId = 0;

    const updateDock = () => {
      rafId = 0;
      const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const curY = Math.max(0, Math.min(window.scrollY || 0, maxY));
      const nearTop = curY <= 44;

      if (nearTop) {
        setDockHidden(false);
        lastY = curY;
        return;
      }

      const dy = curY - lastY;
      if (dy > 10 && curY > 72) {
        setDockHidden(true);
        lastY = curY;
      } else if (dy < -8) {
        setDockHidden(false);
        lastY = curY;
      }
    };

    const onScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(updateDock);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [user, tab]);

  useEffect(() => {
    const onHashChange = () => {
      const h = window.location.hash.replace(/^#\/?/, '').trim();
      if (VALID_TABS.has(h)) setTab(h);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Register Service Worker once after initial paint/idle
  useEffect(() => {
    return scheduleIdleTask(() => {
      ensureServiceWorker();
    }, 1800);
  }, []);

  // Preload AuthPage in parallel with getSession for logged-out visitors
  useEffect(() => {
    if (!boot?.user?.id) {
      import('./pages/AuthPage').catch(() => {});
    }
  }, [boot?.user?.id]);

  const realIsAdmin = profile?.role === 'admin' || profile?.role === 'super_admin';
  const isViewingAsUser = realIsAdmin && viewAsUser;
  const effectiveProfile = useMemo(
    () => (isViewingAsUser && profile ? { ...profile, role: 'user' } : profile),
    [isViewingAsUser, profile]
  );

  const applyPushRoute = useCallback(
    (data, roleOverride = null) => {
      if (!data) return;
      const dNum = Number(data.day);
      if (dNum >= 1 && dNum <= 5) {
        dayPickedExplicitRef.current = true;
        setSelectedDay(dNum);
      }
      const bugId = Number(data.bugId) || null;
      const page = data.page;
      if (!page) {
        clearUrlQueryParams();
        return;
      }
      const role = roleOverride || effectiveProfile?.role || 'user';
      if (page === 'requests') {
        if (role === 'super_admin') {
          navigateTab('admin');
          setAdminNavReq({ tab: 'requests', seq: Date.now() });
        } else if (role === 'admin') {
          navigateTab('requests');
        } else {
          navigateTab('schedule');
          setRequestsSheetOpen(true);
        }
      } else if (page === 'bugs') {
        if (role === 'super_admin') {
          navigateTab('admin');
          setAdminNavReq({ tab: 'bugs', bugId, seq: Date.now() });
        } else {
          navigateTab('settings');
          setSettingsMyBugsReq({ seq: Date.now(), bugId });
        }
      } else if (page === 'teachers') {
        navigateTab('teachers');
      } else if (page === 'members') {
        navigateTab('members');
      } else if (page === 'profile' || page === 'settings') {
        navigateTab('settings');
      } else if (page === 'hw') {
        navigateTab('schedule');
      }
      clearUrlQueryParams();
    },
    [navigateTab, effectiveProfile?.role]
  );

  useEffect(() => subscribeSwNavigate(data => applyPushRoute(data)), [applyPushRoute]);

  useEffect(() => {
    if (!user?.id || !effectiveProfile || !pendingPushRouteRef.current) return;
    const pendingRoute = pendingPushRouteRef.current;
    pendingPushRouteRef.current = null;
    applyPushRoute(pendingRoute, effectiveProfile.role);
  }, [user?.id, effectiveProfile, applyPushRoute]);

  const loadMyProfile = useCallback(async authUser => {
    if (!authUser?.id) return null;
    try {
      let { data, error } = await withTimeout(
        supabase.from('profiles').select(PUBLIC_PROFILE_COLS).eq('id', authUser.id).maybeSingle(),
        8000
      );
      if (error && /avatar_color|column/i.test(error.message || '')) {
        const fb = await withTimeout(
          supabase.from('profiles').select(PUBLIC_PROFILE_FALLBACK_COLS).eq('id', authUser.id).maybeSingle(),
          8000
        );
        data = fb.data;
        error = fb.error;
      }
      if (!error && data) {
        const merged = { ...data, email: authUser.email || '' };
        setProfile(merged);
        writeBootstrapCache(authUser.id, {
          user: { id: authUser.id, email: authUser.email || '' },
          profile: merged
        });
        return merged;
      }
      if (error && isNetworkFetchError(error)) {
        setIsOffline(true);
        return null;
      }
      const fallbackName = authUser.user_metadata?.full_name || authUser.email?.split('@')[0] || 'Ученик';
      const { data: created } = await withTimeout(
        supabase
          .from('profiles')
          .upsert({ id: authUser.id, email: authUser.email, full_name: fallbackName })
          .select(PUBLIC_PROFILE_COLS)
          .maybeSingle(),
        8000
      );
      if (created) {
        const merged = { ...created, email: authUser.email || '' };
        setProfile(merged);
        writeBootstrapCache(authUser.id, {
          user: { id: authUser.id, email: authUser.email || '' },
          profile: merged
        });
        return merged;
      }
      return null;
    } catch (err) {
      if (navigator.onLine === false || isNetworkFetchError(err)) {
        setIsOffline(true);
      }
      return null;
    }
  }, []);

  const loadScheduleData = useCallback(async userId => {
    if (!userId) return false;
    setBgSyncing(true);
    try {
      const [lessRes, compRes, annRes, bellRes, reqRes] = await withTimeout(
        Promise.all([
          supabase.from('lessons').select('*').order('lesson_number', { ascending: true }).order('id', { ascending: true }),
          supabase.from('user_completions').select('*').eq('user_id', userId).eq('completed', true),
          supabase.from('announcements').select('*').order('created_at', { ascending: false }),
          supabase.from('app_settings').select('value').eq('key', 'bell_schedule').maybeSingle(),
          supabase.from('homework_requests').select('*').order('created_at', { ascending: false }).limit(60)
        ]),
        8000
      );

      const primaryErr = lessRes.error || compRes.error || annRes.error;
      if (lessRes.error && isNetworkFetchError(lessRes.error)) {
        setIsOffline(true);
        return false;
      }
      if (!lessRes.error) {
        setIsOffline(false);
      }

      let nextBell = bellConfigRef.current;
      const cachePatch = {};
      if (!bellRes.error && bellRes.data?.value) {
        nextBell = normalizeBellSchedule(bellRes.data.value);
        saveBellScheduleConfigLocal(nextBell);
        setBellConfig(nextBell);
        cachePatch.bellConfig = nextBell;
      }

      const nextLessons = Array.isArray(lessRes.data) ? lessRes.data : [];
      if (!lessRes.error) {
        setLessons(nextLessons);
        cachePatch.lessons = nextLessons;
        if (!dayPickedExplicitRef.current) {
          setSelectedDay(getSmartDefaultDay(nextLessons, computeLessonTimes(nextBell)));
        }
      }

      if (!compRes.error && Array.isArray(compRes.data)) {
        const { weekKey, cycleStartMs } = getSchoolWeekInfo();
        const storageKey = `diary_completions_week_${userId}`;
        let savedWeekKey = '';
        try {
          savedWeekKey = localStorage.getItem(storageKey) || '';
        } catch (e) {}

        let activeRows = compRes.data;
        let synced = true;
        const hasTimestamps = activeRows.some(r => Boolean(r.updated_at || r.created_at));

        if (hasTimestamps) {
          const staleIds = activeRows
            .filter(r => {
              const ts = r.updated_at || r.created_at;
              if (!ts) return false;
              const ms = new Date(ts).getTime();
              return Number.isFinite(ms) && ms < cycleStartMs;
            })
            .map(r => r.lesson_id);

          if (staleIds.length > 0) {
            const { error: delErr } = await supabase
              .from('user_completions')
              .delete()
              .eq('user_id', userId)
              .in('lesson_id', staleIds);
            if (!delErr) {
              const staleSet = new Set(staleIds);
              activeRows = activeRows.filter(r => !staleSet.has(r.lesson_id));
            } else {
              synced = false;
            }
          }
        } else if (savedWeekKey && savedWeekKey !== weekKey && activeRows.length > 0) {
          const { error: delErr } = await supabase.from('user_completions').delete().eq('user_id', userId);
          if (!delErr) activeRows = [];
          else synced = false;
        }

        if (synced) {
          try {
            localStorage.setItem(storageKey, weekKey);
          } catch (e) {}
        }
        const nextCompleted = activeRows.map(r => r.lesson_id);
        setCompletedIds(new Set(nextCompleted));
        cachePatch.completedIds = nextCompleted;
      }

      if (!annRes.error && Array.isArray(annRes.data)) {
        setAnnouncements(annRes.data);
        cachePatch.announcements = annRes.data;
      }
      if (!reqRes.error && Array.isArray(reqRes.data)) {
        setHwRequests(reqRes.data);
        cachePatch.hwRequests = reqRes.data;
      }
      if (Object.keys(cachePatch).length > 0) {
        writeBootstrapCache(userId, cachePatch);
      }
      return !primaryErr;
    } catch (err) {
      if (navigator.onLine === false || isNetworkFetchError(err)) {
        setIsOffline(true);
      }
      return false;
    } finally {
      setScheduleLoaded(true);
      setBgSyncing(false);
    }
  }, []);

  const loadMembersData = useCallback(async currentProf => {
    membersLoadedRef.current = true;
    try {
      let { data, error } = await withTimeout(
        supabase.from('profiles').select(PUBLIC_PROFILE_COLS).order('created_at', { ascending: true }),
        8000
      );
      if (error && /avatar_color|column/i.test(error.message || '')) {
        const fb = await withTimeout(
          supabase.from('profiles').select(PUBLIC_PROFILE_FALLBACK_COLS).order('created_at', { ascending: true }),
          8000
        );
        data = fb.data;
        error = fb.error;
      }
      if (!error && Array.isArray(data)) {
        setMembers(data);
        if (activeUserIdRef.current) {
          writeBootstrapCache(activeUserIdRef.current, { members: data });
        }
      }
      const admin = currentProf?.role === 'admin' || currentProf?.role === 'super_admin';
      if (admin) {
        try {
          const { data: unconf } = await supabase.rpc('get_unconfirmed_user_ids');
          if (Array.isArray(unconf)) {
            setUnconfirmedIds(new Set(unconf.map(r => r.user_id || r)));
          }
        } catch (e) {}
      } else {
        setUnconfirmedIds(new Set());
      }
    } catch (err) {}
  }, []);

  const loadBugsData = useCallback(async () => {
    bugsLoadedRef.current = true;
    try {
      let { data, error } = await withTimeout(
        supabase
          .from('bug_reports')
          .select(`*, profiles(${PUBLIC_PROFILE_COLS})`)
          .order('created_at', { ascending: false }),
        8000
      );
      if (error) {
        const fallback = await withTimeout(
          supabase
            .from('bug_reports')
            .select(`*, profiles(${PUBLIC_PROFILE_FALLBACK_COLS})`)
            .order('created_at', { ascending: false }),
          8000
        );
        data = fallback.data;
        error = fallback.error;
      }
      if (error) {
        const bare = await withTimeout(
          supabase.from('bug_reports').select('*').order('created_at', { ascending: false }),
          8000
        );
        data = bare.data;
        error = bare.error;
      }
      if (error || !Array.isArray(data)) return;
      setBugs(data);

      let grouped = {};
      if (data.length) {
        const bugIds = data.map(b => b.id);
        let { data: comments, error: cErr } = await withTimeout(
          supabase
            .from('bug_comments')
            .select(`*, profiles(${PUBLIC_PROFILE_COLS})`)
            .in('bug_id', bugIds)
            .order('created_at', { ascending: true }),
          8000
        );
        if (cErr) {
          const cFallback = await withTimeout(
            supabase
              .from('bug_comments')
              .select(`*, profiles(${PUBLIC_PROFILE_FALLBACK_COLS})`)
              .in('bug_id', bugIds)
              .order('created_at', { ascending: true }),
            8000
          );
          comments = cFallback.data;
          cErr = cFallback.error;
        }
        if (cErr) {
          const cBare = await withTimeout(
            supabase
              .from('bug_comments')
              .select('*')
              .in('bug_id', bugIds)
              .order('created_at', { ascending: true }),
            8000
          );
          comments = cBare.data;
          cErr = cBare.error;
        }
        if (!cErr && Array.isArray(comments)) {
          for (const c of comments) {
            if (!grouped[c.bug_id]) grouped[c.bug_id] = [];
            grouped[c.bug_id].push(c);
          }
          setBugComments(grouped);
        }
      } else {
        setBugComments({});
      }

      if (activeUserIdRef.current) {
        writeBootstrapCache(activeUserIdRef.current, { bugs: data, bugComments: grouped });
      }
    } catch (err) {}
  }, []);

  const loadTeachersData = useCallback(async () => {
    try {
      const [tRes, rRes] = await withTimeout(
        Promise.all([
          supabase.from('teachers').select('*').order('full_name', { ascending: true }),
          supabase.from('teacher_reviews').select('*').order('created_at', { ascending: false })
        ]),
        8000
      );

      const tMissing =
        tRes.error &&
        (tRes.error.code === '42P01' ||
          tRes.error.code === 'PGRST205' ||
          String(tRes.error.message || '').toLowerCase().includes('teachers'));

      if (tMissing) {
        teachersLoadedRef.current = true;
        setTeachersMissingTable(true);
        setTeachersLoaded(true);
        return;
      }

      if (!tRes.error && Array.isArray(tRes.data)) {
        setTeachers(tRes.data);
        setTeachersMissingTable(false);
      }
      if (!rRes.error && Array.isArray(rRes.data)) {
        setTeacherReviews(rRes.data);
      }
      teachersLoadedRef.current = true;
      setTeachersLoaded(true);
    } catch (err) {
      teachersLoadedRef.current = true;
      setTeachersLoaded(true);
    }
  }, []);

  const reloadAll = useCallback(async () => {
    if (!user?.id) return;
    const prof = (await loadMyProfile(user)) || profileRef.current;
    const tasks = [loadScheduleData(user.id), loadMembersData(prof), loadBugsData()];
    if (teachersLoadedRef.current || tabRef.current === 'teachers') {
      tasks.push(loadTeachersData());
    }
    await Promise.all(tasks);
  }, [user, loadMyProfile, loadScheduleData, loadMembersData, loadBugsData, loadTeachersData]);

  const reloadAllRef = useRef(reloadAll);
  reloadAllRef.current = reloadAll;

  const handlePullRefresh = useCallback(async () => {
    if (!user?.id) return;
    await reloadAll();
    setPullRefreshSeq(s => s + 1);
  }, [user?.id, reloadAll]);

  // Network online/offline listeners
  useEffect(() => {
    const onOffline = () => setIsOffline(true);
    const onOnline = () => {
      setIsOffline(false);
      reloadAllRef.current?.();
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // Auth listener + background sync
  useEffect(() => {
    let active = true;
    const idleCleanups = [];

    const resetSessionState = (prevUid, clearCache = true) => {
      membersLoadedRef.current = false;
      bugsLoadedRef.current = false;
      teachersLoadedRef.current = false;
      if (clearCache && prevUid) {
        removeBootstrapCache(prevUid);
        try {
          if (localStorage.getItem(LAST_UID_KEY) === prevUid) {
            localStorage.removeItem(LAST_UID_KEY);
          }
        } catch (e) {}
      }
      try {
        localStorage.removeItem('diary_view_as_user');
      } catch (e) {}
      setViewAsUser(false);
      setProfile(null);
      setLessons([]);
      setScheduleLoaded(false);
      setAnnouncements([]);
      setCompletedIds(new Set());
      setHwRequests([]);
      setMembers([]);
      setUnconfirmedIds(new Set());
      setBugs([]);
      setBugComments({});
      setTeachers([]);
      setTeacherReviews([]);
      setTeachersLoaded(false);
      setTeachersMissingTable(false);
      setRequestsSheetOpen(false);
      setOnboardingOpen(false);
      setReminderPromptOpen(false);
      setEveningReminder({
        loaded: false,
        configured: false,
        enabled: false,
        remindTime: DEFAULT_REMIND_TIME,
        timezone: '',
        utcOffsetMin: 0
      });
      setLightboxState({ images: [], index: 0 });
      setRecoveryOpen(false);
    };

    withTimeout(supabase.auth.getSession(), 8000)
      .then(async ({ data: { session }, error }) => {
        if (!active) return;
        if (error && isNetworkFetchError(error) && boot?.user?.id) {
          setIsOffline(true);
          setAuthReady(true);
          return;
        }
        const u = session?.user || null;
        if (!u) {
          if ((navigator.onLine === false || error) && boot?.user?.id) {
            setIsOffline(true);
            setAuthReady(true);
            return;
          }
          const prevUid = activeUserIdRef.current;
          activeUserIdRef.current = null;
          bootstrappedUserIdRef.current = null;
          setUser(null);
          if (prevUid) resetSessionState(prevUid, true);
          setAuthReady(true);
          return;
        }

        try {
          localStorage.setItem(LAST_UID_KEY, u.id);
        } catch (e) {}

        activeUserIdRef.current = u.id;
        bootstrappedUserIdRef.current = u.id;
        setUser(u);

        const alreadyBootstrapped = boot?.user?.id === u.id;
        let cached = alreadyBootstrapped ? boot?.cached || null : null;
        if (!alreadyBootstrapped) {
          cached = readBootstrapCache(u.id);
          if (cached) {
            if (cached.profile) setProfile(cached.profile);
            if (Array.isArray(cached.lessons)) {
              setLessons(cached.lessons);
              if (cached.lessons.length > 0) {
                setScheduleLoaded(true);
                if (!dayPickedExplicitRef.current) {
                  setSelectedDay(getSmartDefaultDay(cached.lessons, computeLessonTimes(bellConfigRef.current)));
                }
              }
            }
            if (Array.isArray(cached.announcements)) setAnnouncements(cached.announcements);
            if (Array.isArray(cached.completedIds)) setCompletedIds(new Set(cached.completedIds));
            if (Array.isArray(cached.hwRequests)) setHwRequests(cached.hwRequests);
            if (Array.isArray(cached.members)) setMembers(cached.members);
            if (Array.isArray(cached.bugs)) setBugs(cached.bugs);
            if (cached.bugComments && typeof cached.bugComments === 'object') setBugComments(cached.bugComments);
            setAuthReady(true);
          }
        }

        const [prof] = await Promise.all([loadMyProfile(u), loadScheduleData(u.id)]);
        if (!active) return;
        if (!alreadyBootstrapped && !cached) setAuthReady(true);

        const resolvedProf = prof || cached?.profile || null;
        const curTab = tabRef.current;

        if (curTab === 'members' || curTab === 'admin') {
          loadMembersData(resolvedProf);
        } else {
          idleCleanups.push(
            scheduleIdleTask(() => {
              if (active && !membersLoadedRef.current) loadMembersData(profileRef.current || resolvedProf);
            }, 1500)
          );
        }

        if (curTab === 'admin' || curTab === 'settings') {
          loadBugsData();
        } else {
          idleCleanups.push(
            scheduleIdleTask(() => {
              if (active && !bugsLoadedRef.current) loadBugsData();
            }, 1800)
          );
        }

        idleCleanups.push(
          scheduleIdleTask(() => {
            if (active) recordAppVisit(u.id);
          }, 2000)
        );
      })
      .catch(() => {
        if (!active) return;
        if (boot?.user?.id) {
          setIsOffline(true);
        }
        setAuthReady(true);
      });

    const { data: sub } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryOpen(true);
      }
      const nextUser = session?.user || null;
      const prevUid = activeUserIdRef.current;

      if (!nextUser) {
        if (event !== 'SIGNED_OUT' && navigator.onLine === false && prevUid) {
          setIsOffline(true);
          setAuthReady(true);
          return;
        }
        activeUserIdRef.current = null;
        bootstrappedUserIdRef.current = null;
        setUser(null);
        resetSessionState(prevUid, true);
        setAuthReady(true);
        return;
      }

      if (prevUid && prevUid !== nextUser.id) {
        resetSessionState(prevUid, false);
      }
      try {
        localStorage.setItem(LAST_UID_KEY, nextUser.id);
      } catch (e) {}
      activeUserIdRef.current = nextUser.id;
      setUser(nextUser);

      if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
        if (event === 'SIGNED_IN' && bootstrappedUserIdRef.current === nextUser.id) {
          setAuthReady(true);
          return;
        }
        bootstrappedUserIdRef.current = nextUser.id;
        const [prof] = await Promise.all([loadMyProfile(nextUser), loadScheduleData(nextUser.id)]);
        if (!active) return;
        setAuthReady(true);
        loadMembersData(prof);
        loadBugsData();
        recordAppVisit(nextUser.id);
      } else {
        setAuthReady(true);
      }
    });

    return () => {
      active = false;
      idleCleanups.forEach(cancel => cancel());
      sub.subscription.unsubscribe();
    };
  }, [loadMyProfile, loadScheduleData, loadMembersData, loadBugsData]);

  // Supabase Realtime subscriptions (deferred past initial render/API burst)
  useEffect(() => {
    if (!user?.id) return;
    let schedTimer = 0;
    let membersTimer = 0;
    let bugsTimer = 0;
    let teachersTimer = 0;
    let channel = null;

    const triggerSched = () => {
      if (document.visibilityState === 'hidden') return;
      clearTimeout(schedTimer);
      schedTimer = setTimeout(() => {
        loadScheduleData(user.id);
      }, 280);
    };

    const triggerMembers = () => {
      if (document.visibilityState === 'hidden') return;
      clearTimeout(membersTimer);
      membersTimer = setTimeout(() => {
        loadMembersData(profileRef.current);
      }, 350);
    };

    const triggerBugs = () => {
      if (document.visibilityState === 'hidden') return;
      clearTimeout(bugsTimer);
      bugsTimer = setTimeout(() => {
        loadBugsData();
      }, 280);
    };

    const triggerTeachers = () => {
      if (document.visibilityState === 'hidden') return;
      if (!teachersLoadedRef.current && tabRef.current !== 'teachers') return;
      clearTimeout(teachersTimer);
      teachersTimer = setTimeout(() => {
        loadTeachersData();
      }, 280);
    };

    const cancelIdle = scheduleIdleTask(() => {
      channel = supabase
        .channel(`diary-live-${user.id}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'lessons' }, triggerSched)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'announcements' }, triggerSched)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'homework_requests' }, triggerSched)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, triggerSched)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, triggerMembers)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bug_reports' }, triggerBugs)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bug_comments' }, triggerBugs)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'teachers' }, triggerTeachers)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'teacher_reviews' }, triggerTeachers)
        .subscribe();
    }, 1500);

    return () => {
      cancelIdle();
      clearTimeout(schedTimer);
      clearTimeout(membersTimer);
      clearTimeout(bugsTimer);
      clearTimeout(teachersTimer);
      if (channel) supabase.removeChannel(channel);
    };
  }, [user?.id, loadScheduleData, loadMembersData, loadBugsData, loadTeachersData]);

  // Show welcome onboarding on first launch after sign-in
  useEffect(() => {
    if (!user?.id) return;
    try {
      if (localStorage.getItem('diary_onboarding_done') !== '2') {
        setOnboardingOpen(true);
      }
    } catch (e) {}
  }, [user?.id]);

  // Load evening homework reminder settings for signed-in user
  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    loadEveningReminder(user.id).then(cfg => {
      if (!active) return;
      setEveningReminder(cfg);
    });
    return () => {
      active = false;
    };
  }, [user?.id]);

  // Ask existing users who have never configured evening reminders once
  useEffect(() => {
    if (!user?.id || !eveningReminder.loaded || eveningReminder.configured || onboardingOpen || recoveryOpen) {
      return undefined;
    }
    let onboardingDone = false;
    try {
      onboardingDone = localStorage.getItem('diary_onboarding_done') === '2';
    } catch (e) {}
    if (!onboardingDone) return undefined;
    const t = setTimeout(() => setReminderPromptOpen(true), 650);
    return () => clearTimeout(t);
  }, [user?.id, eveningReminder.loaded, eveningReminder.configured, onboardingOpen, recoveryOpen]);

  const handleSaveEveningReminder = useCallback(
    async patch => {
      if (!user?.id) return null;
      const saved = await saveEveningReminder(user.id, patch);
      setEveningReminder({ ...saved, loaded: true });
      return saved;
    },
    [user?.id]
  );

  // Sync push subscription status once when user session becomes active (deferred)
  useEffect(() => {
    if (!user?.id) {
      setPushState({ supported: true, permission: 'default', subscribed: false });
      return;
    }
    let active = true;
    const cancelIdle = scheduleIdleTask(() => {
      getPushStatus().then(st => {
        if (!active) return;
        setPushState(prev =>
          prev.supported === st.supported && prev.permission === st.permission && prev.subscribed === st.subscribed
            ? prev
            : st
        );
        if (st.supported && st.permission === 'granted' && st.subscribed) {
          subscribeDeviceToPush(user.id).catch(() => {});
        }
      });
    }, 2000);
    return () => {
      active = false;
      cancelIdle();
    };
  }, [user?.id]);

  // Refresh visits & data on resume
  useEffect(() => {
    if (!user?.id) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        recordAppVisit(user.id);
        loadScheduleData(user.id);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [user?.id, loadScheduleData]);

  const lessonTimes = useMemo(() => computeLessonTimes(bellConfig), [bellConfig]);
  const isSuperAdmin = effectiveProfile?.role === 'super_admin';
  const isRegularAdmin = effectiveProfile?.role === 'admin';

  // Sync PWA app icon badge with pending homework requests
  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    if (!user?.id || (!isSuperAdmin && !isRegularAdmin)) {
      navigator.clearAppBadge?.().catch?.(() => {});
      return;
    }
    const pendingCount = hwRequests.filter(r => r.status === 'pending').length;
    if (pendingCount > 0) {
      navigator.setAppBadge?.(pendingCount)?.catch?.(() => {});
    } else {
      navigator.clearAppBadge?.().catch?.(() => {});
    }
  }, [user?.id, isSuperAdmin, isRegularAdmin, hwRequests]);

  // Ensure users only access tabs permitted for their role
  const effectiveTab =
    tab === 'admin' && !isSuperAdmin
      ? 'schedule'
      : tab === 'requests' && !isRegularAdmin
        ? isSuperAdmin
          ? 'admin'
          : 'schedule'
        : tab;

  useEffect(() => {
    if (!user?.id || effectiveTab === tab) return;
    setTab(effectiveTab);
    try {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/${effectiveTab}`);
    } catch (e) {}
  }, [user?.id, tab, effectiveTab]);

  // Fetch non-schedule tab data immediately if user switches tabs before idle task runs
  useEffect(() => {
    if (!user?.id) return;
    if ((effectiveTab === 'members' || effectiveTab === 'admin' || effectiveTab === 'teachers') && !membersLoadedRef.current) {
      loadMembersData(profileRef.current);
    }
    if ((effectiveTab === 'admin' || effectiveTab === 'settings') && !bugsLoadedRef.current) {
      loadBugsData();
    }
    if (effectiveTab === 'teachers' && !teachersLoadedRef.current) {
      loadTeachersData();
    }
  }, [user?.id, effectiveTab, loadMembersData, loadBugsData, loadTeachersData]);

  const tabs = useMemo(() => {
    const list = [
      { id: 'schedule', label: 'Дневник', icon: CalendarDays },
      { id: 'teachers', label: 'Учителя', icon: GraduationCap },
      { id: 'members', label: 'Класс', icon: Users }
    ];
    const pendingRequests = hwRequests.filter(r => r.status === 'pending').length;
    if (isSuperAdmin) {
      const pendingBugs = bugs.filter(b => b.status === 'pending').length;
      list.push({ id: 'admin', label: 'Админ', icon: Shield, badge: pendingBugs + pendingRequests });
    } else if (isRegularAdmin) {
      list.push({ id: 'requests', label: 'Запросы', icon: Inbox, badge: pendingRequests });
    }
    list.push({ id: 'settings', label: 'Настройки', icon: Settings });
    return list;
  }, [isSuperAdmin, isRegularAdmin, bugs, hwRequests]);

  const activeTabIdx = Math.max(0, tabs.findIndex(t => t.id === effectiveTab));
  const myBugs = useMemo(() => bugs.filter(b => b.user_id === user?.id), [bugs, user?.id]);

  const handleSaveRecoveryPass = async () => {
    if (recoveryPass.length < 6) {
      showToast('Пароль должен быть не короче 6 символов');
      return;
    }
    setRecoverySaving(true);
    try {
      const { error } = await withTimeout(supabase.auth.updateUser({ password: recoveryPass }));
      if (error) showToast(translateAuthError(error.message));
      else {
        setRecoveryOpen(false);
        setRecoveryPass('');
        showToast('Пароль обновлён');
      }
    } catch (err) {
      showToast(translateAuthError(err?.message || String(err)));
    } finally {
      setRecoverySaving(false);
    }
  };

  if (!authReady) {
    return (
      <div className="auth-wrap">
        <div className="stack" style={{ alignItems: 'center', gap: 14 }}>
          <img src="./icon.png" alt="Diary" style={{ width: 64, height: 64, borderRadius: 16 }} />
          <div className="spinner" />
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="app-shell">
        {!user ? (
          <Suspense
            fallback={
              <div
                className="page-wrap"
                style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60dvh' }}
              >
                <div className="spinner" />
              </div>
            }
          >
            <AuthPage onShowToast={showToast} />
          </Suspense>
        ) : (
          <PullToRefresh
            onRefresh={handlePullRefresh}
            disabled={Boolean(lightboxState.images.length || onboardingOpen || recoveryOpen || requestsSheetOpen)}
          >
            {effectiveTab === 'schedule' && (
              <SchedulePage
                currentUser={user}
                currentProfile={effectiveProfile}
                selectedDay={selectedDay}
                onSelectDay={day => {
                  dayPickedExplicitRef.current = true;
                  setSelectedDay(day);
                }}
                onSetCompletedLocal={(lessonId, completed) =>
                  setCompletedIds(prev => {
                    const next = new Set(prev);
                    if (completed) next.add(lessonId);
                    else next.delete(lessonId);
                    writeBootstrapCache(user.id, { completedIds: [...next] });
                    return next;
                  })
                }
                lessons={lessons}
                scheduleLoaded={scheduleLoaded}
                announcements={announcements}
                completedIds={completedIds}
                lessonTimes={lessonTimes}
                members={members}
                hwRequests={hwRequests}
                requestsSheetOpen={requestsSheetOpen}
                onCloseRequestsSheet={() => setRequestsSheetOpen(false)}
                onReloadAll={reloadAll}
                onOpenLightbox={openLightbox}
                onShowToast={showToast}
                isOffline={isOffline}
                isSyncing={bgSyncing}
              />
            )}

            <Suspense
              fallback={
                <div
                  className="page-wrap"
                  style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60dvh' }}
                >
                  <div className="spinner" />
                </div>
              }
            >
              {effectiveTab === 'teachers' && (
                <TeachersPage
                  currentUser={user}
                  currentProfile={effectiveProfile}
                  members={members}
                  teachers={teachers}
                  teacherReviews={teacherReviews}
                  teachersLoaded={teachersLoaded}
                  teachersMissingTable={teachersMissingTable}
                  onReloadTeachers={loadTeachersData}
                  onShowToast={showToast}
                  isOffline={isOffline}
                  isSyncing={bgSyncing}
                />
              )}

              {effectiveTab === 'members' && (
                <MembersPage
                  currentUser={user}
                  currentProfile={effectiveProfile}
                  members={members}
                  unconfirmedIds={unconfirmedIds}
                  onReloadMembers={async () => {
                    await Promise.all([loadMembersData(profile), loadMyProfile(user)]);
                  }}
                  onShowToast={showToast}
                  onOpenLightbox={openLightbox}
                  isOffline={isOffline}
                  isSyncing={bgSyncing}
                  onRetrySync={reloadAll}
                />
              )}

              {effectiveTab === 'requests' && isRegularAdmin && (
                <RequestsPage
                  hwRequests={hwRequests}
                  members={members}
                  currentUser={user}
                  currentProfile={effectiveProfile}
                  onReloadAll={reloadAll}
                  onShowToast={showToast}
                  isOffline={isOffline}
                  isSyncing={bgSyncing}
                />
              )}

              {effectiveTab === 'admin' && isSuperAdmin && (
                <AdminPage
                  currentUser={user}
                  currentProfile={effectiveProfile}
                  members={members}
                  lessons={lessons}
                  hwRequests={hwRequests}
                  bugs={bugs}
                  bugComments={bugComments}
                  bellConfig={bellConfig}
                  navRequest={adminNavReq}
                  pullRefreshSeq={pullRefreshSeq}
                  onBellConfigSaved={cfg => setBellConfig(cfg)}
                  onUpdateBugStatusLocal={(bugId, status) =>
                    setBugs(prev => prev.map(b => (b.id === bugId ? { ...b, status } : b)))
                  }
                  onReloadBugs={loadBugsData}
                  onReloadAll={reloadAll}
                  onOpenLightbox={openLightbox}
                  onShowToast={showToast}
                  isOffline={isOffline}
                  isSyncing={bgSyncing}
                />
              )}

              {effectiveTab === 'settings' && (
                <SettingsPage
                  currentUser={user}
                  currentProfile={effectiveProfile}
                  canToggleAdminView={realIsAdmin}
                  viewAsUser={isViewingAsUser}
                  onToggleViewAsUser={handleToggleViewAsUser}
                  pushState={pushState}
                  onUpdatePushState={setPushState}
                  eveningReminder={eveningReminder}
                  onSaveEveningReminder={handleSaveEveningReminder}
                  themeMode={themeMode}
                  onChangeTheme={setThemeMode}
                  myBugs={myBugs}
                  bugComments={bugComments}
                  openMyBugsReq={settingsMyBugsReq}
                  onReloadProfile={async () => {
                    const prof = await loadMyProfile(user);
                    await loadMembersData(prof || profile);
                  }}
                  onReloadBugs={loadBugsData}
                  onOpenOnboarding={() => setOnboardingOpen(true)}
                  onShowToast={showToast}
                  onOpenLightbox={openLightbox}
                  isOffline={isOffline}
                  isSyncing={bgSyncing}
                  onRetrySync={reloadAll}
                />
              )}
            </Suspense>
          </PullToRefresh>
        )}
      </div>

      {/* Bottom Floating Tab Bar */}
      {user && (
        <nav className={`dock-wrap ${dockHidden ? 'dock-hidden' : ''}`} aria-label="Навигация">
          <div className="dock" style={{ '--tabs': tabs.length, '--active-idx': activeTabIdx }}>
            <div className="dock-pill" />
            {tabs.map(t => {
              const IconComp = t.icon;
              const active = t.id === effectiveTab;
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`dock-item ${active ? 'active' : ''}`}
                  onClick={() => navigateTab(t.id)}
                >
                  <IconComp size={21} strokeWidth={active ? 2.3 : 1.9} />
                  <span>{t.label}</span>
                  {t.badge > 0 && <span className="dock-badge">{t.badge > 99 ? '99+' : t.badge}</span>}
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* Password Recovery Sheet */}
      <BottomSheet
        open={recoveryOpen}
        onClose={() => setRecoveryOpen(false)}
        title="Новый пароль"
        rightExtra={
          <button type="button" className="sheet-save-btn" onClick={handleSaveRecoveryPass} disabled={recoverySaving}>
            {recoverySaving ? '...' : 'Сохранить'}
          </button>
        }
      >
        <div className="stack">
          <div className="field">
            <label>Введите новый пароль</label>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              placeholder="Минимум 6 символов"
              value={recoveryPass}
              onChange={e => setRecoveryPass(e.target.value)}
            />
          </div>
        </div>
      </BottomSheet>

      {Boolean(user && onboardingOpen) && (
        <Suspense fallback={null}>
          <OnboardingOverlay
            open={true}
            userId={user?.id}
            eveningReminder={eveningReminder}
            onSaveEveningReminder={handleSaveEveningReminder}
            onClose={() => {
              setOnboardingOpen(false);
              getPushStatus().then(setPushState);
            }}
            onShowToast={showToast}
          />
        </Suspense>
      )}
      {Boolean(user && reminderPromptOpen && !onboardingOpen) && (
        <Suspense fallback={null}>
          <EveningReminderPromptSheet
            open={true}
            userId={user?.id}
            initialTime={eveningReminder?.remindTime || DEFAULT_REMIND_TIME}
            onSave={handleSaveEveningReminder}
            onPushStateChange={setPushState}
            onShowToast={showToast}
            onClose={() => setReminderPromptOpen(false)}
          />
        </Suspense>
      )}
      <Toast message={toastMsg} />
      {lightboxState.images.length > 0 && (
        <Suspense fallback={null}>
          <Lightbox
            images={lightboxState.images}
            index={lightboxState.index}
            onChangeIndex={index => setLightboxState(prev => ({ ...prev, index }))}
            onClose={() => setLightboxState({ images: [], index: 0 })}
          />
        </Suspense>
      )}
    </>
  );
}
