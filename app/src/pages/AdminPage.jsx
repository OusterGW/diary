import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, EyeOff, RefreshCw, Send, Trash2 } from 'lucide-react';
import Avatar from '../components/Avatar';
import BottomSheet from '../components/BottomSheet';
import HwRequestsList from '../components/HwRequestsList';
import {
  computeLessonTimes,
  getBellScheduleConfig,
  normalizeBellSchedule,
  safeFullName,
  saveBellScheduleConfigLocal,
  supabase
} from '../lib/supabase';
import { triggerBugStatusPush } from '../services/push';

let statsCache = {
  visits: [],
  activityLogs: [],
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
  { value: 'resolved', label: 'Исправлено', badge: 'green' }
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
  onBellConfigSaved,
  onUpdateBugStatusLocal,
  onReloadBugs,
  onReloadAll,
  onOpenLightbox,
  onShowToast
}) {
  const isSuperAdmin = currentProfile?.role === 'super_admin';
  const pendingReqCount = useMemo(() => hwRequests.filter(r => r.status === 'pending').length, [hwRequests]);
  const availableTabs = useMemo(
    () =>
      isSuperAdmin
        ? [
            { id: 'stats', label: 'Статистика' },
            { id: 'requests', label: pendingReqCount > 0 ? `Запросы (${pendingReqCount})` : 'Запросы' },
            { id: 'bells', label: 'Звонки' },
            { id: 'bugs', label: 'Баги' }
          ]
        : [{ id: 'bugs', label: 'Баги и отзывы' }],
    [isSuperAdmin, pendingReqCount]
  );

  const [activeTab, setActiveTab] = useState(isSuperAdmin ? 'stats' : 'bugs');

  // Stats state
  const [period, setPeriod] = useState('today'); // 'today' | 'week' | 'all'
  const [visits, setVisits] = useState(() => statsCache.visits);
  const [activityLogs, setActivityLogs] = useState(() => statsCache.activityLogs);
  const [statsLoading, setStatsLoading] = useState(() => isSuperAdmin && !statsCache.loaded);
  const [statsRefreshing, setStatsRefreshing] = useState(false);
  const [selectedLogUserId, setSelectedLogUserId] = useState('all');
  const [showAllLogs, setShowAllLogs] = useState(false);
  const [hideSelf, setHideSelf] = useState(false);
  const [confirmClearLogsOpen, setConfirmClearLogsOpen] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);

  // Bell editor state
  const [bellDraft, setBellDraft] = useState(() => bellConfig || getBellScheduleConfig());
  const [savingBells, setSavingBells] = useState(false);

  // Bugs detail & comment inputs
  const [selectedBugId, setSelectedBugId] = useState(null);
  const [commentInputs, setCommentInputs] = useState({});
  const [updatingBugId, setUpdatingBugId] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (bellConfig) setBellDraft(normalizeBellSchedule(bellConfig));
  }, [bellConfig]);

  const loadStats = async () => {
    if (!isSuperAdmin) return;
    if (!statsCache.loaded) setStatsLoading(true);
    else setStatsRefreshing(true);
    try {
      const [visitsRes, logsRes] = await Promise.all([
        supabase.from('app_visits').select('id, user_id, visited_at, platform').order('visited_at', { ascending: false }).limit(2000),
        supabase.from('app_activity_logs').select('id, user_id, action, details, created_at').order('created_at', { ascending: false }).limit(400)
      ]);
      const nextVisits = !visitsRes.error && Array.isArray(visitsRes.data) ? visitsRes.data : statsCache.visits;
      const nextLogs = !logsRes.error && Array.isArray(logsRes.data) ? logsRes.data : statsCache.activityLogs;
      if (!visitsRes.error && Array.isArray(visitsRes.data)) setVisits(nextVisits);
      if (!logsRes.error && Array.isArray(logsRes.data)) setActivityLogs(nextLogs);
      if (!visitsRes.error || !logsRes.error) {
        statsCache = { visits: nextVisits, activityLogs: nextLogs, loaded: true };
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
      const [visitsRes, logsRes] = await Promise.all([
        supabase.from('app_visits').delete().gte('id', 0),
        supabase.from('app_activity_logs').delete().gte('id', 0)
      ]);
      if (visitsRes.error || logsRes.error) {
        onShowToast('Ошибка: ' + (visitsRes.error?.message || logsRes.error?.message));
        return;
      }
      setVisits([]);
      setActivityLogs([]);
      statsCache = { visits: [], activityLogs: [], loaded: true };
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

    return {
      totalVisits: filteredVisits.length,
      activeUsers: userRows.length,
      totalActions: filteredLogs.length,
      filteredActionsCount: filteredUserLogs.length,
      userRows,
      recentLogs: filteredUserLogs.slice(0, 80),
      membersMap
    };
  }, [visits, activityLogs, members, period, selectedLogUserId, hideSelf, currentUser?.id]);

  const previewBellTimes = useMemo(() => computeLessonTimes(bellDraft), [bellDraft]);

  const handleSaveBells = async () => {
    if (!isSuperAdmin || savingBells) return;
    setSavingBells(true);
    const normalized = normalizeBellSchedule(bellDraft);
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
      await Promise.allSettled([...lessonUpdates, ...baseUpdates]);

      onBellConfigSaved(normalized);
      await onReloadAll();
      onShowToast('Расписание звонков обновлено');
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

  const handleDeleteBug = async bugId => {
    const { error } = await supabase.from('bug_reports').delete().eq('id', bugId);
    if (error) {
      onShowToast('Ошибка: ' + error.message);
      return;
    }
    if (selectedBugId === bugId) setSelectedBugId(null);
    onShowToast('Отчёт удалён');
    await onReloadBugs();
  };

  const handleSendComment = async bugId => {
    const body = (commentInputs[bugId] || '').trim();
    if (!body) return;
    const { error } = await supabase.from('bug_comments').insert([{ bug_id: bugId, user_id: currentUser.id, body }]);
    if (error) {
      onShowToast('Ошибка: ' + error.message);
      return;
    }
    setCommentInputs(prev => ({ ...prev, [bugId]: '' }));
    await onReloadBugs();
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([
        activeTab === 'stats' ? loadStats() : onReloadAll?.(),
        new Promise(r => setTimeout(r, 450))
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const tabIdx = Math.max(0, availableTabs.findIndex(t => t.id === activeTab));
  const periodIdx = period === 'week' ? 1 : period === 'all' ? 2 : 0;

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

      {availableTabs.length > 1 && (
        <div
          className={`segmented ${availableTabs.length >= 4 ? 'compact' : ''}`}
          style={{ '--cols': availableTabs.length, marginBottom: 16 }}
        >
          <div className="seg-slider" style={{ '--idx': tabIdx }} />
          {availableTabs.map(t => (
            <button
              key={t.id}
              type="button"
              className={`seg-btn ${activeTab === t.id ? 'active' : ''}`}
              onClick={() => setActiveTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* STATS TAB */}
      {activeTab === 'stats' && isSuperAdmin && (
        <div key="stats" className="stack fade-in-soft">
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
              <div className="stats-grid" style={{ marginBottom: 4 }}>
                <div className="skeleton-block" style={{ height: 78 }} />
                <div className="skeleton-block" style={{ height: 78 }} />
              </div>
              <div className="skeleton-block" style={{ height: 196 }} />
            </div>
          ) : (
            <div className="stack fade-in-soft">
              <div className="stats-grid" style={{ marginBottom: 4 }}>
                <div className="stat-card">
                  <div className="stat-value">{statsSummary.activeUsers}</div>
                  <div className="stat-label">Участников зашло</div>
                </div>
                <div className="stat-card">
                  <div className="stat-value">{statsSummary.totalVisits}</div>
                  <div className="stat-label">Всего заходов</div>
                </div>
              </div>

              {statsSummary.userRows.length === 0 ? (
                <div className="empty-state">За выбранный период записей о заходах нет</div>
              ) : (
                <div className="ios-group">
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
              )}

              {statsSummary.totalActions > 0 && (
                <>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div className="ios-section-label" style={{ paddingBottom: 0 }}>
                      Последние действия ({statsSummary.filteredActionsCount})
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
                      У выбранного участника нет действий за этот период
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
        <div key="requests" className="stack fade-in-soft">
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
        <div key="bells" className="stack fade-in-soft">
          <div className="ios-group" style={{ padding: 16 }}>
            <div className="stack">
              <div className="row">
                <div className="field" style={{ flex: 1 }}>
                  <label>Начало 1 урока</label>
                  <input
                    className="input"
                    type="time"
                    value={bellDraft.firstStart}
                    onChange={e => setBellDraft(prev => ({ ...prev, firstStart: e.target.value }))}
                  />
                </div>
                <div className="field" style={{ width: 110 }}>
                  <label>Урок (мин)</label>
                  <input
                    className="input"
                    type="number"
                    min={15}
                    max={90}
                    value={bellDraft.lessonDuration}
                    onChange={e => setBellDraft(prev => ({ ...prev, lessonDuration: Number(e.target.value) || 40 }))}
                  />
                </div>
                <div className="field" style={{ width: 92 }}>
                  <label>Уроков</label>
                  <input
                    className="input"
                    type="number"
                    min={4}
                    max={12}
                    value={bellDraft.lessonCount}
                    onChange={e => {
                      const nextCnt = Math.min(12, Math.max(4, Number(e.target.value) || 8));
                      setBellDraft(prev => normalizeBellSchedule({ ...prev, lessonCount: nextCnt }));
                    }}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="ios-section-label">Предпросмотр и перемены</div>
          <div className="ios-group">
            {Array.from({ length: bellDraft.lessonCount }, (_, idx) => {
              const num = idx + 1;
              return (
                <React.Fragment key={num}>
                  <div className="ios-row">
                    <span className="ios-row-title">{num} урок</span>
                    <span style={{ color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' }}>
                      {previewBellTimes[num]}
                    </span>
                  </div>
                  {num < bellDraft.lessonCount && (
                    <div className="ios-row" style={{ background: 'var(--bg)' }}>
                      <span className="ios-row-sub">Перемена после {num} урока (мин)</span>
                      <input
                        className="input"
                        type="number"
                        min={0}
                        max={60}
                        style={{ width: 74, padding: '6px 10px', textAlign: 'center' }}
                        value={bellDraft.breaks[idx] ?? 10}
                        onChange={e => {
                          const val = Math.max(0, Math.min(60, Number(e.target.value) || 0));
                          setBellDraft(prev => {
                            const breaks = [...prev.breaks];
                            breaks[idx] = val;
                            return { ...prev, breaks };
                          });
                        }}
                      />
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>

          <button type="button" className="btn" onClick={handleSaveBells} disabled={savingBells}>
            {savingBells ? 'Сохранение...' : 'Сохранить расписание звонков'}
          </button>
        </div>
      )}

      {/* BUGS & FEEDBACK TAB */}
      {activeTab === 'bugs' && (
        <div key="bugs" className="stack fade-in-soft">
          {bugs.length === 0 ? (
            <div className="empty-state">Баг-репортов и отзывов пока нет</div>
          ) : (
            <div className="ios-group" style={{ marginBottom: 0 }}>
              {bugs.map(bug => {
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
              onClick={() => handleDeleteBug(selectedBug.id)}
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
