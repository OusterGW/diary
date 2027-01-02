import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  BarChart3,
  Bug,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Film,
  Inbox,
  LogIn,
  Megaphone,
  MessageCircle,
  MousePointerClick,
  Pencil,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
  Users
} from 'lucide-react';
import Avatar from '../components/Avatar';
import BottomSheet from '../components/BottomSheet';
import HwRequestsList from '../components/HwRequestsList';
import IosSwitch from '../components/IosSwitch';
import PageHeader from '../components/PageHeader';
import { triggerHaptic } from '../lib/haptics';
import {
  computeLessonTimes,
  getBellScheduleConfig,
  normalizeBellSchedule,
  removeStorageUrls,
  safeFullName,
  saveBellScheduleConfigLocal,
  supabase,
  withTimeout
} from '../lib/supabase';
import {
  sendBroadcastUpdatePush,
  triggerBugCommentPush,
  triggerBugStatusPush,
  triggerProcessScheduledBroadcasts
} from '../services/push';
import '../styles/admin.css';

let statsCache = {
  userId: null,
  visits: [],
  activityLogs: [],
  exactVisitsCount: null,
  exactLogsCount: null,
  loaded: false
};

const PLATFORM_LABELS = {
  'ios-pwa': 'iPhone (PWA)',
  'ios-web': 'iPhone (Safari)',
  'android-pwa': 'Android (PWA)',
  'android-web': 'Android (Браузер)',
  desktop: 'ПК'
};

const ACTIVITY_LABELS = {
  enter: 'Зашёл в приложение',
  view_lesson: 'Открыл урок',
  toggle_done: 'Отметил ДЗ',
  save_lesson: 'Изменил расписание/ДЗ',
  delete_lesson: 'Удалил урок',
  save_announcement: 'Опубликовал объявление',
  hw_request: 'Запросил ДЗ',
  bug_report: 'Отправил отчёт',
  teacher_review: 'Оставил отзыв',
  switch_page: 'Открыл раздел'
};

const ACTIVITY_META = {
  enter: { icon: LogIn, tone: '' },
  view_lesson: { icon: Eye, tone: '' },
  toggle_done: { icon: CheckCircle2, tone: 'is-green' },
  save_lesson: { icon: Pencil, tone: 'is-orange' },
  delete_lesson: { icon: Trash2, tone: 'is-red' },
  save_announcement: { icon: Megaphone, tone: 'is-orange' },
  hw_request: { icon: Inbox, tone: 'is-orange' },
  bug_report: { icon: Bug, tone: 'is-red' },
  teacher_review: { icon: MessageCircle, tone: 'is-green' },
  switch_page: { icon: MousePointerClick, tone: '' }
};

const BUG_STATUS_OPTIONS = [
  { value: 'pending', label: 'Новое', badge: 'orange' },
  { value: 'in_progress', label: 'В работе', badge: 'blue' },
  { value: 'resolved', label: 'Исправлено', badge: 'green' },
  { value: 'cancelled', label: 'Отменено', badge: 'gray' }
];

const TIME_PATTERN = /^([01]?\d|2[0-3]):[0-5]\d$/;

function computeEndMinutes(cfg) {
  const norm = normalizeBellSchedule(cfg);
  const [hStr, mStr] = norm.firstStart.split(':');
  let cursor = Number(hStr) * 60 + Number(mStr);
  for (let i = 1; i <= norm.lessonCount; i++) {
    cursor += norm.lessonDuration;
    if (i < norm.lessonCount) {
      cursor += norm.breaks[i - 1] ?? 10;
    }
  }
  return cursor;
}

function formatLocalDateTimeInput(date) {
  const d = date instanceof Date ? date : new Date(date);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}`;
}

function getDefaultScheduledTimeInput() {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setSeconds(0, 0);
  const rem = d.getMinutes() % 5;
  if (rem !== 0) d.setMinutes(d.getMinutes() + (5 - rem));
  return formatLocalDateTimeInput(d);
}

function getTomorrowAtTimeInput(hour, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, minute, 0, 0);
  return formatLocalDateTimeInput(d);
}

export default function AdminPage({
  currentUser,
  currentProfile,
  members,
  lessons,
  hwRequests = [],
  bugs,
  bugComments,
  bellConfig,
  navRequest = null,
  pullRefreshSeq = 0,
  onBellConfigSaved,
  onUpdateBugStatusLocal,
  onReloadBugs,
  onReloadAll,
  onOpenLightbox,
  onShowToast,
  isOffline = false,
  isSyncing = false
}) {
  const isSuperAdmin = currentProfile?.role === 'super_admin';
  const pendingReqCount = useMemo(() => hwRequests.filter(r => r.status === 'pending').length, [hwRequests]);
  const openBugsCount = useMemo(
    () => bugs.filter(b => b.status === 'pending' || b.status === 'in_progress').length,
    [bugs]
  );

  const [activeTab, setActiveTab] = useState(isSuperAdmin ? 'stats' : 'bugs');

  const cacheMatchesUser = statsCache.loaded && statsCache.userId === currentUser?.id;

  // Stats state
  const [period, setPeriod] = useState('today'); // 'today' | 'week' | 'all'
  const [statsView, setStatsView] = useState('visits'); // 'visits' | 'logs'
  const [visits, setVisits] = useState(() => (cacheMatchesUser ? statsCache.visits : []));
  const [activityLogs, setActivityLogs] = useState(() => (cacheMatchesUser ? statsCache.activityLogs : []));
  const [exactCounts, setExactCounts] = useState(() => ({
    visits: cacheMatchesUser ? statsCache.exactVisitsCount : null,
    logs: cacheMatchesUser ? statsCache.exactLogsCount : null
  }));
  const [statsLoading, setStatsLoading] = useState(() => isSuperAdmin && !cacheMatchesUser);
  const [statsRefreshing, setStatsRefreshing] = useState(false);
  const [statsError, setStatsError] = useState('');
  const [selectedLogUserId, setSelectedLogUserId] = useState('all');
  const [showAllLogs, setShowAllLogs] = useState(false);
  const [hideSelf, setHideSelf] = useState(false);
  const [statsVersion, setStatsVersion] = useState(0);
  const [journalQuery, setJournalQuery] = useState({
    key: '',
    logs: [],
    exactCount: null,
    loading: false,
    error: ''
  });
  const journalReqIdRef = useRef(0);
  const [confirmClearLogsOpen, setConfirmClearLogsOpen] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);

  // Bell editor state
  const initialBells = normalizeBellSchedule(bellConfig || getBellScheduleConfig());
  const [bellDraft, setBellDraft] = useState(initialBells);
  const [lessonDurInput, setLessonDurInput] = useState(() => String(initialBells.lessonDuration));
  const [lessonCountInput, setLessonCountInput] = useState(() => String(initialBells.lessonCount));
  const [breakInputs, setBreakInputs] = useState(() => initialBells.breaks.map(b => String(b)));
  const [bellDirty, setBellDirty] = useState(false);
  const bellDirtyRef = useRef(false);
  const [savingBells, setSavingBells] = useState(false);

  // Bugs detail & comment inputs
  const [bugFilter, setBugFilter] = useState('open'); // 'open' | 'in_progress' | 'resolved' | 'all'
  const [selectedBugId, setSelectedBugId] = useState(null);
  const [commentInputs, setCommentInputs] = useState({});
  const [sendingComment, setSendingComment] = useState(false);
  const [updatingBugId, setUpdatingBugId] = useState(null);
  const [confirmDeleteBug, setConfirmDeleteBug] = useState(null);
  const [deletingBug, setDeletingBug] = useState(false);

  // Broadcast updates state
  const [broadcastMode, setBroadcastMode] = useState('now'); // 'now' | 'schedule'
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastDesc, setBroadcastDesc] = useState('');
  const [broadcastIncludeSelf, setBroadcastIncludeSelf] = useState(true);
  const [broadcastScheduledAt, setBroadcastScheduledAt] = useState(() => getDefaultScheduledTimeInput());
  const [broadcastConfirmOpen, setBroadcastConfirmOpen] = useState(false);
  const [broadcastSending, setBroadcastSending] = useState(false);
  const [broadcastResult, setBroadcastResult] = useState(null);
  const [scheduledBroadcasts, setScheduledBroadcasts] = useState([]);
  const [scheduledLoading, setScheduledLoading] = useState(false);
  const [scheduledMissingTable, setScheduledMissingTable] = useState(false);
  const [scheduledBusyId, setScheduledBusyId] = useState(null);

  // Safety refs against stale async updates, duplicate nav/refresh triggers, and double-submits
  const mountedRef = useRef(true);
  const statsReqIdRef = useRef(0);
  const lastNavRef = useRef({ req: null, superAdmin: isSuperAdmin });
  const prevPullSeqRef = useRef(pullRefreshSeq);
  const clearingLogsRef = useRef(false);
  const bellsSavingRef = useRef(false);
  const updatingBugRef = useRef(false);
  const deletingBugRef = useRef(false);
  const sendingCommentRef = useRef(false);
  const broadcastSendingRef = useRef(false);
  const scheduledAutoTriggeredRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isSuperAdmin && activeTab !== 'bugs') {
      setActiveTab('bugs');
    }
  }, [isSuperAdmin, activeTab]);

  useEffect(() => {
    if (!navRequest) return;
    if (lastNavRef.current.req === navRequest && lastNavRef.current.superAdmin === isSuperAdmin) {
      return;
    }
    lastNavRef.current = { req: navRequest, superAdmin: isSuperAdmin };

    if (navRequest.tab && ['stats', 'requests', 'bugs', 'bells', 'broadcast'].includes(navRequest.tab)) {
      if (isSuperAdmin || navRequest.tab === 'bugs') {
        setActiveTab(navRequest.tab);
      }
    } else if (navRequest.bugId) {
      setActiveTab('bugs');
    }
    if (navRequest.bugId) {
      setSelectedBugId(navRequest.bugId);
    }
  }, [navRequest, isSuperAdmin]);

  useEffect(() => {
    if (currentUser?.id && statsCache.userId && statsCache.userId !== currentUser.id) {
      statsCache = {
        userId: null,
        visits: [],
        activityLogs: [],
        exactVisitsCount: null,
        exactLogsCount: null,
        loaded: false
      };
      setVisits([]);
      setActivityLogs([]);
      setExactCounts({ visits: null, logs: null });
      setStatsError('');
      setJournalQuery({ key: '', logs: [], exactCount: null, loading: false, error: '' });
    }
  }, [currentUser?.id]);

  useEffect(() => {
    if (!bellConfig || bellDirtyRef.current) return;
    const norm = normalizeBellSchedule(bellConfig);
    setBellDraft(prev => (JSON.stringify(prev) === JSON.stringify(norm) ? prev : norm));
    setLessonDurInput(String(norm.lessonDuration));
    setLessonCountInput(String(norm.lessonCount));
    setBreakInputs(norm.breaks.map(b => String(b)));
  }, [bellConfig]);

  useEffect(() => {
    if (selectedBugId && !bugs.some(b => b.id === selectedBugId)) {
      setSelectedBugId(null);
    }
  }, [bugs, selectedBugId]);

  const loadStats = useCallback(async () => {
    if (!isSuperAdmin || !currentUser?.id) return;
    const reqId = ++statsReqIdRef.current;
    const hasCache = statsCache.loaded && statsCache.userId === currentUser.id;
    setStatsError('');
    if (!hasCache) setStatsLoading(true);
    else setStatsRefreshing(true);

    try {
      const [visitsRes, logsRes, vCountRes, lCountRes] = await withTimeout(
        Promise.all([
          supabase
            .from('app_visits')
            .select('id, user_id, visited_at, platform')
            .order('visited_at', { ascending: false })
            .limit(2000),
          supabase
            .from('app_activity_logs')
            .select('id, user_id, action, details, created_at')
            .order('created_at', { ascending: false })
            .limit(1000),
          supabase.from('app_visits').select('id', { count: 'exact', head: true }),
          supabase.from('app_activity_logs').select('id', { count: 'exact', head: true })
        ]),
        9000
      );

      if (!mountedRef.current || reqId !== statsReqIdRef.current) return;

      const nextVisits =
        !visitsRes.error && Array.isArray(visitsRes.data)
          ? visitsRes.data
          : hasCache
            ? statsCache.visits
            : [];
      const nextLogs =
        !logsRes.error && Array.isArray(logsRes.data)
          ? logsRes.data
          : hasCache
            ? statsCache.activityLogs
            : [];
      const nextExactV =
        !vCountRes.error && typeof vCountRes.count === 'number'
          ? vCountRes.count
          : hasCache
            ? statsCache.exactVisitsCount
            : null;
      const nextExactL =
        !lCountRes.error && typeof lCountRes.count === 'number'
          ? lCountRes.count
          : hasCache
            ? statsCache.exactLogsCount
            : null;

      if (!visitsRes.error && Array.isArray(visitsRes.data)) setVisits(nextVisits);
      if (!logsRes.error && Array.isArray(logsRes.data)) setActivityLogs(nextLogs);
      setExactCounts({ visits: nextExactV, logs: nextExactL });

      if (!visitsRes.error || !logsRes.error) {
        statsCache = {
          userId: currentUser.id,
          visits: nextVisits,
          activityLogs: nextLogs,
          exactVisitsCount: nextExactV,
          exactLogsCount: nextExactL,
          loaded: true
        };
        setStatsVersion(v => v + 1);
      }

      if (visitsRes.error && logsRes.error) {
        setStatsError(visitsRes.error.message || logsRes.error.message || 'Не удалось загрузить статистику');
      } else if (visitsRes.error || logsRes.error) {
        setStatsError('Часть данных статистики не удалось обновить');
      }
    } catch (err) {
      if (!mountedRef.current || reqId !== statsReqIdRef.current) return;
      const msg = isOffline ? 'Нет подключения к интернету' : err?.message || 'Не удалось загрузить статистику';
      setStatsError(msg);
    } finally {
      if (mountedRef.current && reqId === statsReqIdRef.current) {
        setStatsLoading(false);
        setStatsRefreshing(false);
      }
    }
  }, [isSuperAdmin, currentUser?.id, isOffline]);

  const loadScheduledBroadcasts = useCallback(async ({ allowAutoProcess = true } = {}) => {
    if (!isSuperAdmin || !currentUser?.id) return;
    setScheduledLoading(true);
    try {
      const { data, error } = await withTimeout(
        supabase
          .from('scheduled_broadcasts')
          .select('*')
          .order('scheduled_at', { ascending: false })
          .limit(20),
        8000
      );
      if (!mountedRef.current) return;
      if (error) {
        const msg = String(error.message || '').toLowerCase();
        if (error.code === '42P01' || error.code === 'PGRST205' || msg.includes('scheduled_broadcasts')) {
          setScheduledMissingTable(true);
          setScheduledBroadcasts([]);
        }
        return;
      }
      setScheduledMissingTable(false);
      const rows = Array.isArray(data) ? data : [];
      setScheduledBroadcasts(rows);

      if (allowAutoProcess && !scheduledAutoTriggeredRef.current && !isOffline) {
        const nowMs = Date.now();
        const hasDue = rows.some(
          item => item.status === 'pending' && new Date(item.scheduled_at).getTime() <= nowMs
        );
        if (hasDue) {
          scheduledAutoTriggeredRef.current = true;
          const res = await triggerProcessScheduledBroadcasts().catch(() => null);
          if (mountedRef.current && res?.ok && res.processed > 0) {
            await loadScheduledBroadcasts({ allowAutoProcess: false });
          }
        }
      }
    } catch (err) {
      // ignore transient errors
    } finally {
      if (mountedRef.current) setScheduledLoading(false);
    }
  }, [isSuperAdmin, currentUser?.id, isOffline]);

  useEffect(() => {
    if (isSuperAdmin && activeTab === 'stats') {
      loadStats();
    } else if (isSuperAdmin && activeTab === 'broadcast') {
      scheduledAutoTriggeredRef.current = false;
      loadScheduledBroadcasts();
    }
  }, [isSuperAdmin, activeTab, loadStats, loadScheduledBroadcasts]);

  useEffect(() => {
    if (pullRefreshSeq > prevPullSeqRef.current) {
      prevPullSeqRef.current = pullRefreshSeq;
      if (isSuperAdmin && activeTab === 'stats') {
        loadStats();
      } else if (isSuperAdmin && activeTab === 'broadcast') {
        scheduledAutoTriggeredRef.current = false;
        loadScheduledBroadcasts();
      }
    } else {
      prevPullSeqRef.current = pullRefreshSeq;
    }
  }, [pullRefreshSeq, isSuperAdmin, activeTab, loadStats, loadScheduledBroadcasts]);

  const journalFilterKey = `${period}|${selectedLogUserId}|${hideSelf ? '1' : '0'}`;
  const usesServerJournal = selectedLogUserId !== 'all' || hideSelf || period !== 'today';

  useEffect(() => {
    if (!isSuperAdmin || activeTab !== 'stats' || statsView !== 'logs' || !usesServerJournal || !currentUser?.id) {
      return;
    }
    const reqId = ++journalReqIdRef.current;
    const key = journalFilterKey;
    setJournalQuery(prev => ({
      ...prev,
      key,
      loading: true,
      error: ''
    }));

    let cancelled = false;
    (async () => {
      try {
        const now = new Date();
        const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const startWeek = new Date(startToday.getTime() - 6 * 86400000);

        let query = supabase
          .from('app_activity_logs')
          .select('id, user_id, action, details, created_at', { count: 'exact' })
          .order('created_at', { ascending: false })
          .limit(300);

        if (selectedLogUserId !== 'all') {
          query = query.eq('user_id', selectedLogUserId);
        } else if (hideSelf) {
          query = query.neq('user_id', currentUser.id);
        }

        if (period === 'today') {
          query = query.gte('created_at', startToday.toISOString());
        } else if (period === 'week') {
          query = query.gte('created_at', startWeek.toISOString());
        }

        const res = await withTimeout(query, 9000);
        if (cancelled || !mountedRef.current || reqId !== journalReqIdRef.current) return;

        if (res.error || !Array.isArray(res.data)) {
          setJournalQuery(prev =>
            prev.key === key ? { ...prev, loading: false, error: res.error?.message || 'Ошибка загрузки журнала' } : prev
          );
          return;
        }

        setJournalQuery({
          key,
          logs: res.data,
          exactCount: typeof res.count === 'number' ? res.count : res.data.length,
          loading: false,
          error: ''
        });
      } catch (err) {
        if (cancelled || !mountedRef.current || reqId !== journalReqIdRef.current) return;
        setJournalQuery(prev =>
          prev.key === key ? { ...prev, loading: false, error: err?.message || 'Ошибка загрузки журнала' } : prev
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isSuperAdmin, activeTab, statsView, usesServerJournal, journalFilterKey, period, selectedLogUserId, hideSelf, currentUser?.id, statsVersion]);

  const toggleHideSelf = () => {
    triggerHaptic('light');
    setShowAllLogs(false);
    setHideSelf(prev => {
      const next = !prev;
      if (next && selectedLogUserId === currentUser?.id) {
        setSelectedLogUserId('all');
      }
      return next;
    });
  };

  const handleClearStats = async () => {
    if (!isSuperAdmin || clearingLogsRef.current) return;
    if (isOffline) {
      onShowToast('Нет подключения к интернету');
      return;
    }
    clearingLogsRef.current = true;
    setClearingLogs(true);
    try {
      const hadVisits = visits.length > 0 || (exactCounts.visits ?? 0) > 0;
      const hadLogs = activityLogs.length > 0 || (exactCounts.logs ?? 0) > 0;
      const [visitsRes, logsRes] = await Promise.all([
        supabase.from('app_visits').delete().gte('id', 0).select('id'),
        supabase.from('app_activity_logs').delete().gte('id', 0).select('id')
      ]);
      let partialBlocked = false;
      let nextVisits = visits;
      let nextLogs = activityLogs;
      let nextExactV = exactCounts.visits;
      let nextExactL = exactCounts.logs;

      if (!visitsRes.error) {
        if (hadVisits && (!Array.isArray(visitsRes.data) || !visitsRes.data.length)) {
          partialBlocked = true;
        } else {
          nextVisits = [];
          nextExactV = 0;
          setVisits([]);
        }
      }
      if (!logsRes.error) {
        if (hadLogs && (!Array.isArray(logsRes.data) || !logsRes.data.length)) {
          partialBlocked = true;
        } else {
          nextLogs = [];
          nextExactL = 0;
          setActivityLogs([]);
        }
      }
      setExactCounts({ visits: nextExactV, logs: nextExactL });
      statsCache = {
        userId: currentUser?.id || null,
        visits: nextVisits,
        activityLogs: nextLogs,
        exactVisitsCount: nextExactV,
        exactLogsCount: nextExactL,
        loaded: true
      };

      if (visitsRes.error || logsRes.error) {
        onShowToast('Ошибка: ' + (visitsRes.error?.message || logsRes.error?.message));
        return;
      }
      if (partialBlocked) {
        onShowToast('Нет прав на очистку статистики');
        return;
      }
      setStatsError('');
      setShowAllLogs(false);
      setJournalQuery({ key: '', logs: [], exactCount: null, loading: false, error: '' });
      setStatsVersion(v => v + 1);
      setConfirmClearLogsOpen(false);
      onShowToast('Вся статистика очищена');
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось очистить'));
    } finally {
      clearingLogsRef.current = false;
      if (mountedRef.current) setClearingLogs(false);
    }
  };

  const memberOptions = useMemo(() => {
    return [...members]
      .filter(m => !(hideSelf && currentUser?.id && m.id === currentUser.id))
      .sort((a, b) => safeFullName(a).localeCompare(safeFullName(b), 'ru'));
  }, [members, hideSelf, currentUser?.id]);

  const selectedBug = useMemo(() => bugs.find(b => b.id === selectedBugId) || null, [bugs, selectedBugId]);

  const statsSummary = useMemo(() => {
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startWeek = startToday - 6 * 86400000;

    const filteredVisits = visits.filter(v => {
      if (hideSelf && currentUser?.id && v.user_id === currentUser.id) return false;
      const ts = new Date(v.visited_at || 0).getTime();
      if (period === 'today') return ts >= startToday;
      if (period === 'week') return ts >= startWeek;
      return true;
    });

    const filteredLogs = activityLogs.filter(l => {
      if (hideSelf && currentUser?.id && l.user_id === currentUser.id) return false;
      const ts = new Date(l.created_at || 0).getTime();
      if (period === 'today') return ts >= startToday;
      if (period === 'week') return ts >= startWeek;
      return true;
    });

    const filteredUserLogs =
      selectedLogUserId === 'all' ? filteredLogs : filteredLogs.filter(l => l.user_id === selectedLogUserId);

    const byUser = new Map();
    for (const v of filteredVisits) {
      if (!v.user_id) continue;
      const cur = byUser.get(v.user_id) || { count: 0, lastAt: null, platform: '' };
      cur.count += 1;
      if (!cur.lastAt || new Date(v.visited_at) > new Date(cur.lastAt)) {
        cur.lastAt = v.visited_at;
        cur.platform = v.platform || '';
      }
      byUser.set(v.user_id, cur);
    }

    const membersMap = new Map(members.map(m => [m.id, m]));
    const userRows = Array.from(byUser.entries())
      .map(([userId, stat]) => ({
        userId,
        profile: membersMap.get(userId) || { id: userId, full_name: 'Пользователь' },
        ...stat
      }))
      .sort((a, b) => b.count - a.count || new Date(b.lastAt) - new Date(a.lastAt));

    const totalVisitsDisplay =
      period === 'all' && !hideSelf
        ? Math.max(filteredVisits.length, exactCounts.visits ?? 0)
        : filteredVisits.length;
    const totalActionsDisplay =
      period === 'all' && !hideSelf
        ? Math.max(filteredLogs.length, exactCounts.logs ?? 0)
        : filteredLogs.length;

    return {
      totalVisits: totalVisitsDisplay,
      activeUsers: userRows.length,
      totalActions: totalActionsDisplay,
      filteredActionsCount: filteredUserLogs.length,
      userRows,
      recentLogs: filteredUserLogs.slice(0, 200),
      membersMap
    };
  }, [visits, activityLogs, exactCounts, members, period, selectedLogUserId, hideSelf, currentUser?.id]);

  const previewBellTimes = useMemo(() => computeLessonTimes(bellDraft), [bellDraft]);
  const bellSpanSummary = useMemo(() => {
    const first = previewBellTimes[1]?.split(' - ')[0] || bellDraft.firstStart;
    const last = previewBellTimes[bellDraft.lessonCount]?.split(' - ')[1] || '';
    const endMin = computeEndMinutes(bellDraft);
    return {
      rangeLabel: last ? `${first} – ${last}` : first,
      overflowsMidnight: endMin >= 24 * 60
    };
  }, [previewBellTimes, bellDraft]);

  const markBellDirty = () => {
    bellDirtyRef.current = true;
    setBellDirty(true);
  };

  const handleResetBells = () => {
    const base = normalizeBellSchedule(bellConfig || getBellScheduleConfig());
    bellDirtyRef.current = false;
    setBellDirty(false);
    setBellDraft(base);
    setLessonDurInput(String(base.lessonDuration));
    setLessonCountInput(String(base.lessonCount));
    setBreakInputs(base.breaks.map(b => String(b)));
    triggerHaptic('light');
  };

  const handleSaveBells = async () => {
    if (!isSuperAdmin || bellsSavingRef.current) return;
    if (isOffline) {
      onShowToast('Нет подключения к интернету');
      return;
    }
    if (!TIME_PATTERN.test(String(bellDraft.firstStart || '').trim())) {
      onShowToast('Укажите корректное время начала 1 урока');
      return;
    }

    const rawDur =
      lessonDurInput !== '' && Number.isFinite(Number(lessonDurInput))
        ? Number(lessonDurInput)
        : bellDraft.lessonDuration;
    const rawCnt =
      lessonCountInput !== '' && Number.isFinite(Number(lessonCountInput))
        ? Number(lessonCountInput)
        : bellDraft.lessonCount;
    const resolvedBreaks = bellDraft.breaks.map((b, idx) => {
      const raw = breakInputs[idx];
      const n = Number(raw);
      return raw !== undefined && raw !== '' && Number.isFinite(n) ? n : b;
    });

    const normalized = normalizeBellSchedule({
      ...bellDraft,
      lessonDuration: rawDur,
      lessonCount: rawCnt,
      breaks: resolvedBreaks
    });

    if (computeEndMinutes(normalized) >= 24 * 60) {
      onShowToast('Последний урок заканчивается после полуночи — уменьшите длительность');
      return;
    }

    bellsSavingRef.current = true;
    setSavingBells(true);
    const nextTimes = computeLessonTimes(normalized);
    try {
      const { error } = await supabase.from('app_settings').upsert({
        key: 'bell_schedule',
        value: normalized,
        updated_at: new Date().toISOString(),
        updated_by: currentUser?.id || null
      });
      if (error) throw error;

      saveBellScheduleConfigLocal(normalized);

      const lessonUpdates = lessons
        .filter(l => nextTimes[l.lesson_number] && l.lesson_time !== nextTimes[l.lesson_number])
        .map(l => supabase.from('lessons').update({ lesson_time: nextTimes[l.lesson_number] }).eq('id', l.id));
      const baseUpdates = Object.entries(nextTimes).map(([num, time]) =>
        supabase.from('base_lessons').update({ lesson_time: time }).eq('lesson_number', Number(num))
      );
      const updateResults = await Promise.allSettled([...lessonUpdates, ...baseUpdates]);
      const hadPartialFail = updateResults.some(r => r.status === 'rejected' || r.value?.error);

      bellDirtyRef.current = false;
      setBellDirty(false);
      setBellDraft(normalized);
      setLessonDurInput(String(normalized.lessonDuration));
      setLessonCountInput(String(normalized.lessonCount));
      setBreakInputs(normalized.breaks.map(b => String(b)));
      onBellConfigSaved(normalized);
      await onReloadAll();
      triggerHaptic('success');
      onShowToast(hadPartialFail ? 'Звонки сохранены, но часть уроков не обновилась' : 'Расписание звонков обновлено');
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось сохранить'));
    } finally {
      bellsSavingRef.current = false;
      if (mountedRef.current) setSavingBells(false);
    }
  };

  const handleBugStatus = async (bugId, status) => {
    const current = bugs.find(b => b.id === bugId);
    if (!current || current.status === status || updatingBugRef.current) return;
    if (isOffline) {
      onShowToast('Нет подключения к интернету');
      return;
    }
    updatingBugRef.current = true;
    setUpdatingBugId(bugId);
    onUpdateBugStatusLocal?.(bugId, status);
    try {
      const { data, error } = await supabase
        .from('bug_reports')
        .update({ status })
        .eq('id', bugId)
        .select('id, status');
      if (error) {
        onUpdateBugStatusLocal?.(bugId, current.status);
        onShowToast('Ошибка: ' + error.message);
        return;
      }
      if (!Array.isArray(data) || !data.length) {
        onUpdateBugStatusLocal?.(bugId, current.status);
        onShowToast('Нет прав на изменение статуса');
        return;
      }
      triggerHaptic('light');
      triggerBugStatusPush(bugId);
      const lbl = BUG_STATUS_OPTIONS.find(o => o.value === status)?.label || status;
      onShowToast(`Статус: ${lbl}`);
      await onReloadBugs();
    } catch (err) {
      onUpdateBugStatusLocal?.(bugId, current.status);
      onShowToast('Ошибка: ' + (err?.message || 'не удалось обновить'));
    } finally {
      updatingBugRef.current = false;
      if (mountedRef.current) setUpdatingBugId(null);
    }
  };

  const handleDeleteBug = async bug => {
    if (!bug?.id || deletingBugRef.current) return;
    if (isOffline) {
      onShowToast('Нет подключения к интернету');
      return;
    }
    deletingBugRef.current = true;
    setDeletingBug(true);
    try {
      const { data, error } = await supabase.from('bug_reports').delete().eq('id', bug.id).select('id');
      if (error) {
        onShowToast('Ошибка: ' + error.message);
        return;
      }
      if (!Array.isArray(data) || !data.length) {
        onShowToast('Нет прав на удаление отчёта');
        return;
      }
      const mediaUrls = (Array.isArray(bug.media_urls) ? bug.media_urls : [])
        .map(m => (typeof m === 'string' ? m : m?.url))
        .filter(Boolean);
      if (mediaUrls.length) removeStorageUrls('bug-media', mediaUrls);
      setConfirmDeleteBug(null);
      if (selectedBugId === bug.id) setSelectedBugId(null);
      onShowToast('Отчёт удалён');
      await onReloadBugs();
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось удалить'));
    } finally {
      deletingBugRef.current = false;
      if (mountedRef.current) setDeletingBug(false);
    }
  };

  const handleSendComment = async bugId => {
    const body = (commentInputs[bugId] || '').trim();
    if (!body || sendingCommentRef.current || !currentUser?.id) return;
    if (isOffline) {
      onShowToast('Нет подключения к интернету');
      return;
    }
    sendingCommentRef.current = true;
    setSendingComment(true);
    try {
      const { data: inserted, error } = await supabase
        .from('bug_comments')
        .insert([{ bug_id: bugId, user_id: currentUser.id, body }])
        .select('id')
        .single();
      if (error) {
        onShowToast('Ошибка: ' + error.message);
        return;
      }
      triggerHaptic('light');
      if (inserted?.id) triggerBugCommentPush(bugId, inserted.id);
      setCommentInputs(prev => ({ ...prev, [bugId]: '' }));
      await onReloadBugs();
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось отправить'));
    } finally {
      sendingCommentRef.current = false;
      if (mountedRef.current) setSendingComment(false);
    }
  };

  const handleSendBroadcast = async () => {
    const title = broadcastTitle.trim();
    const description = broadcastDesc.trim();
    if (!title || !description || broadcastSendingRef.current) return;
    if (isOffline) {
      onShowToast('Нет подключения к интернету');
      return;
    }
    broadcastSendingRef.current = true;
    setBroadcastSending(true);
    try {
      const res = await sendBroadcastUpdatePush({
        title,
        description,
        includeSelf: broadcastIncludeSelf
      });
      if (!mountedRef.current) return;
      if (!res?.ok) {
        onShowToast('Ошибка: ' + (res?.error || 'не удалось отправить уведомление'));
        return;
      }
      triggerHaptic('light');
      setBroadcastConfirmOpen(false);
      setBroadcastResult({
        sent: Number(res.sent || 0),
        total: Number(res.total || 0),
        recipients: Number(res.recipients || 0),
        failed: Number(res.failed || 0),
        title
      });
      if (Number(res.total || 0) === 0) {
        onShowToast('Нет подключённых устройств для рассылки');
      } else {
        onShowToast(`Отправлено: ${res.sent} из ${res.total} устр.`);
        setBroadcastTitle('');
        setBroadcastDesc('');
      }
    } catch (err) {
      if (mountedRef.current) {
        onShowToast('Ошибка: ' + (err?.message || 'не удалось отправить'));
      }
    } finally {
      broadcastSendingRef.current = false;
      if (mountedRef.current) setBroadcastSending(false);
    }
  };

  const handleScheduleBroadcast = async () => {
    const title = broadcastTitle.trim();
    const description = broadcastDesc.trim();
    if (!title || !description || broadcastSendingRef.current || !currentUser?.id) return;
    if (isOffline) {
      onShowToast('Нет подключения к интернету');
      return;
    }
    const targetDate = new Date(broadcastScheduledAt);
    if (Number.isNaN(targetDate.getTime()) || targetDate.getTime() <= Date.now() + 30000) {
      onShowToast('Выберите время в будущем (минимум на 1 минуту вперёд)');
      return;
    }
    broadcastSendingRef.current = true;
    setBroadcastSending(true);
    try {
      const { error } = await supabase.from('scheduled_broadcasts').insert([
        {
          created_by: currentUser.id,
          title,
          description,
          include_self: broadcastIncludeSelf,
          scheduled_at: targetDate.toISOString(),
          status: 'pending'
        }
      ]);
      if (error) {
        const msg = String(error.message || '').toLowerCase();
        if (error.code === '42P01' || error.code === 'PGRST205' || msg.includes('scheduled_broadcasts')) {
          setScheduledMissingTable(true);
          onShowToast('Сначала выполните sql/scheduled_broadcasts.sql в Supabase');
        } else {
          onShowToast('Ошибка: ' + error.message);
        }
        return;
      }
      triggerHaptic('light');
      setBroadcastTitle('');
      setBroadcastDesc('');
      setBroadcastScheduledAt(getDefaultScheduledTimeInput());
      onShowToast(
        `Запланировано на ${targetDate.toLocaleString('ru-RU', {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit'
        })}`
      );
      await loadScheduledBroadcasts({ allowAutoProcess: false });
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось запланировать'));
    } finally {
      broadcastSendingRef.current = false;
      if (mountedRef.current) setBroadcastSending(false);
    }
  };

  const handleSendScheduledNow = async item => {
    if (!item?.id || scheduledBusyId) return;
    if (isOffline) {
      onShowToast('Нет подключения к интернету');
      return;
    }
    setScheduledBusyId(item.id);
    try {
      const { error } = await supabase
        .from('scheduled_broadcasts')
        .update({ scheduled_at: new Date().toISOString() })
        .eq('id', item.id)
        .eq('status', 'pending');
      if (error) {
        onShowToast('Ошибка: ' + error.message);
        return;
      }
      const res = await triggerProcessScheduledBroadcasts();
      if (!res?.ok) {
        onShowToast('Ошибка: ' + (res?.error || 'не удалось отправить'));
      } else {
        triggerHaptic('light');
        onShowToast(`Отправлено: ${res.sent || 0} устр.`);
      }
      await loadScheduledBroadcasts({ allowAutoProcess: false });
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось отправить'));
    } finally {
      if (mountedRef.current) setScheduledBusyId(null);
    }
  };

  const handleCancelScheduled = async item => {
    if (!item?.id || scheduledBusyId) return;
    setScheduledBusyId(item.id);
    try {
      const { error } = await supabase
        .from('scheduled_broadcasts')
        .update({ status: 'cancelled' })
        .eq('id', item.id);
      if (error) {
        onShowToast('Ошибка: ' + error.message);
        return;
      }
      triggerHaptic('light');
      onShowToast('Рассылка отменена');
      await loadScheduledBroadcasts({ allowAutoProcess: false });
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось отменить'));
    } finally {
      if (mountedRef.current) setScheduledBusyId(null);
    }
  };

  const handleDeleteScheduled = async item => {
    if (!item?.id || scheduledBusyId) return;
    setScheduledBusyId(item.id);
    try {
      const { error } = await supabase.from('scheduled_broadcasts').delete().eq('id', item.id);
      if (error) {
        onShowToast('Ошибка: ' + error.message);
        return;
      }
      triggerHaptic('light');
      setScheduledBroadcasts(prev => prev.filter(x => x.id !== item.id));
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось удалить'));
    } finally {
      if (mountedRef.current) setScheduledBusyId(null);
    }
  };

  const bugCounts = useMemo(() => {
    let open = 0;
    let inProgress = 0;
    let resolved = 0;
    for (const b of bugs) {
      if (b.status === 'pending') open += 1;
      else if (b.status === 'in_progress') {
        open += 1;
        inProgress += 1;
      } else if (b.status === 'resolved' || b.status === 'cancelled') {
        resolved += 1;
      }
    }
    return { open, inProgress, resolved, all: bugs.length };
  }, [bugs]);

  const filteredBugs = useMemo(() => {
    if (bugFilter === 'open') return bugs.filter(b => b.status === 'pending' || b.status === 'in_progress');
    if (bugFilter === 'in_progress') return bugs.filter(b => b.status === 'in_progress');
    if (bugFilter === 'resolved') return bugs.filter(b => b.status === 'resolved' || b.status === 'cancelled');
    return bugs;
  }, [bugs, bugFilter]);

  const periodIdx = period === 'week' ? 1 : period === 'all' ? 2 : 0;
  const statsViewIdx = statsView === 'logs' ? 1 : 0;

  return (
    <div className="page-wrap">
      <PageHeader
        eyebrow="Управление"
        title="Админ-панель"
        isOffline={isOffline}
        isSyncing={isSyncing || statsRefreshing}
        onRetrySync={activeTab === 'stats' ? loadStats : onReloadAll}
      />

      {isSuperAdmin && (
        <div className="admin-nav-grid" role="tablist" aria-label="Разделы админ-панели">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'stats'}
            className={`admin-nav-card ${activeTab === 'stats' ? 'active' : ''}`}
            style={{ '--tile-tint': 'var(--accent)' }}
            onClick={() => {
              triggerHaptic('light');
              setActiveTab('stats');
            }}
          >
            <div className="admin-nav-top">
              <div className="admin-nav-icon">
                <BarChart3 size={17} />
              </div>
              {(statsCache.loaded || !statsLoading) && (
                <span className="admin-nav-pill">{statsSummary.totalVisits}</span>
              )}
            </div>
            <div className="admin-nav-text">
              <div className="admin-nav-title">Статистика</div>
              <div className="admin-nav-sub">
                {statsCache.loaded || !statsLoading
                  ? `${statsSummary.activeUsers} уч. · ${statsSummary.totalActions} действ.`
                  : 'Загрузка...'}
              </div>
            </div>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'requests'}
            className={`admin-nav-card ${activeTab === 'requests' ? 'active' : ''}`}
            style={{ '--tile-tint': 'var(--orange)' }}
            onClick={() => {
              triggerHaptic('light');
              setActiveTab('requests');
            }}
          >
            <div className="admin-nav-top">
              <div className="admin-nav-icon">
                <Inbox size={17} />
              </div>
              {pendingReqCount > 0 && <span className="admin-nav-pill">{pendingReqCount}</span>}
            </div>
            <div className="admin-nav-text">
              <div className="admin-nav-title">Запросы ДЗ</div>
              <div className="admin-nav-sub">
                {pendingReqCount > 0 ? `Ожидают: ${pendingReqCount}` : `Всего: ${hwRequests.length}`}
              </div>
            </div>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'bugs'}
            className={`admin-nav-card ${activeTab === 'bugs' ? 'active' : ''}`}
            style={{ '--tile-tint': 'var(--red)' }}
            onClick={() => {
              triggerHaptic('light');
              setActiveTab('bugs');
            }}
          >
            <div className="admin-nav-top">
              <div className="admin-nav-icon">
                <Bug size={17} />
              </div>
              {openBugsCount > 0 && <span className="admin-nav-pill">{openBugsCount}</span>}
            </div>
            <div className="admin-nav-text">
              <div className="admin-nav-title">Баги и идеи</div>
              <div className="admin-nav-sub">
                {openBugsCount > 0 ? `Открыто: ${openBugsCount}` : `Всего: ${bugs.length}`}
              </div>
            </div>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'bells'}
            className={`admin-nav-card ${activeTab === 'bells' ? 'active' : ''}`}
            style={{ '--tile-tint': 'var(--green)' }}
            onClick={() => {
              triggerHaptic('light');
              setActiveTab('bells');
            }}
          >
            <div className="admin-nav-top">
              <div className="admin-nav-icon">
                <Clock size={17} />
              </div>
              <span className="admin-nav-pill">{bellDraft.lessonCount} ур.</span>
            </div>
            <div className="admin-nav-text">
              <div className="admin-nav-title">Звонки</div>
              <div className="admin-nav-sub">
                {bellSpanSummary.rangeLabel} · {bellDraft.lessonDuration} мин
              </div>
            </div>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'broadcast'}
            className={`admin-nav-card admin-nav-card-wide ${activeTab === 'broadcast' ? 'active' : ''}`}
            style={{ '--tile-tint': '#af52de' }}
            onClick={() => {
              triggerHaptic('light');
              setActiveTab('broadcast');
            }}
          >
            <div className="admin-nav-top">
              <div className="admin-nav-icon">
                <Megaphone size={17} />
              </div>
            </div>
            <div className="admin-nav-text">
              <div className="admin-nav-title">Рассылка</div>
              <div className="admin-nav-sub">Push об обновлениях всем</div>
            </div>
          </button>
        </div>
      )}

      {/* STATS TAB */}
      {activeTab === 'stats' && isSuperAdmin && (
        <div className="stack fade-in-soft">
          <div className="segmented" style={{ '--cols': 3 }}>
            <div className="seg-slider" style={{ '--idx': periodIdx }} />
            <button type="button" className={`seg-btn ${period === 'today' ? 'active' : ''}`} onClick={() => { setShowAllLogs(false); setPeriod('today'); }}>
              Сегодня
            </button>
            <button type="button" className={`seg-btn ${period === 'week' ? 'active' : ''}`} onClick={() => { setShowAllLogs(false); setPeriod('week'); }}>
              7 дней
            </button>
            <button type="button" className={`seg-btn ${period === 'all' ? 'active' : ''}`} onClick={() => { setShowAllLogs(false); setPeriod('all'); }}>
              Всё время
            </button>
          </div>

          <div className="admin-toolbar-row">
            <button
              type="button"
              className={`admin-toggle-chip ${hideSelf ? 'active' : ''}`}
              aria-pressed={hideSelf}
              onClick={toggleHideSelf}
            >
              <EyeOff size={15} />
              <span>Не показывать себя</span>
            </button>
            {(visits.length > 0 || activityLogs.length > 0) && (
              <button
                type="button"
                className="btn sm danger-soft"
                onClick={() => setConfirmClearLogsOpen(true)}
              >
                <Trash2 size={14} />
                <span>Очистить</span>
              </button>
            )}
          </div>

          {statsError && (statsCache.loaded || visits.length > 0 || activityLogs.length > 0) && (
            <div className="admin-inline-alert" role="status">
              <div className="admin-inline-alert-left">
                <AlertCircle size={15} style={{ flexShrink: 0 }} />
                <span>{statsError}</span>
              </div>
              <button type="button" className="btn sm soft" onClick={loadStats} disabled={statsRefreshing}>
                <RefreshCw size={13} className={statsRefreshing ? 'spin-icon' : ''} />
                <span>Повторить</span>
              </button>
            </div>
          )}

          {statsLoading && !statsCache.loaded ? (
            <div className="stack fade-in-soft">
              <div className="admin-kpi-grid">
                <div className="skeleton-block" style={{ height: 90 }} />
                <div className="skeleton-block" style={{ height: 90 }} />
                <div className="skeleton-block" style={{ height: 90 }} />
              </div>
              <div className="skeleton-block" style={{ height: 40, borderRadius: 14 }} />
              <div className="skeleton-block" style={{ height: 210 }} />
            </div>
          ) : statsError && !statsCache.loaded && visits.length === 0 && activityLogs.length === 0 ? (
            <div className="admin-status-card fade-in-soft">
              <div className="admin-status-icon error">
                <AlertCircle size={22} />
              </div>
              <div className="admin-status-title">Не удалось загрузить аналитику</div>
              <div className="admin-status-sub">{statsError}</div>
              <button type="button" className="btn sm" onClick={loadStats} disabled={statsRefreshing}>
                <RefreshCw size={14} className={statsRefreshing ? 'spin-icon' : ''} />
                <span>Повторить</span>
              </button>
            </div>
          ) : (
            <div className="stack fade-in-soft">
              <div className="admin-kpi-grid">
                <div className="admin-kpi-card" style={{ '--kpi-tint': 'var(--accent)' }}>
                  <div className="admin-kpi-top">
                    <div className="admin-kpi-icon">
                      <Users size={14} />
                    </div>
                  </div>
                  <div className="admin-kpi-value">{statsSummary.activeUsers}</div>
                  <div className="admin-kpi-label">Участников</div>
                </div>
                <div className="admin-kpi-card" style={{ '--kpi-tint': 'var(--green)' }}>
                  <div className="admin-kpi-top">
                    <div className="admin-kpi-icon">
                      <LogIn size={14} />
                    </div>
                  </div>
                  <div className="admin-kpi-value">{statsSummary.totalVisits}</div>
                  <div className="admin-kpi-label">Заходов</div>
                </div>
                <div className="admin-kpi-card" style={{ '--kpi-tint': 'var(--orange)' }}>
                  <div className="admin-kpi-top">
                    <div className="admin-kpi-icon">
                      <Activity size={14} />
                    </div>
                  </div>
                  <div className="admin-kpi-value">{statsSummary.totalActions}</div>
                  <div className="admin-kpi-label">Действий</div>
                </div>
              </div>

              <div className="segmented" style={{ '--cols': 2 }}>
                <div className="seg-slider" style={{ '--idx': statsViewIdx }} />
                <button
                  type="button"
                  className={`seg-btn ${statsView === 'visits' ? 'active' : ''}`}
                  onClick={() => setStatsView('visits')}
                >
                  Заходы ({statsSummary.activeUsers})
                </button>
                <button
                  type="button"
                  className={`seg-btn ${statsView === 'logs' ? 'active' : ''}`}
                  onClick={() => setStatsView('logs')}
                >
                  Журнал ({statsSummary.totalActions})
                </button>
              </div>

              {statsView === 'visits' ? (
                statsSummary.userRows.length === 0 ? (
                  <div className="admin-status-card">
                    <div className="admin-status-icon">
                      <Users size={22} />
                    </div>
                    <div className="admin-status-title">Нет заходов</div>
                    <div className="admin-status-sub">За выбранный период записей о посещениях не найдено</div>
                  </div>
                ) : (
                  <div className="ios-group" style={{ marginBottom: 0 }}>
                    {statsSummary.userRows.map(row => (
                      <div key={row.userId} className="ios-row">
                        <div className="ios-row-left">
                          <Avatar profile={row.profile} size={38} />
                          <div className="ios-row-text">
                            <div className="ios-row-title">{safeFullName(row.profile)}</div>
                            <div className="ios-row-sub">
                              {PLATFORM_LABELS[row.platform] || 'Веб'} ·{' '}
                              {new Date(row.lastAt).toLocaleString('ru-RU', {
                                day: 'numeric',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit'
                              })}
                            </div>
                          </div>
                        </div>
                        <span className="badge blue" style={{ fontVariantNumeric: 'tabular-nums' }}>
                          {row.count}
                        </span>
                      </div>
                    ))}
                  </div>
                )
              ) : (() => {
                const serverJournalReady =
                  usesServerJournal && journalQuery.key === journalFilterKey && !journalQuery.loading && !journalQuery.error;
                const serverJournalLoading =
                  usesServerJournal && (journalQuery.key !== journalFilterKey || journalQuery.loading);
                const displayedLogs = serverJournalReady ? journalQuery.logs : statsSummary.recentLogs;
                const displayedLogsCount = serverJournalReady
                  ? (journalQuery.exactCount ?? journalQuery.logs.length)
                  : statsSummary.filteredActionsCount;

                return (
                <>
                  <div className="admin-logs-toolbar">
                    <div className="ios-section-label" style={{ paddingBottom: 0 }}>
                      Действий ({serverJournalLoading ? '...' : displayedLogsCount})
                    </div>
                    <select
                      className="select admin-user-select"
                      value={selectedLogUserId}
                      onChange={e => {
                        setShowAllLogs(false);
                        setSelectedLogUserId(e.target.value);
                      }}
                      aria-label="Фильтр по участнику"
                    >
                      <option value="all">Все участники</option>
                      {memberOptions.map(m => (
                        <option key={m.id} value={m.id}>
                          {safeFullName(m)}
                        </option>
                      ))}
                    </select>
                  </div>

                  {serverJournalLoading ? (
                    <div className="admin-status-card">
                      <span className="spinner" />
                      <div className="admin-status-sub">Загрузка журнала действий...</div>
                    </div>
                  ) : displayedLogs.length === 0 ? (
                    <div className="admin-status-card">
                      <div className="admin-status-icon">
                        <Activity size={22} />
                      </div>
                      <div className="admin-status-title">Журнал пуст</div>
                      <div className="admin-status-sub">
                        {statsSummary.totalActions === 0
                          ? 'За выбранный период действий нет'
                          : 'У выбранного участника нет действий за этот период'}
                      </div>
                    </div>
                  ) : (
                    <div className="ios-group" style={{ marginBottom: 0 }}>
                      {(showAllLogs ? displayedLogs : displayedLogs.slice(0, 15)).map(log => {
                        const prof = statsSummary.membersMap.get(log.user_id) || {
                          id: log.user_id,
                          full_name: 'Участник'
                        };
                        const meta = ACTIVITY_META[log.action] || { icon: Activity, tone: '' };
                        const ActionIcon = meta.icon;
                        const timeLabel = new Date(log.created_at).toLocaleString('ru-RU', {
                          ...(period !== 'today' ? { day: 'numeric', month: 'short' } : {}),
                          hour: '2-digit',
                          minute: '2-digit'
                        });

                        return (
                          <div key={log.id} className="admin-log-row">
                            <div className="admin-log-avatar-wrap">
                              <Avatar profile={prof} size={32} />
                              <span className={`admin-log-action-badge ${meta.tone}`} aria-hidden="true">
                                <ActionIcon size={10} strokeWidth={2.4} />
                              </span>
                            </div>
                            <div className="admin-log-body">
                              <div className="admin-log-head">
                                <div className="admin-log-title">
                                  {safeFullName(prof)}{' '}
                                  <span className="admin-log-action-muted">
                                    · {ACTIVITY_LABELS[log.action] || log.action}
                                  </span>
                                </div>
                                <span className="admin-log-time">{timeLabel}</span>
                              </div>
                              {log.details && <div className="admin-log-details">{log.details}</div>}
                            </div>
                          </div>
                        );
                      })}
                      {displayedLogs.length > 15 && (
                        <button
                          type="button"
                          className="admin-log-more-btn"
                          onClick={() => setShowAllLogs(v => !v)}
                        >
                          {showAllLogs ? 'Свернуть' : `Показать все (${displayedLogs.length})`}
                        </button>
                      )}
                    </div>
                  )}
                </>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* REQUESTS TAB */}
      {activeTab === 'requests' && isSuperAdmin && (
        <div className="stack fade-in-soft">
          <HwRequestsList
            hwRequests={hwRequests}
            members={members}
            currentUser={currentUser}
            isAdmin={true}
            onReloadAll={onReloadAll}
            onShowToast={onShowToast}
          />
        </div>
      )}

      {/* BROADCAST TAB */}
      {activeTab === 'broadcast' && isSuperAdmin && (
        <div className="stack fade-in-soft">
          <div className="admin-broadcast-card">
            <div className="admin-broadcast-head">
              <div className="admin-broadcast-title">Уведомление об обновлении</div>
              <div className="admin-broadcast-sub">
                Придёт push-уведомлением на все подключённые устройства пользователей
              </div>
            </div>

            <div className="stack" style={{ gap: 12 }}>
              <div className="segmented" style={{ '--cols': 2 }}>
                <div className="seg-slider" style={{ '--idx': broadcastMode === 'schedule' ? 1 : 0 }} />
                <button
                  type="button"
                  className={`seg-btn ${broadcastMode === 'now' ? 'active' : ''}`}
                  onClick={() => setBroadcastMode('now')}
                  disabled={broadcastSending}
                >
                  Сейчас
                </button>
                <button
                  type="button"
                  className={`seg-btn ${broadcastMode === 'schedule' ? 'active' : ''}`}
                  onClick={() => setBroadcastMode('schedule')}
                  disabled={broadcastSending}
                >
                  Отложить
                </button>
              </div>

              <div className="field">
                <div className="admin-broadcast-field-meta">
                  <label htmlFor="admin-broadcast-title">Заголовок</label>
                  <span>{broadcastTitle.length}/120</span>
                </div>
                <input
                  id="admin-broadcast-title"
                  className="input"
                  type="text"
                  maxLength={120}
                  placeholder="Например: Новое в Diary — ИИ-помощник"
                  value={broadcastTitle}
                  onChange={e => setBroadcastTitle(e.target.value)}
                  disabled={broadcastSending}
                />
              </div>

              <div className="field">
                <div className="admin-broadcast-field-meta">
                  <label htmlFor="admin-broadcast-desc">Описание</label>
                  <span>{broadcastDesc.length}/500</span>
                </div>
                <textarea
                  id="admin-broadcast-desc"
                  className="input"
                  rows={4}
                  maxLength={500}
                  placeholder="Коротко расскажите, что появилось или изменилось..."
                  value={broadcastDesc}
                  onChange={e => setBroadcastDesc(e.target.value)}
                  disabled={broadcastSending}
                  style={{ resize: 'vertical', minHeight: 96 }}
                />
              </div>

              <div
                className={`admin-collapse ${broadcastTitle.trim() || broadcastDesc.trim() ? 'is-open' : ''}`}
                aria-hidden={!(broadcastTitle.trim() || broadcastDesc.trim())}
              >
                <div className="admin-collapse-inner">
                  <div className="admin-broadcast-preview" aria-label="Предпросмотр уведомления">
                    <img src="./icon.png" alt="" className="admin-broadcast-preview-icon" />
                    <div className="admin-broadcast-preview-content">
                      <div className="admin-broadcast-preview-top">
                        <span>Diary</span>
                        <span>сейчас</span>
                      </div>
                      <div className="admin-broadcast-preview-title">
                        {broadcastTitle.trim() || 'Заголовок уведомления'}
                      </div>
                      <div className="admin-broadcast-preview-body">
                        {broadcastDesc.trim() || 'Текст описания...'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div
                className={`admin-collapse ${broadcastMode === 'schedule' ? 'is-open' : ''}`}
                aria-hidden={broadcastMode !== 'schedule'}
              >
                <div className="admin-collapse-inner">
                  <div className="stack" style={{ gap: 8 }}>
                    <div className="admin-schedule-presets">
                      <button
                        type="button"
                        className="admin-schedule-preset-btn"
                        onClick={() => setBroadcastScheduledAt(getDefaultScheduledTimeInput())}
                        disabled={broadcastSending}
                        tabIndex={broadcastMode === 'schedule' ? undefined : -1}
                      >
                        +1 час
                      </button>
                      <button
                        type="button"
                        className="admin-schedule-preset-btn"
                        onClick={() => setBroadcastScheduledAt(getTomorrowAtTimeInput(9, 0))}
                        disabled={broadcastSending}
                        tabIndex={broadcastMode === 'schedule' ? undefined : -1}
                      >
                        Завтра 09:00
                      </button>
                      <button
                        type="button"
                        className="admin-schedule-preset-btn"
                        onClick={() => setBroadcastScheduledAt(getTomorrowAtTimeInput(18, 0))}
                        disabled={broadcastSending}
                        tabIndex={broadcastMode === 'schedule' ? undefined : -1}
                      >
                        Завтра 18:00
                      </button>
                    </div>

                    <div className="field">
                      <label htmlFor="admin-broadcast-schedule-at">Дата и время отправки</label>
                      <input
                        id="admin-broadcast-schedule-at"
                        className="input"
                        type="datetime-local"
                        min={formatLocalDateTimeInput(new Date())}
                        value={broadcastScheduledAt}
                        onChange={e => setBroadcastScheduledAt(e.target.value)}
                        disabled={broadcastSending}
                        tabIndex={broadcastMode === 'schedule' ? undefined : -1}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="admin-broadcast-toggle-row">
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>
                    Отправить и на мои устройства
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                    Чтобы сразу проверить, как выглядит уведомление
                  </div>
                </div>
                <IosSwitch
                  checked={broadcastIncludeSelf}
                  onChange={setBroadcastIncludeSelf}
                  disabled={broadcastSending}
                  label="Отправить и на мои устройства"
                />
              </div>

              {broadcastMode === 'now' ? (
                <button
                  type="button"
                  className="btn"
                  disabled={broadcastSending || !broadcastTitle.trim() || !broadcastDesc.trim()}
                  onClick={() => setBroadcastConfirmOpen(true)}
                >
                  <Send size={16} />
                  <span>{broadcastSending ? 'Отправка...' : 'Отправить всем'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  disabled={broadcastSending || !broadcastTitle.trim() || !broadcastDesc.trim() || !broadcastScheduledAt}
                  onClick={handleScheduleBroadcast}
                >
                  <Clock size={16} />
                  <span>{broadcastSending ? 'Сохранение...' : 'Запланировать'}</span>
                </button>
              )}
            </div>
          </div>

          {broadcastResult && (
            <div className="admin-broadcast-result" role="status">
              <div className="admin-broadcast-result-title">
                Последняя рассылка: «{broadcastResult.title}»
              </div>
              <div className="admin-broadcast-result-sub">
                Доставлено на {broadcastResult.sent} из {broadcastResult.total} устройств ({broadcastResult.recipients} пол.)
                {broadcastResult.failed > 0 ? ` · Ошибок доставки: ${broadcastResult.failed}` : ''}
              </div>
            </div>
          )}

          <div className="stack" style={{ gap: 8 }}>
            <div className="admin-logs-toolbar">
              <div className="ios-section-label" style={{ paddingBottom: 0 }}>
                Отложенные и история
              </div>
              <button
                type="button"
                className="btn sm soft"
                onClick={() => {
                  scheduledAutoTriggeredRef.current = false;
                  loadScheduledBroadcasts();
                }}
                disabled={scheduledLoading}
              >
                <RefreshCw size={13} className={scheduledLoading ? 'spin-icon' : ''} />
                <span>Обновить</span>
              </button>
            </div>

            {scheduledMissingTable ? (
              <div className="admin-inline-alert" role="status">
                <div className="admin-inline-alert-left">
                  <AlertCircle size={15} style={{ flexShrink: 0 }} />
                  <span>Для отложенных уведомлений выполните sql/scheduled_broadcasts.sql в Supabase SQL Editor.</span>
                </div>
              </div>
            ) : scheduledLoading && scheduledBroadcasts.length === 0 ? (
              <div className="skeleton-block" style={{ height: 92 }} />
            ) : scheduledBroadcasts.length === 0 ? (
              <div className="admin-status-card" style={{ padding: '20px 16px' }}>
                <div className="admin-status-sub">Отложенных уведомлений пока нет</div>
              </div>
            ) : (
              <div className="admin-scheduled-list">
                {scheduledBroadcasts.map(item => {
                  const busy = scheduledBusyId === item.id;
                  const dtLabel = new Date(item.scheduled_at).toLocaleString('ru-RU', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit'
                  });
                  let statusLabel = 'Запланировано';
                  let statusTone = 'blue';
                  if (item.status === 'processing') {
                    statusLabel = 'Отправляется';
                    statusTone = 'orange';
                  } else if (item.status === 'sent') {
                    statusLabel = `Отправлено (${item.sent_count || 0}/${item.total_count || 0})`;
                    statusTone = 'green';
                  } else if (item.status === 'cancelled') {
                    statusLabel = 'Отменено';
                    statusTone = 'gray';
                  } else if (item.status === 'failed') {
                    statusLabel = 'Ошибка';
                    statusTone = 'red';
                  }

                  return (
                    <div key={item.id} className="admin-scheduled-card">
                      <div className="admin-scheduled-head">
                        <div className="admin-scheduled-time">
                          <Clock size={13} />
                          <span>{dtLabel}</span>
                        </div>
                        <span className={`badge ${statusTone}`}>{statusLabel}</span>
                      </div>
                      <div className="admin-scheduled-title">{item.title}</div>
                      <div className="admin-scheduled-desc">{item.description}</div>
                      {item.status === 'failed' && item.error_message && (
                        <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 4 }}>{item.error_message}</div>
                      )}
                      <div className="admin-scheduled-actions">
                        {item.status === 'pending' ? (
                          <>
                            <button
                              type="button"
                              className="btn sm accent-soft"
                              disabled={busy}
                              onClick={() => handleSendScheduledNow(item)}
                            >
                              <Send size={13} />
                              <span>{busy ? '...' : 'Отправить сейчас'}</span>
                            </button>
                            <button
                              type="button"
                              className="btn sm soft"
                              disabled={busy}
                              onClick={() => handleCancelScheduled(item)}
                            >
                              <span>Отменить</span>
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn sm danger-soft"
                            disabled={busy}
                            onClick={() => handleDeleteScheduled(item)}
                          >
                            <Trash2 size={13} />
                            <span>Удалить</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* BELL SCHEDULE TAB */}
      {activeTab === 'bells' && isSuperAdmin && (
        <div className="stack fade-in-soft">
          <div className="admin-bell-card">
            <div className="admin-bell-fields-grid">
              <div className="field admin-bell-field-full">
                <label htmlFor="admin-bell-first-start">Начало 1 урока</label>
                <input
                  id="admin-bell-first-start"
                  className="input"
                  type="time"
                  value={bellDraft.firstStart}
                  onChange={e => {
                    markBellDirty();
                    setBellDraft(prev => ({ ...prev, firstStart: e.target.value }));
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor="admin-bell-duration">Урок (мин)</label>
                <input
                  id="admin-bell-duration"
                  className="input"
                  type="number"
                  inputMode="numeric"
                  min={15}
                  max={90}
                  value={lessonDurInput}
                  onChange={e => {
                    markBellDirty();
                    const raw = e.target.value;
                    setLessonDurInput(raw);
                    const n = Number(raw);
                    if (raw !== '' && Number.isFinite(n) && n >= 15 && n <= 90) {
                      setBellDraft(prev => ({ ...prev, lessonDuration: Math.round(n) }));
                    }
                  }}
                  onBlur={() => {
                    const n = Number(lessonDurInput);
                    const clamped =
                      lessonDurInput !== '' && Number.isFinite(n)
                        ? Math.min(90, Math.max(15, Math.round(n)))
                        : bellDraft.lessonDuration;
                    setLessonDurInput(String(clamped));
                    setBellDraft(prev => ({ ...prev, lessonDuration: clamped }));
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor="admin-bell-count">Уроков</label>
                <input
                  id="admin-bell-count"
                  className="input"
                  type="number"
                  inputMode="numeric"
                  min={4}
                  max={12}
                  value={lessonCountInput}
                  onChange={e => {
                    markBellDirty();
                    const raw = e.target.value;
                    setLessonCountInput(raw);
                    const n = Number(raw);
                    if (raw !== '' && Number.isFinite(n) && n >= 4 && n <= 12) {
                      const nextNorm = normalizeBellSchedule({ ...bellDraft, lessonCount: Math.round(n) });
                      setBellDraft(nextNorm);
                      setBreakInputs(prev =>
                        nextNorm.breaks.map((b, i) => (prev[i] !== undefined ? prev[i] : String(b)))
                      );
                    }
                  }}
                  onBlur={() => {
                    const n = Number(lessonCountInput);
                    const clamped =
                      lessonCountInput !== '' && Number.isFinite(n)
                        ? Math.min(12, Math.max(4, Math.round(n)))
                        : bellDraft.lessonCount;
                    const nextNorm = normalizeBellSchedule({ ...bellDraft, lessonCount: clamped });
                    setLessonCountInput(String(clamped));
                    setBellDraft(nextNorm);
                    setBreakInputs(nextNorm.breaks.map(b => String(b)));
                  }}
                />
              </div>
            </div>
          </div>

          {bellSpanSummary.overflowsMidnight && (
            <div className="admin-bell-warning" role="alert">
              <AlertCircle size={16} style={{ flexShrink: 0 }} />
              <span>Учебный день выходит за 23:59 — уменьшите длительность уроков или перемен</span>
            </div>
          )}

          <div className="admin-bell-summary">
            <div className="admin-bell-span-pill">
              <Clock size={13} />
              <span>Учебный день: {bellSpanSummary.rangeLabel}</span>
            </div>
            <div className="admin-bell-actions">
              {bellDirty && (
                <button
                  type="button"
                  className="btn sm soft"
                  onClick={handleResetBells}
                  disabled={savingBells}
                >
                  <RotateCcw size={14} />
                  <span>Сбросить</span>
                </button>
              )}
              <button
                type="button"
                className="btn sm"
                onClick={handleSaveBells}
                disabled={savingBells || bellSpanSummary.overflowsMidnight}
              >
                {savingBells ? 'Сохранение...' : 'Сохранить'}
              </button>
            </div>
          </div>

          <div className="ios-group" style={{ marginBottom: 0 }}>
            {Array.from({ length: bellDraft.lessonCount }, (_, idx) => {
              const num = idx + 1;
              return (
                <div key={num} className="admin-bell-slot">
                  <div className="admin-bell-slot-left">
                    <div className="lesson-num" style={{ marginRight: 0 }}>
                      {num}
                    </div>
                    <div>
                      <div className="admin-bell-time">{previewBellTimes[num]}</div>
                      <div className="admin-bell-dur-sub">{bellDraft.lessonDuration} мин</div>
                    </div>
                  </div>
                  {num < bellDraft.lessonCount && (
                    <div className="admin-bell-break-ctrl">
                      <span className="admin-bell-break-label">перемена</span>
                      <input
                        className="input admin-bell-break-input"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={60}
                        aria-label={`Перемена после ${num} урока (мин)`}
                        value={breakInputs[idx] ?? String(bellDraft.breaks[idx] ?? 10)}
                        onChange={e => {
                          markBellDirty();
                          const raw = e.target.value;
                          setBreakInputs(prev => {
                            const next = [...prev];
                            next[idx] = raw;
                            return next;
                          });
                          const n = Number(raw);
                          if (raw !== '' && Number.isFinite(n)) {
                            const clamped = Math.max(0, Math.min(60, Math.round(n)));
                            setBellDraft(prev => {
                              const breaks = [...prev.breaks];
                              breaks[idx] = clamped;
                              return { ...prev, breaks };
                            });
                          }
                        }}
                        onBlur={() => {
                          const raw = breakInputs[idx];
                          const n = Number(raw);
                          const clamped =
                            raw !== '' && Number.isFinite(n)
                              ? Math.max(0, Math.min(60, Math.round(n)))
                              : (bellDraft.breaks[idx] ?? 10);
                          setBreakInputs(prev => {
                            const next = [...prev];
                            next[idx] = String(clamped);
                            return next;
                          });
                          setBellDraft(prev => {
                            const breaks = [...prev.breaks];
                            breaks[idx] = clamped;
                            return { ...prev, breaks };
                          });
                        }}
                      />
                      <span className="admin-bell-break-label">м</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* BUGS & FEEDBACK TAB */}
      {activeTab === 'bugs' && (
        <div className="stack fade-in-soft">
          <div className="admin-filter-pills" role="tablist" aria-label="Фильтр обращений">
            {[
              { id: 'open', label: 'Открытые', count: bugCounts.open },
              { id: 'in_progress', label: 'В работе', count: bugCounts.inProgress },
              { id: 'resolved', label: 'Решённые', count: bugCounts.resolved },
              { id: 'all', label: 'Все', count: bugCounts.all }
            ].map(f => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={bugFilter === f.id}
                className={`admin-filter-pill ${bugFilter === f.id ? 'active' : ''}`}
                onClick={() => {
                  triggerHaptic('light');
                  setBugFilter(f.id);
                }}
              >
                <span>{f.label}</span>
                <span className="admin-filter-count">{f.count}</span>
              </button>
            ))}
          </div>

          {filteredBugs.length === 0 ? (
            <div className="admin-status-card">
              <div className="admin-status-icon">
                <Bug size={22} />
              </div>
              <div className="admin-status-title">
                {bugs.length === 0 ? 'Обращений пока нет' : 'В этой категории пусто'}
              </div>
              <div className="admin-status-sub">
                {bugs.length === 0
                  ? 'Баг-репорты и предложения от учеников появятся здесь'
                  : 'Попробуйте выбрать другой статус фильтрации'}
              </div>
              {bugs.length > 0 && bugFilter !== 'all' && (
                <button type="button" className="btn sm soft" onClick={() => setBugFilter('all')}>
                  Показать все ({bugs.length})
                </button>
              )}
            </div>
          ) : (
            <div className="admin-bug-list">
              {filteredBugs.map(bug => {
                const comments = bugComments[bug.id] || [];
                const media = Array.isArray(bug.media_urls) ? bug.media_urls : [];
                const photoUrls = media.filter(m => m && m.type !== 'video' && m.url).map(m => m.url);
                const videoCount = media.filter(m => m && m.type === 'video' && m.url).length;
                const statusObj = BUG_STATUS_OPTIONS.find(s => s.value === bug.status) || {
                  label: bug.status === 'cancelled' ? 'Отменено' : 'Новое',
                  badge: 'gray'
                };

                return (
                  <article key={bug.id} className="admin-bug-card">
                    <button
                      type="button"
                      className="admin-bug-card-trigger"
                      onClick={() => setSelectedBugId(bug.id)}
                    >
                      <div className="admin-bug-card-head">
                        <div className="admin-bug-author">
                          <Avatar profile={bug.profiles} size={32} />
                          <div className="admin-bug-author-meta">
                            <div className="admin-bug-author-name">{safeFullName(bug.profiles)}</div>
                            <div className="admin-bug-date">
                              {new Date(bug.created_at).toLocaleString('ru-RU', {
                                day: 'numeric',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit'
                              })}
                            </div>
                          </div>
                        </div>
                        <span className={`badge ${statusObj.badge}`}>{statusObj.label}</span>
                      </div>

                      <div className="admin-bug-title">{bug.title}</div>
                      {bug.description && <div className="admin-bug-desc">{bug.description}</div>}
                    </button>

                    {(photoUrls.length > 0 || videoCount > 0) && (
                      <div className="admin-bug-thumbs">
                        {photoUrls.slice(0, 3).map((url, idx) => {
                          const extraCount = idx === 2 && photoUrls.length > 3 ? photoUrls.length - 3 : 0;
                          return (
                            <button
                              key={`${bug.id}-img-${idx}`}
                              type="button"
                              className="admin-bug-thumb-btn"
                              aria-label={`Открыть фото ${idx + 1}`}
                              onClick={e => {
                                e.stopPropagation();
                                onOpenLightbox(photoUrls, idx);
                              }}
                            >
                              <img src={url} alt="" loading="lazy" />
                              {extraCount > 0 && <span className="admin-bug-thumb-more">+{extraCount}</span>}
                            </button>
                          );
                        })}
                        {videoCount > 0 && (
                          <button
                            type="button"
                            className="admin-bug-video-pill"
                            onClick={() => setSelectedBugId(bug.id)}
                          >
                            <Film size={13} />
                            <span>Видео ({videoCount})</span>
                          </button>
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      className="admin-bug-card-foot"
                      onClick={() => setSelectedBugId(bug.id)}
                    >
                      <span className="admin-bug-comm-count">
                        <MessageCircle size={14} />
                        <span>
                          {comments.length > 0 ? `Комментариев: ${comments.length}` : 'Без комментариев'}
                        </span>
                      </span>
                      <ChevronRight size={17} color="var(--muted)" />
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Bug Detail & Comments Sheet */}
      <BottomSheet
        open={Boolean(selectedBug)}
        onClose={() => setSelectedBugId(null)}
        expandable
        title={selectedBug?.title || 'Обращение'}
        rightExtra={
          selectedBug ? (
            <button
              type="button"
              className="sheet-circle-btn danger"
              onClick={() => setConfirmDeleteBug(selectedBug)}
              aria-label="Удалить отчёт"
            >
              <Trash2 size={16} />
            </button>
          ) : null
        }
      >
        {selectedBug && (() => {
          const media = Array.isArray(selectedBug.media_urls) ? selectedBug.media_urls : [];
          const comments = bugComments[selectedBug.id] || [];
          const isBugClosed = selectedBug.status === 'resolved' || selectedBug.status === 'cancelled';
          const curStatusObj = BUG_STATUS_OPTIONS.find(s => s.value === selectedBug.status) || {
            label: 'Новое',
            badge: 'gray'
          };
          const draftComment = commentInputs[selectedBug.id] || '';

          return (
            <div className="stack">
              <div className="admin-sheet-author-card">
                <div className="row" style={{ gap: 10, minWidth: 0, flex: 1 }}>
                  <Avatar profile={selectedBug.profiles} size={38} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 15,
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {safeFullName(selectedBug.profiles)}
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                      {new Date(selectedBug.created_at).toLocaleString('ru-RU', {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </div>
                  </div>
                </div>
                <span className={`badge ${curStatusObj.badge}`}>{curStatusObj.label}</span>
              </div>

              {selectedBug.description && (
                <div className="admin-sheet-box">
                  <div className="admin-sheet-box-label">Описание</div>
                  <div>{selectedBug.description}</div>
                </div>
              )}

              {selectedBug.steps && (
                <div className="admin-sheet-box">
                  <div className="admin-sheet-box-label">Шаги воспроизведения</div>
                  <div>{selectedBug.steps}</div>
                </div>
              )}

              {media.length > 0 && (
                <div className="lesson-media-strip">
                  {media.map((m, idx) =>
                    m.type === 'video' ? (
                      <video
                        key={idx}
                        src={m.url}
                        controls
                        style={{ maxWidth: '100%', borderRadius: 12, maxHeight: 220 }}
                      />
                    ) : (
                      <button
                        key={idx}
                        type="button"
                        className="lesson-thumb-btn"
                        aria-label={`Увеличить фото ${idx + 1}`}
                        onClick={() => {
                          const imgs = media.filter(x => x.type !== 'video').map(x => x.url);
                          onOpenLightbox(imgs, Math.max(0, imgs.indexOf(m.url)));
                        }}
                      >
                        <img src={m.url} alt="" />
                      </button>
                    )
                  )}
                </div>
              )}

              <div>
                <div className="admin-sheet-box-label" style={{ paddingLeft: 4, marginBottom: 6 }}>
                  Статус обращения
                </div>
                <div className="admin-status-switcher">
                  {BUG_STATUS_OPTIONS.map(opt => {
                    const isActive = selectedBug.status === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={updatingBugId === selectedBug.id}
                        aria-pressed={isActive}
                        className={`admin-status-btn ${isActive ? `active tone-${opt.badge}` : ''}`}
                        onClick={() => handleBugStatus(selectedBug.id, opt.value)}
                      >
                        {isActive && <Check size={14} strokeWidth={2.5} />}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {comments.length > 0 && (
                <div>
                  <div className="admin-sheet-box-label" style={{ paddingLeft: 4, marginBottom: 6 }}>
                    Комментарии ({comments.length})
                  </div>
                  <div className="admin-comments-thread">
                    {comments.map(c => (
                      <div key={c.id} className="admin-comment-item">
                        <Avatar profile={c.profiles} size={28} />
                        <div className="admin-comment-bubble">
                          <div className="admin-comment-head">
                            <span className="admin-comment-author">{safeFullName(c.profiles)}</span>
                            {c.created_at && (
                              <span className="admin-comment-time">
                                {new Date(c.created_at).toLocaleString('ru-RU', {
                                  day: 'numeric',
                                  month: 'short',
                                  hour: '2-digit',
                                  minute: '2-digit'
                                })}
                              </span>
                            )}
                          </div>
                          <div className="admin-comment-body">{c.body}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!isBugClosed && (
                <div className="admin-comment-composer">
                  <input
                    className="input"
                    placeholder="Написать комментарий..."
                    value={draftComment}
                    onChange={e => setCommentInputs(prev => ({ ...prev, [selectedBug.id]: e.target.value }))}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.nativeEvent?.isComposing) {
                        e.preventDefault();
                        handleSendComment(selectedBug.id);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="admin-send-btn"
                    disabled={sendingComment || !draftComment.trim()}
                    onClick={() => handleSendComment(selectedBug.id)}
                    aria-label="Отправить ответ"
                  >
                    <Send size={16} />
                  </button>
                </div>
              )}
            </div>
          );
        })()}
      </BottomSheet>

      {/* Confirm Delete Bug Report Sheet */}
      <BottomSheet
        open={Boolean(confirmDeleteBug)}
        onClose={() => !deletingBug && setConfirmDeleteBug(null)}
        title="Удалить обращение?"
      >
        <div className="stack">
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
            Удалить «{confirmDeleteBug?.title}» и все прикреплённые медиафайлы?
          </p>
          <div className="row" style={{ gap: 10 }}>
            <button
              type="button"
              className="btn soft"
              style={{ flex: 1 }}
              disabled={deletingBug}
              onClick={() => setConfirmDeleteBug(null)}
            >
              Отмена
            </button>
            <button
              type="button"
              className="btn danger-soft"
              style={{ flex: 1 }}
              disabled={deletingBug}
              onClick={() => handleDeleteBug(confirmDeleteBug)}
            >
              {deletingBug ? 'Удаление...' : 'Удалить'}
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* Confirm Clear All Stats Sheet */}
      <BottomSheet
        open={confirmClearLogsOpen}
        onClose={() => !clearingLogs && setConfirmClearLogsOpen(false)}
        title="Очистить всю статистику?"
      >
        <div className="stack">
          <div style={{ fontSize: 14.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
            Все записи о заходах и журнал последних действий будут удалены без возможности восстановления.
          </div>
          <div className="row" style={{ gap: 10 }}>
            <button
              type="button"
              className="btn soft"
              style={{ flex: 1 }}
              disabled={clearingLogs}
              onClick={() => setConfirmClearLogsOpen(false)}
            >
              Отмена
            </button>
            <button
              type="button"
              className="btn danger-soft"
              style={{ flex: 1 }}
              disabled={clearingLogs}
              onClick={handleClearStats}
            >
              {clearingLogs ? 'Удаление...' : 'Очистить всё'}
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* Confirm Broadcast Push Sheet */}
      <BottomSheet
        open={broadcastConfirmOpen}
        onClose={() => !broadcastSending && setBroadcastConfirmOpen(false)}
        title="Отправить уведомление всем?"
      >
        <div className="stack">
          <div className="admin-sheet-box">
            <div className="admin-sheet-box-label">Предпросмотр</div>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>{broadcastTitle.trim()}</div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{broadcastDesc.trim()}</div>
          </div>
          <div style={{ fontSize: 13.5, color: 'var(--muted)' }}>
            Push придёт на все подключённые устройства пользователей
            {broadcastIncludeSelf ? ' (включая ваши)' : ' (кроме ваших)'}.
          </div>
          <div className="row" style={{ gap: 10 }}>
            <button
              type="button"
              className="btn soft"
              style={{ flex: 1 }}
              disabled={broadcastSending}
              onClick={() => setBroadcastConfirmOpen(false)}
            >
              Отмена
            </button>
            <button
              type="button"
              className="btn"
              style={{ flex: 1 }}
              disabled={broadcastSending}
              onClick={handleSendBroadcast}
            >
              {broadcastSending ? 'Отправка...' : 'Отправить'}
            </button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
