import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, X } from 'lucide-react';
import { triggerHaptic } from '../lib/haptics';

const activeSheetLocks = new Set();
const openSheetOrder = [];
const stackListeners = new Set();

function notifyStackListeners() {
  for (const listener of stackListeners) {
    listener();
  }
}

export function acquireSheetLock(token) {
  if (!token) return;
  activeSheetLocks.add(token);
  document.body.classList.add('sheet-open');
}

export function releaseSheetLock(token) {
  if (!token) return;
  activeSheetLocks.delete(token);
  if (activeSheetLocks.size === 0) {
    document.body.classList.remove('sheet-open');
  }
}

function registerSheetInStack(token) {
  if (!token || openSheetOrder.includes(token)) return;
  openSheetOrder.push(token);
  notifyStackListeners();
}

function unregisterSheetFromStack(token) {
  const idx = openSheetOrder.indexOf(token);
  if (idx !== -1) {
    openSheetOrder.splice(idx, 1);
    notifyStackListeners();
  }
}

export default function BottomSheet({
  open,
  onClose,
  title,
  leftExtra = null,
  rightExtra = null,
  onBack = null,
  backLabel = 'Назад',
  viewKey = null,
  viewDir = 'push',
  fullScreen = false,
  children
}) {
  const [rendered, setRendered] = useState(open);
  const [visible, setVisible] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [stackPos, setStackPos] = useState({ isTop: true, isUnder: false });
  const [vvBox, setVvBox] = useState(null);

  const titleId = useId();
  const cardRef = useRef(null);
  const lockTokenRef = useRef(Symbol('sheet'));
  const prevFocusRef = useRef(null);
  const dragRef = useRef({ active: false, startX: 0, startY: 0, startTime: 0, mode: null, fromHead: false });
  const latestOnBackRef = useRef(onBack);
  latestOnBackRef.current = onBack;

  useEffect(() => {
    const syncStack = () => {
      const token = lockTokenRef.current;
      const idx = openSheetOrder.indexOf(token);
      if (idx === -1) {
        setStackPos(prev => (prev.isTop && !prev.isUnder ? prev : { isTop: true, isUnder: false }));
        return;
      }
      const isTop = idx === openSheetOrder.length - 1;
      const isUnder = !isTop;
      setStackPos(prev => (prev.isTop === isTop && prev.isUnder === isUnder ? prev : { isTop, isUnder }));
    };
    stackListeners.add(syncStack);
    syncStack();
    return () => {
      stackListeners.delete(syncStack);
    };
  }, []);

  useEffect(() => {
    const token = lockTokenRef.current;
    if (open) {
      if (!rendered && typeof document !== 'undefined') {
        prevFocusRef.current = document.activeElement;
      }
      registerSheetInStack(token);
      setRendered(true);
      setDragY(0);
      setDragging(false);
      let raf1 = 0;
      let raf2 = 0;
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    } else {
      unregisterSheetFromStack(token);
      setVisible(false);
      const timer = setTimeout(() => {
        setRendered(false);
        const prev = prevFocusRef.current;
        prevFocusRef.current = null;
        if (prev && prev.isConnected && typeof prev.focus === 'function') {
          try {
            prev.focus({ preventScroll: true });
          } catch (e) {}
        }
      }, 460);
      return () => clearTimeout(timer);
    }
  }, [open]);

  useEffect(() => {
    const token = lockTokenRef.current;
    if (!visible) {
      releaseSheetLock(token);
      return;
    }
    acquireSheetLock(token);
    if (cardRef.current && !cardRef.current.contains(document.activeElement)) {
      try {
        cardRef.current.focus({ preventScroll: true });
      } catch (e) {}
    }
    const onKeyDown = e => {
      const idx = openSheetOrder.indexOf(token);
      const isTop = idx === -1 || idx === openSheetOrder.length - 1;
      if (!isTop) return;
      if (e.key === 'Escape') {
        if (latestOnBackRef.current) latestOnBackRef.current();
        else onClose?.();
        return;
      }
      if (e.key === 'Tab' && cardRef.current) {
        const focusables = Array.from(
          cardRef.current.querySelectorAll(
            'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
          )
        ).filter(el => el.offsetParent !== null);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === cardRef.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      releaseSheetLock(token);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [visible, onClose]);

  useEffect(() => {
    const token = lockTokenRef.current;
    return () => {
      releaseSheetLock(token);
      unregisterSheetFromStack(token);
    };
  }, []);

  useEffect(() => {
    if (!visible || typeof window === 'undefined' || !window.visualViewport) {
      setVvBox(null);
      return;
    }
    const vv = window.visualViewport;
    const syncViewport = () => {
      const h = Math.round(vv.height);
      const top = Math.max(0, Math.round(vv.offsetTop));
      const keyboardOpen = h < window.innerHeight - 60;
      if (keyboardOpen || fullScreen) {
        setVvBox({ height: h, top });
      } else {
        setVvBox(null);
      }
    };
    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    return () => {
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
    };
  }, [visible, fullScreen]);

  useEffect(() => {
    const el = cardRef.current;
    if (!rendered || !el) return;
    const onTouchMove = e => {
      const st = dragRef.current;
      if (st.mode !== 'touch') return;
      const t = e.touches[0];
      if (!t) return;
      const dx = t.clientX - st.startX;
      const dy = t.clientY - st.startY;

      if (st.mode === 'touch' && st.edgeBack) {
        if (dx > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          if (e.cancelable) e.preventDefault();
        }
        return;
      }

      if (!st.active) {
        if (dy > 8 && Math.abs(dy) >= Math.abs(dx) && el.scrollTop <= 2) {
          st.active = true;
          setDragging(true);
        } else {
          return;
        }
      }

      if (dy >= 0) {
        if (e.cancelable) e.preventDefault();
        setDragY(dy);
      } else if (st.fromHead || el.scrollTop <= 0) {
        if (e.cancelable) e.preventDefault();
        // Upward elastic rubber-band resistance
        setDragY(-Math.round(Math.pow(Math.abs(dy), 0.65) * 1.6));
      }
    };
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => el.removeEventListener('touchmove', onTouchMove);
  }, [rendered]);

  useEffect(() => {
    const onMouseMove = e => {
      if (!dragRef.current.active || dragRef.current.mode !== 'mouse') return;
      const rawDy = e.clientY - dragRef.current.startY;
      const dy = rawDy >= 0 ? rawDy : -Math.round(Math.pow(Math.abs(rawDy), 0.65) * 1.6);
      setDragY(dy);
    };
    const onMouseUp = e => {
      if (!dragRef.current.active || dragRef.current.mode !== 'mouse') return;
      const dy = Math.max(0, e.clientY - dragRef.current.startY);
      const elapsed = Math.max(1, Date.now() - dragRef.current.startTime);
      dragRef.current.active = false;
      setDragging(false);
      setDragY(0);
      if (dy > 110 || (dy > 45 && dy / elapsed > 0.45)) {
        onClose?.();
      }
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('blur', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onMouseUp);
    };
  }, [onClose]);

  if (!rendered) return null;

  const isHeaderInteractive = target => Boolean(target?.closest('button, a, input, select, textarea'));

  const handleTouchStart = e => {
    if (fullScreen) return;
    const t = e.touches[0];
    if (!t) return;
    if (onBack && t.clientX <= 28) {
      dragRef.current = {
        active: false,
        edgeBack: true,
        startX: t.clientX,
        startY: t.clientY,
        startTime: Date.now(),
        mode: 'touch',
        fromHead: false
      };
      return;
    }

    const fromHead = Boolean(e.target.closest('.sheet-head'));
    if (fromHead && isHeaderInteractive(e.target)) return;
    if (!fromHead && (cardRef.current?.scrollTop || 0) > 2) return;
    dragRef.current = {
      active: fromHead,
      edgeBack: false,
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      mode: 'touch',
      fromHead
    };
    if (fromHead) setDragging(true);
  };

  const handleTouchEnd = e => {
    const st = dragRef.current;
    if (st.mode === 'touch' && st.edgeBack) {
      const endX = e.changedTouches?.[0]?.clientX ?? st.startX;
      const endY = e.changedTouches?.[0]?.clientY ?? st.startY;
      const dx = endX - st.startX;
      const dy = endY - st.startY;
      st.edgeBack = false;
      st.mode = null;
      if (dx > 64 && Math.abs(dx) > Math.abs(dy) * 1.25 && latestOnBackRef.current) {
        triggerHaptic('light');
        latestOnBackRef.current();
      }
      return;
    }
    if (st.mode !== 'touch' || !st.active) {
      st.active = false;
      st.mode = null;
      return;
    }
    const endY = e.changedTouches?.[0]?.clientY ?? st.startY;
    const dy = Math.max(0, endY - st.startY);
    const elapsed = Math.max(1, Date.now() - st.startTime);
    st.active = false;
    st.mode = null;
    setDragging(false);
    setDragY(0);
    if (dy > 110 || (dy > 45 && dy / elapsed > 0.45)) {
      onClose?.();
    }
  };

  const handleHeadMouseDown = e => {
    if (fullScreen || e.button !== 0 || isHeaderInteractive(e.target)) return;
    dragRef.current = {
      active: true,
      edgeBack: false,
      startX: e.clientX,
      startY: e.clientY,
      startTime: Date.now(),
      mode: 'mouse',
      fromHead: true
    };
    setDragging(true);
  };

  const renderedRightExtra =
    rightExtra ||
    (onBack ? (
      <button type="button" className="sheet-circle-btn" onClick={onClose} aria-label="Закрыть">
        <X size={17} strokeWidth={2.3} />
      </button>
    ) : null);

  const backdropStyle =
    visible && vvBox
      ? { height: `${vvBox.height}px`, top: `${vvBox.top}px`, bottom: 'auto' }
      : undefined;

  return createPortal(
    <div
      className={`sheet-backdrop ${visible ? 'open' : ''} ${fullScreen ? 'is-fullscreen' : ''}`}
      style={backdropStyle}
      onClick={e => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        ref={cardRef}
        tabIndex={-1}
        className={`sheet-card ${fullScreen ? 'is-fullscreen' : ''} ${dragging ? 'is-dragging' : ''} ${visible && stackPos.isUnder ? 'is-stacked-under' : ''}`}
        style={visible && dragging ? { transform: `translate3d(0, ${dragY}px, 0)` } : undefined}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="sheet-head" onMouseDown={handleHeadMouseDown}>
          <div className="sheet-head-left">
            {onBack ? (
              <button
                type="button"
                className="sheet-back-btn"
                onClick={() => {
                  triggerHaptic('light');
                  onBack();
                }}
                aria-label={backLabel}
              >
                <ChevronLeft size={19} strokeWidth={2.4} />
                <span>{backLabel}</span>
              </button>
            ) : (
              <button type="button" className="sheet-circle-btn" onClick={onClose} aria-label="Закрыть">
                <X size={17} strokeWidth={2.3} />
              </button>
            )}
            {leftExtra}
          </div>
          <h3 id={titleId} className="sheet-head-title">{title}</h3>
          <div className="sheet-head-right">{renderedRightExtra}</div>
        </div>
        {viewKey ? (
          <div key={viewKey} className={`sheet-view-anim ${viewDir === 'back' ? 'is-pop' : 'is-push'}`}>
            {children}
          </div>
        ) : (
          children
        )}
      </div>
    </div>,
    document.body
  );
}
