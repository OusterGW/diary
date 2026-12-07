let authMode = 'login';

function switchAuthTab(mode) {
  authMode = mode;
  const isSignup = mode === 'signup';
  document.getElementById('authSlider').style.setProperty('--idx', isSignup ? 1 : 0);
  document.getElementById('authTabLogin').classList.toggle('active', !isSignup);
  document.getElementById('authTabSignup').classList.toggle('active', isSignup);
  document.getElementById('nameFieldWrap').classList.toggle('hidden', !isSignup);
  document.getElementById('nameInput').required = isSignup;
  document.getElementById('passInput').autocomplete = isSignup ? 'new-password' : 'current-password';
  document.getElementById('authSubmitBtn').textContent = isSignup ? 'Создать аккаунт' : 'Войти';
  document.getElementById('authMsg').textContent = '';
  document.getElementById('authNotice').classList.add('hidden');
}

function translateAuthError(message = '') {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'Неверный email или пароль';
  if (m.includes('email not confirmed')) return 'Почта ещё не подтверждена — перейдите по ссылке из письма';
  if (m.includes('user already registered')) return 'Аккаунт с этим email уже существует. Попробуйте войти';
  if (m.includes('at least 6 characters')) return 'Пароль должен содержать минимум 6 символов';
  if (m.includes('invalid email')) return 'Введите корректный адрес электронной почты';
  return message;
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  if (!db) return;
  const msg = document.getElementById('authMsg');
  const notice = document.getElementById('authNotice');
  const btn = document.getElementById('authSubmitBtn');
  msg.textContent = '';
  notice.classList.add('hidden');

  const email = document.getElementById('emailInput').value.trim();
  const password = document.getElementById('passInput').value;
  const fullName = document.getElementById('nameInput').value.trim();

  if (authMode === 'signup' && !fullName) {
    msg.textContent = 'Введите имя';
    return;
  }

  btn.disabled = true;
  btn.textContent = authMode === 'signup' ? 'Создание...' : 'Вход...';

  try {
    if (authMode === 'login') {
      const { error } = await db.auth.signInWithPassword({ email, password });
      if (error) msg.textContent = translateAuthError(error.message);
    } else {
      const emailRedirectTo = typeof window !== 'undefined' && window.location?.href
        ? new URL('./index.html', window.location.href).href.split('#')[0].split('?')[0]
        : undefined;
      const { data, error } = await db.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: fullName },
          ...(emailRedirectTo ? { emailRedirectTo } : {})
        }
      });
      if (error) {
        msg.textContent = translateAuthError(error.message);
      } else if (data?.user && !data?.session) {
        notice.innerHTML = `
          ${ICON.mail}
          <div>
            <strong>Подтвердите почту</strong>
            Мы отправили письмо со ссылкой на <b>${esc(email)}</b>. Откройте его (если не нашли — проверьте папку «Спам»), а затем войдите в аккаунт.
          </div>
        `;
        notice.classList.remove('hidden');
      }
    }
  } finally {
    btn.disabled = false;
    btn.textContent = authMode === 'signup' ? 'Создать аккаунт' : 'Войти';
  }
}

async function signOut() {
  closeModal();
  try {
    if (typeof unsubscribeDeviceFromPush === 'function') {
      await unsubscribeDeviceFromPush(true);
    }
  } catch (e) {}
  if (typeof resetPushState === 'function') {
    resetPushState();
  }
  try { localStorage.removeItem('diary_student_preview'); } catch (e) {}
  if (db) await db.auth.signOut();
}

// --- Всплывающее окно добавления на экран «Домой» перед входом / регистрацией ---
const A2HS_SEEN_KEY = 'diary_a2hs_seen';
let a2hsPlatform = 'ios';
let deferredA2hsPrompt = null;

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredA2hsPrompt = e;
    const backdrop = document.getElementById('a2hsBackdrop');
    if (backdrop && !backdrop.classList.contains('hidden')) {
      renderA2hsModal();
    }
  });
}

function detectA2hsPlatform() {
  if (typeof isIosDevice === 'function' && isIosDevice()) return 'ios';
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
  if (/android/i.test(ua)) return 'android';
  return 'ios';
}

function shouldShowA2hsPrompt() {
  if (typeof isStandalonePwa === 'function' && isStandalonePwa()) return false;
  try {
    return localStorage.getItem(A2HS_SEEN_KEY) !== '1';
  } catch (e) {
    return true;
  }
}

function setA2hsPlatform(platform) {
  a2hsPlatform = platform === 'android' ? 'android' : 'ios';
  renderA2hsModal();
}

function renderA2hsTutorialScreenHtml(platform) {
  if (platform === 'android') {
    return `
      <div class="a2hs-demo-stage is-android" aria-hidden="true">
        <div class="a2hs-demo-phone">
          <div class="a2hs-demo-chrome-bar">
            <span class="a2hs-demo-lock">●</span>
            <span class="a2hs-demo-url">diary</span>
            <span class="a2hs-demo-dots-btn">⋮</span>
          </div>
          <div class="a2hs-demo-body">
            <div class="a2hs-demo-mini-app">
              <div class="a2hs-demo-mini-logo">D</div>
              <span>Diary</span>
            </div>
          </div>
          <div class="a2hs-android-menu">
            <div class="a2hs-menu-line">Новая вкладка</div>
            <div class="a2hs-menu-line is-target">+ На гл. экран</div>
            <div class="a2hs-menu-line">Настройки</div>
          </div>
          <div class="a2hs-done-badge">✓ Иконка добавлена</div>
          <div class="a2hs-finger android-tap"></div>
        </div>
      </div>
    `;
  }

  return `
    <div class="a2hs-demo-stage is-ios" aria-hidden="true">
      <div class="a2hs-demo-phone is-ios27">
        <div class="a2hs-demo-status"><span>12:30</span><span class="demo-phone-notch"></span><span>5G</span></div>
        <div class="a2hs-demo-body">
          <div class="a2hs-demo-mini-app">
            <div class="a2hs-demo-mini-logo">D</div>
            <span>Diary</span>
          </div>
        </div>

        <div class="a2hs-ios27-menu">
          <div class="a2hs-ios27-row">Перевести на английский</div>
          <div class="a2hs-ios27-row">Добавить в закладки</div>
          <div class="a2hs-ios27-row">Добавить закладку в папку</div>
          <div class="a2hs-ios27-row">Найти на странице</div>
          <div class="a2hs-ios27-row">Масштаб страницы</div>
          <div class="a2hs-ios27-row">Скрыть отвлекающие объекты</div>
          <div class="a2hs-ios27-row">Управлять расширениями</div>
          <div class="a2hs-ios27-row is-share-target">Поделиться</div>
        </div>

        <div class="a2hs-ios-sheet">
          <div class="a2hs-sheet-grip"></div>
          <div class="a2hs-sheet-viewport">
            <div class="a2hs-sheet-track">
              <div class="a2hs-sheet-row">Скопировать</div>
              <div class="a2hs-sheet-row">Быстрая заметка</div>
              <div class="a2hs-sheet-row">Найти на странице</div>
              <div class="a2hs-sheet-row is-target">+ Добавить на экран «Домой»</div>
            </div>
          </div>
        </div>

        <div class="a2hs-safari27-bar">
          <span class="a2hs-bar-circle" title="Назад">‹</span>
          <div class="a2hs-address-pill">
            <span class="a2hs-burger-btn" title="Меню страницы">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
                <line x1="2.5" y1="4.2" x2="13.5" y2="4.2"></line>
                <line x1="2.5" y1="8" x2="13.5" y2="8"></line>
                <line x1="2.5" y1="11.8" x2="13.5" y2="11.8"></line>
              </svg>
            </span>
            <span class="a2hs-addr-host">diary</span>
            <span class="a2hs-reload-btn" title="Перезагрузить">↻</span>
          </div>
          <span class="a2hs-bar-circle" title="Вкладки">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
              <rect x="2.5" y="4.5" width="8.5" height="8.5" rx="2"></rect>
              <path d="M5.5 2.5h6a2 2 0 0 1 2 2v6"></path>
            </svg>
          </span>
        </div>

        <div class="a2hs-done-badge">✓ Иконка добавлена</div>
        <div class="a2hs-finger ios-tap"></div>
      </div>
    </div>
  `;
}

function renderA2hsModal() {
  const card = document.getElementById('a2hsCard');
  if (!card) return;
  const isAndroid = a2hsPlatform === 'android';
  const steps = isAndroid
    ? [
        'Откройте сайт в <strong>Chrome</strong> на Android',
        'Нажмите <strong>⋮</strong> (три точки) в правом верхнем углу',
        'Выберите <strong>«Добавить на гл. экран»</strong> или <strong>«Установить»</strong>'
      ]
    : [
        'Откройте сайт в <strong>Safari</strong> и нажмите <strong>три полоски</strong> слева в адресной строке',
        'В открывшемся меню выберите <strong>«Поделиться»</strong>',
        'Смахните список вниз и нажмите <strong>«Добавить на экран «Домой»»</strong>'
      ];

  card.innerHTML = `
    <div class="a2hs-head">
      <div class="a2hs-title-row">
        <img src="icon.png" class="a2hs-app-icon" alt="" onerror="this.style.display='none'" />
        <div>
          <h3>Добавьте на экран «Домой»</h3>
          <p>Для входа как приложение и работы уведомлений о ДЗ</p>
        </div>
      </div>
      <button type="button" class="close-x" onclick="closeA2hsModal()" aria-label="Закрыть">&times;</button>
    </div>

    <div class="segmented" style="--cols:2;">
      <div class="seg-slider" style="--idx:${isAndroid ? 1 : 0};"></div>
      <button type="button" class="${!isAndroid ? 'active' : ''}" onclick="setA2hsPlatform('ios')">iPhone</button>
      <button type="button" class="${isAndroid ? 'active' : ''}" onclick="setA2hsPlatform('android')">Android</button>
    </div>

    ${renderA2hsTutorialScreenHtml(a2hsPlatform)}

    <ol class="a2hs-steps">
      ${steps.map(s => `<li>${s}</li>`).join('')}
    </ol>

    <div class="a2hs-footer">
      ${isAndroid && deferredA2hsPrompt ? `
        <button type="button" class="btn secondary" onclick="triggerNativeA2hsInstall()">Установить</button>
      ` : ''}
      <button type="button" class="btn" style="flex:1;" onclick="closeA2hsModal()">Понятно, ко входу</button>
    </div>
  `;
}

async function triggerNativeA2hsInstall() {
  if (!deferredA2hsPrompt) return;
  try {
    deferredA2hsPrompt.prompt();
    await deferredA2hsPrompt.userChoice;
  } catch (e) {}
  deferredA2hsPrompt = null;
  closeA2hsModal();
}

function openA2hsModal(manual = false) {
  const backdrop = document.getElementById('a2hsBackdrop');
  if (!backdrop) return;
  if (document.body && backdrop.parentElement !== document.body) {
    document.body.appendChild(backdrop);
  }
  a2hsPlatform = detectA2hsPlatform();
  renderA2hsModal();
  backdrop.classList.remove('hidden');
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => backdrop.classList.add('open'));
  } else {
    backdrop.classList.add('open');
  }
}

function closeA2hsModal(silent = false) {
  if (!silent) {
    try { localStorage.setItem(A2HS_SEEN_KEY, '1'); } catch (e) {}
  }
  const backdrop = document.getElementById('a2hsBackdrop');
  if (!backdrop) return;
  backdrop.classList.remove('open');
  setTimeout(() => {
    if (!backdrop.classList.contains('open')) backdrop.classList.add('hidden');
  }, 240);
}

function maybeShowA2hsBeforeAuth() {
  const reopenBtn = document.getElementById('authA2hsReopenBtn');
  const standalone = typeof isStandalonePwa === 'function' && isStandalonePwa();
  if (reopenBtn) reopenBtn.classList.toggle('hidden', standalone);
  if (shouldShowA2hsPrompt()) {
    openA2hsModal(false);
    return true;
  }
  return false;
}