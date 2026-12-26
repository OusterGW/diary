import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export default function ImageCropModal({
  open,
  src,
  aspect = null, // 1 for square avatar, null for free aspect ratio
  title = 'Обрезать фото',
  onCancel,
  onConfirm
}) {
  const stageRef = useRef(null);
  const imgRef = useRef(null);
  const blobUrlRef = useRef(null);

  const [resolvedSrc, setResolvedSrc] = useState('');
  const [loadingImg, setLoadingImg] = useState(false);
  const [imgSize, setImgSize] = useState({ w: 0, h: 0 });
  const [stageRect, setStageRect] = useState({ w: 0, h: 0 });
  const [crop, setCrop] = useState({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
  const [saving, setSaving] = useState(false);
  const [cropError, setCropError] = useState('');

  const dragRef = useRef({ active: false, handle: 'move', startX: 0, startY: 0, origCrop: null });
  const prevFocusRef = useRef(null);
  const overlayRef = useRef(null);

  useEffect(() => {
    if (open) {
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
  }, [open]);

  // Resolve remote images via fetch -> blob URL so canvas export stays CORS-clean
  useEffect(() => {
    setCropError('');
    if (!open || !src) {
      setResolvedSrc('');
      setImgSize({ w: 0, h: 0 });
      return;
    }

    let cancelled = false;
    if (src.startsWith('blob:') || src.startsWith('data:')) {
      setResolvedSrc(src);
      return;
    }

    setLoadingImg(true);
    fetch(src, { mode: 'cors' })
      .then(res => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.blob();
      })
      .then(blob => {
        if (cancelled) return;
        const objUrl = URL.createObjectURL(blob);
        blobUrlRef.current = objUrl;
        setResolvedSrc(objUrl);
      })
      .catch(() => {
        if (!cancelled) setResolvedSrc(src);
      })
      .finally(() => {
        if (!cancelled) setLoadingImg(false);
      });

    return () => {
      cancelled = true;
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, [open, src]);

  // Measure stage dimensions
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const el = stageRef.current;
      if (!el) return;
      setStageRect({ w: el.clientWidth, h: el.clientHeight });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open]);

  // Compute displayed image frame inside stage
  const fitScale =
    imgSize.w > 0 && imgSize.h > 0 && stageRect.w > 0 && stageRect.h > 0
      ? Math.min(stageRect.w / imgSize.w, stageRect.h / imgSize.h)
      : 1;
  const dispW = imgSize.w * fitScale;
  const dispH = imgSize.h * fitScale;
  const offsetX = (stageRect.w - dispW) / 2;
  const offsetY = (stageRect.h - dispH) / 2;

  const handleImageLoad = e => {
    const nw = e.currentTarget.naturalWidth || 0;
    const nh = e.currentTarget.naturalHeight || 0;
    setImgSize({ w: nw, h: nh });
    if (nw > 0 && nh > 0) {
      if (aspect === 1) {
        const sidePx = Math.min(nw, nh) * 0.84;
        const wFrac = sidePx / nw;
        const hFrac = sidePx / nh;
        setCrop({
          x: (1 - wFrac) / 2,
          y: (1 - hFrac) / 2,
          w: wFrac,
          h: hFrac
        });
      } else {
        setCrop({ x: 0.04, y: 0.04, w: 0.92, h: 0.92 });
      }
    }
  };

  useEffect(() => {
    if (!open) return;

    const onPointerMove = e => {
      const d = dragRef.current;
      if (!d.active || dispW <= 0 || dispH <= 0) return;
      const dx = (e.clientX - d.startX) / dispW;
      const dy = (e.clientY - d.startY) / dispH;
      const o = d.origCrop;
      const minW = Math.min(0.45, 52 / dispW);
      const minH = Math.min(0.45, 52 / dispH);

      if (d.handle === 'move') {
        setCrop({
          ...o,
          x: clamp(o.x + dx, 0, 1 - o.w),
          y: clamp(o.y + dy, 0, 1 - o.h)
        });
        return;
      }

      if (aspect === 1) {
        // Maintain pixel square (w * imgSize.w === h * imgSize.h)
        let leftPx = o.x * dispW;
        let topPx = o.y * dispH;
        let rightPx = (o.x + o.w) * dispW;
        let bottomPx = (o.y + o.h) * dispH;
        const dxPx = e.clientX - d.startX;
        const dyPx = e.clientY - d.startY;
        const minSide = Math.min(Math.min(dispW, dispH) * 0.6, 56);

        let anchorX = d.handle.includes('w') ? rightPx : leftPx;
        let anchorY = d.handle.includes('n') ? bottomPx : topPx;
        let rawSide;

        if (d.handle === 'nw') {
          rawSide = Math.max(rightPx - (leftPx + dxPx), bottomPx - (topPx + dyPx));
          rawSide = clamp(rawSide, minSide, Math.min(anchorX, anchorY));
          leftPx = anchorX - rawSide;
          topPx = anchorY - rawSide;
        } else if (d.handle === 'ne') {
          rawSide = Math.max(rightPx + dxPx - leftPx, bottomPx - (topPx + dyPx));
          rawSide = clamp(rawSide, minSide, Math.min(dispW - anchorX, anchorY));
          topPx = anchorY - rawSide;
        } else if (d.handle === 'sw') {
          rawSide = Math.max(rightPx - (leftPx + dxPx), bottomPx + dyPx - topPx);
          rawSide = clamp(rawSide, minSide, Math.min(anchorX, dispH - anchorY));
          leftPx = anchorX - rawSide;
        } else {
          rawSide = Math.max(rightPx + dxPx - leftPx, bottomPx + dyPx - topPx);
          rawSide = clamp(rawSide, minSide, Math.min(dispW - anchorX, dispH - anchorY));
        }

        setCrop({
          x: leftPx / dispW,
          y: topPx / dispH,
          w: rawSide / dispW,
          h: rawSide / dispH
        });
        return;
      }

      // Free aspect ratio crop
      let x1 = o.x;
      let y1 = o.y;
      let x2 = o.x + o.w;
      let y2 = o.y + o.h;

      if (d.handle.includes('w')) x1 = clamp(o.x + dx, 0, x2 - minW);
      if (d.handle.includes('e')) x2 = clamp(o.x + o.w + dx, x1 + minW, 1);
      if (d.handle.includes('n')) y1 = clamp(o.y + dy, 0, y2 - minH);
      if (d.handle.includes('s')) y2 = clamp(o.y + o.h + dy, y1 + minH, 1);

      setCrop({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
    };

    const onPointerUp = () => {
      dragRef.current.active = false;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [open, dispW, dispH, aspect]);

  const startDrag = (e, handle) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch (err) {}
    dragRef.current = {
      active: true,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      origCrop: { ...crop }
    };
  };

  const handleConfirm = async () => {
    const img = imgRef.current;
    if (!img || !imgSize.w || !imgSize.h || saving) return;
    setSaving(true);
    setCropError('');
    try {
      const sx = Math.round(crop.x * imgSize.w);
      const sy = Math.round(crop.y * imgSize.h);
      const sw = Math.max(1, Math.round(crop.w * imgSize.w));
      const sh = Math.max(1, Math.round(crop.h * imgSize.h));

      const maxDim = aspect === 1 ? 512 : 1600;
      const outScale = Math.min(1, maxDim / Math.max(sw, sh));
      const outW = Math.max(1, Math.round(sw * outScale));
      const outH = aspect === 1 ? outW : Math.max(1, Math.round(sh * outScale));

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

      const blob = await new Promise((resolve, reject) => {
        try {
          canvas.toBlob(b => (b ? resolve(b) : reject(new Error('EMPTY_BLOB'))), 'image/jpeg', 0.88);
        } catch (err) {
          reject(err);
        }
      });
      onConfirm?.(blob);
    } catch (err) {
      setCropError('Не удалось обработать изображение (ошибка CORS). Выберите файл с устройства.');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return createPortal(
    <div ref={overlayRef} tabIndex={-1} className="crop-overlay" role="dialog" aria-modal="true" aria-label={title}>
      <div className="crop-topbar">
        <button type="button" className="sheet-circle-btn" onClick={onCancel} aria-label="Отмена">
          <X size={18} />
        </button>
        <span>{title}</span>
        <div style={{ width: 34 }} />
      </div>

      <div ref={stageRef} className="crop-stage">
        {loadingImg && <div className="spinner" />}
        {resolvedSrc && (
          <img
            ref={imgRef}
            src={resolvedSrc}
            alt="Обрезка"
            crossOrigin="anonymous"
            onLoad={handleImageLoad}
            draggable={false}
            style={{
              width: dispW || 'auto',
              height: dispH || 'auto',
              maxWidth: '100%',
              maxHeight: '100%',
              objectFit: 'contain',
              display: loadingImg ? 'none' : 'block',
              pointerEvents: 'none'
            }}
          />
        )}

        {dispW > 0 && dispH > 0 && (
          <div
            className={`crop-box ${aspect === 1 ? 'is-round' : ''}`}
            style={{
              left: offsetX + crop.x * dispW,
              top: offsetY + crop.y * dispH,
              width: crop.w * dispW,
              height: crop.h * dispH
            }}
            onPointerDown={e => startDrag(e, 'move')}
          >
            <div className="crop-handle nw" onPointerDown={e => startDrag(e, 'nw')} />
            <div className="crop-handle ne" onPointerDown={e => startDrag(e, 'ne')} />
            <div className="crop-handle sw" onPointerDown={e => startDrag(e, 'sw')} />
            <div className="crop-handle se" onPointerDown={e => startDrag(e, 'se')} />
          </div>
        )}
      </div>

      {cropError && (
        <div style={{ color: '#ff453a', fontSize: 13.5, fontWeight: 500, textAlign: 'center', padding: '0 16px 8px' }}>
          {cropError}
        </div>
      )}

      <div className="crop-actions">
        <button type="button" className="btn soft" style={{ flex: 1, color: '#fff', background: 'rgba(255,255,255,0.14)' }} onClick={onCancel}>
          Отмена
        </button>
        <button type="button" className="btn" style={{ flex: 1 }} onClick={handleConfirm} disabled={saving || !imgSize.w}>
          <Check size={17} />
          <span>{saving ? 'Обработка...' : 'Готово'}</span>
        </button>
      </div>
    </div>,
    document.body
  );
}