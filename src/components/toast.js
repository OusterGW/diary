let toastEl = null;
let hideTimer = null;

function ensureToastEl() {
  if (toastEl) return toastEl;
  toastEl = document.getElementById('toast') || document.createElement('div');
  toastEl.id = 'toast';
  toastEl.className = 'toast';
  if (!toastEl.parentNode) document.body.appendChild(toastEl);
  return toastEl;
}

export function showToast(message, durationMs = 2400) {
  const el = ensureToastEl();
  el.textContent = String(message || '');
  el.classList.add('show');
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    el.classList.remove('show');
  }, durationMs);
}
