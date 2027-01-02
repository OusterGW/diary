import React, { useEffect, useRef, useState } from 'react';
import { triggerHaptic } from '../lib/haptics';

const PULL_THRESHOLD = 64;
const REFRESH_HOLD_Y = 58;
const MAX_PULL = 115;
const SPOKES = 8;

export default function PullToRefresh({ onRefresh, disabled = false, children }) {
  const wrapRef = useRef(null);
  const [pullY, setPullY] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [settling, setSettling] = useState(false);
  const settleTimerRef = useRef(0);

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

    const scheduleSettleClear = () => {
      clearTimeout(settleTimerRef.current);
      setSettling(true);
      settleTimerRef.current = setTimeout(() => {
        setSettling(false);
      }, 350);
    };

    const onTouchStart = e => {
      if (disabledRef.current || stateRef.current.refreshing) return;
      if (e.touches.length !== 1) return;
      if ((window.scrollY || 0) > 2) return;
      if (document.body.classList.contains('sheet-open')) return;
      if (e.target.closest('input, textarea, select, .drag-handle, .sheet-backdrop, .lightbox, .crop-overlay')) return;

      clearTimeout(settleTimerRef.current);
      setSettling(false);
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
        setDragging(false);
        if (s.pullY > 0) {
          s.pullY = 0;
          setPullY(0);
          scheduleSettleClear();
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
          setDragging(true);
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
      const damped = Math.min(MAX_PULL, Math.round((dy * 0.48) / (1 + dy / 420)));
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
      setDragging(false);

      if (finalPull >= PULL_THRESHOLD && !s.refreshing && !disabledRef.current) {
        setRefreshing(true);
        setPullY(REFRESH_HOLD_Y);
        try {
          await Promise.all([
            latestOnRefreshRef.current?.(),
            new Promise(resolve => setTimeout(resolve, 520))
          ]);
        } finally {
          setRefreshing(false);
          setPullY(0);
          scheduleSettleClear();
        }
      } else if (finalPull > 0) {
        setPullY(0);
        scheduleSettleClear();
      } else {
        setPullY(0);
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', finishPull, { passive: true });
    el.addEventListener('touchcancel', finishPull, { passive: true });
    return () => {
      clearTimeout(settleTimerRef.current);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', finishPull);
      el.removeEventListener('touchcancel', finishPull);
    };
  }, []);

  const progress = Math.min(1, pullY / PULL_THRESHOLD);
  const showIndicator = pullY > 4 || refreshing;
  const hasTransform = pullY > 0 || refreshing || settling;

  return (
    <div ref={wrapRef} className="ptr-wrap">
      <div
        className={`ptr-ios-stage ${showIndicator ? 'is-visible' : ''} ${refreshing ? 'is-refreshing' : ''}`}
        style={{
          height: `${Math.max(0, pullY)}px`,
          transition: dragging ? 'none' : 'height 0.34s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease'
        }}
        aria-hidden="true"
      >
        <div
          className={`ptr-ios-spinner ${refreshing ? 'is-spinning' : ''}`}
          style={{
            transform: `scale(${refreshing ? 1 : 0.78 + progress * 0.24})`,
            opacity: refreshing ? 1 : Math.min(1, progress * 1.25)
          }}
        >
          {Array.from({ length: SPOKES }, (_, i) => {
            const spokeThreshold = (i + 1) / SPOKES;
            const spokeOpacity = refreshing
              ? undefined
              : progress >= spokeThreshold
                ? 0.85
                : Math.max(0, (progress - i / SPOKES) * SPOKES * 0.85);
            return (
              <span
                key={i}
                className="ptr-ios-spoke"
                style={{
                  '--spoke-idx': i,
                  opacity: spokeOpacity
                }}
              />
            );
          })}
        </div>
      </div>
      <div
        className="ptr-content"
        style={
          hasTransform
            ? {
                transform: `translate3d(0, ${pullY}px, 0)`,
                transition: dragging ? 'none' : 'transform 0.34s cubic-bezier(0.22, 1, 0.36, 1)'
              }
            : undefined
        }
      >
        {children}
      </div>
    </div>
  );
}
