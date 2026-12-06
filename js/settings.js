const ANIM_FEATURES = [
  {
    key: 'blur',
    attr: 'data-anim-blur',
    title: 'Плавные переходы экранов',
    sub: 'Лёгкое размытие и масштабирование при смене вкладок и дней недели',
    defaultOn: true
  },
  {
    key: 'cascade',
    attr: 'data-anim-cascade',
    title: 'Каскад карточек',
    sub: 'Появление уроков, участников и багов плавной волной сверху вниз',
    defaultOn: true
  },
  {
    key: 'spring',
    attr: 'data-anim-spring',
    title: 'Пружинная физика',
    sub: 'Упругий отскок ползунков вкладок, дней недели и нижнего дока',
    defaultOn: true
  },
  {
    key: 'depth',
    attr: 'data-anim-depth',
    title: 'Глубина модальных окон',
    sub: 'Отдаление и затемнение фона при открытии нижней шторки',
    defaultOn: true
  },
  {
    key: 'micro',
    attr: 'data-anim-micro',
    title: 'Микро-анимации и меню',
    sub: 'Пружинное раскрытие верхнего меню и отклик галочки выполнения ДЗ',
    defaultOn: true
  }
];

function getAnimPrefs() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem('diary_anim_prefs') || '{}');
  } catch (e) {}
  const prefs = {};
  for (const f of ANIM_FEATURES) {
    prefs[f.key] = typeof saved[f.key] === 'boolean' ? saved[f.key] : f.defaultOn;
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

// Применяем настройки анимаций сразу при загрузке
applyAnimPrefs();

function toggleAnimFeature(key, enabled) {
  const prefs = getAnimPrefs();
  prefs[key] = !!enabled;
  localStorage.setItem('diary_anim_prefs', JSON.stringify(prefs));
  applyAnimPrefs(prefs);
  renderSettingsPage();
}

function toggleAllAnimations(enabled) {
  const prefs = {};
  for (const f of ANIM_FEATURES) {
    prefs[f.key] = !!enabled;
  }
  localStorage.setItem('diary_anim_prefs', JSON.stringify(prefs));
  applyAnimPrefs(prefs);
  renderSettingsPage();
  showToast(enabled ? 'Все анимации включены' : 'Все анимации отключены');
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

  container.innerHTML = `
    ${warningBannerHtml}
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

    <div class="settings-section-title">Анимации интерфейса</div>
    <div class="settings-card">
      <div class="settings-row">
        <div class="settings-row-body">
          <div class="settings-row-title">Все анимации</div>
          <div class="settings-row-sub">Быстро включить или выключить все эффекты</div>
        </div>
        <label class="ios-switch" aria-label="Все анимации">
          <input type="checkbox" ${anyAnimOn ? 'checked' : ''} onchange="toggleAllAnimations(this.checked)" />
          <span class="ios-switch-slider"></span>
        </label>
      </div>

      ${ANIM_FEATURES.map(f => `
        <div class="settings-divider"></div>
        <div class="settings-row">
          <div class="settings-row-body">
            <div class="settings-row-title">${esc(f.title)}</div>
            <div class="settings-row-sub">${esc(f.sub)}</div>
          </div>
          <label class="ios-switch" aria-label="${esc(f.title)}">
            <input type="checkbox" ${prefs[f.key] ? 'checked' : ''} onchange="toggleAnimFeature('${f.key}', this.checked)" />
            <span class="ios-switch-slider"></span>
          </label>
        </div>
      `).join('')}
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