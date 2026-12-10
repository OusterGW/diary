import { esc } from '../config.js';
import { ICON } from './icons.js';

let backdropEl = null;
let sheetEl = null;
let currentCloseCb = null;

function bindSwipeToDismiss() {
  let dragging = false;
  let startY = 0;
  let startTime = 0;
  let currentDy = 0;

  const startDrag = (clientY, target) => {
    if (!backdropEl.classList.contains('open')) return;
    if (target.closest('button, input, textarea, select, a, label')) return;
    const inHeader = Boolean(target.closest('.sheet-drag-area'));
    if (!inHeader && sheetEl.scrollTop > 0) return;

    dragging = true;
    startY = clientY;
    startTime = Date.now();
    currentDy = 0;
    sheetEl.style.transition = 'none';
    backdropEl.style.transition = 'none';
  };

  const moveDrag = (clientY, ev) => {
    if (!dragging) return;
    const dy = clientY - startY;
    if (dy <= 0) {
      currentDy = 0;
      sheetEl.style.transform = 'translateY(0)';
      backdropEl.style.backgroundColor = '';
      return;
    }
    if (ev?.cancelable) ev.preventDefault();
    currentDy = dy;
    sheetEl.style.transform = `translateY(${dy}px)`;
    const progress = Math.min(1, dy / 300);
    backdropEl.style.backgroundColor = `rgba(0, 0, 0, ${(0.42 * (1 - progress * 0.75)).toFixed(3)})`;
  };

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    sheetEl.style.transition = '';
    backdropEl.style.transition = '';

    const dt = Math.max(1, Date.now() - startTime);
    const velocity = currentDy / dt;
    if (currentDy > 85 || (currentDy > 30 && velocity > 0.45)) {
      closeSheet();
    } else {
      sheetEl.style.transform = '';
      backdropEl.style.backgroundColor = '';
    }
    currentDy = 0;
  };

  sheetEl.addEventListener('touchstart', e => {
    if (e.touches.length === 1) startDrag(e.touches[0].clientY, e.target);
  }, { passive: true });
  sheetEl.addEventListener('touchmove', e => {
    if (e.touches.length === 1) moveDrag(e.touches[0].clientY, e);
  }, { passive: false });
  sheetEl.addEventListener('touchend', endDrag);
  sheetEl.addEventListener('touchcancel', endDrag);

  sheetEl.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button === 0 && e.target.closest('.sheet-drag-area')) {
      startDrag(e.clientY, e.target);
    }
  });
  window.addEventListener('pointermove', e => {
    if (dragging && e.pointerType === 'mouse') moveDrag(e.clientY, e);
  });
  window.addEventListener('pointerup', e => {
    if (dragging && e.pointerType === 'mouse') endDrag();
  });
}

function ensureSheetEls() {
  if (backdropEl && sheetEl) return;
  backdropEl = document.getElementById('sheetBackdrop') || document.createElement('div');
  backdropEl.id = 'sheetBackdrop';
  backdropEl.className = 'sheet-backdrop';
  backdropEl.innerHTML = '<div class="sheet" id="sheetPanel" role="dialog" aria-modal="true"></div>';
  if (!backdropEl.parentNode) document.body.appendChild(backdropEl);
  sheetEl = backdropEl.querySelector('#sheetPanel');

  backdropEl.addEventListener('click', e => {
    if (e.target === backdropEl) closeSheet();
  });

  backdropEl.addEventListener('touchmove', e => {
    if (e.target === backdropEl && e.cancelable) {
      e.preventDefault();
    }
  }, { passive: false });

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && backdropEl.classList.contains('open')) {
      closeSheet();
    }
  });

  bindSwipeToDismiss();
}

export function openSheet({ title = '', bodyHtml = '', onMount = null, onClose = null }) {
  ensureSheetEls();
  currentCloseCb = onClose;

  sheetEl.style.transform = '';
  sheetEl.style.transition = '';
  backdropEl.style.backgroundColor = '';
  backdropEl.style.transition = '';

  sheetEl.innerHTML = `
    <div class="sheet-drag-area">
      <div class="sheet-handle"></div>
      <div class="sheet-head">
        <h3 class="sheet-title">${esc(title)}</h3>
        <button type="button" class="icon-btn" data-sheet-close aria-label="Закрыть">
          ${ICON.close}
        </button>
      </div>
    </div>
    <div class="sheet-body">${bodyHtml}</div>
  `;

  sheetEl.querySelector('[data-sheet-close]')?.addEventListener('click', () => closeSheet());

  document.documentElement.classList.add('modal-open');
  document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => {
    backdropEl.classList.add('open');
  });

  if (typeof onMount === 'function') {
    onMount(sheetEl, closeSheet);
  }
}

export function closeSheet() {
  if (!backdropEl) return;
  backdropEl.classList.remove('open');
  if (sheetEl) {
    sheetEl.style.transform = '';
    sheetEl.style.transition = '';
  }
  backdropEl.style.backgroundColor = '';
  backdropEl.style.transition = '';
  document.documentElement.classList.remove('modal-open');
  document.body.style.overflow = '';
  if (typeof currentCloseCb === 'function') {
    const cb = currentCloseCb;
    currentCloseCb = null;
    cb();
  }
}

export function confirmDialog({
  title = 'Подтвердите действие',
  message = '',
  confirmText = 'Подтвердить',
  cancelText = 'Отмена',
  danger = false
}) {
  return new Promise(resolve => {
    let settled = false;
    const finish = val => {
      if (settled) return;
      settled = true;
      closeSheet();
      resolve(val);
    };

    openSheet({
      title,
      bodyHtml: `
        <div class="stack">
          ${message ? `<p style="margin:0;color:var(--text-secondary);font-size:15px;">${esc(message)}</p>` : ''}
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:6px;">
            <button type="button" class="btn secondary" data-confirm-no>${esc(cancelText)}</button>
            <button type="button" class="btn ${danger ? 'danger-solid' : ''}" data-confirm-yes>${esc(confirmText)}</button>
          </div>
        </div>
      `,
      onMount(panel) {
        panel.querySelector('[data-confirm-no]')?.addEventListener('click', () => finish(false));
        panel.querySelector('[data-confirm-yes]')?.addEventListener('click', () => finish(true));
      },
      onClose() {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      }
    });
  });
}
