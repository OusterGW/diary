import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

export default function Lightbox({ images = [], index = 0, onClose, onChangeIndex }) {
  const isOpen = Array.isArray(images) && images.length > 0;
  const safeIndex = Math.max(0, Math.min(index, Math.max(0, images.length - 1)));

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

  if (!isOpen) return null;

  return createPortal(
    <div
      className="lightbox"
      onClick={e => {
        if (e.target === e.currentTarget) onClose?.();
      }}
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

      <img src={images[safeIndex]} alt={`Фото ${safeIndex + 1}`} />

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
            fontWeight: 600
          }}
        >
          {safeIndex + 1} / {images.length}
        </div>
      )}
    </div>,
    document.body
  );
}
