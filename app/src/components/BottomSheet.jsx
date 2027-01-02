import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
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

function findScrollableAncestor(target, boundaryEl) {
  let node = target;
  while (node && node !== boundaryEl) {
    if (node instanceof Element) {
      const style = window.getComputedStyle(node);
      const oy = style.overflowY;
      if ((oy === 'auto' || oy === 'scroll') && node.scrollHeight > node.clientHeight + 2) {
        return node;
      }
    }
    node = node.parentElement;
  }
  return null;
}

const INITIAL_DRAG = {
  active: false,
  mode: null, // 'close' | 'expand' | 'collapse'
  y: 0,
  height: 0,
  fullH: 0,
  startH: 0,
  startW: 0
};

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
  onFullScreenChange = null,
  expandable = false,
  floatingAction = null,
  children
}) {
  const isControlledFs = typeof onFullScreenChange === 'function';
  const [internalFs, setInternalFs] = useState(false);
  const effectiveFullScreen = isControlledFs ? Boolean(fullScreen) : Boolean(fullScreen) || internalFs;

  const [rendered, setRendered] = useState(open);
  const [visible, setVisible] = useState(false);
  const [dragState, setDragState] = useState(INITIAL_DRAG);
  const [stackPos, setStackPos] = useState({ isTop: true, isUnder: false });

  const titleId = useId();
  const shellRef = useRef(null);
  const cardRef = useRef(null);
  const lockTokenRef = useRef(Symbol('sheet'));
  const prevFocusRef = useRef(null);

  const dragRef = useRef({
    active: false,
    edgeBack: false,
    inputMode: null, // 'touch' | 'mouse'
    intent: null, // 'close' | 'expand' | 'collapse'
    startX: 0,
    startY: 0,
    startTime: 0,
    startHeight: 0,
    startWidth: 0,
    viewportH: 0,
    wasFullScreen: false,
    fromHead: false,
    innerScrollEl: null,
    lastY: 0,
    lastHeight: 0
  });

  const measuredSizeRef = useRef({ height: 0, width: 0 });
  const prevFullScreenRef = useRef(effectiveFullScreen);
  const animatingFsRef = useRef(false);
  const fsCleanupRef = useRef({ timer: 0, onEnd: null });
  const dragHandoffRef = useRef(null); // { height, width, radius }

  const latestOnBackRef = useRef(onBack);
  latestOnBackRef.current = onBack;
  const latestOnCloseRef = useRef(onClose);
  latestOnCloseRef.current = onClose;
  const latestFullScreenRef = useRef(effectiveFullScreen);
  latestFullScreenRef.current = effectiveFullScreen;
  const latestExpandableRef = useRef(expandable);
  latestExpandableRef.current = expandable;
  const latestSetFsRef = useRef(null);
  latestSetFsRef.current = next => {
    const val = Boolean(next);
    if (isControlledFs) {
      onFullScreenChange?.(val);
    } else {
      setInternalFs(val);
    }
  };

  const clearFsInlineAnim = () => {
    const shell = shellRef.current;
    if (fsCleanupRef.current.timer) {
      clearTimeout(fsCleanupRef.current.timer);
      fsCleanupRef.current.timer = 0;
    }
    if (shell && fsCleanupRef.current.onEnd) {
      shell.removeEventListener('transitionend', fsCleanupRef.current.onEnd);
    }
    fsCleanupRef.current.onEnd = null;
    if (shell) {
      delete shell.dataset.resizing;
      shell.style.transition = '';
      shell.style.height = '';
      shell.style.maxHeight = '';
      shell.style.maxWidth = '';
      shell.style.borderRadius = '';
    }
    animatingFsRef.current = false;
  };

  const animateHeightSnap = (fromH, toH, fromRad = null) => {
    const shell = shellRef.current;
    if (!shell || !fromH || !toH || Math.abs(fromH - toH) <= 2) {
      clearFsInlineAnim();
      return;
    }
    clearFsInlineAnim();
    animatingFsRef.current = true;
    shell.dataset.resizing = 'true';
    shell.style.transition = 'none';
    shell.style.height = `${fromH}px`;
    shell.style.maxHeight = `${Math.max(fromH, toH)}px`;
    if (typeof fromRad === 'number') {
      shell.style.borderRadius = `${fromRad}px ${fromRad}px 0 0`;
    }
    void shell.offsetHeight;
    shell.style.transition =
      'height 0.34s cubic-bezier(0.22, 1, 0.36, 1), border-radius 0.32s cubic-bezier(0.22, 1, 0.36, 1)';
    shell.style.height = `${toH}px`;
    shell.style.borderRadius = '';

    const finish = e => {
      if (e && e.target !== shell) return;
      if (e && e.propertyName !== 'height') return;
      clearFsInlineAnim();
    };
    fsCleanupRef.current.onEnd = finish;
    shell.addEventListener('transitionend', finish);
    fsCleanupRef.current.timer = setTimeout(() => clearFsInlineAnim(), 380);
  };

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
      setDragState(INITIAL_DRAG);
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
        clearFsInlineAnim();
        setRendered(false);
        setDragState(INITIAL_DRAG);
        setInternalFs(false);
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

  // Measure sheet shell size whenever idle so FLIP fullscreen transitions know exact starting dimensions
  useEffect(() => {
    const shell = shellRef.current;
    if (!rendered || !shell) return;
    const updateMeasure = () => {
      if (!shellRef.current || dragRef.current.active || animatingFsRef.current) return;
      const rect = shellRef.current.getBoundingClientRect();
      if (rect.height > 0) {
        measuredSizeRef.current = { height: rect.height, width: rect.width };
      }
    };
    updateMeasure();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(updateMeasure);
      ro.observe(shell);
      return () => ro.disconnect();
    }
    return undefined;
  }, [rendered, effectiveFullScreen]);

  // Smooth FLIP transition between normal sheet and fullscreen sheet (in both directions)
  useLayoutEffect(() => {
    const shell = shellRef.current;
    const prev = prevFullScreenRef.current;
    prevFullScreenRef.current = effectiveFullScreen;

    if (!visible || !shell || prev === effectiveFullScreen) {
      dragHandoffRef.current = null;
      return;
    }

    const handoff = dragHandoffRef.current;
    dragHandoffRef.current = null;

    const fromH = handoff?.height || measuredSizeRef.current.height;
    const fromW = handoff?.width || measuredSizeRef.current.width;
    const startRad =
      typeof handoff?.radius === 'number'
        ? handoff.radius
        : effectiveFullScreen
          ? 28
          : 0;

    clearFsInlineAnim();
    const targetRect = shell.getBoundingClientRect();
    const toH = targetRect.height;
    const toW = targetRect.width;

    if (!fromH || !toH || (Math.abs(fromH - toH) <= 3 && Math.abs(fromW - toW) <= 3)) {
      measuredSizeRef.current = { height: toH, width: toW };
      return;
    }

    animatingFsRef.current = true;
    shell.dataset.resizing = 'true';
    shell.style.transition = 'none';
    shell.style.height = `${fromH}px`;
    shell.style.maxHeight = `${Math.max(fromH, toH)}px`;
    if (fromW > 0 && Math.abs(fromW - toW) > 3) {
      shell.style.maxWidth = `${fromW}px`;
    }
    shell.style.borderRadius = `${startRad}px ${startRad}px 0 0`;

    void shell.offsetHeight;

    shell.style.transition =
      'height 0.42s cubic-bezier(0.22, 1, 0.36, 1), max-width 0.42s cubic-bezier(0.22, 1, 0.36, 1), border-radius 0.38s cubic-bezier(0.22, 1, 0.36, 1)';
    shell.style.height = `${toH}px`;
    shell.style.maxWidth = '';
    shell.style.borderRadius = '';

    const finish = e => {
      if (e && e.target !== shell) return;
      if (e && e.propertyName !== 'height') return;
      clearFsInlineAnim();
      if (shellRef.current) {
        const r = shellRef.current.getBoundingClientRect();
        measuredSizeRef.current = { height: r.height, width: r.width };
      }
    };
    fsCleanupRef.current.onEnd = finish;
    shell.addEventListener('transitionend', finish);
    fsCleanupRef.current.timer = setTimeout(() => {
      clearFsInlineAnim();
      if (shellRef.current) {
        const r = shellRef.current.getBoundingClientRect();
        measuredSizeRef.current = { height: r.height, width: r.width };
      }
    }, 460);
  }, [effectiveFullScreen, visible]);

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
        else latestOnCloseRef.current?.();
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
  }, [visible]);

  useEffect(() => {
    const token = lockTokenRef.current;
    return () => {
      clearFsInlineAnim();
      releaseSheetLock(token);
      unregisterSheetFromStack(token);
    };
  }, []);

  const applyDragGeometry = (dy, st) => {
    const vh = st.viewportH || window.innerHeight || 800;
    if (st.intent === 'close') {
      const clampY = Math.max(0, dy);
      st.lastY = clampY;
      st.lastHeight = 0;
      setDragState({
        active: true,
        mode: 'close',
        y: clampY,
        height: 0,
        fullH: vh,
        startH: st.startHeight,
        startW: st.startWidth
      });
    } else if (st.intent === 'expand') {
      const pullUp = Math.max(0, -dy);
      const nextH = Math.min(vh, Math.max(st.startHeight, st.startHeight + pullUp));
      st.lastY = 0;
      st.lastHeight = nextH;
      setDragState({
        active: true,
        mode: 'expand',
        y: 0,
        height: nextH,
        fullH: vh,
        startH: st.startHeight,
        startW: st.startWidth
      });
    } else if (st.intent === 'collapse') {
      const pullDown = Math.max(0, dy);
      const nextH = Math.max(240, st.startHeight - pullDown);
      st.lastY = 0;
      st.lastHeight = nextH;
      setDragState({
        active: true,
        mode: 'collapse',
        y: 0,
        height: nextH,
        fullH: st.startHeight || vh,
        startH: st.startHeight,
        startW: st.startWidth
      });
    }
  };

  const computeDragRadius = (mode, height, fullH) => {
    if ((mode !== 'expand' && mode !== 'collapse') || !height || !fullH) return 28;
    const distFromTop = Math.max(0, fullH - height);
    return Math.round(28 * Math.min(1, distFromTop / 64));
  };

  const finishDragGesture = (endY, st) => {
    const dy = endY - st.startY;
    const elapsed = Math.max(1, Date.now() - st.startTime);
    const intent = st.intent;
    const lastHeight = st.lastHeight || st.startHeight;
    const vh = st.viewportH || window.innerHeight || 800;

    st.active = false;
    st.inputMode = null;
    st.intent = null;

    if (!intent) {
      setDragState(INITIAL_DRAG);
      return;
    }

    if (intent === 'close') {
      const pullDown = Math.max(0, dy);
      setDragState(INITIAL_DRAG);
      if (pullDown > 110 || (pullDown > 45 && pullDown / elapsed > 0.45)) {
        latestOnCloseRef.current?.();
      }
      return;
    }

    if (intent === 'expand') {
      const pullUp = Math.max(0, -dy);
      const shouldExpand = pullUp > 65 || (pullUp > 30 && pullUp / elapsed > 0.4);
      const rad = computeDragRadius('expand', lastHeight, vh);
      setDragState(INITIAL_DRAG);
      if (shouldExpand) {
        const curWidth = shellRef.current?.getBoundingClientRect().width || st.startWidth;
        dragHandoffRef.current = { height: lastHeight, width: curWidth, radius: rad };
        triggerHaptic('light');
        latestSetFsRef.current?.(true);
      } else {
        animateHeightSnap(lastHeight, st.startHeight, rad);
      }
      return;
    }

    if (intent === 'collapse') {
      const pullDown = Math.max(0, dy);
      const shouldCollapse = pullDown > 75 || (pullDown > 32 && pullDown / elapsed > 0.4);
      const rad = computeDragRadius('collapse', lastHeight, st.startHeight || vh);
      setDragState(INITIAL_DRAG);
      if (shouldCollapse) {
        const curWidth = shellRef.current?.getBoundingClientRect().width || st.startWidth;
        dragHandoffRef.current = { height: lastHeight, width: curWidth, radius: rad };
        triggerHaptic('light');
        latestSetFsRef.current?.(false);
      } else {
        animateHeightSnap(lastHeight, st.startHeight || vh, rad);
      }
    }
  };

  useEffect(() => {
    const el = cardRef.current;
    if (!rendered || !el) return;

    const onTouchMove = e => {
      const st = dragRef.current;
      if (st.inputMode !== 'touch') return;
      const t = e.touches[0];
      if (!t) return;
      const dx = t.clientX - st.startX;
      const dy = t.clientY - st.startY;

      if (st.edgeBack) {
        if (dx > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          if (e.cancelable) e.preventDefault();
        }
        return;
      }

      if (!st.active) {
        if (Math.abs(dy) <= 6 || Math.abs(dy) < Math.abs(dx)) {
          return;
        }
        const inner = st.innerScrollEl;
        const atTop = el.scrollTop <= 2 && (!inner || inner.scrollTop <= 2);
        const atBottom =
          el.scrollTop + el.clientHeight >= el.scrollHeight - 2 &&
          (!inner || inner.scrollTop + inner.clientHeight >= inner.scrollHeight - 2);

        if (st.wasFullScreen) {
          if (dy > 0 && (st.fromHead || atTop)) {
            st.intent = 'collapse';
            st.active = true;
          } else {
            return;
          }
        } else if (dy > 0 && (st.fromHead || atTop)) {
          st.intent = 'close';
          st.active = true;
        } else if (dy < 0 && latestExpandableRef.current && (st.fromHead || atBottom)) {
          st.intent = 'expand';
          st.active = true;
        } else {
          return;
        }
      }

      if (e.cancelable) e.preventDefault();
      applyDragGeometry(dy, st);
    };

    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => el.removeEventListener('touchmove', onTouchMove);
  }, [rendered]);

  useEffect(() => {
    const onMouseMove = e => {
      const st = dragRef.current;
      if (st.inputMode !== 'mouse') return;
      const dy = e.clientY - st.startY;
      if (!st.active) {
        if (Math.abs(dy) <= 4) return;
        if (st.wasFullScreen) {
          if (dy > 0) st.intent = 'collapse';
          else return;
        } else if (dy > 0) {
          st.intent = 'close';
        } else if (dy < 0 && latestExpandableRef.current) {
          st.intent = 'expand';
        } else {
          return;
        }
        st.active = true;
      }
      applyDragGeometry(dy, st);
    };

    const onMouseUp = e => {
      const st = dragRef.current;
      if (st.inputMode !== 'mouse') return;
      finishDragGesture(e.clientY ?? st.startY, st);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('blur', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onMouseUp);
    };
  }, []);

  if (!rendered) return null;

  const isHeaderInteractive = target => Boolean(target?.closest('button, a, input, select, textarea'));

  const handleTouchStart = e => {
    if (e.target?.closest?.('input, textarea, select, [contenteditable]')) return;
    const t = e.touches[0];
    if (!t) return;
    if (onBack && !effectiveFullScreen && t.clientX <= 28) {
      dragRef.current = {
        ...dragRef.current,
        active: false,
        edgeBack: true,
        inputMode: 'touch',
        intent: null,
        startX: t.clientX,
        startY: t.clientY,
        startTime: Date.now()
      };
      return;
    }

    const fromHead = Boolean(e.target.closest('.sheet-head'));
    if (fromHead && isHeaderInteractive(e.target)) return;

    const shellRect = shellRef.current?.getBoundingClientRect();
    dragRef.current = {
      active: false,
      edgeBack: false,
      inputMode: 'touch',
      intent: null,
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      startHeight: shellRect?.height || 0,
      startWidth: shellRect?.width || 0,
      viewportH: window.innerHeight || 800,
      wasFullScreen: latestFullScreenRef.current,
      fromHead,
      innerScrollEl: fromHead ? null : findScrollableAncestor(e.target, cardRef.current),
      lastY: 0,
      lastHeight: shellRect?.height || 0
    };
  };

  const handleTouchEnd = e => {
    const st = dragRef.current;
    if (st.inputMode === 'touch' && st.edgeBack) {
      const endX = e.changedTouches?.[0]?.clientX ?? st.startX;
      const endY = e.changedTouches?.[0]?.clientY ?? st.startY;
      const dx = endX - st.startX;
      const dy = endY - st.startY;
      st.edgeBack = false;
      st.inputMode = null;
      if (dx > 64 && Math.abs(dx) > Math.abs(dy) * 1.25 && latestOnBackRef.current) {
        triggerHaptic('light');
        latestOnBackRef.current();
      }
      return;
    }
    if (st.inputMode !== 'touch') return;
    const endY = e.changedTouches?.[0]?.clientY ?? st.startY;
    finishDragGesture(endY, st);
  };

  const handleHeadMouseDown = e => {
    if (e.button !== 0 || isHeaderInteractive(e.target)) return;
    const shellRect = shellRef.current?.getBoundingClientRect();
    dragRef.current = {
      active: false,
      edgeBack: false,
      inputMode: 'mouse',
      intent: null,
      startX: e.clientX,
      startY: e.clientY,
      startTime: Date.now(),
      startHeight: shellRect?.height || 0,
      startWidth: shellRect?.width || 0,
      viewportH: window.innerHeight || 800,
      wasFullScreen: latestFullScreenRef.current,
      fromHead: true,
      innerScrollEl: null,
      lastY: 0,
      lastHeight: shellRect?.height || 0
    };
  };

  let shellStyle;
  if (visible && dragState.active) {
    if (dragState.mode === 'close') {
      shellStyle = { transform: `translate3d(0, ${dragState.y}px, 0)` };
    } else if ((dragState.mode === 'expand' || dragState.mode === 'collapse') && dragState.height > 0) {
      const rad = computeDragRadius(dragState.mode, dragState.height, dragState.fullH);
      const maxH = Math.max(dragState.fullH || 800, 1);
      const baseH = Math.min(dragState.startH || maxH * 0.7, maxH);
      const progress = Math.max(0, Math.min(1, (dragState.height - baseH) / Math.max(1, maxH - baseH)));
      const desktopTargetW = window.innerWidth || dragState.startW;
      const interpW =
        dragState.startW > 0 && desktopTargetW > dragState.startW && dragState.mode === 'expand'
          ? Math.round(dragState.startW + (desktopTargetW - dragState.startW) * progress)
          : null;
      shellStyle = {
        height: `${dragState.height}px`,
        maxHeight: `${dragState.height}px`,
        borderRadius: `${rad}px ${rad}px 0 0`,
        ...(interpW ? { maxWidth: `${interpW}px` } : {})
      };
    }
  }

  const isHeightDragging = dragState.active && (dragState.mode === 'expand' || dragState.mode === 'collapse');

  const renderedRightExtra =
    rightExtra ||
    (onBack ? (
      <button type="button" className="sheet-circle-btn" onClick={onClose} aria-label="Закрыть">
        <X size={17} strokeWidth={2.3} />
      </button>
    ) : null);

  return createPortal(
    <div
      className={`sheet-backdrop ${visible ? 'open' : ''} ${effectiveFullScreen ? 'is-fullscreen' : ''}`}
      onClick={e => {
        if (e.target === e.currentTarget) latestOnCloseRef.current?.();
      }}
    >
      <div
        ref={shellRef}
        className={`sheet-shell ${effectiveFullScreen ? 'is-fullscreen' : ''} ${dragState.active ? 'is-dragging' : ''} ${isHeightDragging ? 'is-resizing' : ''} ${visible && stackPos.isUnder ? 'is-stacked-under' : ''}`}
        style={shellStyle}
      >
        <div
          ref={cardRef}
          tabIndex={-1}
          className={`sheet-card ${effectiveFullScreen ? 'is-fullscreen' : ''} ${dragState.active ? 'is-dragging' : ''} ${isHeightDragging ? 'is-resizing' : ''}`}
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
        {floatingAction ? <div className="sheet-floating-action">{floatingAction}</div> : null}
        <div className="sheet-skirt" aria-hidden="true" />
      </div>
    </div>,
    document.body
  );
}
