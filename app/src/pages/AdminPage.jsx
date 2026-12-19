import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Bug, ChevronRight, Clock, EyeOff, Inbox, RefreshCw, Send, Trash2 } from 'lucide-react';
import Avatar from '../components/Avatar';
import BottomSheet from '../components/BottomSheet';
import HwRequestsList from '../components/HwRequestsList';
import {
  computeLessonTimes,
  getBellScheduleConfig,
  normalizeBellSchedule,
  removeStorageUrls,
  safeFullName,
  saveBellScheduleConfigLocal,
  supabase
} from '../lib/supabase';
import { triggerBugStatusPush } from '../services/push';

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
  switch_page: 'Открыл раздел'
};

const BUG_STATUS_OPTIONS = [
  { value: 'pending', label: 'Новое', badge: 'orange' },
  { value: 'in_progress', label: 'В работе', badge: 'blue' },
  { value: 'resolved', label: 'Исправлено', badge: 'green' },
  { value: 'cancelled', label: 'Отменено', badge: 'gray' }
];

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
  onBellConfigSaved,
  onUpdateBugStatusLocal,
  onReloadBugs,
  onReloadAll,
  onOpenLightbox,
  onShowToast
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
  const [selectedLogUserId, setSelectedLogUserId] = useState('all');
  const [showAllLogs, setShowAllLogs] = useState(false);
  const [hideSelf, setHideSelf] = useState(false);
  const [confirmClearLogsOpen, setConfirmClearLogsOpen] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);

  // Bell editor state
  const initialBells = normalizeBellSchedule(bellConfig || getBellScheduleConfig());
  const [bellDraft, setBellDraft] = useState(initialBells);
  const [lessonDurInput, setLessonDurInput] = useState(() => String(initialBells.lessonDuration));
  const [lessonCountInput, setLessonCountInput] = useState(() => String(initialBells.lessonCount));
  const bellDirtyRef = useRef(false);
  const [savingBells, setSavingBells] = useState(false);

  // Bugs detail & comment inputs
  const [bugFilter, setBugFilter] = useState('open'); // 'open' | 'resolved' | 'all'
  const [selectedBugId, setSelectedBugId] = useState(null);
  const [commentInputs, setCommentInputs] = useState({});
  const [sendingComment, setSendingComment] = useState(false);
  const [updatingBugId, setUpdatingBugId] = useState(null);
  const [confirmDeleteBug, setConfirmDeleteBug] = useState(null);
  const [deletingBug, setDeletingBug] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (navRequest?.tab && ['stats', 'requests', 'bugs', 'bells'].includes(navRequest.tab)) {
      if (isSuperAdmin || navRequest.tab === 'bugs') {
        setActiveTab(navRequest.tab);
      }
    }
  }, [navRequest, isSuperAdmin]);

  useEffect(() => {
    if (currentUser?.id && statsCache.userId && statsCache.userId !== currentUser.id) {
      statsCache = { userId: null, visits: [], activityLogs: [], exactVisitsCount: null, exactLogsCount: null, loaded: false };
      setVisits([]);
      setActivityLogs([]);
      setExactCounts({ visits: null, logs: null });
    }
  }, [currentUser?.id]);

  useEffect(() => {
    if (!bellConfig || bellDirtyRef.current) return;
    const norm = normalizeBellSchedule(bellConfig);
    setBellDraft(prev => (JSON.stringify(prev) === JSON.stringify(norm) ? prev : norm));
    setLessonDurInput(String(norm.lessonDuration));
    setLessonCountInput(String(norm.lessonCount));
  }, [bellConfig]);

  const loadStats = async () => {
    if (!isSuperAdmin || !currentUser?.id) return;
    const hasCache = statsCache.loaded && statsCache.userId === currentUser.id;
    if (!hasCache) setStatsLoading(true);
    else setStatsRefreshing(true);
    try {
      const [visitsRes, logsRes, vCountRes, lCountRes] = await Promise.all([
        supabase.from('app_visits').select('id, user_id, visited_at, platform').order('visited_at', { ascending: false }).limit(2000),
        supabase.from('app_activity_logs').select('id, user_id, action, details, created_at').order('created_at', { ascending: false }).limit(400),
        supabase.from('app_visits').select('id', { count: 'exact', head: true }),
        supabase.from('app_activity_logs').select('id', { count: 'exact', head: true })
      ]);
      const nextVisits = !visitsRes.error && Array.isArray(visitsRes.data) ? visitsRes.data : (hasCache ? statsCache.visits : []);
      const nextLogs = !logsRes.error && Array.isArray(logsRes.data) ? logsRes.data : (hasCache ? statsCache.activityLogs : []);
      const nextExactV = !vCountRes.error && typeof vCountRes.count === 'number' ? vCountRes.count : (hasCache ? statsCache.exactVisitsCount : null);
      const nextExactL = !lCountRes.error && typeof lCountRes.count === 'number' ? lCountRes.count : (hasCache ? statsCache.exactLogsCount : null);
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
      }
    } finally {
      setStatsLoading(false);
      setStatsRefreshing(false);
    }
  };

  useEffect(() => {
    if (isSuperAdmin && activeTab === 'stats') {
      loadStats();
    }
  }, [isSuperAdmin, activeTab]);

  const toggleHideSelf = () => {
    setHideSelf(prev => {
      const next = !prev;
      if (next && selectedLogUserId === currentUser?.id) {
        setSelectedLogUserId('all');
      }
      return next;
    });
  };

  const handleClearStats = async () => {
    if (!isSuperAdmin || clearingLogs) return;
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
      setShowAllLogs(false);
      setConfirmClearLogsOpen(false);
      onShowToast('Вся статистика очищена');
    } finally {
      setClearingLogs(false);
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

    const totalVisitsDisplay = period === 'all' && !hideSelf
      ? Math.max(filteredVisits.length, exactCounts.visits ?? 0)
      : filteredVisits.length;
    const totalActionsDisplay = period === 'all' && !hideSelf
      ? Math.max(filteredLogs.length, exactCounts.logs ?? 0)
      : filteredLogs.length;

    return {
      totalVisits: totalVisitsDisplay,
      activeUsers: userRows.length,
      totalActions: totalActionsDisplay,
      filteredActionsCount: filteredUserLogs.length,
      userRows,
      recentLogs: filteredUserLogs.slice(0, 80),
      membersMap
    };
  }, [visits, activityLogs, exactCounts, members, period, selectedLogUserId, hideSelf, currentUser?.id]);

  const previewBellTimes = useMemo(() => computeLessonTimes(bellDraft), [bellDraft]);

  const handleSaveBells = async () => {
    if (!isSuperAdmin || savingBells) return;
    setSavingBells(true);
    const rawDur = lessonDurInput !== '' && Number.isFinite(Number(lessonDurInput)) ? Number(lessonDurInput) : bellDraft.lessonDuration;
    const rawCnt = lessonCountInput !== '' && Number.isFinite(Number(lessonCountInput)) ? Number(lessonCountInput) : bellDraft.lessonCount;
    const normalized = normalizeBellSchedule({ ...bellDraft, lessonDuration: rawDur, lessonCount: rawCnt });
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
      setBellDraft(normalized);
      setLessonDurInput(String(normalized.lessonDuration));
      setLessonCountInput(String(normalized.lessonCount));
      onBellConfigSaved(normalized);
      await onReloadAll();
      onShowToast(hadPartialFail ? 'Звонки сохранены, но часть уроков не обновилась' : 'Расписание звонков обновлено');
    } catch (err) {
      onShowToast('Ошибка: ' + err.message);
    } finally {
      setSavingBells(false);
    }
  };

  const handleBugStatus = async (bugId, status) => {
    const current = bugs.find(b => b.id === bugId);
    if (!current || current.status === status || updatingBugId === bugId) return;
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
      triggerBugStatusPush(bugId);
      const lbl = BUG_STATUS_OPTIONS.find(o => o.value === status)?.label || status;
      onShowToast(`Статус: ${lbl}`);
      await onReloadBugs();
    } finally {
      setUpdatingBugId(null);
    }
  };

  const handleDeleteBug = async bug => {
    if (!bug?.id || deletingBug) return;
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
    } finally {
      setDeletingBug(false);
    }
  };

  const handleSendComment = async bugId => {
    const body = (commentInputs[bugId] || '').trim();
    if (!body || sendingComment || !currentUser?.id) return;
    setSendingComment(true);
    try {
      const { error } = await supabase.from('bug_comments').insert([{ bug_id: bugId, user_id: currentUser.id, body }]);
      if (error) {
        onShowToast('Ошибка: ' + error.message);
        return;
      }
      setCommentInputs(prev => ({ ...prev, [bugId]: '' }));
      await onReloadBugs();
    } catch (err) {
      onShowToast('Ошибка: ' + (err?.message || 'не удалось отправить'));
    } finally {
      setSendingComment(false);
    }
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([
        activeTab === 'stats' ? loadStats() : onReloadAll?.(),
        new Promise(r => setTimeout(r, 450))
      ]);
      setRefreshKey(k => k + 1);
    } finally {
      setRefreshing(false);
    }
  };

  const filteredBugs = useMemo(() => {
    if (bugFilter === 'open') return bugs.filter(b => b.status === 'pending' || b.status === 'in_progress');
    if (bugFilter === 'resolved') return bugs.filter(b => b.status === 'resolved' || b.status === 'cancelled');
    return bugs;
  }, [bugs, bugFilter]);

  const periodIdx = period === 'week' ? 1 : period === 'all' ? 2 : 0;
  const statsViewIdx = statsView === 'logs' ? 1 : 0;
  const bugFilterIdx = bugFilter === 'resolved' ? 1 : bugFilter === 'all' ? 2 : 0;

  return (
    <div className="page-wrap">
      <div className="page-header">
        <div className="page-title-block">
          <div className="page-eyebrow">Управление</div>
          <h1 className="page-title">Админ-панель</h1>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="icon-pill-btn"
            onClick={handleRefresh}
            aria-label="Обновить"
          >
            <RefreshCw size={16} className={refreshing || statsRefreshing ? 'spin-icon' : ''} />
          </button>
        </div>
      </div>

      {isSuperAdmin && (
        <div className="admin-nav-grid" role="tablist" aria-label="Разделы админ-панели">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'stats'}
            className={`admin-nav-card ${activeTab === 'stats' ? 'active' : ''}`}
            onClick={() => setActiveTab('stats')}
          >
            <div className="admin-nav-top">
              <div className="admin-nav-icon" style={{ background: '#007aff' }}>
                <BarChart3 size={16} />
              </div>
              {statsSummary.activeUsers > 0 && <span className="badge blue">{statsSummary.activeUsers}</span>}
            </div>
            <div>
              <div className="admin-nav-title">Статистика</div>
              <div className="admin-nav-sub">
                {statsCache.loaded || !statsLoading
                  ? `${statsSummary.activeUsers} чел. · ${statsSummary.totalVisits} зах.`
                  : 'Загрузка...'}
              </div>
            </div>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'requests'}
            className={`admin-nav-card ${activeTab === 'requests' ? 'active' : ''}`}
            onClick={() => setActiveTab('requests')}
          >
            <div className="admin-nav-top">
              <div className="admin-nav-icon" style={{ background: '#ff9500' }}>
                <Inbox size={16} />
              </div>
              {pendingReqCount > 0 && <span className="badge orange">{pendingReqCount}</span>}
            </div>
            <div>
              <div className="admin-nav-title">Запросы ДЗ</div>
              <div className="admin-nav-sub">
                {pendingReqCount > 0 ? `Ждут: ${pendingReqCount}` : `Всего ${hwRequests.length}`}
              </div>
            </div>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'bugs'}
            className={`admin-nav-card ${activeTab === 'bugs' ? 'active' : ''}`}
            onClick={() => setActiveTab('bugs')}
          >
            <div className="admin-nav-top">
              <div className="admin-nav-icon" style={{ background: '#ff3b30' }}>
                <Bug size={16} />
              </div>
              {openBugsCount > 0 && <span className="badge red">{openBugsCount}</span>}
            </div>
            <div>
              <div className="admin-nav-title">Баги и идеи</div>
              <div className="admin-nav-sub">
                {openBugsCount > 0 ? `Открыто: ${openBugsCount}` : `Всего ${bugs.length}`}
              </div>
            </div>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'bells'}
            className={`admin-nav-card ${activeTab === 'bells' ? 'active' : ''}`}
            onClick={() => setActiveTab('bells')}
          >
            <div className="admin-nav-top">
              <div className="admin-nav-icon" style={{ background: '#34c759' }}>
                <Clock size={16} />
              </div>
            </div>
            <div>
              <div className="admin-nav-title">Звонки</div>
              <div className="admin-nav-sub">
                {bellDraft.firstStart} · {bellDraft.lessonCount} ур.
              </div>
            </div>
          </button>
        </div>
      )}

      {/* STATS TAB */}
      {activeTab === 'stats' && isSuperAdmin && (
        <div key={`stats-${refreshKey}`} className={`stack ${refreshKey > 0 ? 'page-refresh-anim' : 'fade-in-soft'}`}>
          <div className="segmented" style={{ '--cols': 3 }}>
            <div className="seg-slider" style={{ '--idx': periodIdx }} />
            <button type="button" className={`seg-btn ${period === 'today' ? 'active' : ''}`} onClick={() => setPeriod('today')}>
              Сегодня
            </button>
            <button type="button" className={`seg-btn ${period === 'week' ? 'active' : ''}`} onClick={() => setPeriod('week')}>
              7 дней
            </button>
            <button type="button" className={`seg-btn ${period === 'all' ? 'active' : ''}`} onClick={() => setPeriod('all')}>
              Всё время
            </button>
          </div>

          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn sm ${hideSelf ? '' : 'soft'}`}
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

          {statsLoading && !statsCache.loaded ? (
            <div className="stack fade-in-soft">
              <div className="stats-grid-3">
                <div className="skeleton-block" style={{ height: 74 }} />
                <div className="skeleton-block" style={{ height: 74 }} />
                <div className="skeleton-block" style={{ height: 74 }} />
              </div>
              <div className="skeleton-block" style={{ height: 196 }} />
            </div>
          ) : (
            <div className="stack fade-in-soft">
              <div className="stats-grid-3">
                <div className="stat-card">
                  <div className="stat-value">{statsSummary.activeUsers}</div>
                  <div className="stat-label">Участников</div>
                </div>
                <div className="stat-card">
                  <div className="stat-value">{statsSummary.totalVisits}</div>
                  <div className="stat-label">Заходов</div>
                </div>
                <div className="stat-card">
                  <div className="stat-value">{statsSummary.totalActions}</div>
                  <div className="stat-label">Действий</div>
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
                  <div className="empty-state">За выбранный период записей о заходах нет</div>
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
                        <span className="badge blue">{row.count}</span>
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div className="ios-section-label" style={{ paddingBottom: 0 }}>
                      Действий ({statsSummary.filteredActionsCount})
                    </div>
                    <select
                      className="select"
                      style={{ width: 'auto', maxWidth: 200, padding: '7px 12px', fontSize: 13 }}
                      value={selectedLogUserId}
                      onChange={e => setSelectedLogUserId(e.target.value)}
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

                  {statsSummary.recentLogs.length === 0 ? (
                    <div className="empty-state" style={{ padding: 24 }}>
                      {statsSummary.totalActions === 0
                        ? 'За выбранный период действий нет'
                        : 'У выбранного участника нет действий за этот период'}
                    </div>
                  ) : (
                    <div className="ios-group" style={{ marginBottom: 0 }}>
                      {(showAllLogs ? statsSummary.recentLogs : statsSummary.recentLogs.slice(0, 15)).map(log => {
                        const prof = statsSummary.membersMap.get(log.user_id) || { id: log.user_id, full_name: 'Участник' };
                        return (
                          <div key={log.id} className="ios-row activity-log-row">
                            <div className="ios-row-text">
                              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                                <span style={{ fontSize: 13, fontWeight: 500, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {safeFullName(prof)} · {ACTIVITY_LABELS[log.action] || log.action}
                                </span>
                                <span style={{ fontSize: 12, color: 'var(--muted)', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                                  {new Date(log.created_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
                                </span>
                              </div>
                              {log.details && (
                                <div style={{ fontSize: 12, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {log.details}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {statsSummary.recentLogs.length > 15 && (
                        <button
                          type="button"
                          className="ios-row activity-log-row"
                          style={{ justifyContent: 'center', color: 'var(--accent)', fontSize: 13, fontWeight: 600 }}
                          onClick={() => setShowAllLogs(v => !v)}
                        >
                          {showAllLogs ? 'Свернуть' : `Показать все (${statsSummary.recentLogs.length})`}
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* REQUESTS TAB */}
      {activeTab === 'requests' && isSuperAdmin && (
        <div key={`requests-${refreshKey}`} className={`stack ${refreshKey > 0 ? 'page-refresh-anim' : 'fade-in-soft'}`}>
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

      {/* BELL SCHEDULE TAB */}
      {activeTab === 'bells' && isSuperAdmin && (
        <div key={`bells-${refreshKey}`} className={`stack ${refreshKey > 0 ? 'page-refresh-anim' : 'fade-in-soft'}`}>
          <div className="ios-group" style={{ padding: 16 }}>
            <div className="stack">
              <div className="field">
                <label>Начало 1 урока</label>
                <input
                  className="input"
                  type="time"
                  value={bellDraft.firstStart}
                  onChange={e => {
                    bellDirtyRef.current = true;
                    setBellDraft(prev => ({ ...prev, firstStart: e.target.value }));
                  }}
                />
              </div>
              <div className="row">
                <div className="field" style={{ flex: 1 }}>
                  <label>Урок (мин)</label>
                  <input
                    className="input"
                    type="number"
                    min={15}
                    max={90}
                    value={lessonDurInput}
                    onChange={e => {
                      bellDirtyRef.current = true;
                      const raw = e.target.value;
                      setLessonDurInput(raw);
                      const n = Number(raw);
                      if (raw !== '' && Number.isFinite(n) && n >= 15 && n <= 90) {
                        setBellDraft(prev => ({ ...prev, lessonDuration: Math.round(n) }));
                      }
                    }}
                    onBlur={() => {
                      const n = Number(lessonDurInput);
                      const clamped = lessonDurInput !== '' && Number.isFinite(n)
                        ? Math.min(90, Math.max(15, Math.round(n)))
                        : bellDraft.lessonDuration;
                      setLessonDurInput(String(clamped));
                      setBellDraft(prev => ({ ...prev, lessonDuration: clamped }));
                    }}
                  />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Уроков</label>
                  <input
                    className="input"
                    type="number"
                    min={4}
                    max={12}
                    value={lessonCountInput}
                    onChange={e => {
                      bellDirtyRef.current = true;
                      const raw = e.target.value;
                      setLessonCountInput(raw);
                      const n = Number(raw);
                      if (raw !== '' && Number.isFinite(n) && n >= 4 && n <= 12) {
                        setBellDraft(prev => normalizeBellSchedule({ ...prev, lessonCount: Math.round(n) }));
                      }
                    }}
                    onBlur={() => {
                      const n = Number(lessonCountInput);
                      const clamped = lessonCountInput !== '' && Number.isFinite(n)
                        ? Math.min(12, Math.max(4, Math.round(n)))
                        : bellDraft.lessonCount;
                      setLessonCountInput(String(clamped));
                      setBellDraft(prev => normalizeBellSchedule({ ...prev, lessonCount: clamped }));
                    }}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div className="ios-section-label" style={{ paddingBottom: 0 }}>
              Уроки и перемены
            </div>
            <button type="button" className="btn sm" onClick={handleSaveBells} disabled={savingBells}>
              {savingBells ? 'Сохранение...' : 'Сохранить'}
            </button>
          </div>

          <div className="ios-group" style={{ marginBottom: 0 }}>
            {Array.from({ length: bellDraft.lessonCount }, (_, idx) => {
              const num = idx + 1;
              return (
                <div key={num} className="ios-row bell-row-compact">
                  <div className="row" style={{ gap: 10, minWidth: 0 }}>
                    <div className="lesson-num" style={{ marginRight: 0 }}>{num}</div>
                    <span style={{ fontSize: 14.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                      {previewBellTimes[num]}
                    </span>
                  </div>
                  {num < bellDraft.lessonCount && (
                    <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                      <span style={{ fontSize: 12, color: 'var(--muted)' }}>перемена</span>
                      <input
                        className="input"
                        type="number"
                        min={0}
                        max={60}
                        aria-label={`Перемена после ${num} урока (мин)`}
                        style={{ width: 56, padding: '6px 8px', textAlign: 'center', fontSize: 14 }}
                        value={bellDraft.breaks[idx] ?? 10}
                        onChange={e => {
                          bellDirtyRef.current = true;
                          const val = Math.max(0, Math.min(60, Number(e.target.value) || 0));
                          setBellDraft(prev => {
                            const breaks = [...prev.breaks];
                            breaks[idx] = val;
                            return { ...prev, breaks };
                          });
                        }}
                      />
                      <span style={{ fontSize: 12, color: 'var(--muted)' }}>м</span>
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
        <div key={`bugs-${refreshKey}`} className={`stack ${refreshKey > 0 ? 'page-refresh-anim' : 'fade-in-soft'}`}>
          <div className="segmented" style={{ '--cols': 3 }}>
            <div className="seg-slider" style={{ '--idx': bugFilterIdx }} />
            <button type="button" className={`seg-btn ${bugFilter === 'open' ? 'active' : ''}`} onClick={() => setBugFilter('open')}>
              Открытые
            </button>
            <button type="button" className={`seg-btn ${bugFilter === 'resolved' ? 'active' : ''}`} onClick={() => setBugFilter('resolved')}>
              Исправлено
            </button>
            <button type="button" className={`seg-btn ${bugFilter === 'all' ? 'active' : ''}`} onClick={() => setBugFilter('all')}>
              Все ({bugs.length})
            </button>
          </div>

          {filteredBugs.length === 0 ? (
            <div className="empty-state">
              <div>{bugs.length === 0 ? 'Баг-репортов и отзывов пока нет' : 'В этой категории обращений нет'}</div>
              {bugs.length > 0 && bugFilter !== 'all' && (
                <button
                  type="button"
                  className="btn sm soft"
                  style={{ marginTop: 12 }}
                  onClick={() => setBugFilter('all')}
                >
                  Показать все ({bugs.length})
                </button>
              )}
            </div>
          ) : (
            <div className="ios-group" style={{ marginBottom: 0 }}>
              {filteredBugs.map(bug => {
                const comments = bugComments[bug.id] || [];
                const statusObj = BUG_STATUS_OPTIONS.find(s => s.value === bug.status) || {
                  label: bug.status === 'cancelled' ? 'Отменён' : 'Новое',
                  badge: 'gray'
                };

                return (
                  <button
                    key={bug.id}
                    type="button"
                    className="ios-row"
                    onClick={() => setSelectedBugId(bug.id)}
                  >
                    <div className="ios-row-left">
                      <Avatar profile={bug.profiles} size={34} />
                      <div className="ios-row-text">
                        <div
                          className="ios-row-title"
                          style={{
                            fontSize: 15,
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis'
                          }}
                        >
                          {bug.title}
                        </div>
                        <div className="ios-row-sub">
                          {safeFullName(bug.profiles)} ·{' '}
                          {new Date(bug.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}
                          {comments.length > 0 ? ` · ${comments.length} комм.` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                      <span className={`badge ${statusObj.badge}`}>{statusObj.label}</span>
                      <ChevronRight size={17} color="var(--muted)" />
                    </div>
                  </button>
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

          return (
            <div className="stack">
              <div className="row" style={{ gap: 10 }}>
                <Avatar profile={selectedBug.profiles} size={38} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>{selectedBug.title}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                    {safeFullName(selectedBug.profiles)} ·{' '}
                    {new Date(selectedBug.created_at).toLocaleString('ru-RU', {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </div>
                </div>
              </div>

              {selectedBug.description && (
                <div
                  style={{
                    padding: 14,
                    borderRadius: 16,
                    background: 'var(--bg)',
                    fontSize: 14.5,
                    lineHeight: 1.45,
                    color: 'var(--text-secondary)',
                    whiteSpace: 'pre-wrap'
                  }}
                >
                  {selectedBug.description}
                </div>
              )}

              {selectedBug.steps && (
                <div style={{ fontSize: 13.5, color: 'var(--muted)' }}>
                  <strong style={{ color: 'var(--text-secondary)' }}>Шаги:</strong> {selectedBug.steps}
                </div>
              )}

              {media.length > 0 && (
                <div className="lesson-media-strip">
                  {media.map((m, idx) =>
                    m.type === 'video' ? (
                      <video key={idx} src={m.url} controls style={{ maxWidth: '100%', borderRadius: 12, maxHeight: 220 }} />
                    ) : (
                      <button
                        key={idx}
                        type="button"
                        className="lesson-thumb-btn"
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

              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {BUG_STATUS_OPTIONS.map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={updatingBugId === selectedBug.id}
                    className={`badge ${selectedBug.status === opt.value ? opt.badge : 'gray'}`}
                    style={{ padding: '7px 12px', fontSize: 12.5, opacity: updatingBugId === selectedBug.id ? 0.6 : 1 }}
                    onClick={() => handleBugStatus(selectedBug.id, opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {comments.length > 0 && (
                <div className="stack" style={{ gap: 6 }}>
                  {comments.map(c => (
                    <div key={c.id} style={{ padding: '9px 12px', borderRadius: 12, background: 'var(--bg)', fontSize: 13.5 }}>
                      <strong>{safeFullName(c.profiles)}:</strong> {c.body}
                    </div>
                  ))}
                </div>
              )}

              {!isBugClosed && (
                <div className="row">
                  <input
                    className="input"
                    style={{ padding: '10px 12px', fontSize: 14 }}
                    placeholder="Написать комментарий..."
                    value={commentInputs[selectedBug.id] || ''}
                    onChange={e => setCommentInputs(prev => ({ ...prev, [selectedBug.id]: e.target.value }))}
                    onKeyDown={e => {
                      if (e.key === 'Enter') handleSendComment(selectedBug.id);
                    }}
                  />
                  <button
                    type="button"
                    className="btn sm"
                    disabled={sendingComment}
                    onClick={() => handleSendComment(selectedBug.id)}
                    aria-label="Отправить ответ"
                  >
                    <Send size={15} />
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
    </div>
  );
}
