let currentPage = 'hw';
let appReady = false;
let toastTimer = null;
let topMenuScrollGuardBound = false;

const IS_IOS_PLATFORM = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

if (IS_IOS_PLATFORM) {
  document.documentElement.classList.add('is-ios');
}

// Выносим модальное окно и нижний таб-бар из #appView в body,
// чтобы transform: scale() на фоне не ломал position: fixed и transition на iOS
function mountFixedLayersToBody() {
  const backdrop = document.getElementById('modalBackdrop');
  if (backdrop && backdrop.parentElement !== document.body) {
    document.body.appendChild(backdrop);
  }
  const bottomNav = document.querySelector('.bottom-nav-wrap');
  const appHidden = document.getElementById('appView')?.classList.contains('hidden');
  if (bottomNav && bottomNav.parentElement !== document.body) {
    if (appHidden) bottomNav.classList.add('hidden');
    document.body.appendChild(bottomNav);
  }
  const topbar = document.querySelector('.topbar');
  if (topbar && topbar.parentElement !== document.body) {
    if (appHidden) topbar.classList.add('hidden');
    document.body.appendChild(topbar);
  }
  const sysAlert = document.getElementById('sysAlertBackdrop');
  if (sysAlert && sysAlert.parentElement !== document.body) {
    document.body.appendChild(sysAlert);
  }
  const menuBackdrop = document.getElementById('topMenuBackdrop');
  if (menuBackdrop && menuBackdrop.parentElement !== document.body) {
    document.body.appendChild(menuBackdrop);
  }
  const topMenu = document.getElementById('topMenu');
  if (topMenu && topMenu.parentElement !== document.body) {
    document.body.appendChild(topMenu);
  }
  const dayEditBackdrop = document.getElementById('dayEditMenuBackdrop');
  if (dayEditBackdrop && dayEditBackdrop.parentElement !== document.body) {
    document.body.appendChild(dayEditBackdrop);
  }
  const dayEditMenu = document.getElementById('dayEditMenu');
  if (dayEditMenu && dayEditMenu.parentElement !== document.body) {
    document.body.appendChild(dayEditMenu);
  }
  initTopMenuScrollGuard();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountFixedLayersToBody);
} else {
  mountFixedLayersToBody();
}

// --- Тема ---
const darkMedia = window.matchMedia('(prefers-color-scheme: dark)');

function isDarkActive(theme) {
  const t = theme || localStorage.getItem('diary_theme') || 'auto';
  return t === 'dark' || (t === 'auto' && darkMedia.matches);
}

function updateStatusBarAndIcon(theme) {
  const dark = isDarkActive(theme);
  const color = dark ? '#000000' : '#f2f2f7';
  const root = document.documentElement;

  root.classList.add('theme-switching');

  const statusMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (statusMeta) statusMeta.setAttribute('content', 'black-translucent');

  const existingMetas = document.querySelectorAll('meta[name="theme-color"]');
  let themeMeta = existingMetas[0] || document.getElementById('themeColorMeta');
  existingMetas.forEach((m, idx) => {
    if (idx > 0 && m !== themeMeta) m.remove();
  });
  if (!themeMeta) {
    themeMeta = document.createElement('meta');
    themeMeta.name = 'theme-color';
    themeMeta.id = 'themeColorMeta';
    document.head?.appendChild?.(themeMeta);
  }
  themeMeta.setAttribute?.('content', color);
  themeMeta.content = color;

  root.style.backgroundColor = color;
  root.style.colorScheme = dark ? 'dark' : 'light';
  if (document.body) document.body.style.backgroundColor = color;

  // Принудительный reflow, чтобы WebKit/Safari на iPhone сразу перерисовал верхнюю строку состояния
  void root.offsetHeight;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => root.classList.remove('theme-switching'));
  });
}

function applyTheme(theme) {
  const val = theme || 'auto';
  localStorage.setItem('diary_theme', val);
  if (val === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', val);
  updateStatusBarAndIcon(val);
}

darkMedia.addEventListener('change', () => {
  if ((localStorage.getItem('diary_theme') || 'auto') === 'auto') {
    updateStatusBarAndIcon('auto');
    if (currentPage === 'settings' && typeof renderSettingsPage === 'function') {
      renderSettingsPage();
    }
  }
});
applyTheme(localStorage.getItem('diary_theme') || 'auto');

// --- Выпадающие меню в шапке ---
function isAnyTopMenuOpen() {
  return Boolean(
    document.getElementById('topMenu')?.classList.contains('open')
    || document.getElementById('dayEditMenu')?.classList.contains('open')
  );
}

function syncTopMenuScrollLock() {
  const locked = isAnyTopMenuOpen();
  if (locked) {
    const appView = document.getElementById('appView');
    if (appView) {
      const viewMid = Math.round((typeof window !== 'undefined' ? (window.scrollY || 0) : 0) + (typeof window !== 'undefined' ? (window.innerHeight || 800) : 800) * 0.45);
      appView.style.transformOrigin = `50% ${viewMid}px`;
    }
  }
  document.documentElement?.classList?.toggle('top-menu-open', locked);
  document.body?.classList?.toggle('top-menu-open', locked);
}

function initTopMenuScrollGuard() {
  if (topMenuScrollGuardBound || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  topMenuScrollGuardBound = true;

  document.addEventListener('touchmove', (e) => {
    if (!isAnyTopMenuOpen()) return;
    const openMenu = e.target?.closest?.('.top-menu.open');
    if (openMenu && openMenu.scrollHeight > openMenu.clientHeight + 1) {
      return;
    }
    if (e.cancelable) e.preventDefault();
  }, { passive: false });

  document.addEventListener('wheel', (e) => {
    if (!isAnyTopMenuOpen()) return;
    const openMenu = e.target?.closest?.('.top-menu.open');
    if (openMenu && openMenu.scrollHeight > openMenu.clientHeight + 1) {
      const atTop = e.deltaY < 0 && openMenu.scrollTop <= 0;
      const atBottom = e.deltaY > 0 && openMenu.scrollTop + openMenu.clientHeight >= openMenu.scrollHeight - 1;
      if (!atTop && !atBottom) return;
    }
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
}

function toggleTopMenu() {
  mountFixedLayersToBody();
  initTopMenuScrollGuard();
  const menu = document.getElementById('topMenu');
  const backdrop = document.getElementById('topMenuBackdrop');
  if (!menu || !backdrop) return;
  closeDayEditMenu();
  const willOpen = !menu.classList.contains('open');
  menu.classList.toggle('open', willOpen);
  backdrop.classList.toggle('open', willOpen);
  syncTopMenuScrollLock();
}

function closeTopMenu() {
  document.getElementById('topMenu')?.classList.remove('open');
  document.getElementById('topMenuBackdrop')?.classList.remove('open');
  syncTopMenuScrollLock();
}

function updateDayEditMenuUI() {
  const btn = document.getElementById('dayEditMenuBtn');
  const show = typeof isAdmin === 'function' && isAdmin() && currentPage === 'hw';
  const isSuper = typeof isSuperAdmin === 'function' && isSuperAdmin();
  if (btn) btn.classList.toggle('hidden', !show || isSuper);
  if (!show) closeDayEditMenu();
  const label = document.getElementById('dayEditMenuDayLabel');
  if (label && typeof DAYS !== 'undefined' && typeof selectedDay !== 'undefined') {
    const dayObj = DAYS.find(d => d.id === Number(selectedDay));
    label.textContent = dayObj ? `Основное · ${dayObj.full}` : 'Основное расписание';
  }
}

function toggleDayEditMenu() {
  if (typeof isAdmin !== 'function' || !isAdmin()) return;
  mountFixedLayersToBody();
  initTopMenuScrollGuard();
  const menu = document.getElementById('dayEditMenu');
  const backdrop = document.getElementById('dayEditMenuBackdrop');
  const btn = document.getElementById('dayEditMenuBtn');
  if (!menu || !backdrop) return;
  closeTopMenu();
  updateDayEditMenuUI();
  const willOpen = !menu.classList.contains('open');
  menu.classList.toggle('open', willOpen);
  backdrop.classList.toggle('open', willOpen);
  if (btn) btn.classList.toggle('active', willOpen);
  syncTopMenuScrollLock();
}

function closeDayEditMenu() {
  document.getElementById('dayEditMenu')?.classList.remove('open');
  document.getElementById('dayEditMenuBackdrop')?.classList.remove('open');
  document.getElementById('dayEditMenuBtn')?.classList.remove('active');
  syncTopMenuScrollLock();
}

function openPageFromMenu(page) {
  closeTopMenu();
  switchPage(page);
}

// --- Утилиты UI ---
function showToast(text) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

function esc(str = '') {
  return String(str).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}

function linkifyText(str = '') {
  return esc(str).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
}

function safeFullName(profile) {
  return (profile?.full_name || profile?.email || 'Пользователь').trim();
}

function clearAnimClasses(el) {
  if (!el) return;
  el.classList.remove('tab-enter', 'day-slide-next', 'day-slide-prev');
}

function playAnim(el, cls) {
  if (!el) return;
  clearAnimClasses(el);
  clearTimeout(el._animTimer);
  requestAnimationFrame(() => {
    el.classList.add(cls);
    const onEnd = () => {
      clearAnimClasses(el);
      el.removeEventListener('animationend', onEnd);
    };
    el.addEventListener('animationend', onEnd, { once: true });
    el._animTimer = setTimeout(onEnd, 680);
  });
}

function openModal() {
  mountFixedLayersToBody();
  const appView = document.getElementById('appView');
  if (appView) {
    const viewMid = Math.round((typeof window !== 'undefined' ? (window.scrollY || 0) : 0) + (typeof window !== 'undefined' ? (window.innerHeight || 800) : 800) * 0.45);
    appView.style.transformOrigin = `50% ${viewMid}px`;
  }
  const backdrop = document.getElementById('modalBackdrop');
  const modal = backdrop?.querySelector('.modal');
  if (backdrop) {
    if (backdrop._closeTimer) {
      clearTimeout(backdrop._closeTimer);
      backdrop._closeTimer = null;
    }
    backdrop.classList.remove('dragging');
    backdrop.style.removeProperty('--backdrop-alpha');
  }
  if (modal) {
    if (modal._heightTimer) {
      clearTimeout(modal._heightTimer);
      modal._heightTimer = null;
    }
    modal.classList.remove('dragging');
    modal.style.removeProperty('transition');
    modal.style.height = '';
    modal.style.overflow = '';
    modal.style.transform = '';
    modal.scrollTop = 0;
  }
  backdrop?.classList.add('open');
  bindModalPhotoExpand(modal);
}

function bindSmoothPhotoContainers(rootEl, itemSelector = '.bug-media-item') {
  if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return;
  const imgs = rootEl.querySelectorAll(`${itemSelector} img`);
  if (!imgs || !imgs.length) return;

  imgs.forEach(img => {
    if (img.dataset && img.dataset.smoothBound === '1') return;
    if (img.dataset) img.dataset.smoothBound = '1';

    const item = typeof img.closest === 'function' ? img.closest(itemSelector) : null;
    if (img.complete && img.naturalWidth > 0) {
      if (item) item.classList.remove('is-loading');
      return;
    }

    if (item) item.classList.add('is-loading');

    const onLoad = () => {
      if (!item) return;
      if (document.documentElement.getAttribute('data-anim-master') === 'off') {
        item.classList.remove('is-loading');
        return;
      }
      const prevH = item.offsetHeight || 160;
      item.style.height = `${prevH}px`;
      item.style.overflow = 'hidden';
      item.classList.remove('is-loading');
      const targetH = img.offsetHeight || item.scrollHeight || prevH;
      void item.offsetHeight;
      item.style.transition = 'height 0.42s cubic-bezier(0.22, 1, 0.36, 1)';
      item.style.height = `${targetH}px`;
      setTimeout(() => {
        item.style.height = '';
        item.style.transition = '';
        item.style.overflow = '';
      }, 440);
    };

    const onError = () => {
      if (item) {
        item.classList.remove('is-loading');
        item.style.display = 'none';
      }
    };

    img.addEventListener('load', onLoad, { once: true });
    img.addEventListener('error', onError, { once: true });
  });
}

function bindModalPhotoExpand(modal) {
  if (!modal || typeof modal.querySelectorAll !== 'function') return;
  const imgs = modal.querySelectorAll('.photo-item img');
  const videos = modal.querySelectorAll('.photo-item video');

  if (imgs && imgs.length) {
    imgs.forEach(img => {
      if (img.dataset && img.dataset.modalExpandBound === '1') return;
      if (img.dataset) img.dataset.modalExpandBound = '1';

      const item = typeof img.closest === 'function' ? img.closest('.photo-item') : null;
      if (img.complete && img.naturalWidth > 0) {
        if (item) item.classList.remove('is-loading');
        img.style.opacity = '1';
        return;
      }

      if (item) item.classList.add('is-loading');
      img.style.position = 'absolute';
      img.style.opacity = '0';
      img.style.pointerEvents = 'none';

      const onFinish = (failed = false) => {
        const backdrop = document.getElementById('modalBackdrop');
        const isOpen = backdrop?.classList.contains('open');
        const prevH = isOpen ? (modal.offsetHeight || 0) : 0;

        if (item) {
          item.classList.remove('is-loading');
          if (failed) item.style.display = 'none';
        }
        img.style.position = '';
        img.style.pointerEvents = '';
        if (!failed) {
          img.style.opacity = '1';
        }

        if (isOpen && prevH > 0) {
          animateModalHeight(modal, prevH);
        }
      };

      img.addEventListener('load', () => onFinish(false), { once: true });
      img.addEventListener('error', () => onFinish(true), { once: true });
    });
  }

  if (videos && videos.length) {
    videos.forEach(video => {
      if (video.dataset && video.dataset.modalExpandBound === '1') return;
      if (video.dataset) video.dataset.modalExpandBound = '1';
      const prevH = modal.offsetHeight || 0;
      video.addEventListener('loadedmetadata', () => {
        const backdrop = document.getElementById('modalBackdrop');
        if (backdrop?.classList.contains('open') && prevH > 0) {
          animateModalHeight(modal, prevH);
        }
      }, { once: true });
    });
  }
}

function animateModalHeight(modal, prevHeight) {
  if (!modal || !prevHeight) return;
  if (document.documentElement.getAttribute('data-anim-master') === 'off') return;
  modal.style.height = 'auto';
  const maxAllowed = (typeof window !== 'undefined' && window.innerHeight) ? Math.round(window.innerHeight * 0.85) : 9999;
  const targetHeight = Math.min(modal.scrollHeight || modal.offsetHeight || 0, maxAllowed);
  if (!targetHeight || Math.abs(targetHeight - prevHeight) < 2) {
    modal.style.height = '';
    return;
  }
  modal.style.height = `${prevHeight}px`;
  modal.style.overflow = 'hidden';
  void modal.offsetHeight;
  modal.style.transition = 'height 0.52s cubic-bezier(0.22, 1, 0.36, 1), transform 0.24s cubic-bezier(0.25, 0.1, 0.25, 1)';
  modal.style.height = `${targetHeight}px`;
  clearTimeout(modal._heightTimer);
  modal._heightTimer = setTimeout(() => {
    modal._heightTimer = null;
    modal.style.height = '';
    modal.style.overflow = '';
    if (!document.getElementById('modalBackdrop')?.classList.contains('dragging')) {
      modal.style.removeProperty('transition');
    }
  }, 540);
}

function closeModal() {
  const backdrop = document.getElementById('modalBackdrop');
  const modal = backdrop?.querySelector('.modal');
  if (!backdrop) return;

  const root = document.documentElement;
  const masterOff = root.getAttribute('data-anim-master') === 'off';
  const springOff = root.getAttribute('data-anim-spring') === 'off';
  const depthOff = root.getAttribute('data-anim-depth') === 'off';

  backdrop.classList.remove('dragging');

  if (modal && !modal.style.transform.includes('100%') && !modal.style.transform.includes('scale(0.96)')) {
    if (modal._heightTimer) {
      clearTimeout(modal._heightTimer);
      modal._heightTimer = null;
    }
    modal.style.height = '';
    modal.style.overflow = '';
    modal.classList.remove('dragging');
    const isWideModal = typeof window !== 'undefined' && window.innerWidth >= 768;
    modal.style.transition = masterOff
      ? 'none'
      : (isWideModal
          ? (springOff
              ? 'transform 0.24s cubic-bezier(0.25, 0.1, 0.25, 1), opacity 0.2s ease'
              : 'transform 0.28s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.22s ease')
          : (springOff
              ? 'transform 0.24s cubic-bezier(0.25, 0.1, 0.25, 1), opacity 0.2s ease'
              : 'transform 0.32s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.24s ease'));
    modal.style.transform = isWideModal
      ? 'translate3d(0, 24px, 0) scale(0.96)'
      : 'translate3d(0, 100%, 0)';
  }
  backdrop.style.setProperty('--backdrop-alpha', '0');
  backdrop.classList.remove('open');

  const delay = masterOff ? 10 : (depthOff ? 340 : 360);
  if (backdrop._closeTimer) clearTimeout(backdrop._closeTimer);
  backdrop._closeTimer = setTimeout(() => {
    backdrop._closeTimer = null;
    if (!backdrop.classList.contains('open')) {
      backdrop.style.removeProperty('--backdrop-alpha');
      if (modal) {
        modal.classList.remove('dragging');
        modal.style.removeProperty('transition');
        modal.style.transform = '';
      }
    }
  }, delay);
}

let previousNonBugPage = 'hw';
let slideSwipeFinishTimer = null;
let slideSwipeCancelTimer = null;

function clearSlideSwipeInlineStyles(slideEl) {
  const el = slideEl || document.getElementById('slideScreen');
  const appEl = document.getElementById('appView');
  if (el) {
    el.classList.remove('dragging');
    el.style.removeProperty('transition');
    el.style.transform = '';
    el.style.opacity = '';
  }
  if (appEl) {
    appEl.style.removeProperty('transition');
    appEl.style.transform = '';
  }
}

function initSlideScreenSwipeBack() {
  const slideEl = document.getElementById('slideScreen');
  if (!slideEl || (slideEl.dataset && slideEl.dataset.swipeBackBound === '1') || typeof slideEl.addEventListener !== 'function') return;
  if (slideEl.dataset) slideEl.dataset.swipeBackBound = '1';

  const EDGE_ZONE = 64;
  let tracking = false;
  let swiping = false;
  let startX = 0;
  let startY = 0;
  let lastDx = 0;
  let startAt = 0;

  slideEl.addEventListener('touchstart', (e) => {
    if (!slideEl.classList.contains('open') || e.touches.length !== 1) return;
    if (document.querySelector?.('#modalBackdrop.open, #lightbox.open')) return;
    const t = e.touches[0];
    if (t.clientX > EDGE_ZONE) return;
    if (e.target?.closest?.('input, textarea, select, video')) return;
    if (slideSwipeFinishTimer) {
      clearTimeout(slideSwipeFinishTimer);
      slideSwipeFinishTimer = null;
    }
    if (slideSwipeCancelTimer) {
      clearTimeout(slideSwipeCancelTimer);
      slideSwipeCancelTimer = null;
    }
    tracking = true;
    swiping = false;
    startX = t.clientX;
    startY = t.clientY;
    lastDx = 0;
    startAt = Date.now();
  }, { passive: true });

  slideEl.addEventListener('touchmove', (e) => {
    if (!tracking || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;

    if (!swiping) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (dx <= 0 || Math.abs(dy) > dx * 0.85) {
        tracking = false;
        return;
      }
      swiping = true;
      slideEl.classList.add('dragging');
    }

    if (e.cancelable) e.preventDefault();
    const w = Math.max(280, (typeof window !== 'undefined' ? window.innerWidth : 0) || slideEl.offsetWidth || 360);
    lastDx = Math.max(0, dx);
    const prog = Math.min(1, lastDx / w);
    slideEl.style.transform = `translate3d(${lastDx}px, 0, 0)`;
    slideEl.style.opacity = '1';
    const appEl = document.getElementById('appView');
    if (appEl) {
      appEl.style.transition = 'none';
      appEl.style.transform = `translate3d(${(-20 * (1 - prog)).toFixed(1)}px, 0, 0)`;
    }
  }, { passive: false });

  const finishSwipe = (cancelled = false) => {
    if (!tracking && !swiping) return;
    const wasSwiping = swiping;
    const dx = lastDx;
    const elapsed = Date.now() - startAt;
    tracking = false;
    swiping = false;
    lastDx = 0;

    if (!wasSwiping) return;
    slideEl.classList.remove('dragging');

    const w = Math.max(280, (typeof window !== 'undefined' ? window.innerWidth : 0) || slideEl.offsetWidth || 360);
    const appEl = document.getElementById('appView');
    const shouldClose = !cancelled && (dx >= w * 0.25 || (dx >= 52 && elapsed < 280));

    if (shouldClose) {
      if (typeof activeBugDetailId !== 'undefined') activeBugDetailId = null;
      slideEl.style.transition = 'transform 0.26s cubic-bezier(0.22, 1, 0.36, 1)';
      slideEl.style.transform = 'translate3d(100%, 0, 0)';
      if (appEl) {
        appEl.style.transition = 'transform 0.26s cubic-bezier(0.22, 1, 0.36, 1)';
        appEl.style.transform = 'translate3d(0, 0, 0)';
      }
      if (slideSwipeFinishTimer) clearTimeout(slideSwipeFinishTimer);
      slideSwipeFinishTimer = setTimeout(() => {
        slideSwipeFinishTimer = null;
        closeSlideScreen();
      }, 260);
    } else {
      slideEl.style.transition = 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)';
      slideEl.style.transform = 'translate3d(0, 0, 0)';
      if (appEl) {
        appEl.style.transition = 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)';
        appEl.style.transform = 'translate3d(0, 0, 0)';
      }
      if (slideSwipeCancelTimer) clearTimeout(slideSwipeCancelTimer);
      slideSwipeCancelTimer = setTimeout(() => {
        slideSwipeCancelTimer = null;
        clearSlideSwipeInlineStyles(slideEl);
      }, 240);
    }
  };

  slideEl.addEventListener('touchend', () => finishSwipe(false), { passive: true });
  slideEl.addEventListener('touchcancel', () => finishSwipe(true), { passive: true });
}

function initBugsPageSwipeBack() {
  const pageEl = document.getElementById('pageBugs');
  if (!pageEl || (pageEl.dataset && pageEl.dataset.swipeBackBound === '1') || typeof pageEl.addEventListener !== 'function') return;
  if (pageEl.dataset) pageEl.dataset.swipeBackBound = '1';

  const EDGE_ZONE = 64;
  let tracking = false;
  let swiping = false;
  let startX = 0;
  let startY = 0;
  let lastDx = 0;
  let startAt = 0;
  let finishTimer = null;

  const resetPageStyles = () => {
    pageEl.classList.remove('swipe-back-dragging');
    pageEl.style.removeProperty('transition');
    pageEl.style.transform = '';
    pageEl.style.opacity = '';
  };

  pageEl.addEventListener('touchstart', (e) => {
    if (currentPage !== 'bugs' || pageEl.classList.contains('hidden') || e.touches.length !== 1) return;
    if (document.querySelector?.('.slide-screen.open, .modal-backdrop.open, .lightbox.open, .top-menu.open')) return;
    const t = e.touches[0];
    if (t.clientX > EDGE_ZONE) return;
    if (e.target?.closest?.('input, textarea, select')) return;
    if (finishTimer) {
      clearTimeout(finishTimer);
      finishTimer = null;
    }
    tracking = true;
    swiping = false;
    startX = t.clientX;
    startY = t.clientY;
    lastDx = 0;
    startAt = Date.now();
  }, { passive: true });

  pageEl.addEventListener('touchmove', (e) => {
    if (!tracking || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;

    if (!swiping) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (dx <= 0 || dx <= Math.abs(dy) * 1.15) {
        tracking = false;
        return;
      }
      swiping = true;
      pageEl.classList.add('swipe-back-dragging');
    }

    if (e.cancelable) e.preventDefault();
    const w = Math.max(280, (typeof window !== 'undefined' ? window.innerWidth : 0) || pageEl.offsetWidth || 360);
    lastDx = Math.max(0, dx);
    const prog = Math.min(1, lastDx / w);
    pageEl.style.transform = `translate3d(${lastDx}px, 0, 0)`;
    pageEl.style.opacity = String(Math.max(0.72, 1 - prog * 0.28).toFixed(3));
  }, { passive: false });

  const finishSwipe = (cancelled = false) => {
    if (!tracking && !swiping) return;
    const wasSwiping = swiping;
    const dx = lastDx;
    const elapsed = Date.now() - startAt;
    tracking = false;
    swiping = false;
    lastDx = 0;

    if (!wasSwiping) return;
    pageEl.classList.remove('swipe-back-dragging');

    const w = Math.max(280, (typeof window !== 'undefined' ? window.innerWidth : 0) || pageEl.offsetWidth || 360);
    const shouldGoBack = !cancelled && (dx >= w * 0.25 || (dx >= 52 && elapsed < 280));

    if (shouldGoBack) {
      pageEl.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease';
      pageEl.style.transform = 'translate3d(100%, 0, 0)';
      pageEl.style.opacity = '0.72';
      finishTimer = setTimeout(() => {
        finishTimer = null;
        resetPageStyles();
        switchPage(previousNonBugPage || 'hw', true);
      }, 220);
    } else {
      pageEl.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease';
      pageEl.style.transform = 'translate3d(0, 0, 0)';
      pageEl.style.opacity = '1';
      finishTimer = setTimeout(() => {
        finishTimer = null;
        resetPageStyles();
      }, 220);
    }
  };

  pageEl.addEventListener('touchend', () => finishSwipe(false), { passive: true });
  pageEl.addEventListener('touchcancel', () => finishSwipe(true), { passive: true });
}

function openSlideScreen() {
  initSlideScreenSwipeBack();
  closeTopMenu();
  closeDayEditMenu();
  if (slideSwipeFinishTimer) {
    clearTimeout(slideSwipeFinishTimer);
    slideSwipeFinishTimer = null;
  }
  if (slideSwipeCancelTimer) {
    clearTimeout(slideSwipeCancelTimer);
    slideSwipeCancelTimer = null;
  }
  const el = document.getElementById('slideScreen');
  clearSlideSwipeInlineStyles(el);
  const inner = document.getElementById('slideScreenContent');
  if (inner) inner.scrollTop = 0;
  if (el) {
    el.classList.add('open');
    el.setAttribute?.('aria-hidden', 'false');
  }
}

function closeSlideScreen() {
  if (typeof activeBugDetailId !== 'undefined') activeBugDetailId = null;
  if (slideSwipeFinishTimer) {
    clearTimeout(slideSwipeFinishTimer);
    slideSwipeFinishTimer = null;
  }
  if (slideSwipeCancelTimer) {
    clearTimeout(slideSwipeCancelTimer);
    slideSwipeCancelTimer = null;
  }
  const el = document.getElementById('slideScreen');
  clearSlideSwipeInlineStyles(el);
  if (el) {
    const active = document.activeElement;
    if (active && typeof el.contains === 'function' && el.contains(active) && typeof active.blur === 'function') {
      active.blur();
    }
    el.classList.remove('open');
    el.setAttribute?.('aria-hidden', 'true');
  }
}

let sysAlertResolver = null;

function closeIosDialog(result = false) {
  const backdrop = document.getElementById('sysAlertBackdrop');
  if (backdrop) {
    backdrop.classList.remove('open');
    setTimeout(() => {
      if (!backdrop.classList.contains('open')) backdrop.classList.add('hidden');
    }, 200);
  }
  const res = sysAlertResolver;
  sysAlertResolver = null;
  if (res) res(Boolean(result));
}

function showIosDialog({ title = 'Подтвердите действие', message = '', okText = 'ОК', cancelText = 'Отмена', danger = false, alertOnly = false } = {}) {
  const backdrop = document.getElementById('sysAlertBackdrop');
  const box = document.getElementById('sysAlertBox');
  if (!backdrop || !box) {
    return Promise.resolve(alertOnly ? true : false);
  }
  if (sysAlertResolver) {
    sysAlertResolver(false);
    sysAlertResolver = null;
  }
  if (document.body && backdrop.parentElement !== document.body) {
    document.body.appendChild(backdrop);
  }

  return new Promise(resolve => {
    sysAlertResolver = resolve;
    box.innerHTML = `
      <div class="sys-alert-content">
        ${title ? `<div class="sys-alert-title">${esc(title)}</div>` : ''}
        ${message ? `<div class="sys-alert-msg">${esc(message)}</div>` : ''}
      </div>
      <div class="sys-alert-actions ${alertOnly ? 'single' : ''}">
        ${!alertOnly ? `<button type="button" class="sys-alert-btn cancel" onclick="closeIosDialog(false)">${esc(cancelText)}</button>` : ''}
        <button type="button" class="sys-alert-btn ${danger ? 'danger' : 'primary'}" onclick="closeIosDialog(true)">${esc(okText)}</button>
      </div>
    `;
    backdrop.classList.remove('hidden');
    requestAnimationFrame(() => backdrop.classList.add('open'));
  });
}

function showIosConfirm(message, opts = {}) {
  return showIosDialog({
    title: opts.title || 'Подтвердите действие',
    message,
    okText: opts.okText || 'ОК',
    cancelText: opts.cancelText || 'Отмена',
    danger: Boolean(opts.danger),
    alertOnly: false
  });
}

function showIosAlert(message, title = 'Внимание') {
  return showIosDialog({
    title,
    message,
    okText: 'ОК',
    alertOnly: true
  });
}

document.addEventListener('keydown', e => {
  const lbOpen = document.getElementById('lightbox')?.classList.contains('open');
  if (lbOpen && lbGallery.length > 1) {
    if (e.key === 'ArrowLeft') { e.preventDefault(); stepLightboxPhoto(-1); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); stepLightboxPhoto(1); return; }
  }
  if (e.key !== 'Escape') return;
  if (document.getElementById('sysAlertBackdrop')?.classList.contains('open')) closeIosDialog(false);
  else if (lbOpen) closeLightbox();
  else if (document.getElementById('modalBackdrop')?.classList.contains('open')) closeModal();
  else if (document.getElementById('slideScreen')?.classList.contains('open')) closeSlideScreen();
});

// --- Лайтбокс с жестами ---
let lbState = { scale: 1, x: 0, y: 0 };
let lbGallery = [];
let lbIndex = 0;
let lbIgnoreClickUntil = 0;

function handleLightboxBackdropClick(e) {
  if (Date.now() < lbIgnoreClickUntil) return;
  if (e?.target?.closest?.('.lightbox-nav, .lightbox-counter')) return;
  closeLightbox();
}

function updateLightboxGalleryUI() {
  const counterEl = document.getElementById('lightboxCounter');
  const prevBtn = document.getElementById('lightboxPrevBtn');
  const nextBtn = document.getElementById('lightboxNextBtn');
  const multi = lbGallery.length > 1;
  if (counterEl) {
    counterEl.classList.toggle('hidden', !multi);
    if (multi) counterEl.textContent = `${lbIndex + 1} / ${lbGallery.length}`;
  }
  if (prevBtn) {
    const atStart = lbIndex <= 0;
    prevBtn.classList.toggle('hidden', !multi);
    prevBtn.classList.toggle('is-edge', atStart);
    prevBtn.disabled = false;
    prevBtn.setAttribute('aria-disabled', atStart ? 'true' : 'false');
  }
  if (nextBtn) {
    const atEnd = lbIndex >= lbGallery.length - 1;
    nextBtn.classList.toggle('hidden', !multi);
    nextBtn.classList.toggle('is-edge', atEnd);
    nextBtn.disabled = false;
    nextBtn.setAttribute('aria-disabled', atEnd ? 'true' : 'false');
  }
}

function stepLightboxPhoto(delta, e = null) {
  e?.stopPropagation?.();
  e?.preventDefault?.();
  lbIgnoreClickUntil = Date.now() + 340;
  if (!lbGallery.length) return;
  const nextIdx = Math.max(0, Math.min(lbGallery.length - 1, lbIndex + delta));
  if (nextIdx === lbIndex) return;
  lbIndex = nextIdx;
  lbState = { scale: 1, x: 0, y: 0 };
  const img = document.getElementById('lightboxImg');
  if (img) {
    img.style.transition = 'none';
    img.style.transform = 'translate3d(0, 0, 0) scale(1)';
    img.src = lbGallery[lbIndex];
  }
  updateLightboxGalleryUI();
}

function openLightbox(url, gallery = null) {
  const lb = document.getElementById('lightbox');
  const img = document.getElementById('lightboxImg');
  if (!lb || !img) return;

  if (Array.isArray(gallery) && gallery.length > 1) {
    lbGallery = gallery.slice();
    const found = lbGallery.indexOf(url);
    lbIndex = found >= 0 ? found : 0;
  } else {
    lbGallery = url ? [url] : [];
    lbIndex = 0;
  }

  lbIgnoreClickUntil = Date.now() + 180;
  lbState = { scale: 1, x: 0, y: 0 };
  img.style.transition = 'none';
  img.style.transform = 'translate3d(0, 0, 0) scale(1)';
  img.src = lbGallery[lbIndex] || url;
  lb.style.backgroundColor = '';
  lb.classList.remove('hidden');
  lb.classList.add('open');
  updateLightboxGalleryUI();
}

function closeLightbox() {
  const lb = document.getElementById('lightbox');
  const img = document.getElementById('lightboxImg');
  if (lb) {
    lb.classList.remove('open');
    lb.classList.add('hidden');
  }
  if (img) img.src = '';
  lbState = { scale: 1, x: 0, y: 0 };
  lbGallery = [];
  lbIndex = 0;
  updateLightboxGalleryUI();
}

(function initLightboxGestures() {
  const lb = document.getElementById('lightbox');
  const img = document.getElementById('lightboxImg');
  if (!lb || !img) return;

  let startDist = 0;
  let startScale = 1;
  let startX = 0;
  let startY = 0;
  let lastDx = 0;
  let originX = 0;
  let originY = 0;
  let lastTap = 0;
  let mode = null;

  const applyTransform = (smooth = false) => {
    img.style.transition = smooth ? 'transform 0.24s var(--ease-ios, ease)' : 'none';
    img.style.transform = `translate3d(${lbState.x}px, ${lbState.y}px, 0) scale(${lbState.scale})`;
  };

  const getDist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

  lb.addEventListener('touchstart', e => {
    if (e.target?.closest?.('.lightbox-nav, .lightbox-counter')) {
      mode = null;
      return;
    }
    if (e.touches.length === 2) {
      mode = 'pinch';
      startDist = getDist(e.touches);
      startScale = lbState.scale;
      return;
    }

    if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTap < 280) {
        lbState = lbState.scale > 1.05 ? { scale: 1, x: 0, y: 0 } : { scale: 2.2, x: 0, y: 0 };
        applyTransform(true);
        lastTap = 0;
        lbIgnoreClickUntil = Date.now() + 340;
        return;
      }
      lastTap = now;

      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      lastDx = 0;
      originX = lbState.x;
      originY = lbState.y;
      mode = lbState.scale > 1.05 ? 'pan' : 'pending';
    }
  }, { passive: true });

  lb.addEventListener('touchmove', e => {
    if (mode === 'pinch' && e.touches.length === 2) {
      lbState.scale = Math.min(4, Math.max(0.85, startScale * (getDist(e.touches) / startDist)));
      applyTransform(false);
      return;
    }

    if (e.touches.length !== 1 || !mode) return;
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;

    if (mode === 'pending') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      mode = (lbGallery.length > 1 && Math.abs(dx) > Math.abs(dy) * 1.15) ? 'gallery' : 'dismiss';
    }

    if (mode === 'pan') {
      lbState.x = originX + dx;
      lbState.y = originY + dy;
      applyTransform(false);
    } else if (mode === 'gallery') {
      lastDx = dx;
      lbState.x = dx;
      lbState.y = 0;
      applyTransform(false);
    } else if (mode === 'dismiss') {
      lbState.y = dy;
      lbState.x = dx * 0.25;
      applyTransform(false);
      const fade = Math.min(Math.abs(dy) / 260, 1);
      lb.style.backgroundColor = `rgba(0, 0, 0, ${0.92 * (1 - fade * 0.65)})`;
    }
  }, { passive: true });

  lb.addEventListener('touchend', () => {
    if (mode === 'pinch') {
      if (lbState.scale < 1) lbState = { scale: 1, x: 0, y: 0 };
      applyTransform(true);
      lbIgnoreClickUntil = Date.now() + 360;
    } else if (mode === 'gallery') {
      lbIgnoreClickUntil = Date.now() + 360;
      if (lastDx < -55 && lbIndex < lbGallery.length - 1) {
        stepLightboxPhoto(1);
      } else if (lastDx > 55 && lbIndex > 0) {
        stepLightboxPhoto(-1);
      } else {
        lbState = { scale: 1, x: 0, y: 0 };
        applyTransform(true);
      }
    } else if (mode === 'dismiss') {
      lb.style.backgroundColor = '';
      if (Math.abs(lbState.y) > 105) {
        closeLightbox();
        return;
      }
      if (Math.abs(lbState.y) > 12) lbIgnoreClickUntil = Date.now() + 360;
      lbState = { scale: 1, x: 0, y: 0 };
      applyTransform(true);
    }
    mode = null;
    lastDx = 0;
  });
})();

// --- Обрезка фото (Cropper) ---
function openImageCropper(file, { circle = false, aspect = 1, maxSize = 800, free = !circle } = {}) {
  return new Promise(resolve => {
    const reader = new FileReader();

    reader.onload = () => {
      const dataUrl = reader.result;
      const img = new Image();

      img.onload = () => {
        if (free) {
          const modal = document.getElementById('modalContent');
          const backdrop = document.getElementById('modalBackdrop');
          const prevHeight = backdrop?.classList.contains('open') ? (modal?.offsetHeight || 0) : 0;

          modal.innerHTML = `
            <div class="crop-stage-enter">
              <div class="modal-head">
                <div class="modal-head-left">
                  <button type="button" class="close-x" id="cropCancelTop" aria-label="Отмена">${ICON.close}</button>
                </div>
                <h3>Обрезка фото</h3>
                <div class="modal-head-right">
                  <button type="button" class="btn modal-head-save" id="cropApplyBtn">Готово</button>
                </div>
              </div>
              <div class="stack" style="gap:12px;">
                <div class="crop-free-stage" id="cropViewport">
                  <div class="crop-free-inner" id="cropFreeInner">
                    <img id="cropImg" src="${dataUrl}" alt="" draggable="false" />
                    <div class="crop-free-box" id="cropFreeBox">
                      <div class="crop-free-grid"><span></span><span></span><span></span><span></span></div>
                      <div class="crop-handle nw" data-handle="nw"></div>
                      <div class="crop-handle ne" data-handle="ne"></div>
                      <div class="crop-handle sw" data-handle="sw"></div>
                      <div class="crop-handle se" data-handle="se"></div>
                      <div class="crop-handle n" data-handle="n"></div>
                      <div class="crop-handle s" data-handle="s"></div>
                      <div class="crop-handle w" data-handle="w"></div>
                      <div class="crop-handle e" data-handle="e"></div>
                    </div>
                  </div>
                </div>
                <div class="hint" id="cropFreeHint" style="text-align:center;">Тяните за края или углы рамки</div>
                <div class="row" style="justify-content:center;">
                  <button type="button" class="btn secondary sm" id="cropResetBtn">Сбросить рамку</button>
                </div>
              </div>
            </div>
          `;

          const viewport = document.getElementById('cropViewport');
          const inner = document.getElementById('cropFreeInner');
          const box = document.getElementById('cropFreeBox');
          const hintEl = document.getElementById('cropFreeHint');

          const natW = Math.max(1, img.naturalWidth || img.width || 1);
          const natH = Math.max(1, img.naturalHeight || img.height || 1);
          let imgW = 0;
          let imgH = 0;
          let crop = { left: 0, top: 0, right: 0, bottom: 0 };
          let activeHandle = null;
          let activePointerId = null;
          let startX = 0;
          let startY = 0;
          let startCrop = null;
          let settled = false;

          const updateBox = () => {
            if (!box || !imgW || !imgH) return;
            box.style.left = `${crop.left}px`;
            box.style.top = `${crop.top}px`;
            box.style.width = `${crop.right - crop.left}px`;
            box.style.height = `${crop.bottom - crop.top}px`;

            if (hintEl) {
              const isFull = crop.left <= 0.5 && crop.top <= 0.5 && crop.right >= imgW - 0.5 && crop.bottom >= imgH - 0.5;
              if (isFull) {
                hintEl.textContent = 'Тяните за края или углы рамки';
              } else {
                const scaleX = natW / imgW;
                const scaleY = natH / imgH;
                const sW = Math.max(1, Math.round((crop.right - crop.left) * scaleX));
                const sH = Math.max(1, Math.round((crop.bottom - crop.top) * scaleY));
                hintEl.textContent = `Область: ${sW} × ${sH} px`;
              }
            }
          };

          const initFreeBounds = (preserveRatio = false) => {
            if (!viewport || !inner) return;
            const prevW = imgW;
            const prevH = imgH;
            const stageWidth = viewport.getBoundingClientRect?.().width || viewport.clientWidth || modal?.clientWidth || 320;
            const maxW = Math.max(160, stageWidth - 32);
            const vh = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 760;
            const maxH = Math.max(200, Math.min(440, Math.round(vh * 0.52)));
            const fitScale = Math.min(maxW / natW, maxH / natH);
            const nextW = Math.max(48, Math.round(natW * fitScale));
            const nextH = Math.max(48, Math.round(natH * fitScale));

            if (preserveRatio && prevW > 0 && prevH > 0) {
              const rx = nextW / prevW;
              const ry = nextH / prevH;
              crop = {
                left: Math.max(0, Math.min(nextW, crop.left * rx)),
                top: Math.max(0, Math.min(nextH, crop.top * ry)),
                right: Math.max(0, Math.min(nextW, crop.right * rx)),
                bottom: Math.max(0, Math.min(nextH, crop.bottom * ry))
              };
            } else {
              crop = { left: 0, top: 0, right: nextW, bottom: nextH };
            }

            imgW = nextW;
            imgH = nextH;
            inner.style.width = `${imgW}px`;
            inner.style.height = `${imgH}px`;
            updateBox();
          };

          const onResize = () => {
            if (!settled) initFreeBounds(true);
          };

          const cleanupAndResolve = (res) => {
            if (settled) return;
            settled = true;
            if (typeof window !== 'undefined' && window.removeEventListener) {
              window.removeEventListener('resize', onResize);
            }
            closeModal();
            resolve(res);
          };

          openModal();
          initFreeBounds(false);
          animateModalHeight(modal, prevHeight);
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
              if (!settled && viewport && (viewport.clientWidth || 0) > 0) {
                initFreeBounds(true);
              }
            });
          }
          if (typeof window !== 'undefined' && window.addEventListener) {
            window.addEventListener('resize', onResize);
          }

          if (viewport) {
            viewport.addEventListener('pointerdown', (e) => {
              if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
              const handleEl = e.target?.closest?.('.crop-handle[data-handle]');
              const inBox = !handleEl && e.target?.closest?.('#cropFreeBox');
              if (!handleEl && !inBox) return;

              e.preventDefault();
              e.stopPropagation();
              activeHandle = handleEl ? handleEl.dataset.handle : 'move';
              activePointerId = e.pointerId;
              startX = e.clientX;
              startY = e.clientY;
              startCrop = { ...crop };
              box?.classList?.add('is-dragging');
              try { viewport.setPointerCapture?.(e.pointerId); } catch (_) {}
            });

            viewport.addEventListener('pointermove', (e) => {
              if (!activeHandle || !startCrop || (activePointerId !== null && e.pointerId !== activePointerId)) return;
              e.preventDefault();
              e.stopPropagation();

              const dx = e.clientX - startX;
              const dy = e.clientY - startY;
              const minW = Math.min(44, imgW);
              const minH = Math.min(44, imgH);

              if (activeHandle === 'move') {
                const boxW = startCrop.right - startCrop.left;
                const boxH = startCrop.bottom - startCrop.top;
                const nextLeft = Math.max(0, Math.min(imgW - boxW, startCrop.left + dx));
                const nextTop = Math.max(0, Math.min(imgH - boxH, startCrop.top + dy));
                crop.left = nextLeft;
                crop.top = nextTop;
                crop.right = nextLeft + boxW;
                crop.bottom = nextTop + boxH;
              } else {
                if (activeHandle.includes('w')) {
                  crop.left = Math.max(0, Math.min(startCrop.right - minW, startCrop.left + dx));
                }
                if (activeHandle.includes('e')) {
                  crop.right = Math.min(imgW, Math.max(startCrop.left + minW, startCrop.right + dx));
                }
                if (activeHandle.includes('n')) {
                  crop.top = Math.max(0, Math.min(startCrop.bottom - minH, startCrop.top + dy));
                }
                if (activeHandle.includes('s')) {
                  crop.bottom = Math.min(imgH, Math.max(startCrop.top + minH, startCrop.bottom + dy));
                }
              }

              updateBox();
            });

            const finishDrag = (e) => {
              if (!activeHandle || (activePointerId !== null && e.pointerId !== undefined && e.pointerId !== activePointerId)) return;
              activeHandle = null;
              startCrop = null;
              box?.classList?.remove('is-dragging');
              try {
                if (e.pointerId !== undefined) viewport.releasePointerCapture?.(e.pointerId);
              } catch (_) {}
              activePointerId = null;
            };

            viewport.addEventListener('pointerup', finishDrag);
            viewport.addEventListener('pointercancel', finishDrag);
          }

          document.getElementById('cropResetBtn').onclick = () => {
            crop = { left: 0, top: 0, right: imgW, bottom: imgH };
            updateBox();
          };
          document.getElementById('cropCancelTop').onclick = () => cleanupAndResolve(null);
          const cancelBtn = document.getElementById('cropCancelBtn');
          if (cancelBtn) cancelBtn.onclick = () => cleanupAndResolve(null);
          document.getElementById('cropApplyBtn').onclick = () => {
            if (!imgW || !imgH) {
              cleanupAndResolve(null);
              return;
            }
            const scaleX = natW / imgW;
            const scaleY = natH / imgH;
            const sx = Math.max(0, Math.min(natW - 1, Math.round(crop.left * scaleX)));
            const sy = Math.max(0, Math.min(natH - 1, Math.round(crop.top * scaleY)));
            const sRight = Math.max(sx + 1, Math.min(natW, Math.round(crop.right * scaleX)));
            const sBottom = Math.max(sy + 1, Math.min(natH, Math.round(crop.bottom * scaleY)));
            const sW = sRight - sx;
            const sH = sBottom - sy;

            const downScale = Math.max(sW, sH) > maxSize ? (maxSize / Math.max(sW, sH)) : 1;
            const outW = Math.max(1, Math.round(sW * downScale));
            const outH = Math.max(1, Math.round(sH * downScale));

            const canvas = document.createElement('canvas');
            canvas.width = outW;
            canvas.height = outH;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, sx, sy, sW, sH, 0, 0, outW, outH);

            canvas.toBlob(blob => cleanupAndResolve(blob), 'image/jpeg', 0.9);
          };
          return;
        }

        let scale = 1;
        let minScale = 1;
        let maxScale = 4;
        let posX = 0;
        let posY = 0;

        let mode = null;
        let startX = 0;
        let startY = 0;
        let startDist = 0;
        let startScale = 1;
        let pinchMidX = 0;
        let pinchMidY = 0;

        const modal = document.getElementById('modalContent');
        const backdrop = document.getElementById('modalBackdrop');
        const prevHeight = backdrop?.classList.contains('open') ? (modal?.offsetHeight || 0) : 0;

        modal.innerHTML = `
          <div class="crop-stage-enter">
            <div class="modal-head">
              <div class="modal-head-left">
                <button type="button" class="close-x" id="cropCancelTop" aria-label="Отмена">${ICON.close}</button>
              </div>
              <h3>Обрезать фото</h3>
              <div class="modal-head-right">
                <button type="button" class="btn modal-head-save" id="cropApplyBtn">Готово</button>
              </div>
            </div>
            <div class="stack">
              <div class="crop-viewport" id="cropViewport" style="aspect-ratio:${aspect};">
                <img id="cropImg" src="${dataUrl}" alt="" style="opacity:0;" />
                <div class="crop-guide ${circle ? 'circle' : 'rect'}"></div>
              </div>
              <div class="crop-zoom-row">
                <span style="font-size:12px; color:var(--muted);">Масштаб</span>
                <input id="cropZoom" type="range" min="1" max="3" step="0.005" value="1" />
              </div>
            </div>
          </div>
        `;
        openModal();
        animateModalHeight(modal, prevHeight);

        const viewport = document.getElementById('cropViewport');
        const imgEl = document.getElementById('cropImg');
        const zoomInput = document.getElementById('cropZoom');

        function clampPosition() {
          const vw = viewport.clientWidth;
          const vh = viewport.clientHeight;
          const iw = img.naturalWidth * scale;
          const ih = img.naturalHeight * scale;
          posX = Math.min(0, Math.max(vw - iw, posX));
          posY = Math.min(0, Math.max(vh - ih, posY));
        }

        function renderTransform() {
          clampPosition();
          imgEl.style.transform = `translate3d(${posX}px, ${posY}px, 0) scale(${scale})`;
          zoomInput.value = String(scale);
        }

        function initBounds() {
          const vw = viewport.clientWidth || 300;
          const vh = viewport.clientHeight || 300;
          minScale = Math.max(vw / img.naturalWidth, vh / img.naturalHeight);
          maxScale = minScale * 4;
          scale = minScale;
          zoomInput.min = String(minScale);
          zoomInput.max = String(maxScale);
          zoomInput.value = String(scale);
          posX = (vw - img.naturalWidth * scale) / 2;
          posY = (vh - img.naturalHeight * scale) / 2;
          renderTransform();
          imgEl.style.opacity = '1';
        }

        requestAnimationFrame(initBounds);

        zoomInput.addEventListener('input', () => {
          const vw = viewport.clientWidth;
          const vh = viewport.clientHeight;
          const prevScale = scale;
          scale = Math.min(maxScale, Math.max(minScale, parseFloat(zoomInput.value)));
          const cx = vw / 2;
          const cy = vh / 2;
          posX = cx - ((cx - posX) / prevScale) * scale;
          posY = cy - ((cy - posY) / prevScale) * scale;
          renderTransform();
        });

        const getDist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

        viewport.addEventListener('touchstart', e => {
          e.stopPropagation();
          if (e.touches.length === 1) {
            mode = 'drag';
            startX = e.touches[0].clientX - posX;
            startY = e.touches[0].clientY - posY;
          } else if (e.touches.length === 2) {
            mode = 'pinch';
            startDist = getDist(e.touches);
            startScale = scale;
            const rect = viewport.getBoundingClientRect();
            pinchMidX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
            pinchMidY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
          }
        }, { passive: true });

        viewport.addEventListener('touchmove', e => {
          e.stopPropagation();
          if (e.cancelable) e.preventDefault();

          if (mode === 'drag' && e.touches.length === 1) {
            posX = e.touches[0].clientX - startX;
            posY = e.touches[0].clientY - startY;
            renderTransform();
          } else if (mode === 'pinch' && e.touches.length === 2 && startDist > 0) {
            const prevScale = scale;
            scale = Math.min(maxScale, Math.max(minScale, startScale * (getDist(e.touches) / startDist)));
            posX = pinchMidX - ((pinchMidX - posX) / prevScale) * scale;
            posY = pinchMidY - ((pinchMidY - posY) / prevScale) * scale;
            renderTransform();
          }
        }, { passive: false });

        viewport.addEventListener('touchend', e => {
          e.stopPropagation();
          if (e.touches.length === 1) {
            mode = 'drag';
            startX = e.touches[0].clientX - posX;
            startY = e.touches[0].clientY - posY;
          } else {
            mode = null;
          }
        }, { passive: true });

        viewport.addEventListener('mousedown', e => {
          e.preventDefault();
          mode = 'drag';
          startX = e.clientX - posX;
          startY = e.clientY - posY;
        });

        const onMouseMove = e => {
          if (mode !== 'drag') return;
          posX = e.clientX - startX;
          posY = e.clientY - startY;
          renderTransform();
        };
        const onMouseUp = () => { if (mode === 'drag') mode = null; };
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);

        const cleanupAndResolve = result => {
          window.removeEventListener('mousemove', onMouseMove);
          window.removeEventListener('mouseup', onMouseUp);
          resolve(result);
        };

        document.getElementById('cropCancelTop').onclick = () => cleanupAndResolve(null);
        const cancelBtnFixed = document.getElementById('cropCancelBtn');
        if (cancelBtnFixed) cancelBtnFixed.onclick = () => cleanupAndResolve(null);

        document.getElementById('cropApplyBtn').onclick = () => {
          const vw = viewport.clientWidth || 300;
          const vh = viewport.clientHeight || 300;
          const sx = Math.max(0, -posX / scale);
          const sy = Math.max(0, -posY / scale);
          const sWidth = Math.min(img.naturalWidth - sx, vw / scale);
          const sHeight = Math.min(img.naturalHeight - sy, vh / scale);

          const outW = Math.min(maxSize, Math.max(1, Math.round(sWidth)));
          const outH = Math.max(1, Math.round(outW / aspect));

          const canvas = document.createElement('canvas');
          canvas.width = outW;
          canvas.height = outH;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, sx, sy, sWidth, sHeight, 0, 0, outW, outH);

          try {
            const jpegUrl = canvas.toDataURL('image/jpeg', 0.88);
            const byteStr = atob(jpegUrl.split(',')[1]);
            const ab = new ArrayBuffer(byteStr.length);
            const ia = new Uint8Array(ab);
            for (let i = 0; i < byteStr.length; i++) ia[i] = byteStr.charCodeAt(i);
            cleanupAndResolve(new Blob([ab], { type: 'image/jpeg' }));
          } catch (err) {
            canvas.toBlob(blob => cleanupAndResolve(blob), 'image/jpeg', 0.88);
          }
        };
      };

      img.onerror = () => resolve(null);
      img.src = dataUrl;
    };

    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

// --- Навигация ---
function switchPage(page, animate = true) {
  if (currentPage === page && animate) {
    if (page === 'hw' || page === 'members') {
      const y = typeof window !== 'undefined' ? (window.scrollY || 0) : 0;
      if (y > 8 && typeof window?.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (page === 'hw' && typeof getSmartDefaultDay === 'function' && typeof selectDay === 'function') {
        selectDay(getSmartDefaultDay());
      }
    }
    return;
  }
  closeTopMenu();
  closeDayEditMenu();
  closeSlideScreen();
  if (page === 'bugs' && currentPage && currentPage !== 'bugs') {
    previousNonBugPage = currentPage;
  }
  currentPage = page;

  const pageMap = {
    hw: document.getElementById('pageHw'),
    members: document.getElementById('pageMembers'),
    profile: document.getElementById('pageProfile'),
    settings: document.getElementById('pageSettings'),
    bugs: document.getElementById('pageBugs'),
    grades: document.getElementById('pageGrades'),
    requests: document.getElementById('pageRequests'),
    about: document.getElementById('pageAbout')
  };

  Object.entries(pageMap).forEach(([key, el]) => {
    if (el) el.classList.toggle('hidden', key !== page);
  });

  const navSlider = document.getElementById('navSlider');
  const isBottomTab = page === 'hw' || page === 'members';
  if (navSlider) {
    navSlider.classList.toggle('hidden-slider', !isBottomTab);
    if (isBottomTab) navSlider.style.setProperty('--idx', page === 'hw' ? 0 : 1);
  }
  document.getElementById('navHw')?.classList.toggle('active', page === 'hw');
  document.getElementById('navMembers')?.classList.toggle('active', page === 'members');

  document.getElementById('menuItemProfile')?.classList.toggle('active', page === 'profile');
  document.getElementById('menuItemRequests')?.classList.toggle('active', page === 'requests');
  document.getElementById('menuItemBugs')?.classList.toggle('active', page === 'bugs');
  document.getElementById('menuItemGrades')?.classList.toggle('active', page === 'grades');
  document.getElementById('menuItemAbout')?.classList.toggle('active', page === 'about');
  document.getElementById('menuItemSettings')?.classList.toggle('active', page === 'settings');
  updateDayEditMenuUI();

  const activeEl = pageMap[page];
  if (animate && activeEl) {
    playAnim(activeEl, 'tab-enter');
    if (['grades', 'requests', 'bugs', 'profile', 'settings'].includes(page)) {
      logAppActivity?.('switch_page', page)?.catch?.(() => {});
    }
  }

  if (page === 'hw') loadHwData(true);
  else if (page === 'members') loadMembers(true);
  else if (page === 'profile') renderProfilePage();
  else if (page === 'bugs') {
    const titleEl = document.getElementById('bugsPageTitle');
    if (titleEl) titleEl.textContent = isSuperAdmin() ? 'Все баги и отзывы' : 'Отправить баг';
    if (typeof renderBugs === 'function') renderBugs();
    loadBugs(true);
  } else if (page === 'requests') {
    if (typeof renderRequestsPage === 'function') renderRequestsPage();
    if (typeof loadHwRequests === 'function') loadHwRequests(hwRequestsLoaded);
  } else if (page === 'settings') {
    renderSettingsPage();
  } else if (page === 'grades' && typeof renderGradesPage === 'function') {
    if (typeof resetGradeBatchCount === 'function') resetGradeBatchCount();
    if (typeof loadGradesFromServer === 'function') loadGradesFromServer(false);
    renderGradesPage();
  }
}

// --- Экран загрузки и запуск ---
function showSplashError(text) {
  const sp = document.getElementById('splashSpinner');
  const errBox = document.getElementById('splashError');
  if (sp) sp.classList.add('hidden');
  if (!errBox) return;
  errBox.innerHTML = `
    <strong>Не удалось загрузить Diary</strong>
    <div>${esc(text)}</div>
    <div class="row" style="justify-content:center;">
      <button class="btn sm" onclick="location.reload()">Повторить</button>
      <button class="btn sm secondary" onclick="resetSessionAndReload()">Сбросить вход</button>
    </div>
  `;
  errBox.classList.remove('hidden');
}

function resetSessionAndReload() {
  try {
    Object.keys(localStorage).forEach(k => {
      if (k.startsWith('sb-')) localStorage.removeItem(k);
    });
  } catch (e) { }
  location.reload();
}

function hideSplash() {
  const splash = document.getElementById('splashView');
  if (!splash || splash.classList.contains('fade-out')) return;
  splash.classList.add('fade-out');
  setTimeout(() => splash.classList.add('hidden'), 280);
}

let ptrInitialized = false;
let ptrRefreshing = false;

async function refreshCurrentPageData() {
  const page = typeof currentPage !== 'undefined' ? currentPage : 'hw';
  try {
    if (isOfflineSession && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      await checkOnlineStatusAndSync({ forceProbe: true, showNotice: false });
      return;
    }
    if (page === 'hw') {
      if (typeof loadHwData === 'function') await loadHwData(true);
    } else if (page === 'members') {
      if (typeof loadMembers === 'function') await loadMembers(false);
    } else if (page === 'profile') {
      if (typeof loadMyProfile === 'function') await loadMyProfile();
      if (typeof renderProfilePage === 'function') renderProfilePage();
    } else if (page === 'bugs') {
      if (typeof loadBugs === 'function') await loadBugs(false);
    } else if (page === 'requests') {
      if (typeof loadHwRequests === 'function') await loadHwRequests(false);
    } else if (page === 'grades') {
      if (typeof loadGradesFromServer === 'function') await loadGradesFromServer(true);
      if (typeof renderGradesPage === 'function') renderGradesPage();
    } else if (typeof loadHwData === 'function') {
      await loadHwData(true);
    }
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      setOfflineModeBanner(false);
    }
  } catch (e) {}
}

function initPullToRefresh() {
  if (ptrInitialized || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  ptrInitialized = true;

  let indicator = document.getElementById('pullRefreshIndicator');
  if (!indicator && typeof document.createElement === 'function') {
    indicator = document.createElement('div');
    indicator.id = 'pullRefreshIndicator';
    indicator.className = 'pull-refresh-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    indicator.innerHTML = `<div class="ptr-ios-spinner">${Array.from({ length: 8 }, (_, i) => `<span class="ptr-petal" style="--p:${i}"></span>`).join('')}</div>`;
    document.body?.appendChild?.(indicator);
  }

  let pulling = false;
  let startY = 0;
  let startX = 0;
  let pullDist = 0;
  const PTR_THRESHOLD = 165;

  let ptrResetTimer = null;

  const setIndicatorState = (dist, refreshing = false) => {
    if (!indicator) return;
    const appEl = document.getElementById('appView');
    const petals = indicator.querySelectorAll?.('.ptr-petal') || [];
    clearTimeout(ptrResetTimer);
    ptrResetTimer = null;

    if (refreshing) {
      indicator.classList.add('visible', 'refreshing');
      indicator.classList.remove('ready');
      indicator.style.transform = 'translate3d(-50%, 14px, 0) scale(1)';
      indicator.style.opacity = '1';
      petals.forEach(p => p.classList.add('lit'));
      if (appEl) {
        appEl.style.transition = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
        appEl.style.transform = 'translate3d(0, 54px, 0)';
      }
      return;
    }
    indicator.classList.remove('refreshing');
    if (dist <= 28) {
      indicator.classList.remove('visible', 'ready');
      indicator.style.transform = 'translate3d(-50%, -18px, 0) scale(0.75)';
      indicator.style.opacity = '0';
      petals.forEach(p => p.classList.remove('lit'));
      if (appEl) {
        appEl.style.transition = 'transform 0.32s cubic-bezier(0.22, 1, 0.36, 1)';
        appEl.style.transform = '';
        ptrResetTimer = setTimeout(() => {
          ptrResetTimer = null;
          appEl.style.removeProperty('transition');
        }, 340);
      }
      return;
    }
    const ready = dist >= PTR_THRESHOLD;
    const clamped = Math.min(PTR_THRESHOLD + 24, dist);
    const prog = Math.min(1, (clamped - 28) / (PTR_THRESHOLD - 28));
    const shiftY = Math.min(76, Math.round((dist - 28) * 0.42));
    const yOffset = Math.max(-6, (shiftY - 26) / 2);
    const scale = 0.78 + prog * 0.22;
    const litCount = Math.ceil(prog * 8);
    if (appEl) {
      appEl.style.transition = 'none';
      appEl.style.transform = `translate3d(0, ${shiftY}px, 0)`;
    }
    indicator.classList.add('visible');
    indicator.classList.toggle('ready', ready);
    indicator.style.transform = `translate3d(-50%, ${yOffset.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
    indicator.style.opacity = prog.toFixed(2);
    petals.forEach((p, idx) => p.classList.toggle('lit', idx < litCount));
  };

  document.addEventListener('touchstart', (e) => {
    if (!appReady || ptrRefreshing || e.touches.length !== 1) return;
    if (typeof currentPage !== 'undefined' && currentPage === 'bugs' && e.touches[0].clientX <= 64) return;
    if ((typeof window !== 'undefined' ? (window.scrollY || 0) : 0) > 2) return;
    if (document.querySelector?.('.modal-backdrop.open, .slide-screen.open, .lightbox.open, .top-menu.open, .lesson-card.dragging')) return;
    if (e.target?.closest?.('.days-bar, .drag-handle, input, textarea, select')) return;
    pulling = true;
    startY = e.touches[0].clientY;
    startX = e.touches[0].clientX;
    pullDist = 0;
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!pulling || ptrRefreshing || e.touches.length !== 1) return;
    if ((typeof window !== 'undefined' ? (window.scrollY || 0) : 0) > 2) {
      pulling = false;
      pullDist = 0;
      setIndicatorState(0, false);
      return;
    }
    const dy = e.touches[0].clientY - startY;
    const dx = Math.abs(e.touches[0].clientX - startX);
    if (dy < 0 || (dy > 14 && dx * 1.4 > dy)) {
      pulling = false;
      pullDist = 0;
      setIndicatorState(0, false);
      return;
    }
    pullDist = dy;
    setIndicatorState(dy, false);
  }, { passive: true });

  const finishPull = async () => {
    if (!pulling) return;
    pulling = false;
    const dist = pullDist;
    pullDist = 0;
    if (dist >= PTR_THRESHOLD && !ptrRefreshing) {
      ptrRefreshing = true;
      setIndicatorState(PTR_THRESHOLD, true);
      await Promise.all([
        refreshCurrentPageData(),
        new Promise(r => setTimeout(r, 380))
      ]);
      ptrRefreshing = false;
      setIndicatorState(0, false);
      if (typeof showToast === 'function') showToast('Обновлено');
    } else {
      setIndicatorState(0, false);
    }
  };

  document.addEventListener('touchend', finishPull, { passive: true });
  document.addEventListener('touchcancel', () => {
    pulling = false;
    pullDist = 0;
    if (!ptrRefreshing) setIndicatorState(0, false);
  }, { passive: true });
}

const VISIT_LOG_INTERVAL_MS = 90 * 1000;

function detectVisitPlatform() {
  try {
    const ua = navigator?.userAgent || '';
    const isIos = /iPhone|iPad|iPod/i.test(ua);
    const isAndroid = /Android/i.test(ua);
    const standalone = Boolean(
      navigator?.standalone === true ||
      window?.matchMedia?.('(display-mode: standalone)')?.matches
    );
    if (isIos) return standalone ? 'ios-pwa' : 'ios-web';
    if (isAndroid) return standalone ? 'android-pwa' : 'android-web';
    return 'desktop';
  } catch (e) {
    return 'unknown';
  }
}

let lastActivityLogSig = '';
let lastActivityLogTs = 0;

async function logAppActivity(action, details = '') {
  if (!db || !currentUser?.id || isOfflineSession || !action) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;

  const act = String(action).trim().slice(0, 60);
  const det = String(details || '').trim().slice(0, 160);
  if (!act) return false;

  const sig = `${currentUser.id}|${act}|${det}`;
  const now = Date.now();
  if (sig === lastActivityLogSig && now - lastActivityLogTs < 3000) return false;

  try {
    const query = db.from('app_activity_logs');
    if (!query || typeof query.insert !== 'function') return false;
    const { error } = await query.insert({
      user_id: currentUser.id,
      action: act,
      details: det
    });
    if (error) return false;
    lastActivityLogSig = sig;
    lastActivityLogTs = now;
    return true;
  } catch (e) {
    return false;
  }
}

async function recordAppVisit(force = false) {
  if (!db || !currentUser?.id || isOfflineSession) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;

  const key = `diary_last_visit_log_${currentUser.id}`;
  const now = Date.now();
  if (!force) {
    try {
      const lastTs = Number(localStorage.getItem(key) || '0');
      if (lastTs > 0 && now - lastTs < VISIT_LOG_INTERVAL_MS) return false;
    } catch (e) {}
  }

  try {
    const query = db.from('app_visits');
    if (!query || typeof query.insert !== 'function') return false;
    const { error } = await query.insert({
      user_id: currentUser.id,
      platform: detectVisitPlatform()
    });
    if (error) return false;
    try {
      localStorage.setItem(key, String(now));
    } catch (e) {}
    logAppActivity('enter', detectVisitPlatform()).catch?.(() => {});
    return true;
  } catch (e) {
    return false;
  }
}

async function enterApp(user) {
  currentUser = user;
  selectedDay = typeof getSmartDefaultDay === 'function' ? getSmartDefaultDay() : 1;
  let restoredPage = 'hw';
  let hasExplicitDay = false;

  try {
    const allowedPages = ['hw', 'members', 'profile', 'settings', 'bugs', 'requests', 'about'];
    const savedPage = sessionStorage.getItem('diary_restore_page');
    const savedDay = Number(sessionStorage.getItem('diary_restore_day'));
    if (savedPage && allowedPages.includes(savedPage)) restoredPage = savedPage;
    if (savedDay >= 1 && savedDay <= 5) {
      selectedDay = savedDay;
      hasExplicitDay = true;
    }
    sessionStorage.removeItem('diary_restore_page');
    sessionStorage.removeItem('diary_restore_day');

    const urlParams = new URLSearchParams(location.search || '');
    const paramPage = urlParams.get('page');
    const paramDay = Number(urlParams.get('day'));
    if (paramDay >= 1 && paramDay <= 5) {
      selectedDay = paramDay;
      hasExplicitDay = true;
    }
    if (paramPage && allowedPages.includes(paramPage)) restoredPage = paramPage;
    if ((paramPage || urlParams.get('day') || urlParams.has('code') || (typeof location !== 'undefined' && String(location.hash || '').includes('access_token='))) && typeof history !== 'undefined' && history.replaceState) {
      history.replaceState(null, '', location.pathname);
    }
  } catch (e) { }

  initDaysBar();
  if (typeof updateDaysUI === 'function') updateDaysUI();
  initPullToRefresh();
  initBugsPageSwipeBack();
  await Promise.all([
    loadMyProfile(),
    typeof loadBellScheduleFromServer === 'function' ? loadBellScheduleFromServer() : Promise.resolve(),
    loadHwData(true),
    loadMembers(true),
    typeof loadHwRequests === 'function' ? loadHwRequests(true) : Promise.resolve(),
    typeof loadAnnouncements === 'function' ? loadAnnouncements(true) : Promise.resolve(),
    typeof loadGradesFromServer === 'function' ? loadGradesFromServer(true) : Promise.resolve()
  ]);
  if (!hasExplicitDay && typeof getSmartDefaultDay === 'function') {
    selectedDay = getSmartDefaultDay();
  }
  updateDaysUI();
  updateDayEditMenuUI();
  const isSuper = typeof isSuperAdmin === 'function' ? isSuperAdmin() : false;
  const isReal = typeof isRealAdmin === 'function' ? isRealAdmin() : false;
  const studentView = typeof isStudentViewMode === 'function' ? isStudentViewMode() : false;
  document.getElementById('menuBugsDivider')?.classList.toggle('hidden', isSuper);
  document.getElementById('menuItemBugs')?.classList.toggle('hidden', isSuper);
  document.getElementById('menuSuperAdminDivider')?.classList.toggle('hidden', !isSuper);
  document.getElementById('menuItemSuperAdmin')?.classList.toggle('hidden', !isSuper);
  const previewBtn = document.getElementById('studentPreviewTopBtn');
  if (previewBtn) {
    previewBtn.classList.toggle('hidden', !isReal);
    previewBtn.classList.toggle('active', isReal && studentView);
    previewBtn.setAttribute('aria-pressed', (isReal && studentView) ? 'true' : 'false');
  }
  renderLessons();
  renderProfilePage();
  if (restoredPage === 'bugs' || (currentProfile?.role === 'super_admin' && typeof loadBugs === 'function')) {
    await loadBugs(restoredPage !== 'bugs');
  }
  if (currentProfile?.role === 'super_admin' && typeof startBugsNotifications === 'function') {
    startBugsNotifications();
  }
  if (restoredPage === 'requests' && typeof renderRequestsPage === 'function') renderRequestsPage();
  if (typeof startHwRequestsPolling === 'function') startHwRequestsPolling();
  if (typeof syncPushSubscriptionIfEnabled === 'function') {
    syncPushSubscriptionIfEnabled().then(() => {
      if (typeof updateNotificationWarningBadges === 'function') updateNotificationWarningBadges();
      if (currentPage === 'requests' && typeof renderRequestsBanner === 'function') renderRequestsBanner();
      if (currentPage === 'settings' && typeof renderSettingsPage === 'function') renderSettingsPage();
    });
  }

  if (typeof closeA2hsModal === 'function') closeA2hsModal(true);
  setOfflineModeBanner(typeof navigator !== 'undefined' && navigator.onLine === false);
  recordAppVisit().catch?.(() => {});
  document.getElementById('authView').classList.add('hidden');
  document.getElementById('appView').classList.remove('hidden');
  document.querySelector('.topbar')?.classList.remove('hidden');
  document.querySelector('.bottom-nav-wrap')?.classList.remove('hidden');

  if (restoredPage !== 'hw') {
    switchPage(restoredPage, false);
  }
  if (typeof maybeShowOnboarding === 'function' && maybeShowOnboarding()) {
    return;
  }
  if (typeof maybePromptNotificationsOnEnter === 'function') {
    maybePromptNotificationsOnEnter();
  }
}

function showAuthScreen() {
  closeTopMenu();
  closeDayEditMenu();
  closeSlideScreen();
  closeModal();
  if (typeof resetHwRequestsState === 'function') resetHwRequestsState();
  if (typeof resetBugsState === 'function') resetBugsState();
  if (typeof resetPushState === 'function') resetPushState();
  if (typeof resetAppVisitsState === 'function') resetAppVisitsState();
  if (typeof resetGradesSessionState === 'function') resetGradesSessionState();
  document.getElementById('dayEditMenuBtn')?.classList.add('hidden');
  document.getElementById('studentPreviewTopBtn')?.classList.add('hidden');
  document.getElementById('menuBugsDivider')?.classList.remove('hidden');
  document.getElementById('menuItemBugs')?.classList.remove('hidden');
  document.getElementById('menuSuperAdminDivider')?.classList.add('hidden');
  document.getElementById('menuItemSuperAdmin')?.classList.add('hidden');
  document.getElementById('adminHwBar')?.classList.add('hidden');
  document.getElementById('studentHwBar')?.classList.add('hidden');
  document.getElementById('dayAdminReqBanner')?.classList.add('hidden');
  document.getElementById('dayAnnouncementsSlot')?.classList.add('hidden');
  currentUser = null;
  currentProfile = null;
  document.getElementById('appView').classList.add('hidden');
  document.querySelector('.topbar')?.classList.add('hidden');
  document.querySelector('.bottom-nav-wrap')?.classList.add('hidden');
  document.getElementById('authView').classList.remove('hidden');
  if (typeof maybeShowA2hsBeforeAuth === 'function') maybeShowA2hsBeforeAuth();
}

// --- Офлайн-кэш данных ---
const OFFLINE_CACHE_PREFIX = 'diary_offline_v1_';
const offlineSnapshotCache = new Map();
let isOfflineSession = false;

function saveOfflineSnapshot(userId, patch) {
  if (!userId || !patch) return;
  try {
    const key = OFFLINE_CACHE_PREFIX + userId;
    let prev = offlineSnapshotCache.get(userId);
    if (!prev) {
      prev = JSON.parse(localStorage.getItem(key) || '{}');
    }
    const next = { ...prev, ...patch, updatedAt: Date.now() };
    offlineSnapshotCache.set(userId, next);
    localStorage.setItem(key, JSON.stringify(next));
  } catch (e) {}
}

function loadOfflineSnapshot(userId) {
  if (!userId) return null;
  if (offlineSnapshotCache.has(userId)) {
    return offlineSnapshotCache.get(userId);
  }
  try {
    const raw = localStorage.getItem(OFFLINE_CACHE_PREFIX + userId);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed) offlineSnapshotCache.set(userId, parsed);
    return parsed;
  } catch (e) {
    return null;
  }
}

function getStoredSupabaseUserFallback() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('sb-') && k.endsWith('-auth-token')) {
        const parsed = JSON.parse(localStorage.getItem(k) || 'null');
        const user = parsed?.user || parsed?.currentSession?.user || parsed?.session?.user;
        if (user?.id) return user;
      }
    }
  } catch (e) {}
  return null;
}

let offlineRecoveryTimer = null;
let offlineProbeInFlight = false;
let offlineReconnectInFlight = false;

function stopOfflineRecoveryWatch() {
  if (offlineRecoveryTimer) {
    clearInterval(offlineRecoveryTimer);
    offlineRecoveryTimer = null;
  }
}

function startOfflineRecoveryWatch() {
  if (offlineRecoveryTimer || typeof setInterval !== 'function') return;
  offlineRecoveryTimer = setInterval(() => {
    if (!isOfflineSession) {
      stopOfflineRecoveryWatch();
      return;
    }
    if (typeof document !== 'undefined' && document.hidden) return;
    checkOnlineStatusAndSync({ forceProbe: true, showNotice: true });
  }, 5000);
}

function setOfflineModeBanner(offline) {
  isOfflineSession = !!offline;
  const banner = document.getElementById('offlineBanner');
  if (banner) {
    banner.classList.toggle('hidden', !isOfflineSession);
    const labelEl = banner.querySelector?.('span');
    if (labelEl && isOfflineSession) {
      labelEl.textContent = 'Офлайн-режим · показаны сохранённые данные';
    }
  }
  if (isOfflineSession) startOfflineRecoveryWatch();
  else stopOfflineRecoveryWatch();
}

async function probeNetworkReachable(timeoutMs = 4000) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (typeof fetch !== 'function') return true;

  const pingUrl = async (url, headers = {}) => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const opts = { method: 'GET', cache: 'no-store', headers };
      if (controller) opts.signal = controller.signal;
      await fetch(url, opts);
      return true;
    } catch (e) {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  if (typeof SUPABASE_URL !== 'undefined' && typeof SUPABASE_KEY !== 'undefined') {
    if (await pingUrl(`${SUPABASE_URL}/auth/v1/health`, { apikey: SUPABASE_KEY })) return true;
  }
  return await pingUrl(`./manifest.json?ping=${Date.now()}`);
}

async function syncAfterReconnect({ showNotice = true } = {}) {
  setOfflineModeBanner(false);
  if (!currentUser || offlineReconnectInFlight) return true;
  offlineReconnectInFlight = true;
  try {
    if (!db && typeof ensureSupabase === 'function') {
      await ensureSupabase();
      db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, lock: (n, t, fn) => fn() }
      });
    }
    if (db) {
      await Promise.all([
        loadMyProfile?.(),
        loadHwData?.(true),
        loadMembers?.(true),
        typeof loadAnnouncements === 'function' ? loadAnnouncements(true) : Promise.resolve(),
        typeof loadHwRequests === 'function' ? loadHwRequests(true) : Promise.resolve(),
        typeof loadGradesFromServer === 'function' ? loadGradesFromServer(true) : Promise.resolve(),
        typeof loadBugs === 'function' && ((typeof currentPage !== 'undefined' && currentPage === 'bugs') || isSuperAdmin?.())
          ? loadBugs(true)
          : Promise.resolve()
      ]);
      if (showNotice && typeof showToast === 'function') showToast('Подключение восстановлено');
    }
    return true;
  } catch (e) {
    return false;
  } finally {
    offlineReconnectInFlight = false;
  }
}

async function checkOnlineStatusAndSync({ forceProbe = false, showNotice = true } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setOfflineModeBanner(true);
    return false;
  }
  if (!isOfflineSession && !forceProbe) return true;
  if (offlineProbeInFlight) return !isOfflineSession;

  offlineProbeInFlight = true;
  try {
    const online = await probeNetworkReachable();
    if (online) {
      await syncAfterReconnect({ showNotice });
      return true;
    }
    setOfflineModeBanner(true);
    return false;
  } finally {
    offlineProbeInFlight = false;
  }
}

async function retryReconnectFromBanner() {
  const banner = document.getElementById('offlineBanner');
  const labelEl = banner?.querySelector?.('span');
  if (labelEl) labelEl.textContent = 'Проверяем подключение...';
  const ok = await checkOnlineStatusAndSync({ forceProbe: true, showNotice: true });
  if (!ok) {
    if (labelEl) labelEl.textContent = 'Офлайн-режим · показаны сохранённые данные';
    if (typeof showToast === 'function') showToast('Нет подключения к сети');
  }
}

function enterAppOffline(user, snap) {
  currentUser = user;
  currentProfile = snap?.profile || { id: user.id, email: user.email, full_name: user.email, role: 'user' };
  const offlineTodayLessons = Array.isArray(snap?.lessons)
    ? snap.lessons.filter(l => Number(l.day_of_week) === new Date().getDay())
    : null;
  selectedDay = typeof getSmartDefaultDay === 'function' ? getSmartDefaultDay(new Date(), offlineTodayLessons) : 1;

  if (typeof applyRoleUI === 'function') {
    applyRoleUI({ skipRerender: true });
  } else {
    const admin = isAdmin();
    document.getElementById('adminHwBar')?.classList.toggle('hidden', !admin);
    document.getElementById('studentHwBar')?.classList.toggle('hidden', admin);
    updateDayEditMenuUI();
    if (admin) document.getElementById('addRequestBtn')?.classList.add('hidden');
    document.getElementById('addBugBtn')?.classList.toggle('hidden', admin);
  }

  initDaysBar();
  updateDaysUI();
  initBugsPageSwipeBack();

  if (Array.isArray(snap?.lessons)) {
    lessonsCache = snap.lessons;
  }
  if (Array.isArray(snap?.completions)) {
    completedSet = new Set(snap.completions);
  }
  if (Array.isArray(snap?.announcements) && typeof renderDayAnnouncements === 'function') {
    announcementsCache = snap.announcements;
    renderDayAnnouncements();
  }
  if (typeof renderLessons === 'function') renderLessons();

  if (Array.isArray(snap?.members) && typeof renderMembers === 'function') {
    membersCache = snap.members;
    renderMembers();
  }
  if (Array.isArray(snap?.requests) && typeof renderRequestsPage === 'function') {
    hwRequestsCache = snap.requests;
    hwRequestsLoaded = true;
    updateRequestsBadges?.();
    renderDayIndicators?.();
    renderRequestsPage();
  }
  renderProfilePage();
  setOfflineModeBanner(true);

  if (typeof closeA2hsModal === 'function') closeA2hsModal(true);
  document.getElementById('authView').classList.add('hidden');
  document.getElementById('appView').classList.remove('hidden');
  document.querySelector('.topbar')?.classList.remove('hidden');
  document.querySelector('.bottom-nav-wrap')?.classList.remove('hidden');
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('offline', () => setOfflineModeBanner(true));
  window.addEventListener('online', () => {
    setOfflineModeBanner(false);
    syncAfterReconnect({ showNotice: true });
  });
  const onLifecycleCheck = () => {
    if (isOfflineSession || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      checkOnlineStatusAndSync({ forceProbe: isOfflineSession, showNotice: isOfflineSession });
    }
  };
  window.addEventListener('focus', onLifecycleCheck);
  window.addEventListener('pageshow', onLifecycleCheck);
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && (isOfflineSession || (typeof navigator !== 'undefined' && navigator.onLine === false))) {
      checkOnlineStatusAndSync({ forceProbe: isOfflineSession, showNotice: isOfflineSession });
    } else if (!document.hidden && currentUser && !isOfflineSession) {
      recordAppVisit().catch?.(() => {});
    }
  });
}

async function initApp() {
  if (typeof ensureServiceWorker === 'function') {
    ensureServiceWorker().catch(() => {});
  }

  try {
    await ensureSupabase();
    db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        lock: (name, acquireTimeout, fn) => fn()
      }
    });

    db.auth.onAuthStateChange((event, session) => {
      if (!appReady) return;
      if (event === 'PASSWORD_RECOVERY') {
        setTimeout(() => {
          if (typeof openPasswordRecoveryModal === 'function') openPasswordRecoveryModal();
        }, 200);
        return;
      }
      if (event === 'SIGNED_IN' && session?.user) {
        setTimeout(() => enterApp(session.user), 0);
      } else if (event === 'SIGNED_OUT') {
        showAuthScreen();
      }
    });

    const res = await withTimeout(
      db.auth.getSession(),
      7000,
      'Сервер Supabase не отвечает. Проверьте подключение к интернету.'
    );
    const session = res?.data?.session;

    if (session?.user) {
      await withTimeout(
        enterApp(session.user),
        8000,
        'Долгая загрузка данных. Нажмите «Повторить» или «Сбросить вход».'
      );
      setOfflineModeBanner(typeof navigator !== 'undefined' && navigator.onLine === false);
    } else {
      showAuthScreen();
    }

    appReady = true;
    hideSplash();
  } catch (err) {
    const cachedUser = getStoredSupabaseUserFallback();
    const snap = cachedUser ? loadOfflineSnapshot(cachedUser.id) : null;
    if (cachedUser && snap) {
      enterAppOffline(cachedUser, snap);
      appReady = true;
      hideSplash();
      showToast('Офлайн-режим: показаны сохранённые данные');
      return;
    }
    showSplashError(err?.message || 'Ошибка запуска приложения');
  }
}

// --- Свайп вниз для закрытия модальных шторок ---
(function initSheetSwipeToDismiss() {
  const backdrop = document.getElementById('modalBackdrop');
  if (!backdrop) return;

  const BASE_ALPHA = 0.45;
  let startY = 0;
  let currentY = 0;
  let dragging = false;
  let dragMode = null;
  let activeModal = null;
  let rafId = null;

  const renderDrag = () => {
    rafId = null;
    if (!dragging || !activeModal) return;
    activeModal.style.transform = `translate3d(0, ${currentY}px, 0)`;
    const modalH = activeModal.offsetHeight || 360;
    const progress = Math.min(currentY / modalH, 1);
    const alpha = Math.max(0, BASE_ALPHA * (1 - progress));
    backdrop.style.setProperty('--backdrop-alpha', alpha.toFixed(3));
  };

  const startDrag = (modal, clientY, mode) => {
    activeModal = modal;
    startY = clientY;
    currentY = 0;
    dragging = true;
    dragMode = mode;

    activeModal.classList.add('dragging');
    backdrop.classList.add('dragging');
    activeModal.style.setProperty('transition', 'none', 'important');
  };

  const moveDrag = (clientY, event) => {
    if (!dragging || !activeModal) return;
    const dy = clientY - startY;

    if (dy <= 0) {
      currentY = 0;
      if (!rafId) rafId = requestAnimationFrame(renderDrag);
      return;
    }

    if (event?.cancelable) event.preventDefault();
    currentY = dy;
    if (!rafId) rafId = requestAnimationFrame(renderDrag);
  };

  const finishDrag = cancelled => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (!dragging || !activeModal) return;

    const modalToClose = activeModal;
    const modalH = modalToClose.offsetHeight || 360;
    const shouldClose = !cancelled && currentY > Math.min(110, modalH * 0.28);

    dragging = false;
    dragMode = null;
    activeModal = null;
    currentY = 0;

    modalToClose.classList.remove('dragging');
    backdrop.classList.remove('dragging');
    modalToClose.style.removeProperty('transition');

    if (shouldClose) {
      const root = document.documentElement;
      const animOff = root.getAttribute('data-anim-master') === 'off';
      const springOff = root.getAttribute('data-anim-spring') === 'off';
      modalToClose.style.transition = animOff
        ? 'none'
        : (springOff
            ? 'transform 0.24s cubic-bezier(0.25, 0.1, 0.25, 1), opacity 0.2s ease'
            : 'transform 0.3s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.24s ease');
      modalToClose.style.transform = 'translate3d(0, 100%, 0)';
      backdrop.style.setProperty('--backdrop-alpha', '0');
      closeModal();
    } else {
      const springOff = document.documentElement.getAttribute('data-anim-spring') === 'off';
      modalToClose.style.transition = springOff
        ? 'transform 0.24s cubic-bezier(0.25, 0.1, 0.25, 1)'
        : 'transform 0.42s cubic-bezier(0.32, 1.18, 0.45, 1)';
      modalToClose.style.transform = 'translate3d(0, 0, 0)';
      backdrop.style.removeProperty('--backdrop-alpha');

      setTimeout(() => {
        if (!dragging) {
          modalToClose.style.removeProperty('transition');
          modalToClose.style.transform = '';
        }
      }, 430);
    }
  };

  backdrop.addEventListener('touchstart', e => {
    if (dragging) return;
    if (e.target.closest('#cropViewport, #cropZoom, input[type="range"], .avatar-palette-panel, .avatar-sv-pad, .avatar-hue-slider, .modal-head button, .modal-head a, .modal-head input, .modal-head select, .modal-head textarea, .modal-head label')) return;

    const modal = e.target.closest('.modal');
    if (!modal || !backdrop.classList.contains('open') || e.touches.length !== 1) return;

    const startedInHead = Boolean(e.target.closest('.modal-head'));
    if (!startedInHead && modal.scrollTop > 0) return;

    startDrag(modal, e.touches[0].clientY, 'touch');
  }, { passive: true });

  backdrop.addEventListener('touchmove', e => {
    if (!dragging || dragMode !== 'touch' || e.touches.length !== 1) return;
    moveDrag(e.touches[0].clientY, e);
  }, { passive: false });

  backdrop.addEventListener('touchend', () => {
    if (dragging && dragMode === 'touch') finishDrag(false);
  });
  backdrop.addEventListener('touchcancel', () => {
    if (dragging && dragMode === 'touch') finishDrag(true);
  });

  backdrop.addEventListener('mousedown', e => {
    if (dragging || e.button !== 0) return;
    if (!e.target.closest('.modal-head')) return;
    if (e.target.closest('button, a, input, select, textarea, label')) return;

    const modal = e.target.closest('.modal');
    if (!modal || !backdrop.classList.contains('open')) return;

    if (e.cancelable) e.preventDefault();
    startDrag(modal, e.clientY, 'mouse');
  });

  window.addEventListener('mousemove', e => {
    if (!dragging || dragMode !== 'mouse') return;
    moveDrag(e.clientY, e);
  });
  window.addEventListener('mouseup', () => {
    if (dragging && dragMode === 'mouse') finishDrag(false);
  });
  window.addEventListener('blur', () => {
    if (dragging && dragMode === 'mouse') finishDrag(true);
  });
})();

// --- Интерактивное перетаскивание капсулы нижнего таббара (как в iOS) ---
(function initLiquidTabBarLogic() {
  const nav = document.querySelector('.bottom-nav');
  const slider = document.getElementById('navSlider');
  if (!nav || !slider) return;

  let tracking = false;
  let scrubbed = false;
  let startX = 0;
  let lastProgress = 0;
  let suppressClickOnce = false;

  const setVisualIdx = (progress) => {
    lastProgress = Math.max(0, Math.min(1, progress));
    slider.classList.remove('hidden-slider');
    slider.style.setProperty('--idx', lastProgress.toFixed(4));
    const hwActive = lastProgress < 0.5;
    document.getElementById('navHw')?.classList.toggle('active', hwActive);
    document.getElementById('navMembers')?.classList.toggle('active', !hwActive);
  };

  nav.addEventListener('click', e => {
    if (suppressClickOnce) {
      suppressClickOnce = false;
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  nav.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return;
    tracking = true;
    scrubbed = false;
    startX = e.touches[0].clientX;
    lastProgress = currentPage === 'members' ? 1 : 0;
    nav.classList.add('touching');
  }, { passive: true });

  nav.addEventListener('touchmove', e => {
    if (!tracking || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (!scrubbed && Math.abs(t.clientX - startX) < 6) return;
    scrubbed = true;
    slider.style.transition = 'none';
    const rect = nav.getBoundingClientRect();
    const usable = Math.max(rect.width * 0.5, 1);
    const p = (t.clientX - rect.left - rect.width * 0.25) / usable;
    setVisualIdx(p);
  }, { passive: true });

  const endTouch = (cancelled) => {
    if (!tracking) return;
    const wasScrubbed = scrubbed;
    tracking = false;
    scrubbed = false;
    nav.classList.remove('touching');
    slider.style.removeProperty('transition');

    if (wasScrubbed) {
      suppressClickOnce = true;
      setTimeout(() => { suppressClickOnce = false; }, 120);
      const target = cancelled ? (currentPage === 'members' ? 'members' : 'hw') : (lastProgress < 0.5 ? 'hw' : 'members');
      if (target !== currentPage) {
        switchPage(target);
      } else {
        setVisualIdx(target === 'members' ? 1 : 0);
      }
    }
  };

  nav.addEventListener('touchend', () => endTouch(false), { passive: true });
  nav.addEventListener('touchcancel', () => endTouch(true), { passive: true });
})();

initApp();
