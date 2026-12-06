const ONBOARDING_DONE_KEY = 'diary_onboarding_done';
let onboardingStep = 0;

function shouldShowOnboarding() {
  try {
    return localStorage.getItem(ONBOARDING_DONE_KEY) !== '1';
  } catch (e) {
    return false;
  }
}

function maybeShowOnboarding() {
  if (!shouldShowOnboarding()) return false;
  openOnboarding(0);
  return true;
}

function openOnboarding(startStep = 0) {
  const overlay = document.getElementById('onboardingOverlay');
  if (!overlay) return;
  if (document.body && overlay.parentElement !== document.body) {
    document.body.appendChild(overlay);
  }
  onboardingStep = Math.max(0, Math.min(2, Number(startStep) || 0));
  renderOnboarding();
  overlay.classList.remove('hidden');
  requestAnimationFrame(() => overlay.classList.add('open'));
}

function finishOnboarding() {
  const overlay = document.getElementById('onboardingOverlay');
  try {
    localStorage.setItem(ONBOARDING_DONE_KEY, '1');
    localStorage.setItem('diary_notif_first_prompt_seen', '1');
    if (typeof isBrowserNotifEnabled === 'function' && isBrowserNotifEnabled()) {
      localStorage.setItem('diary_notif_warning_shown', '1');
    } else {
      sessionStorage.setItem('diary_notif_prompt_skipped', '1');
    }
  } catch (e) {}

  if (typeof updateNotificationWarningBadges === 'function') {
    updateNotificationWarningBadges();
  }
  if (typeof currentPage !== 'undefined' && currentPage === 'settings' && typeof renderSettingsPage === 'function') {
    renderSettingsPage();
  }

  if (overlay) {
    overlay.classList.remove('open');
    setTimeout(() => overlay.classList.add('hidden'), 260);
  }
}

function setOnboardingStep(step) {
  onboardingStep = Math.max(0, Math.min(2, step));
  renderOnboarding();
  if (onboardingStep === 2) {
    requestAnimationFrame(() => replayAllAnimDemos());
  }
}

function nextOnboardingStep() {
  if (onboardingStep >= 2) {
    finishOnboarding();
    return;
  }
  setOnboardingStep(onboardingStep + 1);
}

function onboardingSetTheme(mode) {
  if (typeof setThemeFromSettings === 'function') {
    setThemeFromSettings(mode);
  } else if (typeof applyTheme === 'function') {
    applyTheme(mode);
  }
  renderOnboarding();
}

function onboardingSetDockGlass(mode) {
  if (typeof setDockGlassMode === 'function') {
    setDockGlassMode(mode);
  }
  renderOnboarding();
}

function onboardingToggleTabbarLabels(enabled) {
  if (typeof toggleTabbarLabels === 'function') {
    toggleTabbarLabels(enabled);
  }
  renderOnboarding();
}

async function onboardingToggleNotif(enable) {
  try {
    if (enable) {
      if (typeof requestBrowserNotifPermission === 'function') {
        await requestBrowserNotifPermission();
      }
    } else if (typeof setBrowserNotifPref === 'function') {
      setBrowserNotifPref(false);
      if (typeof unsubscribeDeviceFromPush === 'function') {
        await unsubscribeDeviceFromPush(false).catch(() => {});
      }
      if (typeof updateNotificationWarningBadges === 'function') {
        updateNotificationWarningBadges();
      }
    }
  } catch (e) {}
  renderOnboarding();
}

function onboardingToggleAnim(key, enabled) {
  if (typeof toggleAnimFeature === 'function') {
    toggleAnimFeature(key, enabled);
  }
  renderOnboarding();
  requestAnimationFrame(() => replayAnimDemo(key));
}

function replayAnimDemo(key) {
  const stage = document.getElementById(`animDemoStage_${key}`);
  if (!stage) return;
  stage.classList.remove('playing');
  void stage.offsetWidth;
  stage.classList.add('playing');
}

function replayAllAnimDemos() {
  if (typeof ANIM_FEATURES === 'undefined') return;
  ANIM_FEATURES.forEach(f => replayAnimDemo(f.key));
}

function renderAnimDemoStageHtml(key, enabled) {
  const stateCls = enabled ? 'demo-on playing' : 'demo-off playing';
  if (key === 'blur') {
    return `
      <div id="animDemoStage_blur" class="anim-demo-stage demo-blur ${stateCls}" onclick="replayAnimDemo('blur')">
        <div class="demo-blur-card demo-blur-a">Пн</div>
        <div class="demo-blur-card demo-blur-b">Вт</div>
        <span class="demo-replay-pill">↻ Пример</span>
      </div>
    `;
  }
  if (key === 'cascade') {
    return `
      <div id="animDemoStage_cascade" class="anim-demo-stage demo-cascade ${stateCls}" onclick="replayAnimDemo('cascade')">
        <div class="demo-bar" style="--i:0"></div>
        <div class="demo-bar" style="--i:1"></div>
        <div class="demo-bar" style="--i:2"></div>
        <span class="demo-replay-pill">↻ Пример</span>
      </div>
    `;
  }
  if (key === 'spring') {
    return `
      <div id="animDemoStage_spring" class="anim-demo-stage demo-spring ${stateCls}" onclick="replayAnimDemo('spring')">
        <div class="demo-track">
          <div class="demo-pill"></div>
        </div>
        <span class="demo-replay-pill">↻ Пример</span>
      </div>
    `;
  }
  if (key === 'depth') {
    return `
      <div id="animDemoStage_depth" class="anim-demo-stage demo-depth ${stateCls}" onclick="replayAnimDemo('depth')">
        <div class="demo-phone-bg"></div>
        <div class="demo-sheet"></div>
        <span class="demo-replay-pill">↻ Пример</span>
      </div>
    `;
  }
  return `
    <div id="animDemoStage_micro" class="anim-demo-stage demo-micro ${stateCls}" onclick="replayAnimDemo('micro')">
      <div class="demo-check">✓</div>
      <div class="demo-micro-line"></div>
      <span class="demo-replay-pill">↻ Пример</span>
    </div>
  `;
}

function renderOnboarding() {
  const card = document.getElementById('onboardingCard');
  if (!card) return;

  const dotsHtml = [0, 1, 2].map(i =>
    `<button type="button" class="ob-dot ${i === onboardingStep ? 'active' : ''}" onclick="setOnboardingStep(${i})" aria-label="Шаг ${i + 1}"></button>`
  ).join('');

  let bodyHtml = '';

  if (onboardingStep === 0) {
    bodyHtml = `
      <div class="ob-hero">
        <img src="icon.png" class="ob-app-icon" alt="Diary" onerror="this.style.display='none'" />
        <h2>Добро пожаловать в Diary</h2>
        <p>Быстрый дневник класса с расписанием, заданиями, фото и уведомлениями. Кратко о главных механиках:</p>
      </div>

      <div class="ob-features">
        <div class="ob-feature-card">
          <div class="ob-feature-icon blue">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/><path d="M9 12h12"/></svg>
          </div>
          <div class="ob-feature-body">
            <div class="ob-feature-title">Свайпы по дням недели</div>
            <div class="ob-feature-text">Проводите влево или вправо по списку уроков, чтобы переключаться между Пн–Пт по кругу. После 15:30 открывается следующий день.</div>
          </div>
        </div>

        <div class="ob-feature-card">
          <div class="ob-feature-icon green">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="9 12.5 11.2 14.7 15.5 9.8"/></svg>
          </div>
          <div class="ob-feature-body">
            <div class="ob-feature-title">Уроки, галочки и вложения</div>
            <div class="ob-feature-text">Кружок слева отмечает выполнение. Нажатие на карточку открывает задание, ссылки, файлы и фотографии.</div>
          </div>
        </div>

        <div class="ob-feature-card">
          <div class="ob-feature-icon orange">${typeof ICON !== 'undefined' && ICON.bell ? ICON.bell : ''}</div>
          <div class="ob-feature-body">
            <div class="ob-feature-title">Запросы ДЗ и меню ☰</div>
            <div class="ob-feature-text">Если задания нет — отправьте запрос админам в один клик. В меню слева: Профиль, Настройки, Запросы и Баги.</div>
          </div>
        </div>

        <div class="ob-feature-card">
          <div class="ob-feature-icon purple">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="13" width="18" height="7" rx="3.5"/><circle cx="8" cy="16.5" r="1.2"/><circle cx="16" cy="16.5" r="1.2"/></svg>
          </div>
          <div class="ob-feature-body">
            <div class="ob-feature-title">Стеклянный таббар</div>
            <div class="ob-feature-text">Можно тапнуть по вкладке или плавно перетянуть капсулу пальцем между «ДЗ» и «Участники». Повторный тап прокручивает наверх.</div>
          </div>
        </div>
      </div>
    `;
  } else if (onboardingStep === 1) {
    const themeMode = (() => { try { return localStorage.getItem('diary_theme') || 'auto'; } catch (e) { return 'auto'; } })();
    const themeIdx = themeMode === 'light' ? 1 : (themeMode === 'dark' ? 2 : 0);
    const dockGlass = typeof getDockGlassPref === 'function' ? getDockGlassPref() : 'clear';
    const dockIdx = dockGlass === 'balanced' ? 1 : (dockGlass === 'tinted' ? 2 : 0);
    const tabLabels = typeof getTabbarLabelsPref === 'function' ? getTabbarLabelsPref() : true;

    const iosNeedPwa = typeof isIosDevice === 'function' && isIosDevice() && typeof isStandalonePwa === 'function' && !isStandalonePwa();
    const supported = typeof supportsWebPush === 'function' ? supportsWebPush() : ('Notification' in window);
    const perm = supported ? Notification.permission : 'unsupported';
    const notifOn = typeof isBrowserNotifEnabled === 'function' && isBrowserNotifEnabled();

    let notifControl = '';
    if (iosNeedPwa) {
      notifControl = '<span class="badge orange">Нужен экран «Домой»</span>';
    } else if (!supported || perm === 'denied') {
      notifControl = `<span class="badge ${perm === 'denied' ? 'red' : 'gray'}">${perm === 'denied' ? 'Запрещено' : 'Недоступно'}</span>`;
    } else {
      notifControl = `
        <label class="ios-switch" aria-label="Уведомления">
          <input type="checkbox" ${notifOn ? 'checked' : ''} onchange="onboardingToggleNotif(this.checked)" />
          <span class="ios-switch-slider"></span>
        </label>
      `;
    }

    bodyHtml = `
      <div class="ob-hero compact">
        <h2>Настройка под себя</h2>
        <p>Включите нужные параметры сразу — при желании их всегда можно поменять в Настройках.</p>
      </div>

      <div class="ob-settings-stack">
        <div class="settings-card">
          <div class="settings-row" style="margin-bottom: 10px;">
            <div class="settings-row-body">
              <div class="settings-row-title">Тема оформления</div>
              <div class="settings-row-sub">По умолчанию повторяет тему вашего устройства</div>
            </div>
          </div>
          <div class="segmented" style="--cols:3;">
            <div class="seg-slider" style="--idx:${themeIdx};"></div>
            <button type="button" class="${themeMode === 'auto' ? 'active' : ''}" onclick="onboardingSetTheme('auto')">Авто</button>
            <button type="button" class="${themeMode === 'light' ? 'active' : ''}" onclick="onboardingSetTheme('light')">Светлая</button>
            <button type="button" class="${themeMode === 'dark' ? 'active' : ''}" onclick="onboardingSetTheme('dark')">Тёмная</button>
          </div>
        </div>

        <div class="settings-card">
          <div class="settings-row" style="margin-bottom: 10px;">
            <div class="settings-row-body">
              <div class="settings-row-title">Прозрачность таббара</div>
              <div class="settings-row-sub">Как Clear / Balanced / Tinted в iOS</div>
            </div>
          </div>
          <div class="segmented" style="--cols:3;">
            <div class="seg-slider" style="--idx:${dockIdx};"></div>
            <button type="button" class="${dockGlass === 'clear' ? 'active' : ''}" onclick="onboardingSetDockGlass('clear')">Прозрачный</button>
            <button type="button" class="${dockGlass === 'balanced' ? 'active' : ''}" onclick="onboardingSetDockGlass('balanced')">Средний</button>
            <button type="button" class="${dockGlass === 'tinted' ? 'active' : ''}" onclick="onboardingSetDockGlass('tinted')">Матовый</button>
          </div>

          <div class="settings-divider"></div>
          <div class="settings-row">
            <div class="settings-row-body">
              <div class="settings-row-title">Подписи в таббаре</div>
              <div class="settings-row-sub">Текст «ДЗ» и «Участники» под иконками</div>
            </div>
            <label class="ios-switch" aria-label="Подписи в таббаре">
              <input type="checkbox" ${tabLabels ? 'checked' : ''} onchange="onboardingToggleTabbarLabels(this.checked)" />
              <span class="ios-switch-slider"></span>
            </label>
          </div>
        </div>

        <div class="settings-card">
          <div class="settings-row">
            <div class="settings-row-icon blue">${typeof ICON !== 'undefined' && ICON.bell ? ICON.bell : ''}</div>
            <div class="settings-row-body">
              <div class="settings-row-title">Уведомления о ДЗ</div>
              <div class="settings-row-sub">${iosNeedPwa ? 'Добавьте Diary на экран «Домой» в Safari' : 'Чтобы не пропустить новое ДЗ и решение запросов'}</div>
            </div>
            <div class="settings-row-control">${notifControl}</div>
          </div>
        </div>
      </div>
    `;
  } else {
    const prefs = typeof getAnimPrefs === 'function' ? getAnimPrefs() : {};
    const features = typeof ANIM_FEATURES !== 'undefined' ? ANIM_FEATURES : [];

    bodyHtml = `
      <div class="ob-hero compact">
        <h2>Анимации и примеры</h2>
        <p>По умолчанию активны только минимальные микро-анимации. Нажмите на пример или тумблер, чтобы посмотреть и включить эффекты.</p>
      </div>

      <div class="ob-anim-list">
        ${features.map(f => {
          const on = !!prefs[f.key];
          return `
            <div class="ob-anim-card">
              <div class="settings-row">
                <div class="settings-row-body">
                  <div class="settings-row-title">${esc(f.title)}</div>
                  <div class="settings-row-sub">${esc(f.sub)}</div>
                </div>
                <label class="ios-switch" aria-label="${esc(f.title)}">
                  <input type="checkbox" ${on ? 'checked' : ''} onchange="onboardingToggleAnim('${f.key}', this.checked)" />
                  <span class="ios-switch-slider"></span>
                </label>
              </div>
              ${renderAnimDemoStageHtml(f.key, on)}
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  card.innerHTML = `
    <div class="ob-topbar">
      <div class="ob-dots">${dotsHtml}</div>
      <button type="button" class="ob-skip-btn" onclick="finishOnboarding()">Пропустить</button>
    </div>

    <div class="ob-scroll">${bodyHtml}</div>

    <div class="ob-footer">
      ${onboardingStep > 0
        ? `<button type="button" class="btn secondary ob-back-btn" onclick="setOnboardingStep(${onboardingStep - 1})">Назад</button>`
        : ''}
      <button type="button" class="btn ob-next-btn" onclick="nextOnboardingStep()">
        ${onboardingStep === 2 ? 'Начать пользоваться' : 'Далее'}
      </button>
    </div>
  `;
}
