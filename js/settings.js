const ANIM_FEATURES = [
  {
    key: 'blur',
    attr: 'data-anim-blur',
    title: 'Плавные переходы экранов',
    sub: 'Лёгкое размытие и масштабирование при смене вкладок и дней недели',
    defaultOn: false
  },
  {
    key: 'cascade',
    attr: 'data-anim-cascade',
    title: 'Каскад карточек',
    sub: 'Появление уроков, участников и багов плавной волной сверху вниз',
    defaultOn: false
  },
  {
    key: 'spring',
    attr: 'data-anim-spring',
    title: 'Пружинная физика',
    sub: 'Упругий отскок ползунков вкладок, дней недели и нижнего дока',
    defaultOn: false
  },
  {
    key: 'depth',
    attr: 'data-anim-depth',
    title: 'Глубина модальных окон',
    sub: 'Отдаление и затемнение фона при открытии нижней шторки',
    defaultOn: false
  },
  {
    key: 'micro',
    attr: 'data-anim-micro',
    title: 'Микро-анимации и меню',
    sub: 'Плавное раскрытие верхнего меню и отклик галочки выполнения ДЗ',
    defaultOn: true
  }
];

function getAnimPrefs() {
  const prefs = {};
  for (const f of ANIM_FEATURES) {
    prefs[f.key] = f.defaultOn;
  }
  return prefs;
}

function applyAnimPrefs(prefs = getAnimPrefs()) {
  const root = document.documentElement;
  let anyOn = false;
  for (const f of ANIM_FEATURES) {
    const enabled = !!prefs[f.key];
    if (enabled) anyOn = true;
    root.setAttribute(f.attr, enabled ? 'on' : 'off');
  }
  root.setAttribute('data-anim-master', anyOn ? 'on' : 'off');
}

// Применяем настройки анимаций и таббара сразу при загрузке
applyAnimPrefs();

function getTabbarLabelsPref() {
  try {
    return localStorage.getItem('diary_tabbar_labels') !== 'false';
  } catch (e) {
    return true;
  }
}

function applyTabbarLabelsPref(show = getTabbarLabelsPref()) {
  document.documentElement.setAttribute('data-tabbar-labels', show ? 'on' : 'off');
}

applyTabbarLabelsPref();

function getDockGlassPref() {
  try {
    const val = localStorage.getItem('diary_dock_glass');
    return ['clear', 'balanced', 'tinted'].includes(val) ? val : 'clear';
  } catch (e) {
    return 'clear';
  }
}

function applyDockGlassPref(mode = getDockGlassPref()) {
  document.documentElement.setAttribute('data-dock-glass', mode);
}

applyDockGlassPref();

function getSwipeDepthPref() {
  try {
    return localStorage.getItem('diary_swipe_depth_anim') === 'true';
  } catch (e) {
    return false;
  }
}

function applySwipeDepthPref(enabled = getSwipeDepthPref()) {
  document.documentElement.setAttribute('data-swipe-depth', enabled ? 'on' : 'off');
}

applySwipeDepthPref();

function getDayPhotoLayoutPref() {
  try {
    const val = localStorage.getItem('diary_day_photo_layout');
    if (['standard', 'thumbs', 'gallery'].includes(val)) return val;
    return localStorage.getItem('diary_compact_day_layout') === 'true' ? 'thumbs' : 'standard';
  } catch (e) {
    return 'standard';
  }
}

function applyDayPhotoLayoutPref(mode = getDayPhotoLayoutPref()) {
  const val = ['standard', 'thumbs', 'gallery'].includes(mode) ? mode : 'standard';
  document.documentElement.setAttribute('data-day-layout', val);
  document.documentElement.setAttribute('data-compact-day', val === 'standard' ? 'off' : 'on');
}

applyDayPhotoLayoutPref();

function setDayPhotoLayout(mode) {
  const val = ['standard', 'thumbs', 'gallery'].includes(mode) ? mode : 'standard';
  try {
    localStorage.setItem('diary_day_photo_layout', val);
    localStorage.setItem('diary_compact_day_layout', val !== 'standard' ? 'true' : 'false');
  } catch (e) {}
  applyDayPhotoLayoutPref(val);
  if (val !== 'standard' && typeof setInlinePhotosExpanded === 'function') {
    setInlinePhotosExpanded(true);
  }
  if (typeof renderLessons === 'function') renderLessons();
  renderSettingsPage();
  const toastMap = {
    standard: 'Обычный вид фото',
    thumbs: 'Включён вид «Миниатюры»',
    gallery: 'Включён вид «Галерея»'
  };
  showToast(toastMap[val]);
}

function getCompactDayPref() {
  return getDayPhotoLayoutPref() !== 'standard';
}

function applyCompactDayPref(enabled = getCompactDayPref()) {
  applyDayPhotoLayoutPref(enabled ? 'thumbs' : 'standard');
}

function toggleCompactDayLayout(enabled) {
  setDayPhotoLayout(enabled ? 'thumbs' : 'standard');
}

function toggleSwipeDepthAnim(enabled) {
  const on = !!enabled;
  try {
    localStorage.setItem('diary_swipe_depth_anim', on ? 'true' : 'false');
  } catch (e) {}
  applySwipeDepthPref(on);
  renderSettingsPage();
  showToast(on ? 'Эффект глубины при листании включён' : 'Эффект глубины при листании выключен');
}

function setDockGlassMode(mode) {
  const val = ['clear', 'balanced', 'tinted'].includes(mode) ? mode : 'clear';
  try {
    localStorage.setItem('diary_dock_glass', val);
  } catch (e) {}
  applyDockGlassPref(val);
  renderSettingsPage();
}

function toggleTabbarLabels(enabled) {
  const show = !!enabled;
  try {
    localStorage.setItem('diary_tabbar_labels', show ? 'true' : 'false');
  } catch (e) {}
  applyTabbarLabelsPref(show);
  renderSettingsPage();
  showToast(show ? 'Подписи вкладок включены' : 'Подписи вкладок скрыты');
}

function setThemeFromSettings(mode) {
  const val = ['auto', 'light', 'dark'].includes(mode) ? mode : 'auto';
  if (typeof applyTheme === 'function') {
    applyTheme(val);
  }
  renderSettingsPage();
}

let settingsShowAnimDemos = true;

function animateContainerHeight(el, prevHeight, durationMs = 500) {
  if (!el || !prevHeight || prevHeight < 1) return;
  if (document.documentElement.getAttribute('data-anim-master') === 'off') return;
  el.style.height = 'auto';
  const targetHeight = el.scrollHeight || el.offsetHeight || 0;
  if (!targetHeight || Math.abs(targetHeight - prevHeight) < 2) {
    el.style.height = '';
    return;
  }
  el.style.height = `${prevHeight}px`;
  el.style.overflow = 'hidden';
  void el.offsetHeight;
  el.style.transition = `height ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`;
  el.style.height = `${targetHeight}px`;
  clearTimeout(el._heightTimer);
  el._heightTimer = setTimeout(() => {
    el._heightTimer = null;
    el.style.height = '';
    el.style.overflow = '';
    el.style.removeProperty('transition');
  }, durationMs + 30);
}

function renderSettingsAnimRowsHtml(prefs = getAnimPrefs()) {
  return ANIM_FEATURES.map(f => `
    <div class="settings-divider"></div>
    <div class="settings-row" style="${settingsShowAnimDemos ? 'margin-bottom: 10px;' : ''}">
      <div class="settings-row-body">
        <div class="settings-row-title">${esc(f.title)}</div>
        <div class="settings-row-sub">${esc(f.sub)}</div>
      </div>
      <label class="ios-switch" aria-label="${esc(f.title)}">
        <input type="checkbox" ${prefs[f.key] ? 'checked' : ''} onchange="toggleAnimFeature('${f.key}', this.checked)" />
        <span class="ios-switch-slider"></span>
      </label>
    </div>
    ${settingsShowAnimDemos ? renderAnimDemoStageHtml(f.key, 'set') : ''}
  `).join('');
}

function setSettingsAnimDemoVisible(show) {
  const next = !!show;
  if (settingsShowAnimDemos === next) return;
  settingsShowAnimDemos = next;

  const cardEl = document.getElementById('settingsAnimCard');
  const bodyEl = document.getElementById('settingsAnimBody');
  if (!cardEl || !bodyEl) {
    renderSettingsPage();
    return;
  }

  const prevH = cardEl.offsetHeight || 0;
  document.getElementById('setAnimViewScreensBtn')?.classList.toggle('active', settingsShowAnimDemos);
  document.getElementById('setAnimViewListBtn')?.classList.toggle('active', !settingsShowAnimDemos);

  bodyEl.innerHTML = renderSettingsAnimRowsHtml(getAnimPrefs());
  bodyEl.classList.remove('anim-body-swap');
  void bodyEl.offsetWidth;
  bodyEl.classList.add('anim-body-swap');

  animateContainerHeight(cardEl, prevH, 500);
  if (settingsShowAnimDemos) {
    requestAnimationFrame(() => replayAllAnimDemos('set'));
  }
}

function replayAnimDemo(key, prefix = 'ob') {
  const stage = document.getElementById(`animDemoStage_${prefix}_${key}`) || document.getElementById(`animDemoStage_${key}`);
  if (!stage) return;
  stage.classList.remove('playing');
  void stage.offsetWidth;
  stage.classList.add('playing');
}

function replayAllAnimDemos(prefix = 'ob') {
  ANIM_FEATURES.forEach(f => replayAnimDemo(f.key, prefix));
}

function renderMiniScreenShell(bodyHtml, isOn, extraCls = '') {
  return `
    <div class="demo-side ${isOn ? 'on' : 'off'}">
      <div class="demo-side-head">
        <span class="demo-badge ${isOn ? 'on' : 'off'}">${isOn ? 'Вкл' : 'Выкл'}</span>
      </div>
      <div class="demo-phone ${extraCls}">
        <div class="demo-phone-status"><span>12:30</span><span class="demo-phone-notch"></span><span>5G</span></div>
        ${bodyHtml}
      </div>
    </div>
  `;
}

function renderAnimDemoStageHtml(key, prefix = 'ob') {
  let leftInner = '';
  let rightInner = '';

  if (key === 'blur') {
    const inner = `
      <div class="demo-phone-topbar"><span>≡</span><strong>Diary</strong><span></span></div>
      <div class="demo-phone-days"><span>Пн</span><span class="act">Вт</span><span>Ср</span></div>
      <div class="demo-phone-screen-swap">
        <div class="demo-mini-card"><span class="mc-num">1</span><span class="mc-lines"><b></b><i></i></span></div>
        <div class="demo-mini-card"><span class="mc-num">2</span><span class="mc-lines"><b></b><i></i></span></div>
      </div>
    `;
    leftInner = renderMiniScreenShell(inner, true, 'demo-kind-blur');
    rightInner = renderMiniScreenShell(inner, false, 'demo-kind-blur');
  } else if (key === 'cascade') {
    const inner = `
      <div class="demo-phone-topbar"><span>≡</span><strong>Diary</strong><span></span></div>
      <div class="demo-phone-cards">
        <div class="demo-mini-card casc" style="--i:0"><span class="mc-dot"></span><span class="mc-lines"><b></b><i></i></span></div>
        <div class="demo-mini-card casc" style="--i:1"><span class="mc-dot"></span><span class="mc-lines"><b></b><i></i></span></div>
        <div class="demo-mini-card casc" style="--i:2"><span class="mc-dot"></span><span class="mc-lines"><b></b><i></i></span></div>
      </div>
    `;
    leftInner = renderMiniScreenShell(inner, true, 'demo-kind-cascade');
    rightInner = renderMiniScreenShell(inner, false, 'demo-kind-cascade');
  } else if (key === 'spring') {
    const inner = `
      <div class="demo-phone-topbar"><span>≡</span><strong>Diary</strong><span></span></div>
      <div class="demo-phone-spacer">
        <div class="demo-mini-card muted-card"><span class="mc-lines"><b></b><i></i></span></div>
      </div>
      <div class="demo-phone-dock">
        <span class="demo-dock-pill"></span>
        <span class="demo-dock-tab">ДЗ</span>
        <span class="demo-dock-tab act">Уч</span>
      </div>
    `;
    leftInner = renderMiniScreenShell(inner, true, 'demo-kind-spring');
    rightInner = renderMiniScreenShell(inner, false, 'demo-kind-spring');
  } else if (key === 'depth') {
    const inner = `
      <div class="demo-phone-layer">
        <div class="demo-phone-topbar"><span>≡</span><strong>Diary</strong><span></span></div>
        <div class="demo-mini-card"><span class="mc-num">1</span><span class="mc-lines"><b></b><i></i></span></div>
        <div class="demo-mini-card"><span class="mc-num">2</span><span class="mc-lines"><b></b><i></i></span></div>
      </div>
      <div class="demo-phone-backdrop"></div>
      <div class="demo-phone-sheet">
        <span class="sheet-grip"></span>
        <span class="sheet-title"></span>
        <span class="sheet-box"></span>
      </div>
    `;
    leftInner = renderMiniScreenShell(inner, true, 'demo-kind-depth');
    rightInner = renderMiniScreenShell(inner, false, 'demo-kind-depth');
  } else {
    const inner = `
      <div class="demo-phone-topbar">
        <span class="demo-burger">≡</span>
        <strong>Diary</strong>
        <span></span>
        <div class="demo-mini-dropdown"><i></i><i></i></div>
      </div>
      <div class="demo-phone-cards">
        <div class="demo-mini-card muted-card"><span class="mc-dot"></span><span class="mc-lines"><b></b><i></i></span></div>
        <div class="demo-mini-card"><span class="mc-check">✓</span><span class="mc-lines"><b></b><i></i></span></div>
      </div>
    `;
    leftInner = renderMiniScreenShell(inner, true, 'demo-kind-micro');
    rightInner = renderMiniScreenShell(inner, false, 'demo-kind-micro');
  }

  return `
    <div id="animDemoStage_${prefix}_${key}" class="anim-demo-compare playing" onclick="replayAnimDemo('${key}', '${prefix}')">
      <div class="demo-compare-grid">
        ${leftInner}
        <div class="demo-compare-divider" aria-hidden="true"></div>
        ${rightInner}
      </div>
      <div class="demo-compare-hint">Нажмите для воспроизведения анимации</div>
    </div>
  `;
}

function toggleAnimFeature(key, enabled) {
  const prefs = getAnimPrefs();
  prefs[key] = !!enabled;
  localStorage.setItem('diary_anim_prefs', JSON.stringify(prefs));
  applyAnimPrefs(prefs);
  renderSettingsPage();
  requestAnimationFrame(() => replayAnimDemo(key, 'set'));
}

function toggleAllAnimations(enabled) {
  const prefs = {};
  for (const f of ANIM_FEATURES) {
    prefs[f.key] = !!enabled;
  }
  localStorage.setItem('diary_anim_prefs', JSON.stringify(prefs));
  applyAnimPrefs(prefs);
  renderSettingsPage();
  requestAnimationFrame(() => replayAllAnimDemos('set'));
  showToast(enabled ? 'Все анимации включены' : 'Все анимации отключены');
}

function applySimpleAnimPreset(silent = false) {
  const prefs = {};
  for (const f of ANIM_FEATURES) {
    prefs[f.key] = !!f.defaultOn;
  }
  localStorage.setItem('diary_anim_prefs', JSON.stringify(prefs));
  applyAnimPrefs(prefs);
  renderSettingsPage();
  requestAnimationFrame(() => replayAllAnimDemos('set'));
  if (!silent) showToast('Включён упрощённый режим анимаций');
}

function isSimpleAnimPreset(prefs = getAnimPrefs()) {
  return ANIM_FEATURES.every(f => !!prefs[f.key] === !!f.defaultOn);
}

function isAllAnimPreset(prefs = getAnimPrefs()) {
  return ANIM_FEATURES.every(f => !!prefs[f.key]);
}

function renderSettingsPage() {
  const container = document.getElementById('settingsContent');
  if (!container) return;

  const prefs = getAnimPrefs();
  const anyAnimOn = ANIM_FEATURES.some(f => prefs[f.key]);

  const supported = typeof supportsWebPush === 'function' && supportsWebPush();
  const iosNeedPwa = typeof isIosDevice === 'function' && isIosDevice() && typeof isStandalonePwa === 'function' && !isStandalonePwa();
  const perm = supported ? Notification.permission : 'unsupported';
  const pushEnabledPref = typeof isBrowserNotifEnabled === 'function'
    ? isBrowserNotifEnabled()
    : (localStorage.getItem('diary_push_enabled') !== 'false');
  const pushOn = supported && perm === 'granted' && pushEnabledPref;
  const offInfo = typeof getNotificationOffInfo === 'function'
    ? getNotificationOffInfo()
    : { off: !pushOn, reason: perm, title: 'Уведомления выключены', text: 'Вы можете пропустить добавление нового ДЗ и решение запросов.', canEnableDirect: !iosNeedPwa && supported && perm !== 'denied' };

  let pushHint = 'Уведомления о новом ДЗ и изменениях в расписании';
  let pushActionHtml = '';

  if (iosNeedPwa) {
    pushHint = 'На iPhone сначала добавьте сайт на экран «Домой» через меню «Поделиться»';
    pushActionHtml = `<span class="badge orange">Нужен экран «Домой»</span>`;
  } else if (!supported) {
    pushHint = 'Ваш браузер не поддерживает Push-уведомления';
    pushActionHtml = `<span class="badge gray">Недоступно</span>`;
  } else if (perm === 'denied') {
    pushHint = 'Уведомления заблокированы в настройках браузера или системы';
    pushActionHtml = `<span class="badge red">Заблокировано</span>`;
  } else {
    pushActionHtml = `
      <label class="ios-switch" aria-label="Push-уведомления">
        <input type="checkbox" id="settingsPushToggle" ${pushOn ? 'checked' : ''} onchange="toggleSettingsPush(this.checked)" />
        <span class="ios-switch-slider"></span>
      </label>
    `;
  }

  const warningBannerHtml = offInfo.off ? `
    <div class="settings-warning-banner" role="alert">
      <div class="settings-warning-icon">${ICON.bell}</div>
      <div class="settings-warning-body">
        <div class="settings-warning-title">${esc(offInfo.title || 'Уведомления выключены')}</div>
        <div class="settings-warning-text">${esc(offInfo.text || 'Вы можете пропустить добавление нового ДЗ и решение запросов.')}</div>
      </div>
      ${offInfo.canEnableDirect
        ? `<button type="button" class="btn sm" style="white-space:nowrap;flex-shrink:0;" onclick="toggleSettingsPush(true)">Включить</button>`
        : ''}
    </div>
  ` : '';

  const themeMode = (() => {
    try { return localStorage.getItem('diary_theme') || 'auto'; } catch (e) { return 'auto'; }
  })();
  const themeIdx = themeMode === 'light' ? 1 : (themeMode === 'dark' ? 2 : 0);
  const darkNow = typeof isDarkActive === 'function' ? isDarkActive(themeMode) : false;
  const themeSub = themeMode === 'auto'
    ? `Как на устройстве (сейчас ${darkNow ? 'тёмная' : 'светлая'})`
    : (themeMode === 'dark' ? 'Всегда тёмная тема' : 'Всегда светлая тема');
  const showTabbarLabels = getTabbarLabelsPref();
  const swipeDepthOn = getSwipeDepthPref();
  const dayPhotoLayout = getDayPhotoLayoutPref();
  const dayLayoutIdx = dayPhotoLayout === 'thumbs' ? 1 : (dayPhotoLayout === 'gallery' ? 2 : 0);
  const dayLayoutSub = dayPhotoLayout === 'thumbs'
    ? 'Квадратное превью 56×56 справа в строке урока'
    : (dayPhotoLayout === 'gallery'
        ? 'Общая горизонтальная лента всех фото дня сверху над уроками'
        : 'Крупные фото в полную ширину под каждым уроком');
  const dockGlass = getDockGlassPref();
  const dockGlassIdx = dockGlass === 'balanced' ? 1 : (dockGlass === 'tinted' ? 2 : 0);
  const dockGlassSub = dockGlass === 'clear'
    ? 'Прозрачное стекло (минимум затемнения, как Clear)'
    : (dockGlass === 'tinted'
        ? 'Матовое стекло (плотнее и контрастнее, как Tinted)'
        : 'Сбалансированная прозрачность стекла');

  container.innerHTML = `
    ${warningBannerHtml}

    <div class="settings-section-title">Внешний вид</div>
    <div class="settings-card">
      <div class="settings-row" style="margin-bottom: 10px;">
        <div class="settings-row-body">
          <div class="settings-row-title">Тема оформления</div>
          <div class="settings-row-sub">${esc(themeSub)}</div>
        </div>
      </div>
      <div class="segmented" style="--cols:3;">
        <div class="seg-slider" id="themeModeSlider" style="--idx:${themeIdx};"></div>
        <button type="button" class="${themeMode === 'auto' ? 'active' : ''}" onclick="setThemeFromSettings('auto')">Авто</button>
        <button type="button" class="${themeMode === 'light' ? 'active' : ''}" onclick="setThemeFromSettings('light')">Светлая</button>
        <button type="button" class="${themeMode === 'dark' ? 'active' : ''}" onclick="setThemeFromSettings('dark')">Тёмная</button>
      </div>

      <div class="settings-divider"></div>
      <div class="settings-row" style="margin-bottom: 10px;">
        <div class="settings-row-body">
          <div class="settings-row-title">Прозрачность таббара</div>
          <div class="settings-row-sub">${esc(dockGlassSub)}</div>
        </div>
      </div>
      <div class="segmented" style="--cols:3;">
        <div class="seg-slider" id="dockGlassSlider" style="--idx:${dockGlassIdx};"></div>
        <button type="button" class="${dockGlass === 'clear' ? 'active' : ''}" onclick="setDockGlassMode('clear')">Прозрачный</button>
        <button type="button" class="${dockGlass === 'balanced' ? 'active' : ''}" onclick="setDockGlassMode('balanced')">Средний</button>
        <button type="button" class="${dockGlass === 'tinted' ? 'active' : ''}" onclick="setDockGlassMode('tinted')">Матовый</button>
      </div>

      <div class="settings-divider"></div>
      <div class="settings-row">
        <div class="settings-row-body">
          <div class="settings-row-title">Подписи в таббаре</div>
          <div class="settings-row-sub">Показывать названия «ДЗ» и «Участники» под иконками</div>
        </div>
        <label class="ios-switch" aria-label="Подписи в таббаре">
          <input type="checkbox" id="settingsTabbarLabelsToggle" ${showTabbarLabels ? 'checked' : ''} onchange="toggleTabbarLabels(this.checked)" />
          <span class="ios-switch-slider"></span>
        </label>
      </div>

      <div class="settings-divider"></div>
      <div class="settings-row">
        <div class="settings-row-body">
          <div class="settings-row-title">Глубина при листании дней</div>
          <div class="settings-row-sub">Плавное отдаление и размытие расписания при свайпе и смене дня</div>
        </div>
        <label class="ios-switch" aria-label="Глубина при листании дней">
          <input type="checkbox" id="settingsSwipeDepthToggle" ${swipeDepthOn ? 'checked' : ''} onchange="toggleSwipeDepthAnim(this.checked)" />
          <span class="ios-switch-slider"></span>
        </label>
      </div>

      <div class="settings-divider"></div>
      <div class="settings-row" style="margin-bottom: 10px;">
        <div class="settings-row-body">
          <div class="settings-row-title">Вид фото в дне</div>
          <div class="settings-row-sub">${esc(dayLayoutSub)}</div>
        </div>
      </div>
      <div class="segmented" style="--cols:3;">
        <div class="seg-slider" id="dayLayoutSlider" style="--idx:${dayLayoutIdx};"></div>
        <button type="button" id="dayLayoutStandardBtn" class="${dayPhotoLayout === 'standard' ? 'active' : ''}" onclick="setDayPhotoLayout('standard')">Обычный</button>
        <button type="button" id="dayLayoutThumbsBtn" class="${dayPhotoLayout === 'thumbs' ? 'active' : ''}" onclick="setDayPhotoLayout('thumbs')">Миниатюры</button>
        <button type="button" id="dayLayoutGalleryBtn" class="${dayPhotoLayout === 'gallery' ? 'active' : ''}" onclick="setDayPhotoLayout('gallery')">Галерея</button>
      </div>
    </div>

    <div class="settings-section-title">Уведомления</div>
    <div class="settings-card">
      <div class="settings-row">
        <div class="settings-row-icon blue">${ICON.bell}</div>
        <div class="settings-row-body">
          <div class="settings-row-title">Push-уведомления</div>
          <div class="settings-row-sub">${esc(pushHint)}</div>
        </div>
        <div class="settings-row-control">${pushActionHtml}</div>
      </div>

      ${pushOn ? `
        <div class="settings-divider"></div>
        <div class="settings-row">
          <div class="settings-row-body">
            <div class="settings-row-title">Синхронизация устройства</div>
            <div class="settings-row-sub">Обновить подписку, если уведомления перестали приходить</div>
          </div>
          <button type="button" id="resyncPushBtn" class="btn sm secondary" onclick="resyncSettingsPush()">Обновить</button>
        </div>
      ` : ''}
    </div>

    <div class="settings-section-title">Обучение</div>
    <div class="settings-card">
      <div class="settings-row">
        <div class="settings-row-body">
          <div class="settings-row-title">Приветственный экран</div>
          <div class="settings-row-sub">Механики работы и быстрая настройка</div>
        </div>
        <button type="button" class="btn sm secondary" style="white-space:nowrap;" onclick="openOnboarding?.(0)">Открыть</button>
      </div>
    </div>
  `;
}

async function toggleSettingsPush(enable) {
  const toggle = document.getElementById('settingsPushToggle');
  if (toggle) toggle.disabled = true;

  try {
    if (enable) {
      let permission = Notification.permission;
      if (permission === 'default') {
        permission = await Notification.requestPermission();
      }
      if (permission !== 'granted') {
        if (typeof setBrowserNotifPref === 'function') setBrowserNotifPref(false);
        else localStorage.setItem('diary_push_enabled', 'false');
        showToast('Разрешение на уведомления не выдано');
        if (typeof updateNotificationWarningBadges === 'function') updateNotificationWarningBadges();
        renderSettingsPage();
        return;
      }

      if (typeof setBrowserNotifPref === 'function') setBrowserNotifPref(true);
      else localStorage.setItem('diary_push_enabled', 'true');
      const ok = await subscribeDeviceToPush();
      showToast(ok ? 'Push-уведомления включены' : 'Разрешение выдано, но подписка не завершена');
    } else {
      if (typeof setBrowserNotifPref === 'function') setBrowserNotifPref(false);
      else localStorage.setItem('diary_push_enabled', 'false');
      await unsubscribeDeviceFromPush(true);
      showToast('Push-уведомления отключены');
    }
  } catch (err) {
    showToast('Ошибка: ' + (err?.message || 'не удалось изменить'));
  } finally {
    if (typeof updateNotificationWarningBadges === 'function') updateNotificationWarningBadges();
    if (typeof renderRequestsBanner === 'function') renderRequestsBanner();
    renderSettingsPage();
  }
}

async function resyncSettingsPush() {
  const btn = document.getElementById('resyncPushBtn');
  if (btn) { btn.disabled = true; btn.textContent = '...'; }
  try {
    const ok = await subscribeDeviceToPush();
    showToast(ok ? 'Подписка на уведомления обновлена' : 'Не удалось обновить подписку');
  } catch (err) {
    showToast('Ошибка: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Обновить'; }
  }
}