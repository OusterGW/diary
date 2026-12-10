import { esc } from '../config.js';
import {
  resendConfirmation,
  sendPasswordReset,
  signInWithPassword,
  signUpWithPassword,
  translateAuthError,
  verifySignupCode
} from '../services/auth.js';
import { showToast } from '../components/toast.js';

let authMode = 'login'; // 'login' | 'signup' | 'reset'
let pendingConfirmEmail = '';

export function renderAuthView(container) {
  container.innerHTML = `
    <div class="auth-screen">
      <div class="auth-card stack">
        <div class="auth-header">
          <img src="icon.png" alt="Diary" onerror="this.style.display='none'" />
          <div>
            <h1>Diary</h1>
            <p>Школьный дневник класса</p>
          </div>
        </div>

        <div class="segmented" role="tablist">
          <button type="button" class="seg-btn ${authMode === 'login' ? 'active' : ''}" data-auth-mode="login">Вход</button>
          <button type="button" class="seg-btn ${authMode === 'signup' ? 'active' : ''}" data-auth-mode="signup">Регистрация</button>
        </div>

        <form id="authForm" class="stack">
          ${authMode === 'signup' ? `
            <div class="field">
              <label for="authName">Имя</label>
              <input id="authName" class="input" type="text" placeholder="Имя и фамилия" autocomplete="name" required />
            </div>
          ` : ''}

          <div class="field">
            <label for="authEmail">Email</label>
            <input id="authEmail" class="input" type="email" placeholder="name@example.com" autocomplete="email" required value="${esc(pendingConfirmEmail)}" />
          </div>

          ${authMode !== 'reset' ? `
            <div class="field">
              <label for="authPassword">Пароль</label>
              <input id="authPassword" class="input" type="password" placeholder="Минимум 6 символов" autocomplete="${authMode === 'signup' ? 'new-password' : 'current-password'}" required />
            </div>
          ` : ''}

          <button id="authSubmitBtn" type="submit" class="btn">
            ${authMode === 'signup' ? 'Создать аккаунт' : authMode === 'reset' ? 'Отправить ссылку' : 'Войти'}
          </button>

          ${authMode === 'login' ? `
            <button type="button" class="auth-link" data-auth-mode="reset">Забыли пароль?</button>
          ` : authMode === 'reset' ? `
            <button type="button" class="auth-link" data-auth-mode="login">Вернуться ко входу</button>
          ` : ''}
        </form>

        <div id="authError" class="form-error hidden"></div>
        <div id="authNoticeSlot"></div>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-auth-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      authMode = btn.getAttribute('data-auth-mode');
      renderAuthView(container);
    });
  });

  const form = container.querySelector('#authForm');
  const errEl = container.querySelector('#authError');
  const noticeSlot = container.querySelector('#authNoticeSlot');
  const submitBtn = container.querySelector('#authSubmitBtn');

  form.addEventListener('submit', async e => {
    e.preventDefault();
    errEl.classList.add('hidden');
    errEl.textContent = '';

    const email = container.querySelector('#authEmail').value.trim();
    const password = container.querySelector('#authPassword')?.value || '';
    const fullName = container.querySelector('#authName')?.value.trim() || '';

    submitBtn.disabled = true;
    try {
      if (authMode === 'reset') {
        await sendPasswordReset(email);
        noticeSlot.innerHTML = `
          <div class="auth-notice">
            Письмо для сброса пароля отправлено на <b>${esc(email)}</b>. Проверьте почту и папку «Спам».
          </div>
        `;
      } else if (authMode === 'login') {
        await signInWithPassword(email, password);
      } else {
        const data = await signUpWithPassword(email, password, fullName);
        if (data?.user && !data?.session) {
          pendingConfirmEmail = email;
          renderConfirmNotice(noticeSlot, email);
        }
      }
    } catch (err) {
      const msg = translateAuthError(err?.message || err);
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
      if (String(err?.message || '').toLowerCase().includes('email not confirmed')) {
        pendingConfirmEmail = email;
        renderConfirmNotice(noticeSlot, email);
      }
    } finally {
      submitBtn.disabled = false;
    }
  });
}

function renderConfirmNotice(slot, email) {
  slot.innerHTML = `
    <div class="auth-notice stack">
      <div>Подтвердите почту <b>${esc(email)}</b> — перейдите по ссылке из письма или введите код:</div>
      <div style="display:flex;gap:8px;">
        <input id="otpInput" class="input" type="text" inputmode="numeric" placeholder="Код из письма" />
        <button id="otpVerifyBtn" type="button" class="btn sm">OK</button>
      </div>
      <button id="resendBtn" type="button" class="btn sm tinted">Отправить письмо повторно</button>
    </div>
  `;

  slot.querySelector('#otpVerifyBtn')?.addEventListener('click', async () => {
    const code = slot.querySelector('#otpInput').value.trim();
    if (!code) return;
    try {
      await verifySignupCode(email, code);
      showToast('Почта подтверждена');
    } catch (err) {
      showToast(translateAuthError(err?.message));
    }
  });

  slot.querySelector('#resendBtn')?.addEventListener('click', async btnEv => {
    const btn = btnEv.currentTarget;
    btn.disabled = true;
    try {
      await resendConfirmation(email);
      showToast('Письмо отправлено повторно');
    } catch (err) {
      showToast(translateAuthError(err?.message));
    } finally {
      setTimeout(() => { btn.disabled = false; }, 15000);
    }
  });
}
