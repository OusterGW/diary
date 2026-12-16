import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Inbox, Shield, Settings, Users } from 'lucide-react';
import BottomSheet from './components/BottomSheet';
import Toast from './components/Toast';
import {
  computeLessonTimes,
  getBellScheduleConfig,
  getSchoolWeekInfo,
  getSmartDefaultDay,
  normalizeBellSchedule,
  saveBellScheduleConfigLocal,
  supabase,
  translateAuthError,
  withTimeout
} from './lib/supabase';
import SchedulePage from './pages/SchedulePage';
import { logAppActivity, recordAppVisit } from './services/analytics';
import { ensureServiceWorker, getPushStatus, subscribeDeviceToPush } from './services/push';

const AdminPage = lazy(() => import('./pages/AdminPage'));
const AuthPage = lazy(() => import('./pages/AuthPage'));
const MembersPage = lazy(() => import('./pages/MembersPage'));
const RequestsPage = lazy(() => import('./pages/RequestsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const Lightbox = lazy(() => import('./components/Lightbox'));
const OnboardingOverlay = lazy(() => import('./components/OnboardingOverlay'));

const VALID_TABS = new Set(['schedule', 'members', 'requests', 'admin', 'settings']);

function getBootstrapCacheKey(userId) {
  return `diary_bootstrap_cache_v1_${userId}`;
}

function readBootstrapCache(userId) {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(getBootstrapCacheKey(userId));
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function writeBootstrapCache(userId, patch) {
  if (!userId || !patch) return;
  try {
    const prev = readBootstrapCache(userId) || {};
    localStorage.setItem(getBootstrapCacheKey(userId), JSON.stringify({ ...prev, ...patch }));
  } catch (e) {}
}

function readInitialTab() {
  try {
    const hash = window.location.hash.replace(/^#\/?/, '').trim();
    if (VALID_TABS.has(hash)) return hash;
    const params = new URLSearchParams(window.location.search);
    const page = params.get('page');
    if (page === 'members') return 'members';
    if (page === 'profile' || page === 'settings') return 'settings';
    if (page === 'bugs') return 'admin';
  } catch (e) {}
  return 'schedule';
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);

  const [tab, setTab] = useState(readInitialTab);
  const [selectedDay, setSelectedDay] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const d = Number(params.get('day'));
      if (d >= 1 && d <= 5) return d;
    } catch (e) {}
    return getSmartDefaultDay();
  });
  const dayPickedExplicitRef = useRef(false);

  const [themeMode, setThemeMode] = useState(() => {
    try {
      const saved = localStorage.getItem('diary_theme');
      return saved === 'light' || saved === 'dark' || saved === 'auto' ? saved : 'auto';
    } catch (e) {
      return 'auto';
    }
  });

  // App Data
  const [lessons, setLessons] = useState([]);
  const [scheduleLoaded, setScheduleLoaded] = useState(false);
  const [announcements, setAnnouncements] = useState([]);
  const [completedIds, setCompletedIds] = useState(new Set());
  const [bellConfig, setBellConfig] = useState(() => getBellScheduleConfig());
  const [members, setMembers] = useState([]);
  const [unconfirmedIds, setUnconfirmedIds] = useState(new Set());
  const [bugs, setBugs] = useState([]);
  const [bugComments, setBugComments] = useState({});
  const [hwRequests, setHwRequests] = useState([]);
  const [requestsSheetOpen, setRequestsSheetOpen] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('page') === 'requests';
    } catch (e) {
      return false;
    }
  });

  // Global UI overlays
  const [toastMsg, setToastMsg] = useState('');
  const toastTimerRef = useRef(null);
  const [lightboxState, setLightboxState] = useState({ images: [], index: 0 });
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryPass, setRecoveryPass] = useState('');
  const [recoverySaving, setRecoverySaving] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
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
      const isDark = themeMode === 'dark' || (themeMode === 'auto' && prefersDark);
      const bg = isDark ? '#000000' : '#f2f2f7';
      if (themeMode === 'light' || themeMode === 'dark') {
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
      setDockHidden(false);
      setTab(nextTab);
      try {
        window.location.hash = `#/${nextTab}`;
      } catch (e) {}
      if (user?.id && nextTab !== 'schedule') {
        logAppActivity(user.id, 'switch_page', nextTab);
      }
    },
    [user?.id]
  );

  // Auto-hide bottom dock on scroll down, show on scroll up
  useEffect(() => {
    if (!user) return;
    let lastY = window.scrollY || 0;
    let rafId = 0;

    const updateDock = () => {
      rafId = 0;
      const curY = window.scrollY || 0;
      const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const nearTop = curY <= 44;
      const nearBottom = maxY > 120 && maxY - curY < 48;

      if (nearTop || nearBottom) {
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

  // Register Service Worker & handle push click navigation
  useEffect(() => {
    ensureServiceWorker(data => {
      if (data?.day && Number(data.day) >= 1 && Number(data.day) <= 5) {
        dayPickedExplicitRef.current = true;
        setSelectedDay(Number(data.day));
      }
      if (data?.page === 'requests') {
        navigateTab('schedule');
        setRequestsSheetOpen(true);
      } else if (data?.page === 'bugs') {
        navigateTab(profile?.role === 'super_admin' ? 'admin' : 'settings');
      } else if (data?.page === 'members') {
        navigateTab('members');
      } else if (data?.page === 'hw') {
        navigateTab('schedule');
      }
    });
  }, [navigateTab, profile?.role]);

  const loadMyProfile = useCallback(async authUser => {
    if (!authUser?.id) return null;
    const { data, error } = await supabase.from('profiles').select('*').eq('id', authUser.id).maybeSingle();
    if (!error && data) {
      setProfile(data);
      writeBootstrapCache(authUser.id, { profile: data });
      return data;
    }
    const fallbackName = authUser.user_metadata?.full_name || authUser.email?.split('@')[0] || 'Ученик';
    const { data: created } = await supabase
      .from('profiles')
      .upsert({ id: authUser.id, email: authUser.email, full_name: fallbackName })
      .select('*')
      .maybeSingle();
    if (created) {
      setProfile(created);
      writeBootstrapCache(authUser.id, { profile: created });
    }
    return created || null;
  }, []);

  const loadScheduleData = useCallback(
    async userId => {
      if (!userId) return;
      try {
        const [lessRes, compRes, annRes, bellRes, reqRes] = await Promise.all([
          supabase.from('lessons').select('*').order('lesson_number', { ascending: true }).order('id', { ascending: true }),
          supabase.from('user_completions').select('*').eq('user_id', userId).eq('completed', true),
          supabase.from('announcements').select('*').order('created_at', { ascending: false }),
          supabase.from('app_settings').select('value').eq('key', 'bell_schedule').maybeSingle(),
          supabase.from('homework_requests').select('*').order('created_at', { ascending: false }).limit(60)
        ]);

        let nextBell = bellConfig;
        if (!bellRes.error && bellRes.data?.value) {
          nextBell = normalizeBellSchedule(bellRes.data.value);
          saveBellScheduleConfigLocal(nextBell);
          setBellConfig(nextBell);
        }
        const cachePatch = {};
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

          if (savedWeekKey && savedWeekKey !== weekKey) {
            if (activeRows.length > 0) {
              const { error: delErr } = await supabase.from('user_completions').delete().eq('user_id', userId);
              if (!delErr) activeRows = [];
              else synced = false;
            }
          } else {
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
      } finally {
        setScheduleLoaded(true);
      }
    },
    [bellConfig]
  );

  const loadMembersData = useCallback(async currentProf => {
    const { data, error } = await supabase.from('profiles').select('*').order('created_at', { ascending: true });
    if (!error && Array.isArray(data)) {
      setMembers(data);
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
  }, []);

  const loadBugsData = useCallback(async () => {
    const { data, error } = await supabase
      .from('bug_reports')
      .select('*, profiles(full_name, avatar_url)')
      .order('created_at', { ascending: false });
    if (error || !Array.isArray(data)) return;
    setBugs(data);
    if (data.length) {
      const { data: comments, error: cErr } = await supabase
        .from('bug_comments')
        .select('*, profiles(full_name, avatar_url, role)')
        .in('bug_id', data.map(b => b.id))
        .order('created_at', { ascending: true });
      if (!cErr && Array.isArray(comments)) {
        const grouped = {};
        for (const c of comments) {
          if (!grouped[c.bug_id]) grouped[c.bug_id] = [];
          grouped[c.bug_id].push(c);
        }
        setBugComments(grouped);
      }
    } else {
      setBugComments({});
    }
  }, []);

  const reloadAll = useCallback(async () => {
    if (!user?.id) return;
    const prof = (await loadMyProfile(user)) || profile;
    await Promise.all([loadScheduleData(user.id), loadMembersData(prof), loadBugsData()]);
  }, [user, profile, loadMyProfile, loadScheduleData, loadMembersData, loadBugsData]);

  // Auth listener
  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!active) return;
      const u = session?.user || null;
      setUser(u);
      if (u) {
        const cached = readBootstrapCache(u.id);
        if (cached) {
          if (cached.profile) setProfile(cached.profile);
          if (Array.isArray(cached.lessons)) {
            setLessons(cached.lessons);
            if (cached.lessons.length > 0) {
              setScheduleLoaded(true);
              if (!dayPickedExplicitRef.current) {
                setSelectedDay(getSmartDefaultDay(cached.lessons, computeLessonTimes(bellConfig)));
              }
            }
          }
          if (Array.isArray(cached.announcements)) setAnnouncements(cached.announcements);
          if (Array.isArray(cached.completedIds)) setCompletedIds(new Set(cached.completedIds));
          if (Array.isArray(cached.hwRequests)) setHwRequests(cached.hwRequests);
          setAuthReady(true);
        }

        const [prof] = await Promise.all([loadMyProfile(u), loadScheduleData(u.id)]);
        if (!active) return;
        if (!cached) setAuthReady(true);

        loadMembersData(prof || cached?.profile || null);
        loadBugsData();
        recordAppVisit(u.id);
        getPushStatus().then(st => {
          if (st.supported && st.permission === 'granted' && st.subscribed) {
            subscribeDeviceToPush(u.id).catch(() => {});
          }
        });
      } else if (active) {
        setAuthReady(true);
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryOpen(true);
      }
      const nextUser = session?.user || null;
      setUser(nextUser);
      if (nextUser && (event === 'SIGNED_IN' || event === 'USER_UPDATED')) {
        const [prof] = await Promise.all([loadMyProfile(nextUser), loadScheduleData(nextUser.id)]);
        if (!active) return;
        setAuthReady(true);
        loadMembersData(prof);
        loadBugsData();
        recordAppVisit(nextUser.id);
      } else if (!nextUser) {
        setProfile(null);
        setLessons([]);
        setScheduleLoaded(false);
        setAnnouncements([]);
        setMembers([]);
        setBugs([]);
        setAuthReady(true);
      } else {
        setAuthReady(true);
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  // Show welcome onboarding on first launch after sign-in
  useEffect(() => {
    if (!user?.id) return;
    try {
      if (localStorage.getItem('diary_onboarding_done') !== '1') {
        setOnboardingOpen(true);
      }
    } catch (e) {}
  }, [user?.id]);

  // Sync push subscription status once when user session becomes active
  useEffect(() => {
    if (!user?.id) {
      setPushState({ supported: true, permission: 'default', subscribed: false });
      return;
    }
    let active = true;
    getPushStatus().then(st => {
      if (!active) return;
      setPushState(prev =>
        prev.supported === st.supported && prev.permission === st.permission && prev.subscribed === st.subscribed
          ? prev
          : st
      );
    });
    return () => {
      active = false;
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
  const realIsAdmin = profile?.role === 'admin' || profile?.role === 'super_admin';
  const isViewingAsUser = realIsAdmin && viewAsUser;
  const effectiveProfile = useMemo(
    () => (isViewingAsUser && profile ? { ...profile, role: 'user' } : profile),
    [isViewingAsUser, profile]
  );
  const isSuperAdmin = effectiveProfile?.role === 'super_admin';
  const isRegularAdmin = effectiveProfile?.role === 'admin';

  // Ensure users only access tabs permitted for their role
  const effectiveTab =
    tab === 'admin' && !isSuperAdmin
      ? 'schedule'
      : tab === 'requests' && !isRegularAdmin
        ? isSuperAdmin
          ? 'admin'
          : 'schedule'
        : tab;

  const tabs = useMemo(() => {
    const list = [
      { id: 'schedule', label: 'Дневник', icon: CalendarDays },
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
              <div className="page" style={{ display: 'flex', justifyContent: 'center', paddingTop: 80 }}>
                <div className="spinner" />
              </div>
            }
          >
            <AuthPage onShowToast={showToast} />
          </Suspense>
        ) : (
          <>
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
              />
            )}

            <Suspense
              fallback={
                <div className="page" style={{ display: 'flex', justifyContent: 'center', paddingTop: 80 }}>
                  <div className="spinner" />
                </div>
              }
            >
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
                onBellConfigSaved={cfg => setBellConfig(cfg)}
                onUpdateBugStatusLocal={(bugId, status) =>
                  setBugs(prev => prev.map(b => (b.id === bugId ? { ...b, status } : b)))
                }
                onReloadBugs={loadBugsData}
                onReloadAll={reloadAll}
                onOpenLightbox={openLightbox}
                onShowToast={showToast}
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
                themeMode={themeMode}
                onChangeTheme={setThemeMode}
                myBugs={myBugs}
                bugComments={bugComments}
                onReloadProfile={async () => {
                  const prof = await loadMyProfile(user);
                  await loadMembersData(prof || profile);
                }}
                onReloadBugs={loadBugsData}
                onOpenOnboarding={() => setOnboardingOpen(true)}
                onShowToast={showToast}
                onOpenLightbox={openLightbox}
              />
            )}
            </Suspense>
          </>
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
      </BottomSheet>

      {Boolean(user && onboardingOpen) && (
        <Suspense fallback={null}>
          <OnboardingOverlay
            open={true}
            userId={user?.id}
            onClose={() => {
              setOnboardingOpen(false);
              getPushStatus().then(setPushState);
            }}
            onShowToast={showToast}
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
