import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  Hash,
  Inbox,
  Play,
  RotateCcw,
  Trash2,
  UserCheck,
  X
} from 'lucide-react';
import Avatar from './Avatar';
import BottomSheet from './BottomSheet';
import { triggerHaptic } from '../lib/haptics';
import {
  DAYS,
  isNetworkFetchError,
  isSafeHttpUrl,
  safeFullName,
  supabase,
  withTimeout
} from '../lib/supabase';
import { triggerHwPushNotification } from '../services/push';
import '../styles/requests.css';

const STATUS_META = {
  pending: {
    label: 'Ожидает',
    pillClass: 'is-pending',
    cardClass: 'is-pending',
    Icon: Clock
  },
  in_progress: {
    label: 'В работе',
    pillClass: 'is-in-progress',
    cardClass: 'is-in-progress',
    Icon: Play
  },
  done: {
    label: 'Выполнено',
    pillClass: 'is-done',
    cardClass: 'is-done',
    Icon: CheckCircle2
  }
};

const STATUS_ORDER = {
  in_progress: 0,
  pending: 1,
  done: 2
};

function formatRequestTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleString('ru-RU', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch (e) {
    return '';
  }
}

function extractRequestAttachments(req) {
  const photoCandidates = [];
  if (Array.isArray(req?.photos)) photoCandidates.push(...req.photos);
  if (Array.isArray(req?.photo_urls)) photoCandidates.push(...req.photo_urls);
  if (typeof req?.photo_url === 'string') photoCandidates.push(req.photo_url);

  const photos = [...new Set(photoCandidates.filter(u => isSafeHttpUrl(u)))];

  const files = Array.isArray(req?.files)
    ? req.files
        .map((f, idx) => {
          if (typeof f === 'string' && isSafeHttpUrl(f)) {
            return { url: f, name: `Файл ${idx + 1}` };
          }
          if (f && typeof f === 'object' && isSafeHttpUrl(f.url)) {
            return { url: f.url, name: String(f.name || f.filename || `Файл ${idx + 1}`) };
          }
          return null;
        })
        .filter(Boolean)
    : [];

  return { photos, files };
}

export default function HwRequestsList({
  hwRequests = [],
  members = [],
  currentUser,
  isAdmin = false,
  onReloadAll,
  onShowToast,
  onOpenLightbox = null,
  isOffline = false
}) {
  const [statusFilter, setStatusFilter] = useState(() =>
    hwRequests.some(r => r.status === 'pending') ? 'pending' : 'all'
  );
  const [busyMap, setBusyMap] = useState({});
  const [confirmDeleteReq, setConfirmDeleteReq] = useState(null);

  const mountedRef = useRef(true);
  const inFlightIdsRef = useRef(new Set());
  const hadDataRef = useRef(hwRequests.length > 0);
  const userTouchedFilterRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!hadDataRef.current && hwRequests.length > 0) {
      hadDataRef.current = true;
      if (!userTouchedFilterRef.current) {
        setStatusFilter(hwRequests.some(r => r.status === 'pending') ? 'pending' : 'all');
      }
    }
  }, [hwRequests]);

  useEffect(() => {
    if (!confirmDeleteReq) return;
    if (inFlightIdsRef.current.has(confirmDeleteReq.id)) return;
    if (!hwRequests.some(r => r.id === confirmDeleteReq.id)) {
      setConfirmDeleteReq(null);
    }
  }, [hwRequests, confirmDeleteReq]);

  const membersMap = useMemo(() => new Map(members.map(m => [m.id, m])), [members]);

  const counts = useMemo(() => {
    let pending = 0;
    let in_progress = 0;
    let done = 0;
    for (const r of hwRequests) {
      if (r.status === 'in_progress') in_progress += 1;
      else if (r.status === 'done') done += 1;
      else pending += 1;
    }
    return {
      pending,
      in_progress,
      done,
      all: hwRequests.length
    };
  }, [hwRequests]);

  const filteredRequests = useMemo(() => {
    const list = hwRequests.filter(r => {
      if (statusFilter === 'all') return true;
      const normStatus = r.status === 'in_progress' || r.status === 'done' ? r.status : 'pending';
      return normStatus === statusFilter;
    });

    return [...list].sort((a, b) => {
      if (statusFilter === 'all') {
        const orderA = STATUS_ORDER[a.status] ?? 1;
        const orderB = STATUS_ORDER[b.status] ?? 1;
        if (orderA !== orderB) return orderA - orderB;
      }
      return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
    });
  }, [hwRequests, statusFilter]);

  const checkOffline = () => isOffline || (typeof navigator !== 'undefined' && navigator.onLine === false);

  const setItemBusy = (reqId, action) => {
    if (!mountedRef.current) return;
    setBusyMap(prev => {
      if (!action) {
        if (!(reqId in prev)) return prev;
        const next = { ...prev };
        delete next[reqId];
        return next;
      }
      return { ...prev, [reqId]: action };
    });
  };

  const selectFilter = nextFilter => {
    userTouchedFilterRef.current = true;
    triggerHaptic('light');
    setStatusFilter(nextFilter);
  };

  const updateRequestStatus = async (reqId, status) => {
    if (!reqId || inFlightIdsRef.current.has(reqId)) return;
    if (!isAdmin) {
      onShowToast?.('Нет прав для этого действия');
      return;
    }
    if (checkOffline()) {
      onShowToast?.('Нет подключения к интернету');
      return;
    }

    inFlightIdsRef.current.add(reqId);
    setItemBusy(reqId, status);
    try {
      const { data, error } = await withTimeout(
        supabase
          .from('homework_requests')
          .update({ status, handled_by: currentUser?.id || null })
          .eq('id', reqId)
          .select('id'),
        20000
      );

      if (error) {
        onShowToast?.('Ошибка: ' + error.message);
        return;
      }
      if (!Array.isArray(data) || !data.length) {
        onShowToast?.('Нет прав для этого действия');
        return;
      }

      triggerHaptic('success');
      triggerHwPushNotification(reqId);
      const msg =
        status === 'in_progress'
          ? 'Запрос взят в работу'
          : status === 'done'
            ? 'Запрос выполнен'
            : 'Статус возвращён в ожидание';
      onShowToast?.(msg);
      await onReloadAll?.();
    } catch (err) {
      onShowToast?.(
        isNetworkFetchError(err)
          ? 'Нет связи с сервером. Проверьте интернет'
          : 'Ошибка: ' + (err?.message || 'не удалось обновить статус')
      );
    } finally {
      inFlightIdsRef.current.delete(reqId);
      setItemBusy(reqId, null);
    }
  };

  const deleteRequest = async (reqId, isCancel = false) => {
    if (!reqId || inFlightIdsRef.current.has(reqId)) return;
    const targetReq = hwRequests.find(r => r.id === reqId);
    const canDelete =
      isAdmin || (targetReq && targetReq.user_id === currentUser?.id && targetReq.status === 'pending');

    if (!canDelete) {
      onShowToast?.('Нет прав для этого действия');
      return;
    }
    if (checkOffline()) {
      onShowToast?.('Нет подключения к интернету');
      return;
    }

    inFlightIdsRef.current.add(reqId);
    setItemBusy(reqId, isCancel ? 'cancel' : 'delete');
    try {
      const { data, error } = await withTimeout(
        supabase.from('homework_requests').delete().eq('id', reqId).select('id'),
        20000
      );

      if (error) {
        onShowToast?.('Ошибка: ' + error.message);
        return;
      }
      if (!Array.isArray(data) || !data.length) {
        onShowToast?.('Нет прав для этого действия');
        return;
      }

      triggerHaptic('medium');
      if (mountedRef.current) setConfirmDeleteReq(null);
      onShowToast?.(isCancel ? 'Запрос отменён' : 'Запрос удалён');
      await onReloadAll?.();
    } catch (err) {
      onShowToast?.(
        isNetworkFetchError(err)
          ? 'Нет связи с сервером. Проверьте интернет'
          : 'Ошибка: ' + (err?.message || 'не удалось удалить запрос')
      );
    } finally {
      inFlightIdsRef.current.delete(reqId);
      setItemBusy(reqId, null);
    }
  };

  if (!hwRequests.length) {
    return (
      <div className="req-empty fade-in-soft">
        <div className="req-empty-icon">
          <Inbox size={24} strokeWidth={1.8} />
        </div>
        <div className="req-empty-title">Запросов пока нет</div>
        <div className="req-empty-sub">
          {isAdmin
            ? 'Когда ученики отправят запрос на ДЗ, он появится здесь.'
            : 'Отправить запрос на ДЗ можно из карточки дня в расписании.'}
        </div>
      </div>
    );
  }

  const filterTabs = [
    { id: 'pending', label: 'Ожидают', count: counts.pending, dot: 'is-pending' },
    { id: 'in_progress', label: 'В работе', count: counts.in_progress, dot: 'is-in_progress' },
    { id: 'done', label: 'Выполнены', count: counts.done, dot: 'is-done' },
    { id: 'all', label: 'Все', count: counts.all, dot: null }
  ];

  const deletingConfirmBusy = Boolean(confirmDeleteReq && busyMap[confirmDeleteReq.id]);

  return (
    <div className="req-root">
      <div className="req-filter-bar">
        <div className="req-filter-rail" role="tablist" aria-label="Фильтр запросов по статусу">
          {filterTabs.map(tab => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`req-filter-pill ${active ? 'is-active' : ''}`}
                onClick={() => selectFilter(tab.id)}
              >
                {tab.dot && <span className={`req-filter-dot ${tab.dot}`} aria-hidden="true" />}
                <span>{tab.label}</span>
                <span className={`req-filter-count ${tab.dot || ''}`}>{tab.count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {filteredRequests.length === 0 ? (
        <div className="req-empty fade-in-soft">
          <div className={`req-empty-icon ${statusFilter === 'pending' ? 'is-green' : ''}`}>
            {statusFilter === 'pending' ? (
              <CheckCircle2 size={24} strokeWidth={1.9} />
            ) : (
              <Inbox size={24} strokeWidth={1.8} />
            )}
          </div>
          <div className="req-empty-title">
            {statusFilter === 'pending'
              ? 'Нет ожидающих запросов'
              : statusFilter === 'in_progress'
                ? 'Нет запросов в работе'
                : 'Выполненных запросов пока нет'}
          </div>
          <div className="req-empty-sub">
            {statusFilter === 'pending'
              ? 'Все входящие запросы уже разобраны.'
              : 'В этой категории пока пусто — выберите другой статус.'}
          </div>
          <button
            type="button"
            className="btn sm accent-soft req-empty-action"
            onClick={() => selectFilter('all')}
          >
            Показать все ({counts.all})
          </button>
        </div>
      ) : (
        <div className="req-list">
          {filteredRequests.map(req => {
            const statusKey = req.status === 'in_progress' || req.status === 'done' ? req.status : 'pending';
            const meta = STATUS_META[statusKey] || STATUS_META.pending;
            const StatusIcon = meta.Icon;

            const dayObj = DAYS.find(d => d.id === Number(req.day_of_week));
            const dayLabel = dayObj?.full || dayObj?.short || '';

            const author = membersMap.get(req.user_id);
            const authorName = author ? safeFullName(author) : 'Ученик';
            const isOwn = req.user_id === currentUser?.id;
            const timeStr = formatRequestTime(req.created_at);

            const handler = req.handled_by ? membersMap.get(req.handled_by) : null;
            const handlerName = handler ? safeFullName(handler) : '';

            const busyAction = busyMap[req.id] || null;
            const isBusy = Boolean(busyAction);
            const canCancelOwn = !isAdmin && isOwn && statusKey === 'pending';

            const subjectText = String(req.subject || '').trim();
            const hasDistinctSubject = Boolean(subjectText) && subjectText !== 'Запрос ДЗ';
            const hasLessonNumber = Number.isFinite(Number(req.lesson_number)) && Number(req.lesson_number) > 0;
            const commentText = String(req.comment || '').trim();
            const { photos, files } = extractRequestAttachments(req);

            return (
              <article
                key={req.id}
                className={`req-card ${meta.cardClass} ${isBusy ? 'is-busy' : ''}`}
              >
                <div className="req-card-head">
                  <div className="req-author">
                    <Avatar
                      profile={author || { id: req.user_id, full_name: authorName }}
                      size={36}
                      onClick={
                        onOpenLightbox && author?.avatar_url
                          ? () => onOpenLightbox([author.avatar_url], 0)
                          : undefined
                      }
                    />
                    <div className="req-author-meta">
                      <div className="req-author-name-row">
                        <span className="req-author-name">{authorName}</span>
                        {isOwn && <span className="req-me-tag">Вы</span>}
                      </div>
                      {timeStr && <div className="req-time">{timeStr}</div>}
                    </div>
                  </div>

                  <div className="req-head-right">
                    <span className={`req-status-pill ${meta.pillClass}`}>
                      <StatusIcon size={12} strokeWidth={2.4} />
                      <span>{meta.label}</span>
                    </span>
                    {isAdmin && (
                      <button
                        type="button"
                        className="req-delete-btn"
                        disabled={isBusy}
                        onClick={() => {
                          triggerHaptic('light');
                          setConfirmDeleteReq(req);
                        }}
                        aria-label="Удалить запрос"
                      >
                        {busyAction === 'delete' ? (
                          <span className="spinner xs" />
                        ) : (
                          <Trash2 size={14} strokeWidth={2.2} />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {(hasDistinctSubject || dayLabel || hasLessonNumber) && (
                  <div className="req-chips">
                    {hasDistinctSubject && (
                      <span className="req-chip is-subject">
                        <BookOpen size={12} strokeWidth={2.2} />
                        <span>{subjectText}</span>
                      </span>
                    )}
                    {dayLabel && (
                      <span className="req-chip is-day">
                        <Calendar size={12} strokeWidth={2.2} />
                        <span>{dayLabel}</span>
                      </span>
                    )}
                    {hasLessonNumber && (
                      <span className="req-chip is-lesson">
                        <Hash size={12} strokeWidth={2.2} />
                        <span>{Number(req.lesson_number)} урок</span>
                      </span>
                    )}
                  </div>
                )}

                <div className={`req-comment ${commentText ? '' : 'is-empty'}`}>
                  {commentText || 'Без дополнительного комментария'}
                </div>

                {(photos.length > 0 || files.length > 0) && (
                  <div className="req-attachments">
                    {photos.length > 0 && (
                      <div className="req-photos">
                        {photos.map((url, idx) =>
                          onOpenLightbox ? (
                            <button
                              key={`${url}-${idx}`}
                              type="button"
                              className="req-photo-thumb"
                              onClick={() => onOpenLightbox(photos, idx)}
                              aria-label={`Открыть фото ${idx + 1}`}
                            >
                              <img src={url} alt={`Вложение ${idx + 1}`} loading="lazy" />
                            </button>
                          ) : (
                            <a
                              key={`${url}-${idx}`}
                              className="req-photo-thumb"
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Открыть фото ${idx + 1}`}
                            >
                              <img src={url} alt={`Вложение ${idx + 1}`} loading="lazy" />
                            </a>
                          )
                        )}
                      </div>
                    )}
                    {files.length > 0 && (
                      <div className="req-files">
                        {files.map((file, idx) => (
                          <a
                            key={`${file.url}-${idx}`}
                            className="req-file-chip"
                            href={file.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <FileText size={13} />
                            <span>{file.name}</span>
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {handlerName && (statusKey === 'in_progress' || statusKey === 'done') && (
                  <div className="req-handler">
                    <UserCheck size={13} />
                    <span>
                      {statusKey === 'in_progress' ? `Взял(а) в работу: ${handlerName}` : `Выполнил(а): ${handlerName}`}
                    </span>
                  </div>
                )}

                {((isAdmin && statusKey !== 'done') || canCancelOwn) && (
                  <div className="req-actions">
                    {isAdmin && statusKey === 'pending' && (
                      <button
                        type="button"
                        className="req-btn req-btn-work"
                        disabled={isBusy}
                        onClick={() => updateRequestStatus(req.id, 'in_progress')}
                      >
                        {busyAction === 'in_progress' ? (
                          <span className="spinner xs" />
                        ) : (
                          <Play size={13} strokeWidth={2.4} />
                        )}
                        <span>Взять в работу</span>
                      </button>
                    )}

                    {isAdmin && statusKey !== 'done' && (
                      <button
                        type="button"
                        className="req-btn req-btn-done"
                        disabled={isBusy}
                        onClick={() => updateRequestStatus(req.id, 'done')}
                      >
                        {busyAction === 'done' ? (
                          <span className="spinner xs on-accent" />
                        ) : (
                          <Check size={14} strokeWidth={2.6} />
                        )}
                        <span>Выполнено</span>
                      </button>
                    )}

                    {isAdmin && statusKey === 'in_progress' && (
                      <button
                        type="button"
                        className="req-btn req-btn-revert"
                        disabled={isBusy}
                        onClick={() => updateRequestStatus(req.id, 'pending')}
                      >
                        {busyAction === 'pending' ? (
                          <span className="spinner xs" />
                        ) : (
                          <RotateCcw size={13} strokeWidth={2.2} />
                        )}
                        <span>В ожидание</span>
                      </button>
                    )}

                    {canCancelOwn && (
                      <button
                        type="button"
                        className="req-btn req-btn-cancel"
                        disabled={isBusy}
                        onClick={() => deleteRequest(req.id, true)}
                      >
                        {busyAction === 'cancel' ? (
                          <span className="spinner xs" />
                        ) : (
                          <X size={14} strokeWidth={2.4} />
                        )}
                        <span>Отменить запрос</span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <BottomSheet
        open={Boolean(confirmDeleteReq)}
        onClose={() => !deletingConfirmBusy && setConfirmDeleteReq(null)}
        title="Удаление запроса"
      >
        <div className="stack">
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 15, lineHeight: 1.45 }}>
            Удалить запрос ДЗ «{confirmDeleteReq?.subject || 'Запрос ДЗ'}»?
          </p>
          <div className="row" style={{ gap: 10 }}>
            <button
              type="button"
              className="btn soft"
              style={{ flex: 1 }}
              disabled={deletingConfirmBusy}
              onClick={() => setConfirmDeleteReq(null)}
            >
              Отмена
            </button>
            <button
              type="button"
              className="btn danger-soft"
              style={{ flex: 1 }}
              disabled={deletingConfirmBusy}
              onClick={() => deleteRequest(confirmDeleteReq.id, false)}
            >
              {deletingConfirmBusy ? (
                <>
                  <span className="spinner xs" />
                  <span>Удаление...</span>
                </>
              ) : (
                'Удалить'
              )}
            </button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
