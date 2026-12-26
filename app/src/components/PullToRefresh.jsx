import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { triggerHaptic } from '../lib/haptics';

const PULL_THRESHOLD = 58;
const MAX_PULL = 92;

export default function PullToRefresh({ onRefresh, disabled = false, children }) {
  const wrapRef = useRef(null);
  const [pullY, setPullY] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const stateRef = useRef({
    active: false,
    locked: false,
    startX: 0,
    startY: 0,
    pullY: 0,
    crossedThreshold: false,
    refreshing: false
  });
  stateRef.current.refreshing = refreshing;

  const latestOnRefreshRef = useRef(onRefresh);
  latestOnRefreshRef.current = onRefresh;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const onTouchStart = e => {
      if (disabledRef.current || stateRef.current.refreshing) return;
      if (e.touches.length !== 1) return;
      if ((window.scrollY || 0) > 2) return;
      if (document.body.classList.contains('sheet-open')) return;
      if (e.target.closest('input, textarea, select, .drag-handle, .sheet-backdrop, .lightbox, .crop-overlay')) return;

      const t = e.touches[0];
      stateRef.current = {
        ...stateRef.current,
        active: true,
        locked: false,
        startX: t.clientX,
        startY: t.clientY,
        pullY: 0,
        crossedThreshold: false
      };
    };

    const onTouchMove = e => {
      const s = stateRef.current;
      if (!s.active || s.refreshing) return;
      if (e.touches.length !== 1 || (window.scrollY || 0) > 2 || document.body.classList.contains('sheet-open')) {
        s.active = false;
        if (s.pullY > 0) {
          s.pullY = 0;
          setPullY(0);
        }
        return;
      }

      const t = e.touches[0];
      const dx = t.clientX - s.startX;
      const dy = t.clientY - s.startY;

      if (!s.locked) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        if (dy > 0 && dy > Math.abs(dx) * 1.25) {
          s.locked = true;
        } else {
          s.active = false;
          return;
        }
      }

      if (dy <= 0) {
        s.pullY = 0;
        setPullY(0);
        return;
      }

      if (e.cancelable) e.preventDefault();
      const damped = Math.min(MAX_PULL, Math.round(Math.pow(dy, 0.76) * 1.55));
      s.pullY = damped;
      if (damped >= PULL_THRESHOLD && !s.crossedThreshold) {
        s.crossedThreshold = true;
        triggerHaptic('light');
      } else if (damped < PULL_THRESHOLD && s.crossedThreshold) {
        s.crossedThreshold = false;
      }
      setPullY(damped);
    };

    const finishPull = async () => {
      const s = stateRef.current;
      if (!s.active) return;
      const finalPull = s.pullY;
      s.active = false;
      s.locked = false;
      s.pullY = 0;
      s.crossedThreshold = false;

      if (finalPull >= PULL_THRESHOLD && !s.refreshing && !disabledRef.current) {
        setRefreshing(true);
        setPullY(52);
        try {
          await Promise.all([
            latestOnRefreshRef.current?.(),
            new Promise(resolve => setTimeout(resolve, 420))
          ]);
        } finally {
          setRefreshing(false);
          setPullY(0);
        }
      } else {
        setPullY(0);
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', finishPull, { passive: true });
    el.addEventListener('touchcancel', finishPull, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', finishPull);
      el.removeEventListener('touchcancel', finishPull);
    };
  }, []);

  const progress = Math.min(1, pullY / PULL_THRESHOLD);
  const showIndicator = pullY > 4 || refreshing;
  const indicatorY = refreshing ? 14 : Math.max(-28, pullY - 36);

  return (
    <div ref={wrapRef} className="ptr-wrap">
      <div
        className={`ptr-indicator ${showIndicator ? 'is-visible' : ''} ${refreshing ? 'is-refreshing' : ''}`}
        style={{
          transform: `translate3d(-50%, ${indicatorY}px, 0) scale(${refreshing ? 1 : 0.72 + progress * 0.28})`,
          opacity: refreshing ? 1 : Math.min(1, progress * 1.15)
        }}
        aria-hidden="true"
      >
        <RefreshCw
          size={17}
          strokeWidth={2.3}
          className={refreshing ? 'spin-icon' : ''}
          style={
            refreshing
              ? undefined
              : {
                  transform: `rotate(${Math.round(progress * 270)}deg)`,
                  color: progress >= 1 ? 'var(--accent)' : 'var(--muted)'
                }
          }
        />
      </div>
      {children}
    </div>
  );
}
