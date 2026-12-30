import React from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';

export default function PageHeader({
  eyebrow = '',
  eyebrowKey = null,
  eyebrowDir = 1,
  title,
  actions = null,
  isOffline = false,
  isSyncing = false,
  onRetrySync = null
}) {
  return (
    <>
      <div className={`expand-wrap has-mb ${isOffline ? 'is-open' : ''}`} aria-live="polite">
        <div className="expand-inner">
          <div className="offline-banner">
            <div className="offline-banner-left">
              <WifiOff size={15} />
              <span>Офлайн · показаны сохранённые данные</span>
            </div>
            {onRetrySync && (
              <button
                type="button"
                className="offline-retry-btn"
                disabled={isSyncing}
                tabIndex={isOffline ? 0 : -1}
                onClick={onRetrySync}
              >
                <RefreshCw size={13} className={isSyncing ? 'spin-icon' : ''} />
                <span>{isSyncing ? '...' : 'Повторить'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="page-header">
        <div className="page-title-block">
          {eyebrow && (
            <div
              key={eyebrowKey ?? eyebrow}
              className={`page-eyebrow ${eyebrowKey !== null ? 'page-eyebrow-anim' : ''}`}
              style={eyebrowKey !== null ? { '--eyebrow-dir': eyebrowDir } : undefined}
            >
              {eyebrow}
            </div>
          )}
          <h1 className="page-title">{title}</h1>
        </div>
        {actions && <div className="header-actions">{actions}</div>}
      </div>
    </>
  );
}
