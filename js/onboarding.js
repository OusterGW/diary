const ONBOARDING_DONE_KEY = 'diary_onboarding_done';
let onboardingStep = 0;
let onboardingSimpleAnimScreen = false;

function isCompactViewport() {
  try {
    return (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth <= 355)
      || Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch (e) {
    return false;
  }
}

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
  onboardingSimpleAnimScreen = isCompactViewport();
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
  const target = Math.max(0, Math.min(2, Number(step) || 0));
  if (target === onboardingStep) return;
  const dir = target > onboardingStep ? 'next' : 'prev';
  const card = document.getElementById('onboardingCard');
  const stage = card?.querySelector?.('.ob-stage');
  const prevScrollEl = stage?.querySelector?.('.ob-scroll:not(.ob-ghost)');
  const prevScrollHtml = prevScrollEl ? prevScrollEl.innerHTML : '';
  const prevScrollTop = prevScrollEl ? prevScrollEl.scrollTop : 0;

  onboardingStep = target;
  renderOnboarding(`ob-enter-${dir}`);

  const activeStage = card?.querySelector?.('.ob-stage');
  if (activeStage && prevScrollHtml && typeof document.createElement === 'function') {
    activeStage.querySelectorAll?.('.ob-ghost').forEach(g => g.remove?.());
    const ghost = document.createElement('div');
    ghost.className = `ob-scroll ob-ghost ob-leave-${dir}`;
    ghost.setAttribute('aria-hidden', 'true');
    ghost.innerHTML = prevScrollHtml;
    ghost.scrollTop = prevScrollTop;
    activeStage.appendChild(ghost);
    setTimeout(() => ghost.remove?.(), 380);
  }

  if (onboardingStep === 2) {
    requestAnimationFrame(() => replayAllAnimDemos('ob'));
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
  requestAnimationFrame(() => replayAnimDemo?.(key, 'ob'));
}

function onboardingApplySimplePreset() {
  if (typeof applySimpleAnimPreset === 'function') {
    applySimpleAnimPreset(true);
  }
  renderOnboarding();
  requestAnimationFrame(() => replayAllAnimDemos?.('ob'));
}

function onboardingApplyAllPreset(enable) {
  if (typeof toggleAllAnimations === 'function') {
    toggleAllAnimations(enable);
  }
  renderOnboarding();
  requestAnimationFrame(() => replayAllAnimDemos?.('ob'));
}

function renderOnboardingAnimContentHtml() {
  const prefs = typeof getAnimPrefs === 'function' ? getAnimPrefs() : {};
  const features = typeof ANIM_FEATURES !== 'undefined' ? ANIM_FEATURES : [];
  if (onboardingSimpleAnimScreen) {
    return `
      <div class="settings-card">
        <div class="settings-row" style="margin-bottom:8px;">
          <div class="settings-row-body">
            <div class="settings-row-title">Упрощённый экран анимаций</div>
            <div class="settings-row-sub">Лёгкое появление экранов (0.18с без размытия и нагрузки на устройство)</div>
          </div>
          <span class="badge blue">Быстро</span>
        </div>
        ${features.map(f => {
          const on = !!prefs[f.key];
          return `
            <div class="settings-divider"></div>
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
          `;
        }).join('')}
      </div>
    `;
  }
  return `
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
            ${typeof renderAnimDemoStageHtml === 'function' ? renderAnimDemoStageHtml(f.key, 'ob') : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function setOnboardingAnimScreenMode(simple) {
  const next = !!simple;
  if (onboardingSimpleAnimScreen === next) return;
  onboardingSimpleAnimScreen = next;

  const wrapEl = document.getElementById('obAnimContainer');
  if (!wrapEl) {
    renderOnboarding();
    if (!onboardingSimpleAnimScreen) {
      requestAnimationFrame(() => replayAllAnimDemos?.('ob'));
    }
    return;
  }

  const prevH = wrapEl.offsetHeight || 0;
  document.getElementById('obAnimViewScreensBtn')?.classList.toggle('active', !onboardingSimpleAnimScreen);
  document.getElementById('obAnimViewListBtn')?.classList.toggle('active', onboardingSimpleAnimScreen);

  wrapEl.innerHTML = renderOnboardingAnimContentHtml();
  wrapEl.classList.remove('anim-body-swap');
  void wrapEl.offsetWidth;
  wrapEl.classList.add('anim-body-swap');

  if (typeof animateContainerHeight === 'function') {
    animateContainerHeight(wrapEl, prevH, 500);
  }
  if (!onboardingSimpleAnimScreen) {
    requestAnimationFrame(() => replayAllAnimDemos?.('ob'));
  }
}

function renderOnboarding(stepAnimClass = '') {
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

          <div class="ob-dock-preview">
            <div class="ob-dock-backdrop-lines" aria-hidden="true">
              <span></span><span></span><span></span>
            </div>
            <div class="ob-dock-pill">
              <div class="ob-dock-pill-item active">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="17" rx="3"></rect>
                  <line x1="16" y1="2" x2="16" y2="6"></line>
                  <line x1="8" y1="2" x2="8" y2="6"></line>
                  <line x1="3" y1="10" x2="21" y2="10"></line>
                  <path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"></path>
                </svg>
                ${tabLabels ? '<span class="ob-dock-txt">ДЗ</span>' : ''}
              </div>
              <div class="ob-dock-pill-item">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path>
                  <circle cx="9" cy="7" r="4"></circle>
                  <path d="M22 21v-2a4 4 0 0 0-3-3.87"></path>
                  <path d="M16 3.13a4 4 0 0 1 0 7.75"></path>
                </svg>
                ${tabLabels ? '<span class="ob-dock-txt">Участники</span>' : ''}
              </div>
            </div>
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
    const isSimple = typeof isSimpleAnimPreset === 'function' ? isSimpleAnimPreset(prefs) : false;
    const isAll = typeof isAllAnimPreset === 'function' ? isAllAnimPreset(prefs) : false;
    const anyOn = features.some(f => !!prefs[f.key]);
    const presetIdx = isSimple ? 0 : (isAll ? 1 : (!anyOn ? 2 : 0));

    bodyHtml = `
      <div class="ob-hero compact ob-anim-hero">
        <h2>Анимации и примеры</h2>
        <p class="ob-anim-desc">
          Слева показан экран со включённой анимацией, справа — без неё. По умолчанию активен упрощённый режим
          <span class="ob-view-pills ob-view-pills-float">
            <button type="button" id="obAnimViewScreensBtn" class="ob-view-pill ${!onboardingSimpleAnimScreen ? 'active' : ''}" onclick="setOnboardingAnimScreenMode(false)">Экраны</button>
            <button type="button" id="obAnimViewListBtn" class="ob-view-pill ${onboardingSimpleAnimScreen ? 'active' : ''}" onclick="setOnboardingAnimScreenMode(true)">Список</button>
          </span>
          для быстрых и плавных экранов.
        </p>
      </div>

      <div class="ob-anim-controls">
        <div class="segmented" style="--cols:3; width:100%;">
          <div class="seg-slider" style="--idx:${presetIdx}; opacity:${(isSimple || isAll || !anyOn) ? 1 : 0};"></div>
          <button type="button" class="${isSimple ? 'active' : ''}" onclick="onboardingApplySimplePreset()">Упрощённый</button>
          <button type="button" class="${isAll ? 'active' : ''}" onclick="onboardingApplyAllPreset(true)">Все</button>
          <button type="button" class="${!anyOn ? 'active' : ''}" onclick="onboardingApplyAllPreset(false)">Выкл</button>
        </div>
      </div>

      <div id="obAnimContainer" class="ob-anim-wrap">
        ${renderOnboardingAnimContentHtml()}
      </div>
    `;
  }

  const animCls = stepAnimClass ? ` ${stepAnimClass}` : '';
  const existingStage = card.querySelector?.('.ob-stage');
  if (existingStage && typeof document.createElement === 'function') {
    card.querySelectorAll?.('.ob-dot').forEach((dot, i) => {
      dot.classList.toggle('active', i === onboardingStep);
    });
    const backBtn = card.querySelector?.('.ob-back-btn');
    if (backBtn) {
      backBtn.classList.toggle('is-hidden', onboardingStep === 0);
      backBtn.onclick = () => setOnboardingStep(onboardingStep - 1);
    }
    const nextBtn = card.querySelector?.('.ob-next-btn');
    if (nextBtn) {
      nextBtn.textContent = onboardingStep === 2 ? 'Начать пользоваться' : 'Далее';
    }
    const existingScroll = existingStage.querySelector?.('.ob-scroll:not(.ob-ghost)');
    if (existingScroll && !stepAnimClass) {
      const savedTop = existingScroll.scrollTop || 0;
      existingScroll.innerHTML = bodyHtml;
      existingScroll.scrollTop = savedTop;
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => { existingScroll.scrollTop = savedTop; });
      }
      return;
    }
    existingStage.querySelectorAll?.('.ob-scroll:not(.ob-ghost)').forEach(el => el.remove?.());
    const nextScroll = document.createElement('div');
    nextScroll.className = `ob-scroll${animCls}`;
    nextScroll.innerHTML = bodyHtml;
    existingStage.appendChild(nextScroll);
    return;
  }

  card.innerHTML = `
    <div class="ob-topbar">
      <div class="ob-dots">${dotsHtml}</div>
      <button type="button" class="ob-skip-btn" onclick="finishOnboarding()">Пропустить</button>
    </div>

    <div class="ob-stage">
      <div class="ob-scroll${animCls}">${bodyHtml}</div>
    </div>

    <div class="ob-footer">
      <button type="button" class="btn secondary ob-back-btn${onboardingStep === 0 ? ' is-hidden' : ''}" onclick="setOnboardingStep(${Math.max(0, onboardingStep - 1)})">Назад</button>
      <button type="button" class="btn ob-next-btn" onclick="nextOnboardingStep()">
        ${onboardingStep === 2 ? 'Начать пользоваться' : 'Далее'}
      </button>
    </div>
  `;
}
