import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';

export default function StickyPageHeader({
  eyebrow = '',
  eyebrowKey = null,
  eyebrowDir = 1,
  title,
  compactTitle = '',
  actions = null,
  stickySubbar = null,
  isOffline = false,
  isSyncing = false,
  onRetrySync = null
}) {
  const [scrolled, setScrolled] = useState(() => (typeof window !== 'undefined' ? (window.scrollY || 0) > 36 : false));
  const [subbarStuck, setSubbarStuck] = useState(false);
  const sentinelRef = useRef(null);

  useEffect(() => {
    let rafId = 0;

    const measure = () => {
      rafId = 0;
      const y = window.scrollY || 0;
      const nextScrolled = y > 36;
      setScrolled(prev => (prev === nextScrolled ? prev : nextScrolled));

      if (sentinelRef.current) {
        const safeTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-top')) || 0;
        const rect = sentinelRef.current.getBoundingClientRect();
        const nextStuck = rect.top <= 45 + safeTop;
        setSubbarStuck(prev => (prev === nextStuck ? prev : nextStuck));
      }
    };

    const onScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [Boolean(stickySubbar)]);

  return (
    <>
      <header
        className={`ios-compact-bar ${scrolled ? 'is-visible' : ''} ${stickySubbar && subbarStuck ? 'has-subbar' : ''}`}
        aria-hidden={!scrolled}
      >
        <div className="ios-compact-bar-inner">
          <div className="ios-compact-bar-left">
            {isOffline && (
              <span className="ios-compact-offline" title="Офлайн-режим">
                <WifiOff size={13} />
              </span>
            )}
          </div>
          <div className="ios-compact-bar-title">{compactTitle || title}</div>
          <div className="ios-compact-bar-right">{actions}</div>
        </div>
      </header>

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

      {stickySubbar && (
        <>
          <div ref={sentinelRef} className="sticky-subbar-sentinel" aria-hidden="true" />
          <div className={`sticky-subbar-wrap ${subbarStuck ? 'is-stuck' : ''}`}>
            {stickySubbar}
          </div>
        </>
      )}
    </>
  );
}
