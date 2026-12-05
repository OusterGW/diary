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
  applyTheme(dark ? 'light' : 'dark');
  try {
    sessionStorage.setItem('diary_restore_page', currentPage);
    sessionStorage.setItem('diary_restore_day', String(selectedDay));
  } catch (e) {}
  location.reload();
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

function openLightbox(url) {
  document.getElementById('lightboxImg').src = url;
  document.getElementById('lightbox').classList.add('open');
}

function closeLightbox() {
  document.getElementById('lightbox').classList.remove('open');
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
  } catch (e) {}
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

  selectedDay = typeof getTodayWeekday === 'function' ? getTodayWeekday() : 1;
  let restoredPage = 'hw';
  try {
    const savedPage = sessionStorage.getItem('diary_restore_page');
    const savedDay = Number(sessionStorage.getItem('diary_restore_day'));
    if (savedPage && ['hw', 'members', 'profile', 'bugs', 'requests', 'about'].includes(savedPage)) restoredPage = savedPage;
    if (savedDay >= 1 && savedDay <= 5) selectedDay = savedDay;
    sessionStorage.removeItem('diary_restore_page');
    sessionStorage.removeItem('diary_restore_day');

    const urlParams = new URLSearchParams(location.search || '');
    const paramPage = urlParams.get('page');
    const paramDay = Number(urlParams.get('day'));
    if (paramDay >= 1 && paramDay <= 5) selectedDay = paramDay;
    if (paramPage && ['hw', 'members', 'profile', 'bugs', 'requests', 'about'].includes(paramPage)) {
      restoredPage = paramPage;
    }
    if ((paramPage || urlParams.get('day')) && typeof history !== 'undefined' && history.replaceState) {
      history.replaceState(null, '', location.pathname);
    }
  } catch (e) {}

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

initApp();