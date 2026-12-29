import React, { useMemo } from 'react';
import { CheckCircle2, Clock, Inbox, RefreshCw } from 'lucide-react';
import HwRequestsList from '../components/HwRequestsList';
import StickyPageHeader from '../components/StickyPageHeader';
import { triggerHaptic } from '../lib/haptics';
import '../styles/requests.css';

function pluralRu(n, one, few, many) {
  const abs = Math.abs(n) % 100;
  const rem = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (rem > 1 && rem < 5) return few;
  if (rem === 1) return one;
  return many;
}

export default function RequestsPage({
  hwRequests = [],
  members = [],
  currentUser,
  currentProfile,
  onReloadAll,
  onShowToast,
  isOffline = false,
  isSyncing = false
}) {
  const isAdmin = currentProfile?.role === 'admin' || currentProfile?.role === 'super_admin';

  const { pendingCount, inProgressCount, doneCount } = useMemo(() => {
    let pending = 0;
    let inProgress = 0;
    let done = 0;
    for (const r of hwRequests) {
      if (r.status === 'in_progress') inProgress += 1;
      else if (r.status === 'done') done += 1;
      else pending += 1;
    }
    return {
      pendingCount: pending,
      inProgressCount: inProgress,
      doneCount: done
    };
  }, [hwRequests]);

  const eyebrowText =
    pendingCount > 0
      ? `Ждут: ${pendingCount} · всего ${hwRequests.length}`
      : inProgressCount > 0
        ? `В работе: ${inProgressCount} · всего ${hwRequests.length}`
        : hwRequests.length > 0
          ? `Все обработаны · ${hwRequests.length}`
          : 'Входящие запросы';

  const summaryTitle =
    pendingCount > 0
      ? `${pendingCount} ${pluralRu(pendingCount, 'запрос ждёт', 'запроса ждут', 'запросов ждут')} проверки`
      : inProgressCount > 0
        ? `${inProgressCount} ${pluralRu(inProgressCount, 'запрос', 'запроса', 'запросов')} в работе`
        : 'Все запросы обработаны';

  const summaryIconClass =
    pendingCount > 0 ? '' : inProgressCount > 0 ? 'is-active' : 'is-clear';

  return (
    <div className="page-wrap">
      <StickyPageHeader
        eyebrow={eyebrowText}
        title="Запросы ДЗ"
        isOffline={isOffline}
        isSyncing={isSyncing}
        onRetrySync={onReloadAll}
        actions={
          onReloadAll ? (
            <button
              type="button"
              className="icon-pill-btn"
              disabled={isSyncing || isOffline}
              onClick={() => {
                triggerHaptic('light');
                onReloadAll();
              }}
              aria-label="Обновить запросы"
            >
              <RefreshCw size={15} className={isSyncing ? 'spin-icon' : ''} />
            </button>
          ) : null
        }
      />

      {hwRequests.length > 0 && (
        <div className="req-summary-card fade-in-soft">
          <div className="req-summary-left">
            <div className={`req-summary-icon ${summaryIconClass}`}>
              {pendingCount > 0 ? (
                <Clock size={18} strokeWidth={2.2} />
              ) : inProgressCount > 0 ? (
                <Inbox size={18} strokeWidth={2.1} />
              ) : (
                <CheckCircle2 size={18} strokeWidth={2.2} />
              )}
            </div>
            <div className="req-summary-text">
              <div className="req-summary-title">{summaryTitle}</div>
              <div className="req-summary-sub">
                Ожидают {pendingCount} · В работе {inProgressCount} · Готово {doneCount}
              </div>
            </div>
          </div>
          <div className="req-summary-ratio" title="Выполнено из общего числа">
            {doneCount}/{hwRequests.length}
          </div>
        </div>
      )}

      <HwRequestsList
        hwRequests={hwRequests}
        members={members}
        currentUser={currentUser}
        isAdmin={isAdmin}
        onReloadAll={onReloadAll}
        onShowToast={onShowToast}
        isOffline={isOffline}
      />
    </div>
  );
}
