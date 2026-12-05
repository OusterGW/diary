let currentPage = 'hw';
let appReady = false;
let toastTimer = null;

// --- Тема ---
const darkMedia = window.matchMedia('(prefers-color-scheme: dark)');

function isDarkActive(theme) {
  const t = theme || localStorage.getItem('diary_theme') || 'auto';
  return t === 'dark' || (t === 'auto' && darkMedia.matches);
}

function updateStatusBarAndIcon(theme) {
  const dark = isDarkActive(theme);
  const color = dark ? '#000000' : '#f2f2f7';

  const oldMeta = document.getElementById('themeColorMeta');
  if (oldMeta) oldMeta.remove();
  const newMeta = document.createElement('meta');
  newMeta.name = 'theme-color';
  newMeta.id = 'themeColorMeta';
  newMeta.content = color;
  document.head.appendChild(newMeta);

  document.documentElement.style.backgroundColor = color;
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';

  const btn = document.getElementById('themeToggleBtn');
  if (btn) {
    btn.innerHTML = dark ? ICON.moon : ICON.sun;
    btn.title = dark ? 'Включить светлую тему' : 'Включить тёмную тему';
  }
}

function applyTheme(theme) {
  const val = theme || 'auto';
  localStorage.setItem('diary_theme', val);
  if (val === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', val);
  updateStatusBarAndIcon(val);
}

function toggleThemeQuick() {
  const dark = isDarkActive();
  const nextTheme = dark ? 'light' : 'dark';
  applyTheme(nextTheme);

  try {
    sessionStorage.setItem('diary_restore_page', currentPage);
    sessionStorage.setItem('diary_restore_day', String(selectedDay));
  } catch (e) { }

  // Показываем экран загрузки уже в новой теме до перезагрузки страницы
  const splash = document.getElementById('splashView');
  const sp = document.getElementById('splashSpinner');
  const errBox = document.getElementById('splashError');
  if (errBox) errBox.classList.add('hidden');
  if (sp) sp.classList.remove('hidden');

  if (splash) {
    splash.style.transition = 'none';
    splash.classList.remove('hidden', 'fade-out');
  }

  // Даём браузеру 2 кадра на отрисовку новой темы и экрана загрузки перед reload()
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      location.reload();
    });
  });
}

darkMedia.addEventListener('change', () => {
  if ((localStorage.getItem('diary_theme') || 'auto') === 'auto') {
    updateStatusBarAndIcon('auto');
  }
});
applyTheme(localStorage.getItem('diary_theme') || 'auto');

// --- Выпадающее меню слева сверху ---
function toggleTopMenu() {
  const menu = document.getElementById('topMenu');
  const backdrop = document.getElementById('topMenuBackdrop');
  if (!menu || !backdrop) return;
  const willOpen = !menu.classList.contains('open');
  menu.classList.toggle('open', willOpen);
  backdrop.classList.toggle('open', willOpen);
}

function closeTopMenu() {
  document.getElementById('topMenu')?.classList.remove('open');
  document.getElementById('topMenuBackdrop')?.classList.remove('open');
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
    el._animTimer = setTimeout(onEnd, 260);
  });
}

function openModal() {
  closeTopMenu();
  const backdrop = document.getElementById('modalBackdrop');
  const modal = document.getElementById('modalContent');
  if (modal) modal.scrollTop = 0;
  if (backdrop) {
    backdrop.classList.add('open');
    document.body.style.overflow = 'hidden';
  }
}

function closeModal() {
  const backdrop = document.getElementById('modalBackdrop');
  if (backdrop) {
    backdrop.classList.remove('open');
    document.body.style.overflow = '';
  }
}

function openSlideScreen() {
  closeTopMenu();
  const el = document.getElementById('slideScreen');
  const inner = document.getElementById('slideScreenContent');
  if (inner) inner.scrollTop = 0;
  if (el) {
    el.classList.add('open');
    el.setAttribute?.('aria-hidden', 'false');
  }
}

function closeSlideScreen() {
  const el = document.getElementById('slideScreen');
  if (el) {
    el.classList.remove('open');
    el.setAttribute?.('aria-hidden', 'true');
  }
}

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (document.getElementById('lightbox')?.classList.contains('open')) closeLightbox();
  else if (document.getElementById('modalBackdrop')?.classList.contains('open')) closeModal();
  else if (document.getElementById('slideScreen')?.classList.contains('open')) closeSlideScreen();
});

let lbState = { scale: 1, x: 0, y: 0 };

function openLightbox(url) {
  const lb = document.getElementById('lightbox');
  const img = document.getElementById('lightboxImg');
  if (!lb || !img) return;

  lbState = { scale: 1, x: 0, y: 0 };
  img.style.transition = 'none';
  img.style.transform = 'translate3d(0, 0, 0) scale(1)';
  img.src = url;
  lb.style.backgroundColor = '';
  lb.classList.remove('hidden');
  lb.classList.add('open');
  triggerIosHaptic();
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
}

(function initLightboxGestures() {
  const lb = document.getElementById('lightbox');
  const img = document.getElementById('lightboxImg');
  if (!lb || !img) return;

  let startDist = 0;
  let startScale = 1;
  let startX = 0;
  let startY = 0;
  let originX = 0;
  let originY = 0;
  let lastTap = 0;
  let mode = null; // 'pinch' | 'pan' | 'dismiss'

  const applyTransform = (smooth = false) => {
    img.style.transition = smooth ? 'transform 0.24s var(--ease-ios)' : 'none';
    img.style.transform = `translate3d(${lbState.x}px, ${lbState.y}px, 0) scale(${lbState.scale})`;
  };

  const getDist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

  lb.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      mode = 'pinch';
      startDist = getDist(e.touches);
      startScale = lbState.scale;
      return;
    }

    if (e.touches.length === 1) {
      // Двойной тап для зума 2.2x / сброса
      const now = Date.now();
      if (now - lastTap < 280) {
        if (lbState.scale > 1.05) {
          lbState = { scale: 1, x: 0, y: 0 };
        } else {
          lbState = { scale: 2.2, x: 0, y: 0 };
        }
        applyTransform(true);
        triggerIosHaptic();
        lastTap = 0;
        return;
      }
      lastTap = now;

      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      originX = lbState.x;
      originY = lbState.y;
      mode = lbState.scale > 1.05 ? 'pan' : 'dismiss';
    }
  }, { passive: true });

  lb.addEventListener('touchmove', e => {
    if (mode === 'pinch' && e.touches.length === 2) {
      const nextScale = Math.min(4, Math.max(0.85, startScale * (getDist(e.touches) / startDist)));
      lbState.scale = nextScale;
      applyTransform(false);
      return;
    }

    if (e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;

    if (mode === 'pan') {
      lbState.x = originX + dx;
      lbState.y = originY + dy;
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
      if (lbState.scale < 1) {
        lbState = { scale: 1, x: 0, y: 0 };
      }
      applyTransform(true);
    } else if (mode === 'dismiss') {
      lb.style.backgroundColor = '';
      if (Math.abs(lbState.y) > 105) {
        closeLightbox();
        return;
      }
      lbState = { scale: 1, x: 0, y: 0 };
      applyTransform(true);
    }
    mode = null;
  });
})();

function openImageCropper(file, { circle = false, aspect = 1, maxSize = 800 } = {}) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      let scale = 1;
      let minScale = 1;
      let posX = 0;
      let posY = 0;
      let dragging = false;
      let startX = 0;
      let startY = 0;

      const modal = document.getElementById('modalContent');
      modal.innerHTML = `
        <div class="modal-head">
          <h3>Обрезать фото</h3>
          <button type="button" class="close-x" id="cropCancelTop">${ICON.close}</button>
        </div>
        <div class="stack">
          <div class="crop-viewport" id="cropViewport" style="aspect-ratio:${aspect};">
            <img id="cropImg" src="${url}" alt="" />
            <div class="crop-guide ${circle ? 'circle' : 'rect'}"></div>
          </div>
          <div class="crop-zoom-row">
            <span style="font-size:12px; color:var(--muted);">Масштаб</span>
            <input id="cropZoom" type="range" min="1" max="3" step="0.01" value="1" />
          </div>
          <div class="row" style="gap:8px;">
            <button type="button" class="btn secondary" style="flex:1;" id="cropCancelBtn">Отмена</button>
            <button type="button" class="btn" style="flex:1;" id="cropApplyBtn">Готово</button>
          </div>
        </div>
      `;
      openModal();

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
      }

      // Инициализация размеров после отрисовки модалки
      requestAnimationFrame(() => {
        const vw = viewport.clientWidth;
        const vh = viewport.clientHeight;
        minScale = Math.max(vw / img.naturalWidth, vh / img.naturalHeight);
        scale = minScale;
        zoomInput.min = String(minScale);
        zoomInput.max = String(minScale * 3.5);
        zoomInput.value = String(scale);
        posX = (vw - img.naturalWidth * scale) / 2;
        posY = (vh - img.naturalHeight * scale) / 2;
        renderTransform();
      });

      zoomInput.addEventListener('input', () => {
        const vw = viewport.clientWidth;
        const vh = viewport.clientHeight;
        const prevScale = scale;
        scale = parseFloat(zoomInput.value);
        // Зум относительно центра рамки
        const cx = vw / 2;
        const cy = vh / 2;
        posX = cx - ((cx - posX) / prevScale) * scale;
        posY = cy - ((cy - posY) / prevScale) * scale;
        renderTransform();
      });

      viewport.addEventListener('pointerdown', e => {
        dragging = true;
        startX = e.clientX - posX;
        startY = e.clientY - posY;
        viewport.setPointerCapture?.(e.pointerId);
      });

      viewport.addEventListener('pointermove', e => {
        if (!dragging) return;
        posX = e.clientX - startX;
        posY = e.clientY - startY;
        renderTransform();
      });

      const stopDrag = () => { dragging = false; };
      viewport.addEventListener('pointerup', stopDrag);
      viewport.addEventListener('pointercancel', stopDrag);

      const finish = result => {
        URL.revokeObjectURL(url);
        closeModal();
        resolve(result);
      };

      document.getElementById('cropCancelTop').onclick = () => finish(null);
      document.getElementById('cropCancelBtn').onclick = () => finish(null);

      document.getElementById('cropApplyBtn').onclick = () => {
        const vw = viewport.clientWidth;
        const vh = viewport.clientHeight;
        const sx = -posX / scale;
        const sy = -posY / scale;
        const sWidth = vw / scale;
        const sHeight = vh / scale;

        const outW = Math.min(maxSize, Math.round(sWidth));
        const outH = Math.round(outW / aspect);

        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, sx, sy, sWidth, sHeight, 0, 0, outW, outH);

        canvas.toBlob(blob => finish(blob), 'image/jpeg', 0.86);
      };
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };

    img.src = url;
  });
}

// --- Навигация ---
function switchPage(page, animate = true) {
  if (currentPage === page && animate) return;
  closeTopMenu();
  closeSlideScreen();
  currentPage = page;

  const pageMap = {
    hw: document.getElementById('pageHw'),
    members: document.getElementById('pageMembers'),
    profile: document.getElementById('pageProfile'),
    settings: document.getElementById('pageSettings'),
    bugs: document.getElementById('pageBugs'),
    requests: document.getElementById('pageRequests'),
    about: document.getElementById('pageAbout')
  };

  Object.entries(pageMap).forEach(([key, el]) => {
    if (el) el.classList.toggle('hidden', key !== page);
  });

  // Нижняя панель (ДЗ / Участники)
  const navSlider = document.getElementById('navSlider');
  const isBottomTab = page === 'hw' || page === 'members';
  if (navSlider) {
    navSlider.classList.toggle('hidden-slider', !isBottomTab);
    if (isBottomTab) navSlider.style.setProperty('--idx', page === 'hw' ? 0 : 1);
  }
  document.getElementById('navHw')?.classList.toggle('active', page === 'hw');
  document.getElementById('navMembers')?.classList.toggle('active', page === 'members');

  // Подсветка активного пункта в верхнем меню и колокольчика
  document.getElementById('menuItemProfile')?.classList.toggle('active', page === 'profile');
  document.getElementById('menuItemRequests')?.classList.toggle('active', page === 'requests');
  document.getElementById('menuItemBugs')?.classList.toggle('active', page === 'bugs');
  document.getElementById('menuItemAbout')?.classList.toggle('active', page === 'about');
  document.getElementById('notifToggleBtn')?.classList.toggle('active', page === 'requests');
  document.getElementById('menuItemSettings')?.classList.toggle('active', page === 'settings');


  const activeEl = pageMap[page];
  if (animate && activeEl) playAnim(activeEl, 'tab-enter');

  if (page === 'hw') loadHwData(true);
  else if (page === 'members') loadMembers(true);
  else if (page === 'profile') renderProfilePage();
  else if (page === 'bugs') {
    const titleEl = document.getElementById('bugsPageTitle');
    if (titleEl) titleEl.textContent = isSuperAdmin() ? 'Все баги и отзывы' : 'Отправить баг';
    loadBugs(true);
  } else if (page === 'requests') {
    if (typeof renderRequestsPage === 'function') renderRequestsPage();
    if (typeof loadHwRequests === 'function') loadHwRequests(hwRequestsLoaded);
  }
  else if (page === 'settings') renderSettingsPage();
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

async function enterApp(user) {
  currentUser = user;

  const _rawRestoreDay = Number(sessionStorage.getItem('diary_restore_day'));
  selectedDay = (_rawRestoreDay >= 1 && _rawRestoreDay <= 5) ? _rawRestoreDay : getSmartDefaultDay();
  let restoredPage = 'hw';
  try {
    const savedPage = sessionStorage.getItem('diary_restore_page');
    const savedDay = Number(sessionStorage.getItem('diary_restore_day'));
    if (savedPage && ['hw', 'members', 'profile', 'settings', 'bugs', 'requests', 'about'].includes(savedPage)) restoredPage = savedPage;
    if (savedDay >= 1 && savedDay <= 5) selectedDay = savedDay;
    sessionStorage.removeItem('diary_restore_page');
    sessionStorage.removeItem('diary_restore_day');

    const urlParams = new URLSearchParams(location.search || '');
    const paramPage = urlParams.get('page');
    const paramDay = Number(urlParams.get('day'));
    if (paramDay >= 1 && paramDay <= 5) selectedDay = paramDay;
    if (paramPage && ['hw', 'members', 'profile', 'settings', 'bugs', 'requests', 'about'].includes(paramPage)) {
      restoredPage = paramPage;
    }
    if ((paramPage || urlParams.get('day')) && typeof history !== 'undefined' && history.replaceState) {
      history.replaceState(null, '', location.pathname);
    }
  } catch (e) { }

  await loadMyProfile();
  initDaysBar();
  updateDaysUI();
  await Promise.all([
    loadMembers(true),
    typeof loadHwRequests === 'function' ? loadHwRequests(true) : Promise.resolve()
  ]);
  await loadHwData();
  renderProfilePage();
  if (restoredPage === 'bugs') await loadBugs();
  if (restoredPage === 'requests' && typeof renderRequestsPage === 'function') renderRequestsPage();
  if (typeof startHwRequestsPolling === 'function') startHwRequestsPolling();
  if (typeof syncPushSubscriptionIfEnabled === 'function') {
    syncPushSubscriptionIfEnabled().then(() => {
      if (currentPage === 'requests' && typeof renderRequestsBanner === 'function') renderRequestsBanner();
    });
  }

  document.getElementById('authView').classList.add('hidden');
  document.getElementById('appView').classList.remove('hidden');

  if (restoredPage !== 'hw') {
    switchPage(restoredPage, false);
  }
  if (typeof maybePromptNotificationsOnEnter === 'function') {
    maybePromptNotificationsOnEnter();
  }
}

function showAuthScreen() {
  closeTopMenu();
  closeSlideScreen();
  closeModal();
  if (typeof resetHwRequestsState === 'function') resetHwRequestsState();
  if (typeof resetPushState === 'function') resetPushState();
  document.getElementById('notifToggleBtn')?.classList.add('hidden');
  document.getElementById('adminHwBar')?.classList.add('hidden');
  document.getElementById('studentHwBar')?.classList.add('hidden');
  document.getElementById('dayAdminReqBanner')?.classList.add('hidden');
  currentUser = null;
  currentProfile = null;
  document.getElementById('appView').classList.add('hidden');
  document.getElementById('authView').classList.remove('hidden');
}

async function initApp() {
  try {
    await ensureSupabase();
    db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        lock: (name, acquireTimeout, fn) => fn()
      }
    });

    db.auth.onAuthStateChange((event, session) => {
      if (!appReady) return;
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
    } else {
      showAuthScreen();
    }

    appReady = true;
    hideSplash();
  } catch (err) {
    showSplashError(err?.message || 'Ошибка запуска приложения');
  }
}

(function initSheetSwipeToDismiss() {
  const backdrop = document.getElementById('modalBackdrop');
  if (!backdrop) return;

  let startY = 0;
  let currentY = 0;
  let dragging = false;
  let activeModal = null;

  backdrop.addEventListener('touchstart', e => {
    const modal = e.target.closest('.modal');
    if (!modal || !backdrop.classList.contains('open') || e.touches.length !== 1) return;
    // Начинаем свайп только если контент модалки прокручен в самый верх
    if (modal.scrollTop > 2) return;

    activeModal = modal;
    startY = e.touches[0].clientY;
    currentY = 0;
    dragging = true;
    activeModal.style.transition = 'none';
  }, { passive: true });

  backdrop.addEventListener('touchmove', e => {
    if (!dragging || !activeModal) return;
    const dy = e.touches[0].clientY - startY;
    if (dy <= 0) {
      currentY = 0;
      activeModal.style.transform = '';
      return;
    }
    currentY = dy;
    activeModal.style.transform = `translate3d(0, ${dy}px, 0)`;
    // Плавно осветляем фон по мере стягивания шторки вниз
    const progress = Math.min(dy / 260, 1);
    backdrop.style.backgroundColor = `rgba(0, 0, 0, ${0.48 * (1 - progress * 0.7)})`;
  }, { passive: true });

  backdrop.addEventListener('touchend', () => {
    if (!dragging || !activeModal) return;
    dragging = false;
    activeModal.style.transition = '';
    backdrop.style.backgroundColor = '';

    if (currentY > 110) {
      activeModal.style.transform = 'translate3d(0, 105%, 0)';
      setTimeout(() => {
        if (activeModal) activeModal.style.transform = '';
        closeModal();
      }, 200);
    } else {
      activeModal.style.transform = '';
    }
    activeModal = null;
  });
})();

const IS_IOS_PLATFORM = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

if (IS_IOS_PLATFORM) {
  document.documentElement.classList.add('is-ios');
}

const triggerIosHaptic = (() => {
  if (!IS_IOS_PLATFORM) return () => {};

  let labelEl = null;
  let lastFire = 0;

  function ensureSwitch() {
    if (labelEl && document.body.contains(labelEl)) return labelEl;
    const label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    // Должен быть в пределах viewport (не -9999px) и с opacity > 0, иначе Safari не запускает Taptic Engine
    label.style.cssText = 'position:fixed;top:0;left:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;overflow:hidden;';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    label.appendChild(input);
    document.body.appendChild(label);
    labelEl = label;
    return labelEl;
  }

  return function fire() {
    const now = performance.now();
    if (now - lastFire < 45) return;
    lastFire = now;
    try {
      ensureSwitch().click();
    } catch (e) {}
  };
})();

// Срабатывает в момент касания (pointerdown) — так iOS гарантированно разрешает Taptic Engine
if (IS_IOS_PLATFORM) {
  document.addEventListener('pointerdown', e => {
    if (e.target.closest('.day-btn, .nav-btn, .check-btn, .ios-switch, .segmented button, .member-crown-btn, .btn, .top-menu-item')) {
      triggerIosHaptic();
    }
  }, { passive: true });
}

// Синхронизация тактильного пульса с 1.4s циклом градиентной загрузки на iOS
(function syncSplashGradientHaptic() {
  if (!IS_IOS_PLATFORM) return;
  const splash = document.getElementById('splashView');
  if (!splash) return;

  let pulses = 0;
  // Первый импульс в пике первой волны (700мс = 50% от 1.4s), далее каждые 1400мс
  const startTimer = setTimeout(() => {
    if (splash.classList.contains('hidden')) return;
    triggerIosHaptic();
    pulses++;

    const interval = setInterval(() => {
      if (splash.classList.contains('hidden') || pulses >= 3) {
        clearInterval(interval);
        return;
      }
      triggerIosHaptic();
      pulses++;
    }, 1400);
  }, 700);

  // Финальный лёгкий отклик в момент завершения загрузки
  const obs = new MutationObserver(() => {
    if (splash.classList.contains('hidden')) {
      clearTimeout(startTimer);
      triggerIosHaptic();
      obs.disconnect();
    }
  });
  obs.observe(splash, { attributes: true, attributeFilter: ['class'] });
})();

// Автоматический тактильный отклик на нажатия ключевых контролов на iOS
if (IS_IOS_PLATFORM) {
  document.addEventListener('click', e => {
    if (e.target.closest('.day-btn, .nav-btn, .check-btn, .ios-switch, .segmented button, .member-crown-btn')) {
      triggerIosHaptic();
    }
  }, { passive: true });
}

initApp();