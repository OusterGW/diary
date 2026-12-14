import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Send, Trash2 } from 'lucide-react';
import Avatar from '../components/Avatar';
import {
  computeLessonTimes,
  getBellScheduleConfig,
  normalizeBellSchedule,
  safeFullName,
  saveBellScheduleConfigLocal,
  supabase
} from '../lib/supabase';
import { triggerBugStatusPush } from '../services/push';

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
  bugs,
  bugComments,
  bellConfig,
  onBellConfigSaved,
  onReloadBugs,
  onReloadAll,
  onOpenLightbox,
  onShowToast
}) {
  const isSuperAdmin = currentProfile?.role === 'super_admin';
  const availableTabs = useMemo(
    () =>
      isSuperAdmin
        ? [
            { id: 'stats', label: 'Статистика' },
            { id: 'bells', label: 'Звонки' },
            { id: 'bugs', label: 'Баги' }
          ]
        : [{ id: 'bugs', label: 'Баги и отзывы' }],
    [isSuperAdmin]
  );

  const [activeTab, setActiveTab] = useState(isSuperAdmin ? 'stats' : 'bugs');

  // Stats state
  const [period, setPeriod] = useState('today'); // 'today' | 'week' | 'all'
  const [visits, setVisits] = useState([]);
  const [activityLogs, setActivityLogs] = useState([]);
  const [statsLoading, setStatsLoading] = useState(false);

  // Bell editor state
  const [bellDraft, setBellDraft] = useState(() => bellConfig || getBellScheduleConfig());
  const [savingBells, setSavingBells] = useState(false);

  // Bugs comment inputs
  const [commentInputs, setCommentInputs] = useState({});

  useEffect(() => {
    if (bellConfig) setBellDraft(normalizeBellSchedule(bellConfig));
  }, [bellConfig]);

  const loadStats = async () => {
    if (!isSuperAdmin) return;
    setStatsLoading(true);
    try {
      const [visitsRes, logsRes] = await Promise.all([
        supabase.from('app_visits').select('id, user_id, visited_at, platform').order('visited_at', { ascending: false }).limit(2000),
        supabase.from('app_activity_logs').select('id, user_id, action, details, created_at').order('created_at', { ascending: false }).limit(400)
      ]);
      if (!visitsRes.error && Array.isArray(visitsRes.data)) setVisits(visitsRes.data);
      if (!logsRes.error && Array.isArray(logsRes.data)) setActivityLogs(logsRes.data);
    } finally {
      setStatsLoading(false);
    }
  };

  useEffect(() => {
    if (isSuperAdmin && activeTab === 'stats') {
      loadStats();
    }
  }, [isSuperAdmin, activeTab]);

  const statsSummary = useMemo(() => {
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startWeek = startToday - 6 * 86400000;

    const filteredVisits = visits.filter(v => {
      const ts = new Date(v.visited_at || 0).getTime();
      if (period === 'today') return ts >= startToday;
      if (period === 'week') return ts >= startWeek;
      return true;
    });

    const filteredLogs = activityLogs.filter(l => {
      const ts = new Date(l.created_at || 0).getTime();
      if (period === 'today') return ts >= startToday;
      if (period === 'week') return ts >= startWeek;
      return true;
    });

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
      userRows,
      recentLogs: filteredLogs.slice(0, 60),
      membersMap
    };
  }, [visits, activityLogs, members, period]);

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
    const { error } = await supabase.from('bug_reports').update({ status }).eq('id', bugId);
    if (error) {
      onShowToast('Ошибка: ' + error.message);
      return;
    }
    triggerBugStatusPush(bugId);
    onShowToast('Статус обновлён');
    await onReloadBugs();
  };

  const handleDeleteBug = async bugId => {
    const { error } = await supabase.from('bug_reports').delete().eq('id', bugId);
    if (error) {
      onShowToast('Ошибка: ' + error.message);
      return;
    }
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
            onClick={() => (activeTab === 'stats' ? loadStats() : onReloadAll())}
            aria-label="Обновить"
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>

      {availableTabs.length > 1 && (
        <div className="segmented" style={{ '--cols': availableTabs.length, marginBottom: 16 }}>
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
        <div className="stack">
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

          {statsLoading && !statsSummary.userRows.length ? (
            <div className="empty-state">Загрузка статистики...</div>
          ) : statsSummary.userRows.length === 0 ? (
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

          {statsSummary.recentLogs.length > 0 && (
            <>
              <div className="ios-section-label">Последние действия ({statsSummary.totalActions})</div>
              <div className="ios-group">
                {statsSummary.recentLogs.map(log => {
                  const prof = statsSummary.membersMap.get(log.user_id) || { id: log.user_id, full_name: 'Участник' };
                  return (
                    <div key={log.id} className="ios-row">
                      <div className="ios-row-text">
                        <div className="ios-row-title" style={{ fontSize: 14.5 }}>
                          {safeFullName(prof)} · {ACTIVITY_LABELS[log.action] || log.action}
                        </div>
                        <div className="ios-row-sub">
                          {log.details ? `${log.details} · ` : ''}
                          {new Date(log.created_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* BELL SCHEDULE TAB */}
      {activeTab === 'bells' && isSuperAdmin && (
        <div className="stack">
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
        <div className="stack">
          {bugs.length === 0 ? (
            <div className="empty-state">Баг-репортов и отзывов пока нет</div>
          ) : (
            bugs.map(bug => {
              const media = Array.isArray(bug.media_urls) ? bug.media_urls : [];
              const comments = bugComments[bug.id] || [];
              const statusObj = BUG_STATUS_OPTIONS.find(s => s.value === bug.status) || {
                label: bug.status === 'cancelled' ? 'Отменён' : 'Новое',
                badge: 'gray'
              };

              return (
                <div key={bug.id} className="ios-group" style={{ padding: 16, marginBottom: 0 }}>
                  <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                    <div className="row" style={{ minWidth: 0 }}>
                      <Avatar profile={bug.profiles} size={34} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 15, fontWeight: 700 }}>{bug.title}</div>
                        <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                          {safeFullName(bug.profiles)} ·{' '}
                          {new Date(bug.created_at).toLocaleString('ru-RU', {
                            day: 'numeric',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="sheet-circle-btn danger"
                      onClick={() => handleDeleteBug(bug.id)}
                      aria-label="Удалить отчёт"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>

                  {bug.description && (
                    <div style={{ fontSize: 14.5, color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', marginBottom: 8 }}>
                      {bug.description}
                    </div>
                  )}
                  {bug.steps && (
                    <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 10 }}>Шаги: {bug.steps}</div>
                  )}

                  {media.length > 0 && (
                    <div className="lesson-media-strip" style={{ marginBottom: 12 }}>
                      {media.map((m, idx) =>
                        m.type === 'video' ? (
                          <video key={idx} src={m.url} controls style={{ maxWidth: '100%', borderRadius: 12, maxHeight: 200 }} />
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

                  <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                    {BUG_STATUS_OPTIONS.map(opt => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`badge ${bug.status === opt.value ? opt.badge : 'gray'}`}
                        style={{ padding: '6px 12px', fontSize: 12.5 }}
                        onClick={() => handleBugStatus(bug.id, opt.value)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {comments.length > 0 && (
                    <div className="stack" style={{ gap: 6, marginBottom: 10 }}>
                      {comments.map(c => (
                        <div key={c.id} style={{ padding: '8px 10px', borderRadius: 12, background: 'var(--bg)', fontSize: 13.5 }}>
                          <strong>{safeFullName(c.profiles)}:</strong> {c.body}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="row">
                    <input
                      className="input"
                      style={{ padding: '9px 12px', fontSize: 14 }}
                      placeholder="Ответить автору..."
                      value={commentInputs[bug.id] || ''}
                      onChange={e => setCommentInputs(prev => ({ ...prev, [bug.id]: e.target.value }))}
                      onKeyDown={e => {
                        if (e.key === 'Enter') handleSendComment(bug.id);
                      }}
                    />
                    <button type="button" className="btn sm" onClick={() => handleSendComment(bug.id)} aria-label="Отправить ответ">
                      <Send size={15} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
