import React, { useEffect, useState } from 'react';
import { Mail, Smartphone } from 'lucide-react';
import BottomSheet from '../components/BottomSheet';
import { supabase, translateAuthError, withTimeout } from '../lib/supabase';
import { isIosDevice, isStandalonePwa } from '../services/push';

const COOLDOWN_KEY = 'diary_auth_resend_until';
const COOLDOWN_SEC = 60;

function getRedirectUrl() {
  try {
    return new URL('./index.html', window.location.href).href.split('#')[0].split('?')[0];
  } catch (e) {
    return undefined;
  }
}

export default function AuthPage({ onShowToast }) {
  const [mode, setMode] = useState('login'); // 'login' | 'signup' | 'reset'
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [notice, setNotice] = useState(null); // { email, title, body, showOtp, showResend }
  const [otpCode, setOtpCode] = useState('');
  const [otpLoading, setOtpLoading] = useState(false);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [a2hsOpen, setA2hsOpen] = useState(false);

  const checkCooldown = targetEmail => {
    const norm = String(targetEmail || '').trim().toLowerCase();
    if (!norm) return 0;
    try {
      const raw = localStorage.getItem(COOLDOWN_KEY);
      if (!raw) return 0;
      const parsed = JSON.parse(raw);
      if (parsed?.email !== norm || !parsed?.until) return 0;
      const sec = Math.ceil((Number(parsed.until) - Date.now()) / 1000);
      return sec > 0 ? sec : 0;
    } catch (e) {
      return 0;
    }
  };

  const startCooldown = (targetEmail, sec = COOLDOWN_SEC) => {
    const norm = String(targetEmail || '').trim().toLowerCase();
    if (!norm) return;
    const safeSec = Math.max(1, Math.ceil(sec));
    try {
      localStorage.setItem(COOLDOWN_KEY, JSON.stringify({ email: norm, until: Date.now() + safeSec * 1000 }));
    } catch (e) {}
    setCooldownLeft(safeSec);
  };

  useEffect(() => {
    if (cooldownLeft <= 0) return;
    const id = setInterval(() => {
      setCooldownLeft(prev => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [cooldownLeft]);

  const switchMode = nextMode => {
    setMode(nextMode);
    setErrorMsg('');
    setNotice(null);
  };

  const handleSubmit = async e => {
    e.preventDefault();
    if (loading) return;
    setErrorMsg('');
    setNotice(null);

    const cleanEmail = email.trim();
    const cleanName = name.trim();
    if (!cleanEmail) {
      setErrorMsg('Введите email');
      return;
    }
    if (mode === 'signup' && !cleanName) {
      setErrorMsg('Введите имя и фамилию');
      return;
    }

    setLoading(true);
    try {
      const redirectTo = getRedirectUrl();

      if (mode === 'reset') {
        try {
          const { data: exists, error: rpcErr } = await withTimeout(
            supabase.rpc('check_email_registered', { target_email: cleanEmail })
          );
          if (!rpcErr && exists === false) {
            setErrorMsg('Аккаунт с этим email не найден');
            return;
          }
        } catch (e) {}

        const { error } = await withTimeout(
          supabase.auth.resetPasswordForEmail(cleanEmail, redirectTo ? { redirectTo } : undefined)
        );
        if (error) {
          setErrorMsg(translateAuthError(error.message));
        } else {
          setNotice({
            email: cleanEmail,
            title: 'Письмо отправлено',
            body: `Мы отправили ссылку для сброса пароля на ${cleanEmail}.`,
            showOtp: false,
            showResend: false
          });
        }
        return;
      }

      if (mode === 'login') {
        const { error } = await withTimeout(supabase.auth.signInWithPassword({ email: cleanEmail, password }));
        if (error) {
          setErrorMsg(translateAuthError(error.message));
          if (String(error.message || '').toLowerCase().includes('email not confirmed')) {
            setCooldownLeft(checkCooldown(cleanEmail));
            setNotice({
              email: cleanEmail,
              title: 'Почта не подтверждена',
              body: `Введите 8-значный код из письма для ${cleanEmail} или запросите код повторно.`,
              showOtp: true,
              showResend: true
            });
          }
        }
        return;
      }

      // Sign Up
      const { data, error } = await withTimeout(
        supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: { full_name: cleanName },
            ...(redirectTo ? { emailRedirectTo: redirectTo } : {})
          }
        })
      );

      if (error) {
        const errText = String(error.message || '');
        const waitMatch = errText.match(/after\s+(\d+)\s+seconds?/i);
        if (waitMatch) {
          startCooldown(cleanEmail, Number(waitMatch[1]));
          setNotice({
            email: cleanEmail,
            title: 'Подтвердите почту',
            body: `Код для ${cleanEmail} уже отправлен. Проверьте «Входящие» и «Спам».`,
            showOtp: true,
            showResend: true
          });
        } else if (/smtp|rate limit|too many requests|error sending confirmation/i.test(errText)) {
          startCooldown(cleanEmail, COOLDOWN_SEC);
          setNotice({
            email: cleanEmail,
            title: 'Проверьте почту',
            body: `Не удалось сразу получить подтверждение доставки для ${cleanEmail}. Подождите минуту и при необходимости нажмите «Отправить код повторно».`,
            showOtp: true,
            showResend: true
          });
        }
        setErrorMsg(translateAuthError(errText));
      } else if (data?.user && !data?.session) {
        if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          setErrorMsg('Аккаунт с этим email уже существует. Попробуйте войти');
        } else {
          startCooldown(cleanEmail, COOLDOWN_SEC);
          setNotice({
            email: cleanEmail,
            title: 'Введите код из письма',
            body: `Мы отправили 8-значный код на ${cleanEmail}. Введите его ниже (проверьте также папку «Спам»).`,
            showOtp: true,
            showResend: true
          });
        }
      }
    } catch (err) {
      setErrorMsg(translateAuthError(err?.message || String(err)));
      if (mode === 'signup' && cleanEmail) {
        setNotice({
          email: cleanEmail,
          title: 'Не удалось получить ответ от сервера',
          body: `Проверьте почту (включая «Спам») для ${cleanEmail}. Если письмо не пришло, нажмите «Отправить код повторно».`,
          showOtp: true,
          showResend: true
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!notice?.email || otpLoading) return;
    const digits = otpCode.replace(/\D/g, '').slice(0, 8);
    if (digits.length < 6) {
      setErrorMsg('Введите код из письма');
      return;
    }
    setErrorMsg('');
    setOtpLoading(true);
    try {
      const { error } = await withTimeout(
        supabase.auth.verifyOtp({
          email: notice.email,
          token: digits,
          type: 'signup'
        })
      );
      if (error) {
        setErrorMsg(translateAuthError(error.message));
      } else {
        onShowToast?.('Почта подтверждена');
      }
    } catch (err) {
      setErrorMsg(translateAuthError(err?.message || String(err)));
    } finally {
      setOtpLoading(false);
    }
  };

  const handleResend = async () => {
    if (!notice?.email || cooldownLeft > 0) return;
    setErrorMsg('');
    try {
      const redirectTo = getRedirectUrl();
      const payload = { type: 'signup', email: notice.email };
      if (redirectTo) payload.options = { emailRedirectTo: redirectTo };
      const { error } = await withTimeout(supabase.auth.resend(payload));
      if (error) {
        const waitMatch = String(error.message || '').match(/after\s+(\d+)\s+seconds?/i);
        startCooldown(notice.email, waitMatch ? Number(waitMatch[1]) : COOLDOWN_SEC);
        setErrorMsg(translateAuthError(error.message));
      } else {
        startCooldown(notice.email, COOLDOWN_SEC);
        onShowToast?.('Код отправлен повторно');
      }
    } catch (err) {
      setErrorMsg(translateAuthError(err?.message || String(err)));
    }
  };

  const segIndex = mode === 'signup' ? 1 : 0;

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <img src="./icon.png" alt="Diary" className="auth-logo" />
        <h1 style={{ textAlign: 'center', margin: '0 0 4px', fontSize: 26, fontWeight: 700, letterSpacing: '-0.03em' }}>
          Diary
        </h1>
        <p style={{ textAlign: 'center', margin: '0 0 18px', fontSize: 14, color: 'var(--muted)' }}>
          Школьный дневник и расписание класса
        </p>

        <div className="segmented" style={{ '--cols': 2, marginBottom: 16 }}>
          <div className="seg-slider" style={{ '--idx': segIndex }} />
          <button
            type="button"
            className={`seg-btn ${mode !== 'signup' ? 'active' : ''}`}
            onClick={() => switchMode('login')}
          >
            Вход
          </button>
          <button
            type="button"
            className={`seg-btn ${mode === 'signup' ? 'active' : ''}`}
            onClick={() => switchMode('signup')}
          >
            Регистрация
          </button>
        </div>

        <form className="stack" onSubmit={handleSubmit}>
          {mode === 'signup' && (
            <div className="field">
              <label>Имя и фамилия</label>
              <input
                className="input"
                type="text"
                autoComplete="name"
                placeholder="Иван Иванов"
                value={name}
                onChange={e => setName(e.target.value)}
                required
              />
            </div>
          )}

          <div className="field">
            <label>Email</label>
            <input
              className="input"
              type="email"
              autoComplete="email"
              placeholder="name@example.com"
              value={email}
              onChange={e => setEmail(e.target.value)}
              required
            />
          </div>

          {mode !== 'reset' && (
            <div className="field">
              <label>Пароль</label>
              <input
                className="input"
                type="password"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                placeholder="Минимум 6 символов"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
              />
            </div>
          )}

          {errorMsg && <div className="form-msg">{errorMsg}</div>}

          <button type="submit" className="btn" disabled={loading}>
            {loading
              ? mode === 'signup'
                ? 'Создание...'
                : mode === 'reset'
                  ? 'Отправка...'
                  : 'Вход...'
              : mode === 'signup'
                ? 'Создать аккаунт'
                : mode === 'reset'
                  ? 'Отправить ссылку для сброса'
                  : 'Войти'}
          </button>

          {mode === 'login' && (
            <button
              type="button"
              style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--accent)', padding: '4px 0' }}
              onClick={() => switchMode('reset')}
            >
              Забыли пароль?
            </button>
          )}
          {mode === 'reset' && (
            <button
              type="button"
              style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--muted)', padding: '4px 0' }}
              onClick={() => switchMode('login')}
            >
              Вернуться ко входу
            </button>
          )}
        </form>

        {notice && (
          <div className="auth-notice" style={{ marginTop: 16 }}>
            <div className="row" style={{ gap: 8 }}>
              <Mail size={18} color="var(--accent)" />
              <strong>{notice.title}</strong>
            </div>
            <div style={{ color: 'var(--text-secondary)', lineHeight: 1.4 }}>{notice.body}</div>
            {notice.showOtp && (
              <div className="row" style={{ marginTop: 4 }}>
                <input
                  className="input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  placeholder="00000000"
                  value={otpCode}
                  onChange={e => setOtpCode(e.target.value)}
                />
                <button type="button" className="btn sm" onClick={handleVerifyOtp} disabled={otpLoading}>
                  {otpLoading ? '...' : 'Ок'}
                </button>
              </div>
            )}
            {notice.showResend && (
              <button
                type="button"
                className="btn sm soft"
                disabled={cooldownLeft > 0}
                onClick={handleResend}
              >
                {cooldownLeft > 0 ? `Отправить код через ${cooldownLeft} с` : 'Отправить код повторно'}
              </button>
            )}
          </div>
        )}

        {!isStandalonePwa() && (
          <button
            type="button"
            className="row"
            style={{
              margin: '16px auto 0',
              fontSize: 13,
              fontWeight: 500,
              color: 'var(--accent)',
              justifyContent: 'center'
            }}
            onClick={() => setA2hsOpen(true)}
          >
            <Smartphone size={15} />
            <span>Как добавить на экран «Домой»</span>
          </button>
        )}
      </div>

      <BottomSheet open={a2hsOpen} onClose={() => setA2hsOpen(false)} title="Добавить на экран «Домой»">
        <div className="stack" style={{ paddingBottom: 8 }}>
          <p style={{ margin: 0, fontSize: 14.5, color: 'var(--text-secondary)' }}>
            {isIosDevice()
              ? 'На iPhone и iPad push-уведомления работают только когда приложение установлено на экран «Домой».'
              : 'Установите Diary как приложение на главный экран для быстрого запуска и уведомлений.'}
          </p>
          <div className="ios-group" style={{ marginBottom: 0 }}>
            {isIosDevice() ? (
              <>
                <div className="ios-row"><span className="ios-row-title">1. Откройте сайт в Safari</span></div>
                <div className="ios-row"><span className="ios-row-title">2. Нажмите «Поделиться» (квадрат со стрелкой)</span></div>
                <div className="ios-row"><span className="ios-row-title">3. Выберите «На экран «Домой»</span></div>
              </>
            ) : (
              <>
                <div className="ios-row"><span className="ios-row-title">1. Откройте сайт в Chrome</span></div>
                <div className="ios-row"><span className="ios-row-title">2. Нажмите ⋮ в правом верхнем углу</span></div>
                <div className="ios-row"><span className="ios-row-title">3. Нажмите «Добавить на гл. экран» / «Установить»</span></div>
              </>
            )}
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
