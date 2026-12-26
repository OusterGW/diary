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
  const [scrolled, setScrolled] = useState(false);
  const sentinelRef = useRef(null);

  useEffect(() => {
    let rafId = 0;

    const measure = () => {
      rafId = 0;
      const y = window.scrollY || 0;
      let nextScrolled = y > 36;
      if (stickySubbar && sentinelRef.current) {
        const safeTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-top')) || 0;
        const rect = sentinelRef.current.getBoundingClientRect();
        nextScrolled = rect.top <= 48 + safeTop;
      }
      setScrolled(prev => (prev === nextScrolled ? prev : nextScrolled));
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
  }, [Boolean(stickySubbar), isOffline]);

  return (
    <>
      <header
        className={`ios-compact-bar ${scrolled ? 'is-visible' : ''} ${stickySubbar ? 'has-subbar' : ''}`}
        aria-hidden={!scrolled}
      >
        <div className="ios-compact-bar-inner">
          {isOffline ? (
            <div className="ios-compact-bar-left">
              <span className="ios-compact-offline" title="Офлайн-режим">
                <WifiOff size={13} />
              </span>
            </div>
          ) : (
            <div className="ios-compact-bar-spacer" aria-hidden="true" />
          )}
          <div className="ios-compact-bar-title">{compactTitle || title}</div>
          <div className="ios-compact-bar-right">{actions}</div>
        </div>
        {stickySubbar && <div className="ios-compact-subbar">{stickySubbar}</div>}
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
        <div
          ref={sentinelRef}
          className={`inflow-subbar-wrap ${scrolled ? 'is-hidden' : ''}`}
          aria-hidden={scrolled}
        >
          {stickySubbar}
        </div>
      )}
    </>
  );
}
