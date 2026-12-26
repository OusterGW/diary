import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function getTouchDist(touches) {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.hypot(dx, dy);
}

export default function Lightbox({ images = [], index = 0, onClose, onChangeIndex }) {
  const isOpen = Array.isArray(images) && images.length > 0;
  const safeIndex = Math.max(0, Math.min(index, Math.max(0, images.length - 1)));

  const overlayRef = useRef(null);
  const trackRef = useRef(null);
  const activeImgRef = useRef(null);
  const closeTimerRef = useRef(null);
  const wasOpenRef = useRef(false);
  const prevFocusRef = useRef(null);
  const swipedToRef = useRef(null);

  const viewRef = useRef({ scale: 1, x: 0, y: 0 });
  const gestureRef = useRef({
    mode: 'idle',
    startX: 0,
    startY: 0,
    startTime: 0,
    baseX: 0,
    baseY: 0,
    pinchDist: 0,
    pinchScale: 1,
    pinchMidX: 0,
    pinchMidY: 0,
    lastTapTime: 0,
    lastTapX: 0,
    lastTapY: 0,
    dx: 0,
    dy: 0,
    mouseDragging: false,
    movedDuringDrag: false
  });

  const latestPropsRef = useRef({ safeIndex, images, onClose, onChangeIndex });
  latestPropsRef.current = { safeIndex, images, onClose, onChangeIndex };

  const clampPan = useCallback((x, y, scale) => {
    if (scale <= 1.01) return { x: 0, y: 0 };
    const img = activeImgRef.current;
    const baseW = img?.clientWidth || window.innerWidth * 0.9;
    const baseH = img?.clientHeight || window.innerHeight * 0.7;
    const maxX = Math.max(0, (baseW * scale - window.innerWidth) / 2 + 24);
    const maxY = Math.max(0, (baseH * scale - window.innerHeight) / 2 + 24);
    return {
      x: clamp(x, -maxX, maxX),
      y: clamp(y, -maxY, maxY)
    };
  }, []);

  const applyView = useCallback((withTransition = false) => {
    const img = activeImgRef.current;
    if (!img) return;
    const { scale, x, y } = viewRef.current;
    img.style.transition = withTransition ? 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
    img.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
  }, []);

  useLayoutEffect(() => {
    clearTimeout(closeTimerRef.current);
    if (!isOpen) {
      wasOpenRef.current = false;
      swipedToRef.current = null;
      return;
    }

    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;

    viewRef.current = { scale: 1, x: 0, y: 0 };
    if (trackRef.current) {
      trackRef.current.querySelectorAll('.lightbox-img').forEach(img => {
        img.style.transition = 'none';
        img.style.transform = 'translate3d(0, 0, 0) scale(1)';
      });
    }
    if (overlayRef.current) {
      overlayRef.current.style.transition = 'none';
      overlayRef.current.style.backgroundColor = 'rgba(0, 0, 0, 0.94)';
    }

    if (trackRef.current) {
      if (swipedToRef.current === safeIndex) {
        swipedToRef.current = null;
      } else {
        swipedToRef.current = null;
        trackRef.current.style.transition = justOpened ? 'none' : 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
        trackRef.current.style.transform = `translate3d(${-safeIndex * 100}%, 0, 0)`;
      }
    }
  }, [isOpen, safeIndex]);

  useEffect(() => {
    if (isOpen) {
      prevFocusRef.current = document.activeElement;
      overlayRef.current?.focus?.({ preventScroll: true });
      return;
    }
    const prev = prevFocusRef.current;
    prevFocusRef.current = null;
    if (prev && prev.isConnected && typeof prev.focus === 'function') {
      try {
        prev.focus({ preventScroll: true });
      } catch (e) {}
    }
  }, [isOpen]);

  useEffect(() => () => {
    clearTimeout(closeTimerRef.current);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = e => {
      if (e.key === 'Escape') onClose?.();
      if (e.key === 'ArrowLeft' && safeIndex > 0) onChangeIndex?.(safeIndex - 1);
      if (e.key === 'ArrowRight' && safeIndex < images.length - 1) onChangeIndex?.(safeIndex + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, safeIndex, images.length, onClose, onChangeIndex]);

  useEffect(() => {
    const el = overlayRef.current;
    if (!isOpen || !el) return;

    const onTouchStart = e => {
      if (e.target.closest('button')) return;
      if (trackRef.current && viewRef.current.scale <= 1.05) {
        trackRef.current.style.transition = 'none';
        trackRef.current.style.transform = `translate3d(${-latestPropsRef.current.safeIndex * 100}%, 0, 0)`;
      }

      const g = gestureRef.current;
      if (e.touches.length === 2) {
        g.mode = 'pinch';
        g.pinchDist = Math.max(1, getTouchDist(e.touches));
        g.pinchScale = viewRef.current.scale;
        g.baseX = viewRef.current.x;
        g.baseY = viewRef.current.y;
        g.pinchMidX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - window.innerWidth / 2;
        g.pinchMidY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - window.innerHeight / 2;
        return;
      }

      if (e.touches.length === 1) {
        const t = e.touches[0];
        const now = Date.now();
        const isDoubleTap =
          now - g.lastTapTime < 280 && Math.hypot(t.clientX - g.lastTapX, t.clientY - g.lastTapY) < 42;

        if (isDoubleTap) {
          g.lastTapTime = 0;
          g.mode = 'done';
          if (viewRef.current.scale > 1.05) {
            viewRef.current = { scale: 1, x: 0, y: 0 };
          } else {
            const targetScale = 2.5;
            const cx = t.clientX - window.innerWidth / 2;
            const cy = t.clientY - window.innerHeight / 2;
            const pan = clampPan(-cx * (targetScale - 1) * 0.7, -cy * (targetScale - 1) * 0.7, targetScale);
            viewRef.current = { scale: targetScale, ...pan };
          }
          applyView(true);
          return;
        }

        g.lastTapTime = now;
        g.lastTapX = t.clientX;
        g.lastTapY = t.clientY;
        g.startX = t.clientX;
        g.startY = t.clientY;
        g.startTime = now;
        g.baseX = viewRef.current.x;
        g.baseY = viewRef.current.y;
        g.dx = 0;
        g.dy = 0;
        g.mode = viewRef.current.scale > 1.05 ? 'pan' : 'detect';
      }
    };

    const onTouchMove = e => {
      if (e.cancelable) e.preventDefault();
      const g = gestureRef.current;

      if (g.mode === 'pinch' && e.touches.length >= 2) {
        const dist = Math.max(1, getTouchDist(e.touches));
        const nextScale = clamp(g.pinchScale * (dist / g.pinchDist), 1, 4);
        const ratio = nextScale / g.pinchScale;
        const curMidX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - window.innerWidth / 2;
        const curMidY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - window.innerHeight / 2;
        const rawX = g.baseX * ratio + (curMidX - g.pinchMidX * ratio);
        const rawY = g.baseY * ratio + (curMidY - g.pinchMidY * ratio);
        const pan = clampPan(rawX, rawY, nextScale);
        viewRef.current = { scale: nextScale, ...pan };
        applyView(false);
        return;
      }

      if (e.touches.length !== 1) return;
      const t = e.touches[0];

      if (g.mode === 'pan') {
        const pan = clampPan(g.baseX + (t.clientX - g.startX), g.baseY + (t.clientY - g.startY), viewRef.current.scale);
        viewRef.current = { ...viewRef.current, ...pan };
        applyView(false);
        return;
      }

      if (g.mode === 'detect') {
        const dx = t.clientX - g.startX;
        const dy = t.clientY - g.startY;
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (Math.abs(dx) >= Math.abs(dy)) g.mode = 'swipe-x';
        else if (dy > 0) g.mode = 'dismiss-y';
        else g.mode = 'idle';
      }

      const { safeIndex: curIdx, images: imgs } = latestPropsRef.current;

      if (g.mode === 'swipe-x' && trackRef.current) {
        let dx = t.clientX - g.startX;
        if ((curIdx === 0 && dx > 0) || (curIdx === imgs.length - 1 && dx < 0)) {
          dx *= 0.3;
        }
        g.dx = dx;
        trackRef.current.style.transition = 'none';
        trackRef.current.style.transform = `translate3d(calc(${-curIdx * 100}% + ${dx}px), 0, 0)`;
        return;
      }

      if (g.mode === 'dismiss-y' && activeImgRef.current && overlayRef.current) {
        const dy = Math.max(0, t.clientY - g.startY);
        g.dy = dy;
        const shrink = 1 - Math.min(0.18, dy / 900);
        const alpha = Math.max(0.12, 0.94 * (1 - dy / 360));
        overlayRef.current.style.transition = 'none';
        overlayRef.current.style.backgroundColor = `rgba(0, 0, 0, ${alpha.toFixed(3)})`;
        activeImgRef.current.style.transition = 'none';
        activeImgRef.current.style.transform = `translate3d(0, ${dy}px, 0) scale(${shrink})`;
      }
    };

    const onTouchEnd = e => {
      const g = gestureRef.current;
      const { safeIndex: curIdx, images: imgs, onClose: closeFn, onChangeIndex: changeFn } = latestPropsRef.current;

      if (g.mode === 'pinch') {
        if (e.touches.length === 0) {
          g.mode = 'idle';
          if (viewRef.current.scale <= 1.04) {
            viewRef.current = { scale: 1, x: 0, y: 0 };
            applyView(true);
          }
        }
        return;
      }

      if (g.mode === 'swipe-x' && trackRef.current) {
        const elapsed = Math.max(1, Date.now() - g.startTime);
        const threshold = Math.min(82, window.innerWidth * 0.22);
        const isFlick = Math.abs(g.dx) > 28 && Math.abs(g.dx) / elapsed > 0.35;
        const canNext = g.dx < 0 && curIdx < imgs.length - 1;
        const canPrev = g.dx > 0 && curIdx > 0;

        trackRef.current.style.transition = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
        if ((Math.abs(g.dx) > threshold || isFlick) && (canNext || canPrev)) {
          const targetIdx = canNext ? curIdx + 1 : curIdx - 1;
          swipedToRef.current = targetIdx;
          trackRef.current.style.transform = `translate3d(${-targetIdx * 100}%, 0, 0)`;
          changeFn?.(targetIdx);
        } else {
          trackRef.current.style.transform = `translate3d(${-curIdx * 100}%, 0, 0)`;
        }
        g.mode = 'idle';
        return;
      }

      if (g.mode === 'dismiss-y' && activeImgRef.current && overlayRef.current) {
        const elapsed = Math.max(1, Date.now() - g.startTime);
        const vel = g.dy / elapsed;
        if (g.dy > 90 || (g.dy > 36 && vel > 0.35)) {
          overlayRef.current.style.transition = 'background-color 0.2s ease';
          overlayRef.current.style.backgroundColor = 'rgba(0, 0, 0, 0)';
          activeImgRef.current.style.transition = 'transform 0.2s cubic-bezier(0.32, 0.72, 0, 1)';
          activeImgRef.current.style.transform = 'translate3d(0, 100vh, 0) scale(0.85)';
          closeTimerRef.current = setTimeout(() => closeFn?.(), 190);
        } else {
          overlayRef.current.style.transition = 'background-color 0.24s ease';
          overlayRef.current.style.backgroundColor = 'rgba(0, 0, 0, 0.94)';
          activeImgRef.current.style.transition = 'transform 0.26s cubic-bezier(0.22, 1, 0.36, 1)';
          activeImgRef.current.style.transform = 'translate3d(0, 0, 0) scale(1)';
        }
        g.mode = 'idle';
        return;
      }

      g.mode = 'idle';
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });

    const onWheel = e => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.16 : 0.86;
      const nextScale = clamp(viewRef.current.scale * factor, 1, 4);
      const pan = nextScale <= 1.02 ? { x: 0, y: 0 } : clampPan(viewRef.current.x, viewRef.current.y, nextScale);
      viewRef.current = { scale: nextScale <= 1.02 ? 1 : nextScale, ...pan };
      applyView(false);
    };
    el.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('wheel', onWheel);
    };
  }, [isOpen, applyView, clampPan]);

  const handleMouseDown = e => {
    if (e.button !== 0 || viewRef.current.scale <= 1.02 || e.target.closest('button')) return;
    const g = gestureRef.current;
    g.mouseDragging = true;
    g.movedDuringDrag = false;
    g.startX = e.clientX;
    g.startY = e.clientY;
    g.baseX = viewRef.current.x;
    g.baseY = viewRef.current.y;
  };

  const handleMouseMove = e => {
    const g = gestureRef.current;
    if (!g.mouseDragging) return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (Math.hypot(dx, dy) > 4) g.movedDuringDrag = true;
    const pan = clampPan(g.baseX + dx, g.baseY + dy, viewRef.current.scale);
    viewRef.current = { ...viewRef.current, ...pan };
    applyView(false);
  };

  const handleMouseUp = () => {
    gestureRef.current.mouseDragging = false;
  };

  if (!isOpen) return null;

  return createPortal(
    <div
      ref={overlayRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Просмотр фотографии"
      className="lightbox"
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
    >
      <button type="button" className="lightbox-close" onClick={onClose} aria-label="Закрыть фото">
        <X size={20} />
      </button>

      {images.length > 1 && safeIndex > 0 && (
        <button
          type="button"
          className="lightbox-nav"
          style={{ left: 14 }}
          onClick={e => {
            e.stopPropagation();
            onChangeIndex?.(safeIndex - 1);
          }}
          aria-label="Предыдущее фото"
        >
          <ChevronLeft size={24} />
        </button>
      )}

      <div ref={trackRef} className="lightbox-track">
        {images.map((src, i) => {
          const isCurrent = i === safeIndex;
          return (
            <div
              key={`${src}_${i}`}
              className="lightbox-slide"
              onClick={e => {
                if (!isCurrent) return;
                if (gestureRef.current.movedDuringDrag) {
                  gestureRef.current.movedDuringDrag = false;
                  return;
                }
                if (viewRef.current.scale <= 1.02 && e.target === e.currentTarget) {
                  onClose?.();
                }
              }}
            >
              <img
                ref={isCurrent ? activeImgRef : undefined}
                src={src}
                alt={`Фото ${i + 1}`}
                className="lightbox-img"
                draggable={false}
              />
            </div>
          );
        })}
      </div>

      {images.length > 1 && safeIndex < images.length - 1 && (
        <button
          type="button"
          className="lightbox-nav"
          style={{ right: 14 }}
          onClick={e => {
            e.stopPropagation();
            onChangeIndex?.(safeIndex + 1);
          }}
          aria-label="Следующее фото"
        >
          <ChevronRight size={24} />
        </button>
      )}

      {images.length > 1 && (
        <div
          style={{
            position: 'fixed',
            bottom: 'calc(18px + var(--safe-bottom))',
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '5px 12px',
            borderRadius: 999,
            background: 'rgba(255,255,255,0.16)',
            color: '#fff',
            fontSize: 13,
            fontWeight: 600,
            pointerEvents: 'none'
          }}
        >
          {safeIndex + 1} / {images.length}
        </div>
      )}
    </div>,
    document.body
  );
}