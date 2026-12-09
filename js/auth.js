let authMode = 'login';

const AUTH_REQUEST_TIMEOUT_MS = 20000;
const AUTH_RESEND_COOLDOWN_SEC = 60;
const AUTH_RESEND_STORAGE_KEY = 'diary_auth_resend_until';

let authSubmitting = false;
let authResendTimerId = null;
let authResendEmail = '';
let authResendInFlight = false;
const authResendMemoryUntil = new Map();

function normalizeAuthEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function getAuthEmailRedirectTo() {
  try {
    if (typeof window !== 'undefined' && window.location?.href && typeof URL === 'function') {
      return new URL('./index.html', window.location.href).href.split('#')[0].split('?')[0];
    }
  } catch (e) {}
  return undefined;
}

function withAuthTimeout(promise, ms = AUTH_REQUEST_TIMEOUT_MS) {
  let timerId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => reject(new Error('AUTH_TIMEOUT')), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timerId !== null) clearTimeout(timerId);
  });
}

function getResendRemainingSec(email) {
  const norm = normalizeAuthEmail(email);
  if (!norm) return 0;

  let until = Number(authResendMemoryUntil.get(norm)) || 0;
  try {
    const raw = localStorage.getItem(AUTH_RESEND_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.email === norm && Number(parsed.until) > until) {
        until = Number(parsed.until);
        authResendMemoryUntil.set(norm, until);
      }
    }
  } catch (e) {}

  if (!until) return 0;
  const remaining = Math.ceil((until - Date.now()) / 1000);
  if (remaining <= 0) {
    authResendMemoryUntil.delete(norm);
    try {
      const raw = localStorage.getItem(AUTH_RESEND_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.email === norm) {
          localStorage.removeItem(AUTH_RESEND_STORAGE_KEY);
        }
      }
    } catch (e) {}
    return 0;
  }
  return remaining;
}

function setResendCooldown(email, seconds = AUTH_RESEND_COOLDOWN_SEC) {
  const norm = normalizeAuthEmail(email);
  if (!norm) return;
  const sec = Math.max(1, Math.ceil(Number(seconds) || AUTH_RESEND_COOLDOWN_SEC));
  const until = Date.now() + sec * 1000;
  authResendMemoryUntil.set(norm, until);
  try {
    localStorage.setItem(AUTH_RESEND_STORAGE_KEY, JSON.stringify({ email: norm, until }));
  } catch (e) {}
}

function clearAuthResendTimer() {
  if (authResendTimerId !== null) {
    clearInterval(authResendTimerId);
    authResendTimerId = null;
  }
}

function startAuthResendTimer() {
  clearAuthResendTimer();
  if (!authResendEmail || getResendRemainingSec(authResendEmail) <= 0) return;
  authResendTimerId = setInterval(() => {
    updateResendButtonState();
  }, 1000);
}

function updateResendButtonState() {
  const resendBtn = document.getElementById('authResendBtn');
  if (!resendBtn) {
    clearAuthResendTimer();
    return;
  }
  const remaining = getResendRemainingSec(authResendEmail);
  if (authResendInFlight) {
    resendBtn.disabled = true;
    resendBtn.textContent = 'Отправка...';
    return;
  }
  if (remaining > 0) {
    resendBtn.disabled = true;
    resendBtn.textContent = `Отправить код через ${remaining} с`;
  } else {
    clearAuthResendTimer();
    resendBtn.disabled = false;
    resendBtn.textContent = 'Отправить код повторно';
  }
}

function showEmailConfirmNotice(email, opts = {}) {
  const notice = document.getElementById('authNotice');
  if (!notice) return;
  authResendEmail = String(email || '').trim();
  const showOtp = opts.showOtp !== false;
  const showResend = opts.showResend !== false;
  const title = opts.title || 'Введите код из письма';
  const bodyHtml = opts.bodyHtml || `Мы отправили 8-значный код на <b>${esc(authResendEmail)}</b>. Введите его ниже (проверьте также папку «Спам»).`;
  const remaining = getResendRemainingSec(authResendEmail);
  const disabledAttr = (authResendInFlight || remaining > 0) ? ' disabled' : '';
  const btnLabel = authResendInFlight
    ? 'Отправка...'
    : (remaining > 0 ? `Отправить код через ${remaining} с` : 'Отправить код повторно');

  notice.innerHTML = `
    ${ICON.mail}
    <div class="auth-notice-content">
      <strong>${esc(title)}</strong>
      <div>${bodyHtml}</div>
      ${showOtp ? `
        <div class="auth-otp-row">
          <input id="authOtpInput" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="00000000" />
          <button type="button" id="authOtpVerifyBtn" class="btn sm" onclick="verifySignupOtpCode()">Подтвердить</button>
        </div>
      ` : ''}
      ${showResend ? `
        <div class="auth-notice-actions">
          <button type="button" id="authResendBtn" class="auth-resend-btn" onclick="resendConfirmationEmail()"${disabledAttr}>${btnLabel}</button>
        </div>
      ` : ''}
    </div>
  `;
  notice.classList.remove('hidden');
  if (showResend) {
    startAuthResendTimer();
    updateResendButtonState();
  }
}

async function verifySignupOtpCode() {
  if (!db || !authResendEmail) return;
  const msg = document.getElementById('authMsg');
  const otpInput = document.getElementById('authOtpInput');
  const verifyBtn = document.getElementById('authOtpVerifyBtn');
  if (msg) msg.textContent = '';

  const code = String(otpInput?.value || '').replace(/\D/g, '').slice(0, 8);
  if (code.length < 6 || code.length > 8) {
    if (msg) msg.textContent = 'Введите 8-значный код из письма';
    return;
  }

  if (verifyBtn) {
    verifyBtn.disabled = true;
    verifyBtn.textContent = 'Проверка...';
  }
  try {
    const { error } = await withAuthTimeout(db.auth.verifyOtp({
      email: authResendEmail,
      token: code,
      type: 'signup'
    }));
    if (error) {
      if (msg) msg.textContent = translateAuthError(error.message);
    } else {
      clearAuthResendTimer();
      document.getElementById('authNotice')?.classList.add('hidden');
    }
  } catch (err) {
    if (msg) msg.textContent = translateAuthError(err?.message || String(err));
  } finally {
    if (verifyBtn) {
      verifyBtn.disabled = false;
      verifyBtn.textContent = 'Подтвердить';
    }
  }
}

async function resendConfirmationEmail() {
  if (!db || !authResendEmail || authResendInFlight || getResendRemainingSec(authResendEmail) > 0) return;
  const msg = document.getElementById('authMsg');
  if (msg) msg.textContent = '';

  authResendInFlight = true;
  updateResendButtonState();

  try {
    const emailRedirectTo = getAuthEmailRedirectTo();
    const resendPayload = { type: 'signup', email: authResendEmail };
    if (emailRedirectTo) resendPayload.options = { emailRedirectTo };
    const { error } = await withAuthTimeout(db.auth.resend(resendPayload));
    if (error) {
      const errText = String(error.message || '');
      const waitMatch = errText.match(/after\s+(\d+)\s+seconds?/i);
      if (waitMatch) {
        setResendCooldown(authResendEmail, Number(waitMatch[1]));
      } else if (
        errText.toLowerCase().includes('rate limit') ||
        errText.toLowerCase().includes('too many requests') ||
        errText.toLowerCase().includes('error sending') ||
        errText.toLowerCase().includes('smtp')
      ) {
        setResendCooldown(authResendEmail, AUTH_RESEND_COOLDOWN_SEC);
      }
      if (msg) msg.textContent = translateAuthError(errText);
    } else {
      setResendCooldown(authResendEmail, AUTH_RESEND_COOLDOWN_SEC);
      showEmailConfirmNotice(authResendEmail, {
        title: 'Код отправлен повторно',
        bodyHtml: `Новый 8-значный код отправлен на <b>${esc(authResendEmail)}</b>. Проверьте «Входящие» и «Спам» и введите его ниже.`
      });
    }
  } catch (err) {
    if (msg) msg.textContent = translateAuthError(err?.message || String(err));
  } finally {
    authResendInFlight = false;
    startAuthResendTimer();
    updateResendButtonState();
  }
}

function switchAuthTab(mode) {
  authMode = mode;
  clearAuthResendTimer();
  const isSignup = mode === 'signup';
  document.getElementById('authSlider').style.setProperty('--idx', isSignup ? 1 : 0);
  document.getElementById('authTabLogin').classList.toggle('active', !isSignup);
  document.getElementById('authTabSignup').classList.toggle('active', isSignup);
  document.getElementById('nameFieldWrap').classList.toggle('hidden', !isSignup);
  document.getElementById('nameInput').required = isSignup;
  document.getElementById('passFieldWrap')?.classList.remove('hidden');
  document.getElementById('passInput').required = true;
  document.getElementById('passInput').autocomplete = isSignup ? 'new-password' : 'current-password';
  document.getElementById('authForgotBtn')?.classList.toggle('hidden', isSignup);
  document.getElementById('authSubmitBtn').textContent = isSignup ? 'Создать аккаунт' : 'Войти';
  document.getElementById('authMsg').textContent = '';
  document.getElementById('authNotice').classList.add('hidden');
}

function openPasswordResetMode() {
  authMode = 'reset';
  clearAuthResendTimer();
  document.getElementById('authSlider')?.style.setProperty('--idx', 0);
  document.getElementById('authTabLogin')?.classList.remove('active');
  document.getElementById('authTabSignup')?.classList.remove('active');
  document.getElementById('nameFieldWrap')?.classList.add('hidden');
  document.getElementById('nameInput').required = false;
  document.getElementById('passFieldWrap')?.classList.add('hidden');
  document.getElementById('passInput').required = false;
  document.getElementById('authForgotBtn')?.classList.add('hidden');
  document.getElementById('authSubmitBtn').textContent = 'Отправить ссылку для сброса';
  document.getElementById('authMsg').textContent = '';
  document.getElementById('authNotice').classList.add('hidden');
}

function openPasswordRecoveryModal() {
  const modal = document.getElementById('modalContent');
  if (!modal || typeof openModal !== 'function') return;
  modal.innerHTML = `
    <div class="modal-head">
      <div class="modal-head-left">
        <button type="button" class="close-x" onclick="closeModal()" aria-label="Закрыть">${ICON.close}</button>
      </div>
      <h3>Новый пароль</h3>
      <div class="modal-head-right"></div>
    </div>
    <div class="stack" style="gap:12px;">
      <div class="field">
        <label>Новый пароль</label>
        <input id="recoveryNewPass" type="password" autocomplete="new-password" placeholder="Минимум 6 символов" />
      </div>
      <div id="recoveryMsg" class="msg"></div>
      <button type="button" id="recoverySaveBtn" class="btn" style="width:100%;" onclick="saveRecoveredPassword()">Сохранить пароль</button>
    </div>
  `;
  openModal();
}

async function saveRecoveredPassword() {
  if (!db) return;
  const passEl = document.getElementById('recoveryNewPass');
  const msgEl = document.getElementById('recoveryMsg');
  const btnEl = document.getElementById('recoverySaveBtn');
  if (msgEl) msgEl.textContent = '';
  const password = String(passEl?.value || '');
  if (password.length < 6) {
    if (msgEl) msgEl.textContent = 'Пароль должен содержать минимум 6 символов';
    return;
  }
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = 'Сохранение...';
  }
  try {
    const { error } = await withAuthTimeout(db.auth.updateUser({ password }));
    if (error) {
      if (msgEl) msgEl.textContent = translateAuthError(error.message);
    } else {
      closeModal?.();
      if (typeof showToast === 'function') showToast('Пароль обновлён');
    }
  } catch (err) {
    if (msgEl) msgEl.textContent = translateAuthError(err?.message || String(err));
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = 'Сохранить пароль';
    }
  }
}

function translateAuthError(message = '') {
  const raw = String(message || '').trim();
  const m = raw.toLowerCase();
  if (!m) return 'Произошла ошибка. Попробуйте ещё раз';
  if (m.includes('auth_timeout')) {
    return 'Сервер не ответил вовремя. Проверьте интернет или VPN и попробуйте снова';
  }
  if (
    m.includes('failed to fetch') ||
    m.includes('networkerror') ||
    m.includes('load failed') ||
    m.includes('network request failed')
  ) {
    return 'Ошибка сети (нет ответа от сервера). Проверьте интернет или VPN и попробуйте снова';
  }
  const secMatch = raw.match(/for security purposes,?\s*you can only request this after\s+(\d+)\s+seconds?/i);
  if (secMatch) {
    return `Подождите ${secMatch[1]} сек. перед повторной отправкой`;
  }
  if (m.includes('token has expired') || (m.includes('otp') && m.includes('invalid')) || m.includes('expired or is invalid')) {
    return 'Неверный или просроченный код подтверждения';
  }
  if (
    m.includes('email rate limit exceeded') ||
    m.includes('over_email_send_rate_limit') ||
    m.includes('too many requests') ||
    m.includes('rate limit')
  ) {
    return 'Слишком много попыток отправки писем. Подождите немного и попробуйте снова';
  }
  if (m.includes('error sending confirmation email') || m.includes('smtp')) {
    return 'Не удалось отправить письмо подтверждения. Попробуйте нажать «Отправить письмо повторно» через минуту';
  }
  if (m.includes('invalid login credentials')) return 'Неверный email или пароль';
  if (m.includes('email not confirmed')) return 'Почта ещё не подтверждена — перейдите по ссылке из письма';
  if (m.includes('user already registered')) return 'Аккаунт с этим email уже существует. Попробуйте войти';
  if (m.includes('at least 6 characters')) return 'Пароль должен содержать минимум 6 символов';
  if (m.includes('invalid email')) return 'Введите корректный адрес электронной почты';
  return raw;
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  if (!db || authSubmitting) return;
  const msg = document.getElementById('authMsg');
  const notice = document.getElementById('authNotice');
  const btn = document.getElementById('authSubmitBtn');
  msg.textContent = '';
  notice.classList.add('hidden');
  clearAuthResendTimer();

  const email = document.getElementById('emailInput').value.trim();
  const password = document.getElementById('passInput').value;
  const fullName = document.getElementById('nameInput').value.trim();

  if (authMode === 'signup' && !fullName) {
    msg.textContent = 'Введите имя';
    return;
  }

  authSubmitting = true;
  btn.disabled = true;
  btn.textContent = authMode === 'signup'
    ? 'Создание...'
    : (authMode === 'reset' ? 'Отправка...' : 'Вход...');

  try {
    if (authMode === 'reset') {
      if (!email) {
        msg.textContent = 'Введите корректный адрес электронной почты';
      } else {
        let shouldSend = true;
        if (typeof db.rpc === 'function') {
          try {
            const { data: exists, error: checkErr } = await withAuthTimeout(
              db.rpc('check_email_registered', { target_email: email })
            );
            if (!checkErr && exists === false) {
              msg.textContent = 'Аккаунт с этим email не найден';
              shouldSend = false;
            }
          } catch (e) {}
        }
        if (shouldSend) {
          const emailRedirectTo = getAuthEmailRedirectTo();
          const { error } = await withAuthTimeout(db.auth.resetPasswordForEmail(
            email,
            emailRedirectTo ? { redirectTo: emailRedirectTo } : undefined
          ));
          if (error) {
            msg.textContent = translateAuthError(error.message);
          } else {
            showEmailConfirmNotice(email, {
              title: 'Письмо отправлено',
              bodyHtml: `Мы отправили ссылку для сброса пароля на <b>${esc(email)}</b>. Откройте её, чтобы задать новый пароль.`,
              showOtp: false,
              showResend: false
            });
          }
        }
      }
    } else if (authMode === 'login') {
      const { error } = await withAuthTimeout(db.auth.signInWithPassword({ email, password }));
      if (error) {
        msg.textContent = translateAuthError(error.message);
        if (String(error.message || '').toLowerCase().includes('email not confirmed')) {
          showEmailConfirmNotice(email, {
            title: 'Почта не подтверждена',
            bodyHtml: `Аккаунт для <b>${esc(email)}</b> ещё не активирован. Проверьте папку «Спам» или отправьте письмо с подтверждением ещё раз.`
          });
        }
      }
    } else {
      const emailRedirectTo = getAuthEmailRedirectTo();
      const { data, error } = await withAuthTimeout(db.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: fullName },
          ...(emailRedirectTo ? { emailRedirectTo } : {})
        }
      }));
      if (error) {
        const errText = String(error.message || '');
        const errLow = errText.toLowerCase();
        const waitMatch = errText.match(/after\s+(\d+)\s+seconds?/i);
        if (waitMatch) {
          setResendCooldown(email, Number(waitMatch[1]));
          showEmailConfirmNotice(email, {
            title: 'Подтвердите почту',
            bodyHtml: `Запрос для <b>${esc(email)}</b> уже отправлен. Подождите немного и проверьте почту (включая «Спам») или отправьте письмо повторно.`
          });
        } else if (
          errLow.includes('error sending confirmation email') ||
          errLow.includes('smtp') ||
          errLow.includes('rate limit') ||
          errLow.includes('too many requests')
        ) {
          setResendCooldown(email, AUTH_RESEND_COOLDOWN_SEC);
          showEmailConfirmNotice(email, {
            title: 'Аккаунт мог уже создаться',
            bodyHtml: `Не удалось сразу доставить письмо на <b>${esc(email)}</b>. Попробуйте нажать «Отправить письмо повторно» через минуту или войти позже.`
          });
        }
        msg.textContent = translateAuthError(errText);
      } else if (data?.user && !data?.session) {
        if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          msg.textContent = 'Аккаунт с этим email уже существует. Попробуйте войти';
        } else {
          setResendCooldown(email, AUTH_RESEND_COOLDOWN_SEC);
          showEmailConfirmNotice(email);
        }
      }
    }
  } catch (err) {
    msg.textContent = translateAuthError(err?.message || String(err));
    if (authMode === 'signup' && email) {
      showEmailConfirmNotice(email, {
        title: 'Аккаунт мог уже создаться',
        bodyHtml: `Во время регистрации оборвалась связь. Если письмо для <b>${esc(email)}</b> не пришло, нажмите «Отправить письмо повторно» или попробуйте войти.`
      });
    }
  } finally {
    authSubmitting = false;
    btn.disabled = false;
    btn.textContent = authMode === 'signup'
      ? 'Создать аккаунт'
      : (authMode === 'reset' ? 'Отправить ссылку для сброса' : 'Войти');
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