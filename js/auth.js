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
      const { data, error } = await db.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName } }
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
      <div class="a2hs-demo-phone">
        <div class="a2hs-demo-status"><span>12:30</span><span class="demo-phone-notch"></span><span>5G</span></div>
        <div class="a2hs-demo-body">
          <div class="a2hs-demo-mini-app">
            <div class="a2hs-demo-mini-logo">D</div>
            <span>Diary</span>
          </div>
        </div>
        <div class="a2hs-safari-bar">
          <span>‹</span>
          <span>›</span>
          <span class="a2hs-share-glyph">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 15V3"></path>
              <polyline points="8 7 12 3 16 7"></polyline>
              <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"></path>
            </svg>
          </span>
          <span>☐</span>
        </div>
        <div class="a2hs-ios-sheet">
          <div class="a2hs-sheet-grip"></div>
          <div class="a2hs-sheet-row">Копировать</div>
          <div class="a2hs-sheet-row is-target">+ На экран «Домой»</div>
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
        'Откройте сайт в <strong>Safari</strong> на iPhone',
        'Нажмите кнопку <strong>«Поделиться»</strong> внизу экрана',
        'Выберите <strong>«На экран «Домой»»</strong> и нажмите <strong>«Добавить»</strong>'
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