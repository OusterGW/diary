let iosSwitchLabel = null;

function ensureIosSwitchHapticEl() {
  if (iosSwitchLabel || typeof document === 'undefined') return iosSwitchLabel;
  try {
    const wrap = document.createElement('div');
    wrap.setAttribute('aria-hidden', 'true');
    wrap.style.cssText =
      'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;';

    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.tabIndex = -1;
    input.setAttribute('switch', '');
    label.appendChild(input);
    wrap.appendChild(label);
    document.body.appendChild(wrap);
    iosSwitchLabel = label;
  } catch (e) {
    return null;
  }
  return iosSwitchLabel;
}

function isTextInputFocused() {
  if (typeof document === 'undefined') return false;
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export function triggerHaptic(kind = 'light') {
  if (typeof window === 'undefined') return;
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
  } catch (e) {}

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      const pattern = kind === 'success' ? [8, 34, 12] : kind === 'medium' ? 14 : 8;
      if (navigator.vibrate(pattern)) return;
    } catch (e) {}
  }

  // iOS 18+ Safari / Standalone PWA native Taptic Engine via <input type="checkbox" switch>
  if (isTextInputFocused()) return;
  try {
    const label = ensureIosSwitchHapticEl();
    label?.click();
  } catch (e) {}
}
