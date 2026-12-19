import React, { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import BottomSheet from './BottomSheet';
import { DAYS, safeFullName, supabase } from '../lib/supabase';
import { triggerHwPushNotification } from '../services/push';

export default function HwRequestsList({
  hwRequests = [],
  members = [],
  currentUser,
  isAdmin = false,
  onReloadAll,
  onShowToast
}) {
  const [updatingId, setUpdatingId] = useState(null);
  const [confirmDeleteReq, setConfirmDeleteReq] = useState(null);
  const membersMap = useMemo(() => new Map(members.map(m => [m.id, m])), [members]);

  const { activeRequests, doneRequests } = useMemo(() => {
    const inProgress = [];
    const pending = [];
    const done = [];
    for (const r of hwRequests) {
      if (r.status === 'in_progress') inProgress.push(r);
      else if (r.status === 'done') done.push(r);
      else pending.push(r);
    }
    const byNewest = (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0);
    inProgress.sort(byNewest);
    pending.sort(byNewest);
    done.sort(byNewest);
    return {
      activeRequests: [...inProgress, ...pending],
      doneRequests: done
    };
  }, [hwRequests]);

  const updateRequestStatus = async (reqId, status) => {
    if (updatingId) return;
    setUpdatingId(reqId);
    try {
      const { data, error } = await supabase
        .from('homework_requests')
        .update({ status, handled_by: currentUser?.id || null })
        .eq('id', reqId)
        .select('id');
      if (error) {
        onShowToast?.('Ошибка: ' + error.message);
        return;
      }
      if (!Array.isArray(data) || !data.length) {
        onShowToast?.('Нет прав для этого действия');
        return;
      }
      triggerHwPushNotification(reqId);
      await onReloadAll?.();
    } finally {
      setUpdatingId(null);
    }
  };

  const deleteRequest = async (reqId, isCancel = false) => {
    if (updatingId) return;
    setUpdatingId(reqId);
    try {
      const { data, error } = await supabase
        .from('homework_requests')
        .delete()
        .eq('id', reqId)
        .select('id');
      if (error) {
        onShowToast?.('Ошибка: ' + error.message);
        return;
      }
      if (!Array.isArray(data) || !data.length) {
        onShowToast?.('Нет прав для этого действия');
        return;
      }
      setConfirmDeleteReq(null);
      onShowToast?.(isCancel ? 'Запрос отменён' : 'Запрос удалён');
      await onReloadAll?.();
    } finally {
      setUpdatingId(null);
    }
  };

  if (!hwRequests.length) {
    return <div className="empty-state">Запросов пока нет</div>;
  }

  return (
    <div className="stack">
      {activeRequests.map(req => {
        const reqDay = DAYS.find(d => d.id === Number(req.day_of_week))?.short || '';
        const author = membersMap.get(req.user_id);
        const authorName = author ? safeFullName(author) : 'Ученик';
        const timeStr = req.created_at
          ? new Date(req.created_at).toLocaleString('ru-RU', {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit'
            })
          : '';
        const busy = updatingId === req.id;
        const canCancelOwn = !isAdmin && req.user_id === currentUser?.id && req.status === 'pending';

        return (
          <div key={req.id} className="ios-group" style={{ marginBottom: 0, padding: 14 }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 4 }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 15, fontWeight: 700, wordBreak: 'break-word' }}>
                  {req.subject}
                  {reqDay ? ` · ${reqDay}` : ''}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 2 }}>
                  {authorName}
                  {timeStr ? ` · ${timeStr}` : ''}
                </div>
              </div>
              <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                <span className={`badge ${req.status === 'in_progress' ? 'blue' : 'orange'}`}>
                  {req.status === 'in_progress' ? 'В работе' : 'Ожидает'}
                </span>
                {isAdmin && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmDeleteReq(req)}
                    aria-label="Удалить запрос"
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: '50%',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: 'var(--red-soft)',
                      color: 'var(--red)'
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>

            {req.comment && (
              <div style={{ fontSize: 14, color: 'var(--text-secondary)', marginTop: 6, whiteSpace: 'pre-wrap' }}>
                {req.comment}
              </div>
            )}

            {(isAdmin || canCancelOwn) && (
              <div className="row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
                {isAdmin && req.status === 'pending' && (
                  <button
                    type="button"
                    className="btn sm soft"
                    disabled={busy}
                    onClick={() => updateRequestStatus(req.id, 'in_progress')}
                  >
                    Взять в работу
                  </button>
                )}
                {isAdmin && (
                  <button
                    type="button"
                    className="btn sm"
                    disabled={busy}
                    onClick={() => updateRequestStatus(req.id, 'done')}
                  >
                    Выполнено
                  </button>
                )}
                {canCancelOwn && (
                  <button
                    type="button"
                    className="btn sm danger-soft"
                    disabled={busy}
                    onClick={() => deleteRequest(req.id, true)}
                  >
                    Отменить
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}

      {doneRequests.length > 0 && (
        <div className="stack" style={{ gap: 6, marginTop: activeRequests.length > 0 ? 4 : 0 }}>
          <div className="ios-section-label">Выполненные ({doneRequests.length})</div>
          <div className="ios-group" style={{ marginBottom: 0 }}>
            {doneRequests.map(req => {
              const reqDay = DAYS.find(d => d.id === Number(req.day_of_week))?.short || '';
              const author = membersMap.get(req.user_id);
              const authorName = author ? safeFullName(author) : 'Ученик';
              const busy = updatingId === req.id;

              return (
                <div
                  key={req.id}
                  className="ios-row"
                  style={{ minHeight: 42, padding: '8px 14px', opacity: 0.72 }}
                >
                  <div className="ios-row-text">
                    <div
                      className="ios-row-title"
                      style={{
                        fontSize: 13.5,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {req.subject}
                      {reqDay ? ` · ${reqDay}` : ''}
                    </div>
                    <div
                      className="ios-row-sub"
                      style={{
                        fontSize: 12,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {authorName}
                      {req.comment ? ` · ${req.comment}` : ''}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                    <span className="badge green" style={{ fontSize: 11, padding: '2px 7px' }}>
                      Добавлено
                    </span>
                    {isAdmin && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmDeleteReq(req)}
                        aria-label="Удалить запрос"
                        style={{
                          width: 26,
                          height: 26,
                          borderRadius: '50%',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: 'var(--red-soft)',
                          color: 'var(--red)'
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <BottomSheet
        open={Boolean(confirmDeleteReq)}
        onClose={() => !updatingId && setConfirmDeleteReq(null)}
        title="Удаление запроса"
      >
        <div className="stack">
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
            Удалить запрос ДЗ «{confirmDeleteReq?.subject}»?
          </p>
          <div className="row" style={{ gap: 10 }}>
            <button
              type="button"
              className="btn soft"
              style={{ flex: 1 }}
              disabled={Boolean(updatingId)}
              onClick={() => setConfirmDeleteReq(null)}
            >
              Отмена
            </button>
            <button
              type="button"
              className="btn danger-soft"
              style={{ flex: 1 }}
              disabled={Boolean(updatingId)}
              onClick={() => deleteRequest(confirmDeleteReq.id, false)}
            >
              {updatingId === confirmDeleteReq?.id ? 'Удаление...' : 'Удалить'}
            </button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
