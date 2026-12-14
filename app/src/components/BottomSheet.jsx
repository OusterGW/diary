import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export default function BottomSheet({
  open,
  onClose,
  title,
  leftExtra = null,
  rightExtra = null,
  children
}) {
  const [rendered, setRendered] = useState(open);
  const [visible, setVisible] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  const cardRef = useRef(null);
  const dragRef = useRef({ active: false, startY: 0, startTime: 0, mode: null, fromHead: false });

  useEffect(() => {
    if (open) {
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
      setVisible(false);
      const timer = setTimeout(() => setRendered(false), 420);
      return () => clearTimeout(timer);
    }
  }, [open]);

  useEffect(() => {
    if (!visible) {
      document.body.classList.remove('sheet-open');
      return;
    }
    document.body.classList.add('sheet-open');
    const onKeyDown = e => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.classList.remove('sheet-open');
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [visible, onClose]);

  useEffect(() => {
    const onMouseMove = e => {
      if (!dragRef.current.active || dragRef.current.mode !== 'mouse') return;
      const dy = Math.max(0, e.clientY - dragRef.current.startY);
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
    const fromHead = Boolean(e.target.closest('.sheet-head'));
    if (fromHead && isHeaderInteractive(e.target)) return;
    if (!fromHead && (cardRef.current?.scrollTop || 0) > 2) return;
    const t = e.touches[0];
    if (!t) return;
    dragRef.current = {
      active: fromHead,
      startY: t.clientY,
      startTime: Date.now(),
      mode: 'touch',
      fromHead
    };
    if (fromHead) setDragging(true);
  };

  const handleTouchMove = e => {
    const st = dragRef.current;
    if (st.mode !== 'touch') return;
    const t = e.touches[0];
    if (!t) return;
    const dy = t.clientY - st.startY;
    if (!st.active) {
      if (dy > 8 && (cardRef.current?.scrollTop || 0) <= 2) {
        st.active = true;
        setDragging(true);
      } else {
        return;
      }
    }
    if (dy > 0) {
      if (e.cancelable) e.preventDefault();
      setDragY(dy);
    }
  };

  const handleTouchEnd = e => {
    const st = dragRef.current;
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
    if (e.button !== 0 || isHeaderInteractive(e.target)) return;
    dragRef.current = {
      active: true,
      startY: e.clientY,
      startTime: Date.now(),
      mode: 'mouse',
      fromHead: true
    };
    setDragging(true);
  };

  return createPortal(
    <div
      className={`sheet-backdrop ${visible ? 'open' : ''}`}
      onClick={e => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        ref={cardRef}
        className={`sheet-card ${dragging ? 'is-dragging' : ''}`}
        style={visible && dragging ? { transform: `translate3d(0, ${dragY}px, 0)` } : undefined}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        role="dialog"
        aria-modal="true"
      >
        <div className="sheet-head" onMouseDown={handleHeadMouseDown}>
          <div className="sheet-head-left">
            <button type="button" className="sheet-circle-btn" onClick={onClose} aria-label="Закрыть">
              <X size={17} strokeWidth={2.3} />
            </button>
            {leftExtra}
          </div>
          <h3 className="sheet-head-title">{title}</h3>
          <div className="sheet-head-right">{rightExtra}</div>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}
